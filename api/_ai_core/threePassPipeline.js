/**
 * 3-Pass Pipeline — Replaces single Gemini call with 3 focused passes.
 *
 * Pass 1 (Intent):  Gemini generates itinerary with INTENT SLOTS instead of real names.
 *                   e.g. { "food_intent": "Korean BBQ lunch", "cuisine": "korean" }
 * Pass 2 (Resolve): DB matcher replaces intent slots with verified restaurant data.
 * Pass 3 (Enrich):  Gemini adds narrative tips for the resolved restaurants.
 *
 * P219 (2026-05-26): 모든 Gemini text 추출은 geminiPipeline.extractTextFromResponse
 *   helper 사용 의무 — thought:true part 필터 (Raw Logic Leak / 파싱 실패 방어).
 *   SDK `response.text()` 직접 호출 금지.
 */

import { extractTextFromResponse } from './geminiPipeline.js';
import { recordGeminiUsage } from '../_shared/apiUsageRecorder.js';
import { resolveLlmModel } from '../_shared/llm/index.js';
import { FINAL_GATE_DUPLICATE_CODE } from './finalItineraryGate.js';
import { eligibleRows, cityKeyOf, safetyDiets } from './revisitPolicy.js';
import { avoidKey } from '../_shared/plannerIntentV1.js';
import { safetyDietName } from '../_shared/diet-dishes.js';

// 사용량 실측 기록 — fire-and-forget, 절대 throw 안 함(recorder 내부 완전 guard).
// 3-pass 는 legacy(logCacheMetrics 경유)와 달리 기록이 전혀 없었음(2026-07-09 비용 가시화).
// modelId = 응답 후 읽은 모델 객체의 .modelId(2026-10-21 런타임 스위치: 실제 사용 모델). 없을 때만 env 예측.
function recordUsage(stage, response, modelId) {
  try {
    const um = response && response.usageMetadata;
    if (!um) return;
    recordGeminiUsage({
      stage,
      model: modelId || resolveLlmModel('main'), // LLM 공급자 전환: 3-pass 는 main 모델을 그대로 쓴다
      cm: {
        total: Number(um.promptTokenCount) || 0,
        cached: Number(um.cachedContentTokenCount) || 0,
        output: Number(um.candidatesTokenCount) || 0,
      },
    });
  } catch { /* 기록 실패 = 무시 (본 흐름 영향 0) */ }
}

// ── Pass 1: Intent Generation ────────────────────────────────────────────────
// Calls Gemini with an instruction to output food slots as "intent" objects
// rather than specific restaurant names. This decouples AI creativity from
// data accuracy.
export async function pass1Intent(model, systemPrompt, userMessage, signal) {
  const intentInstruction = `
IMPORTANT: For ALL food/restaurant stops, instead of naming a specific restaurant,
output a "food_intent" field describing WHAT the user should eat at that time slot.
Example:
{
  "order": 3,
  "start_time": "12:00",
  "name": "FOOD_SLOT",
  "category": "food",
  "food_intent": "Korean BBQ lunch with premium hanwoo beef",
  "cuisine": "korean_bbq",
  "stay_min": 60,
  "price_range": "moderate"
}

Non-food stops (culture, shopping, nature, etc.) should use real place names as usual.
`;

  const augmentedSystem = systemPrompt + '\n\n' + intentInstruction;

  const result = await model.generateContent({
    contents: [{ role: 'user', parts: [{ text: userMessage }] }],
    systemInstruction: { role: 'system', parts: [{ text: augmentedSystem }] },
  }, { signal });
  recordUsage('3pass-intent', result.response, model.modelId);

  // P219: thought:true part 필터 — Raw Logic Leak / 파싱 실패 방어 (보안).
  return extractTextFromResponse(result.response).trim();
}

// ── Pass 2: DB Resolution ────────────────────────────────────────────────────
// Replaces FOOD_SLOT intent objects with actual verified restaurant data from
// _food_index.json. Matches based on cuisine type, price range, and area.

// 명시 식별자 정확 일치(trim + 소문자, pipe 별칭 전부) — dietaryStopReplacer 와 같은 규칙.
// 브랜드 퍼지·접미사 제거 없음 (같은 브랜드 다른 지점은 다른 식당).
function identityKeys(values) {
  const keys = [];
  for (const v of values) {
    if (!v) continue;
    for (const part of String(v).split('|')) {
      const k = part.trim().toLowerCase();
      if (k) keys.push(k);
    }
  }
  return keys;
}

function isFoodSlot(stop) {
  return Boolean(stop.food_intent) || stop.name === 'FOOD_SLOT';
}

/**
 * @param {object} itinerary
 * @param {object[]} foodIndex
 * @param {string} area
 * @param {{dietary?: string[], avoidStopNames?: string[]}} [ctx] — 2026-10-24 재방문 정책 G: 안전 식이가 있으면
 *   후보 = 그 날 도시의 적격 행(revisitPolicy.eligibleRows — 검증·요청 식이 전부·avoid 제외)로 **강제 필터**.
 *   전부 이미 쓰였으면 오늘 미사용 적격 행 중 최근접으로 다른 날 재방문(revisit: true), 그것도 없을 때만 기존 throw.
 */
export function pass2Resolve(itinerary, foodIndex, area, ctx) {
  if (!foodIndex || foodIndex.length === 0) return itinerary;
  const diets = safetyDiets(ctx && ctx.dietary);
  const avoidKeys = (ctx && Array.isArray(ctx.avoidStopNames) ? ctx.avoidStopNames : []).map((n) => avoidKey(n)).filter(Boolean);
  const eligibleCache = new Map();
  const eligibleFor = (day) => {
    const city = cityKeyOf(day && day.city) || cityKeyOf(area);
    if (!eligibleCache.has(city)) eligibleCache.set(city, eligibleRows(foodIndex, city, diets, { avoidKeys }));
    return eligibleCache.get(city);
  };

  const matchCity = (area || '').replace(/_.*$/, '').toLowerCase();
  // prevent duplicates within same plan — 이미 확정된 food stop(현재 + legacy 필드)도 예약 (Busan #1438)
  const usedNames = new Set();
  for (const day of (itinerary.days || [])) {
    for (const stop of (day.stops || [])) {
      if (!stop || stop.category !== 'food' || isFoodSlot(stop)) continue;
      for (const k of identityKeys([stop.name, stop.display_name, stop.name_ko, stop.name_en])) usedNames.add(k);
    }
  }

  for (const day of (itinerary.days || [])) {
    for (const stop of (day.stops || [])) {
      if (stop.category !== 'food') continue;
      if (!isFoodSlot(stop)) continue;

      const intent = (stop.food_intent || '').toLowerCase();
      const cuisine = (stop.cuisine || '').toLowerCase();

      // Score each DB entry by relevance to the intent
      let bestMatch = null;
      let bestScore = -1;
      let reservedSkipped = 0;
      let revisit = false;
      // 식이 손님: 후보 = 그 날 도시 적격 행만(강제 필터). 그 외: 기존 전체 index.
      const pool = diets.length > 0 ? eligibleFor(day) : foodIndex;

      for (const entry of pool) {
        if (identityKeys([entry.name, entry.nameEn]).some((k) => usedNames.has(k))) { reservedSkipped++; continue; }

        let score = 0;
        const dbName = (entry.name || '').split('|')[0].trim();
        const dbCity = (entry.city || '').toLowerCase();
        const dbCategory = (entry.category || '').toLowerCase();
        const dbTags = (entry.tags || '').toLowerCase();

        // City match (strong signal)
        if (dbCity && matchCity && dbCity === matchCity) score += 5;

        // Cuisine / category match
        if (cuisine && (dbCategory.includes(cuisine) || dbTags.includes(cuisine))) score += 3;

        // Intent keyword match (check if any word from intent appears in DB entry)
        const intentWords = intent.split(/\s+/).filter(w => w.length > 2);
        for (const word of intentWords) {
          if (dbName.toLowerCase().includes(word) || dbTags.includes(word) || dbCategory.includes(word)) {
            score += 2;
          }
        }

        // Price range match
        if (stop.price_range && entry.priceRange) {
          const pMap = { budget: 1, moderate: 2, premium: 3, luxury: 4 };
          const stopP = pMap[stop.price_range] || 2;
          const entryP = pMap[entry.priceRange] || 2;
          if (stopP === entryP) score += 2;
          else if (Math.abs(stopP - entryP) === 1) score += 1;
        }

        if (score > bestScore) {
          bestScore = score;
          bestMatch = entry;
        }
      }

      // 2026-10-24 재방문 정책: 적격 후보가 전부 이미 일정에 있으면 → 오늘 미사용 적격 행 중 최근접(다른 날 재방문).
      if (!bestMatch && reservedSkipped > 0 && diets.length > 0) {
        const todayKeys = new Set((day.stops || []).filter((s) => s !== stop && s && s.category === 'food')
          .flatMap((s) => identityKeys([s.name, s.display_name, s.name_ko, s.name_en])));
        const prev = (day.stops || []).slice(0, (day.stops || []).indexOf(stop)).reverse()
          .find((s) => s && Number.isFinite(Number(s.lat)) && Number.isFinite(Number(s.lng)) && s.lat !== null && s.lng !== null);
        const dist = (r) => (prev && Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lng))
          ? Math.hypot(Number(r.lat) - Number(prev.lat), (Number(r.lng) - Number(prev.lng)) * Math.cos((Number(prev.lat) * Math.PI) / 180))
          : Infinity);
        const todayFree = pool.filter((r) => !identityKeys([r.name, r.nameEn]).some((k) => todayKeys.has(k)))
          .sort((a, b) => dist(a) - dist(b) || (Number(b.rating) || 0) - (Number(a.rating) || 0));
        if (todayFree[0]) { bestMatch = todayFree[0]; bestScore = 0; revisit = true; }
      }

      if (bestMatch) {
        const resolvedName = (bestMatch.name || '').split('|')[0].trim();
        for (const k of identityKeys([bestMatch.name, bestMatch.nameEn])) usedNames.add(k);

        // Apply DB data to the stop
        stop.name = resolvedName;
        stop.display_name = bestMatch.nameEn || resolvedName;
        if (bestMatch.address) {
          stop.address = bestMatch.address
            .replace(/^대한민국\s+/, '')
            .replace(/\bKR\s+/g, '');
        }
        if (bestMatch.lat) stop.lat = bestMatch.lat;
        if (bestMatch.lng) stop.lng = bestMatch.lng;
        if (bestMatch.googleMapsUrl) stop.googleMapsUrl = bestMatch.googleMapsUrl;
        stop.verified = true;
        stop._dbMatchedName = resolvedName;
        stop._resolvedFrom = 'pass2';
        stop._intentScore = bestScore;
        if (revisit) stop.revisit = true; else delete stop.revisit;

        console.log(`[pass2] Resolved: "${stop.food_intent}" → "${resolvedName}" (score: ${bestScore})`);
      } else if (reservedSkipped > 0) {
        // DB 후보가 전부 "이미 일정에 있음" 으로만 빠졌다 — free-text fallback 은 이후 DB 매처가
        // 같은 식당으로 되돌려 중복을 만들 수 있으므로 fail-closed (중복 수를 지어내지 않는다).
        console.error(`[pass2] All DB candidates already used for intent: "${stop.food_intent}"`);
        const e = new Error('To keep quality, we did not save this plan. Please try again or contact support.');
        e.code = FINAL_GATE_DUPLICATE_CODE;
        e.statusCode = 422;
        e.stage = 'pass2';
        e.reason = 'UNUSED_FOOD_CANDIDATES_EXHAUSTED';
        throw e;
      } else {
        // No match found — keep the intent for Pass 3 to handle
        stop.name = stop.food_intent || 'Local Restaurant';
        stop.verified = false;
        stop._resolvedFrom = 'pass2_fallback';
        console.log(`[pass2] No DB match for intent: "${stop.food_intent}"`);
      }

      // Clean up intent fields (no longer needed after resolution)
      delete stop.food_intent;
      delete stop.cuisine;
    }
  }

  return itinerary;
}

// ── Pass 3: Narrative Enrichment ─────────────────────────────────────────────
// Sends the resolved itinerary back to Gemini for adding tips, local insights,
// and context-aware descriptions for each food stop.
// 식이 손님(할랄·비건·채식)은 건너뛴다(2026-12-23): 이 단계는 식이를 모른 채 "꼭 먹을 메뉴"를 새로 쓴다. 팁은 저장 전에 서버 문구로 채운다.
export async function pass3Enrich(model, itinerary, language, dietary) {
  if (Array.isArray(dietary) && dietary.some((d) => safetyDietName(d))) return itinerary;
  const foodStops = [];
  for (const day of (itinerary.days || [])) {
    for (const stop of (day.stops || [])) {
      if (stop.category === 'food' && stop.name && stop.name !== 'FOOD_SLOT') {
        foodStops.push({
          name: stop.name,
          display_name: stop.display_name || stop.name,
          day: day.day,
          start_time: stop.start_time,
          address: stop.address,
        });
      }
    }
  }

  if (foodStops.length === 0) return itinerary;

  const langMap = { ko: '한국어', en: 'English', ja: '日本語', zh: '中文' };
  const langLabel = langMap[language] || 'English';

  const enrichPrompt = `You are a local food expert in Korea. For each restaurant below, provide:
1. "tip": A concise, insider tip about what to order or how to enjoy it (1-2 sentences, in ${langLabel})
2. "recommended_items": Array of 2-3 must-try menu items (in ${langLabel})

Respond in JSON array format:
[{ "name": "...", "tip": "...", "recommended_items": ["...", "..."] }]

Restaurants:
${JSON.stringify(foodStops, null, 2)}`;

  try {
    const result = await model.generateContent({
      contents: [{ role: 'user', parts: [{ text: enrichPrompt }] }],
      systemInstruction: {
        role: 'system',
        parts: [{ text: `You are a Korean food and restaurant expert. Always respond with valid JSON array. Language: ${langLabel}.` }],
      },
    });
    recordUsage('3pass-enrich', result.response, model.modelId);

    // P219: thought:true part 필터 — Pass3 enrich 응답에 thought leak 금지.
    const rawEnrich = extractTextFromResponse(result.response).trim();
    let enrichData;
    try {
      enrichData = JSON.parse(rawEnrich.replace(/^```(?:json)?|```$/gm, '').trim());
    } catch {
      console.warn('[pass3] Failed to parse enrichment response');
      return itinerary;
    }

    if (!Array.isArray(enrichData)) {
      console.warn('[pass3] Enrichment response is not an array');
      return itinerary;
    }

    // Apply enrichment data back to stops
    const enrichMap = new Map();
    for (const item of enrichData) {
      if (item.name) enrichMap.set(item.name, item);
    }

    for (const day of (itinerary.days || [])) {
      for (const stop of (day.stops || [])) {
        if (stop.category !== 'food') continue;
        const enrichment = enrichMap.get(stop.name);
        if (enrichment) {
          if (enrichment.tip) stop.tip = enrichment.tip;
          if (enrichment.recommended_items) stop.recommended_items = enrichment.recommended_items;
        }
      }
    }

    console.log(`[pass3] Enriched ${enrichMap.size}/${foodStops.length} food stops`);
  } catch (err) {
    console.warn('[pass3] Enrichment failed (non-critical):', err.message);
    // Non-critical — itinerary already has resolved restaurants from Pass 2
  }

  return itinerary;
}
