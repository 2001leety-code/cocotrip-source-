/**
 * /api/mood-places — MOOD 장소 주소록 CRUD (자주 가는 곳 저장)
 *
 * 용도: 직원 집·이사님 집 등 자주 가는 곳을 이름→주소+좌표로 저장.
 *   - AI 파싱이 "이사님 댁으로 배차" 같은 이름 매칭에 씀.
 *   - isDirector=true 항목은 서비스 판별 기준 (한 명만 존재해야 함).
 *
 * Firestore 컬렉션 `mood_places/{id}`:
 *   { name, aliases?, address, lat, lng, isDirector, createdAt, updatedAt?, byEmail }
 *
 * 인증: Authorization: Bearer <Firebase ID token> + email_verified.
 *   - GET(조회): allowlist.emails (운영자 + 광고사 직원) — isAllowedEmail.
 *   - POST/DELETE(쓰기): allowlist.admins (운영자만) — isAdminEmail.
 *
 * 메서드:
 *   - GET:    주소록 전체 목록. { ok, places:[...] }.
 *   - POST:   추가/수정. { name, address, aliases?, isDirector? }.
 *             address 를 geocode 해서 lat/lng 채움(mood-route geocodeAddress 재사용).
 *             geocode 실패면 400 (엉터리 주소 저장 방지).
 *             id 또는 같은 이름으로 수정(merge). 별명을 생략하면 기존 값 유지.
 *             isDirector=true 는 한 명만 — 트랜잭션으로 기존 director 를 false 로 내려 유일성 보장.
 *   - DELETE: { id } 또는 { name }. 해당 주소록 항목 삭제.
 *
 * geocode 는 좌표만 뽑는 용도라 돈/안전 경계 아님 → mood-topup 4중벽(운영자+검증) 유지하되
 * 실제 위조 위험은 주소 좌표뿐. director 유일성만 트랜잭션으로 강하게 보장.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyUserToken } from './_shared/user-auth.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { getMoodAllowlist, isAdminEmail, isAllowedEmail } from './_shared/mood-allowlist.js';
import { geocodeAddress } from './_shared/mood-route.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const CORS_METHODS = 'GET, POST, DELETE, OPTIONS';
const COLLECTION = 'mood_places';

/** 이름 기반 slug. 한글/특수문자는 하이픈으로, 비영문뿐이면 빈 문자열. */
function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * 이름 동일성 키 — 유니코드 NFC + 앞뒤 공백 제거 + 연속 공백 1칸.
 * "엘스 동문앞" 과 "엘스동문앞" 은 운영자가 일부러 나눠 등록하는 별칭이라 서로 다른 키다
 * (공백을 지우지 않고 접기만 한다).
 */
export function nameKey(name) {
  return String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** FNV-1a 32bit → base36. 같은 이름이면 항상 같은 값(랜덤 아님). */
function hashName(key) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/**
 * 문서 ID 생성 — slug 우선, 비영문이라 slug 가 비면 이름 해시.
 *
 * 🔴 2026-07-27 실측 버그: 여기가 `Math.random()` 이었다. slugify 는 a-z0-9 만 남기므로
 *   **한글 전용 이름은 slug 가 항상 빈 문자열** → 같은 이름으로 다시 저장할 때마다 새 doc id
 *   가 발급돼, 파일 헤더가 약속한 "같은 이름이면 수정(merge)" 이 성립하지 않았다.
 *   MOOD 주소록 이름은 사실상 전부 한글이라 이게 기본 경로였다 — 좌표가 비어 있던 '유진집'
 *   을 같은 이름·같은 주소로 재저장하니 고쳐지지 않고 중복 2벌이 됐다.
 *   ⇒ 이름 해시로 결정화. 같은 이름 = 같은 id.
 */
function makeDocId(name) {
  const slug = slugify(name);
  if (slug) return slug;
  return `place-${hashName(nameKey(name))}`;
}

// 일정 읽기(mood-schedule-shapes의 tight)와 동일. 문서 ID용 nameKey와는 다르다.
const lookupKey = (value) => String(value || '').toLowerCase().replace(/\s/g, '');
const placeAliases = (place) => Array.isArray(place.aliases) ? place.aliases : [];

function parseAliases(input, name) {
  if (input === undefined) return {};
  if (!Array.isArray(input) || input.some((item) => typeof item !== 'string')) {
    return { error: '별명은 글자로 된 목록으로 보내 주세요.' };
  }
  const seen = new Set([lookupKey(name)]);
  const aliases = [];
  for (const item of input) {
    const alias = item.trim();
    if ([...alias].length > 30) return { error: '별명 하나는 30자까지 쓸 수 있어요.' };
    const key = lookupKey(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
    if (aliases.length > 20) return { error: '별명은 20개까지 넣을 수 있어요.' };
  }
  return { aliases };
}

export default async function handler(req, res) {
  const JSON_HEADERS = {
    'Cache-Control': 'no-store',
    ...buildAdminJsonCors(req, { methods: CORS_METHODS, headers: 'Authorization, Content-Type' }),
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }

  const method = (req.method || '').toUpperCase();
  if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'GET, POST, DELETE only' }));
  }

  // ── 1) 인증 (전 메서드 공통) ────────────────────────────────
  const auth = await verifyUserToken(req);
  if (!auth.ok) {
    res.writeHead(auth.status, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: auth.error }));
  }
  const email = auth.email;
  // 미검증 이메일 토큰 차단 (defense-in-depth — mood-topup 동일).
  if (!auth.emailVerified) {
    res.writeHead(403, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '이메일 미검증' }));
  }

  try {
    const db = initAdminDb('mood-places');
    if (!db) {
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Firestore unavailable' }));
    }

    const allowlist = await getMoodAllowlist(db, req);

    // ── 2) 권한 게이트 ─────────────────────────────────────────
    // GET(조회): 운영자 + 광고사 직원. POST/DELETE(쓰기): 운영자 전용.
    if (method === 'GET') {
      // 자동 검사 계정 (verifyUserToken().healthCheck = HEALTH_CHECK_ROLE, 허용 목록 밖). 예약·충전·쓰기는 이 표시를 안 본다.
      //   조회는 돌리되 주소록 내용(이름·주소·좌표)은 비운다.
      const healthCheckOnly = auth.healthCheck === true && !isAllowedEmail(allowlist, email);
      if (!isAllowedEmail(allowlist, email) && !healthCheckOnly) {
        res.writeHead(403, JSON_HEADERS);
        return res.end(JSON.stringify({ ok: false, error: '조회 권한 없음' }));
      }
      return await handleGet(db, res, JSON_HEADERS, { redact: healthCheckOnly });
    }

    // POST / DELETE — 운영자(admins) 전용.
    if (!isAdminEmail(allowlist, email)) {
      res.writeHead(403, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: '권한 없음 (운영자 전용)' }));
    }

    if (method === 'POST') {
      return await handlePost(db, req, res, JSON_HEADERS, email);
    }
    // DELETE
    return await handleDelete(db, req, res, JSON_HEADERS, email);
  } catch (err) {
    console.error('[mood-places] failed:', err.message);
    await captureError(err, { route: '/api/mood-places', email, method });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: '서버 오류' }));
  }
}

/** GET — 주소록 전체 목록. */
async function handleGet(db, res, JSON_HEADERS, { redact = false } = {}) {
  const snap = await db.collection(COLLECTION).get();
  const places = snap.docs.map((d) => {
    const data = d.data() || {};
    return {
      id: d.id,
      name: data.name || '',
      aliases: placeAliases(data),
      address: data.address || '',
      lat: typeof data.lat === 'number' ? data.lat : null,
      lng: typeof data.lng === 'number' ? data.lng : null,
      isDirector: data.isDirector === true,
      createdAt: data.createdAt || null,
      updatedAt: data.updatedAt || null,
    };
  });
  // director 먼저, 그 다음 이름순 — 목록에서 이사님 항목이 눈에 띄도록.
  places.sort((a, b) => {
    if (a.isDirector !== b.isDirector) return a.isDirector ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  res.writeHead(200, JSON_HEADERS);
  return res.end(JSON.stringify({ ok: true, places: redact ? places.map(() => ({})) : places }));
}

/** POST — 추가/수정 + geocode + director 유일성 트랜잭션. */
async function handlePost(db, req, res, JSON_HEADERS, email) {
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }

  const name = String(body.name || '').trim();
  const address = String(body.address || '').trim();
  const isDirector = body.isDirector === true;

  if (!name || name.length > 100) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'name 필수 (100자 이하)' }));
  }
  if (!address || address.length > 200) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'address 필수 (200자 이하)' }));
  }
  const { aliases, error } = parseAliases(body.aliases, name);
  if (error) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error }));
  }

  // ── geocode — 좌표 못 뽑으면 저장 거부 (엉터리 주소 방지) ──────
  const geo = await geocodeAddress(address);
  if (!geo.ok) {
    // NCP_NOT_CONFIGURED(500) 은 서버 설정 문제, 그 외(빈값/좌표화실패) 는 400.
    const status = geo.error === 'NCP_NOT_CONFIGURED' ? 500 : 400;
    const errMsg = geo.error === 'NCP_NOT_CONFIGURED'
      ? '지오코딩 미설정 (서버 키)'
      : '주소를 좌표로 변환할 수 없습니다 (주소 확인)';
    res.writeHead(status, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: errMsg, code: geo.error }));
  }

  const { lat, lng } = geo;

  const explicitId = String(body.id || '').trim();
  const places = db.collection(COLLECTION);
  const revision = db.collection('mood_config').doc('places_revision');
  const now = Date.now();
  const result = await db.runTransaction(async (tx) => {
    // 빈 주소록에서도 서로 다른 두 신규 문서가 같은 별명을 선점하지 않도록
    // 새 문서가 추가될 때마다 공통 버전을 바꾼다. 재시도 때 목록도 다시 읽는다.
    const version = await tx.get(revision);
    const { docs } = await tx.get(places);
    const current = docs.find((d) => explicitId ? d.id === explicitId : d.data().name === name);
    const exists = Boolean(current);
    // 한글이 다른 두 이름도 영숫자 부분만 남기면 같은 ID가 될 수 있다.
    const candidate = current?.id || explicitId || makeDocId(name);
    const placeRef = !exists && docs.some((d) => d.id === candidate) ? places.doc() : places.doc(candidate);
    const docId = placeRef.id;
    const savedAliases = aliases || (current ? placeAliases(current.data()) : []);
    const aliasKeys = new Set(savedAliases.map(lookupKey));
    const placeKey = lookupKey(name);
    const renaming = explicitId && current?.data().name !== name;
    const existingDirectorIds = [];
    for (const doc of docs) {
      if (doc.id === docId) continue;
      const other = doc.data();
      if (aliasKeys.has(lookupKey(other.name))) return { error: '별명이 다른 장소의 이름과 겹쳐요.' };
      if (placeAliases(other).map(lookupKey).some((key) => aliasKeys.has(key) || placeKey === key)) {
        return { error: '이름이나 별명이 다른 장소의 별명과 겹쳐요.' };
      }
      if (renaming && placeKey === lookupKey(other.name)) return { error: '다른 장소가 이미 쓰는 이름이에요.' };
      if (isDirector && other.isDirector === true) existingDirectorIds.push(doc.id);
    }

    for (const id of existingDirectorIds) tx.update(places.doc(id), { isDirector: false });

    const docData = {
      name,
      ...(aliases && { aliases }),
      address,
      lat,
      lng,
      isDirector,
      byEmail: email,
      updatedAt: now,
    };
    if (exists) {
      // 수정 — createdAt 은 보존(merge), 나머지 갱신.
      tx.set(placeRef, docData, { merge: true });
    } else {
      tx.set(revision, { count: (version.data()?.count || 0) + 1 });
      docData.createdAt = now;
      tx.set(placeRef, docData);
    }
    return { exists, docId, existingDirectorIds, savedAliases };
  });
  if (result.error) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: result.error }));
  }
  const { docId, existingDirectorIds, savedAliases } = result;

  console.log(
    '[mood-places] POST', email, '→', docId, '|', name,
    isDirector ? '(director)' : '', result.exists ? '(수정)' : '(신규)',
    existingDirectorIds.length ? `| 이전 director ${existingDirectorIds.length}건 해제` : ''
  );

  res.writeHead(200, JSON_HEADERS);
  return res.end(JSON.stringify({
    ok: true,
    data: {
      id: docId,
      name,
      aliases: savedAliases,
      address,
      lat,
      lng,
      isDirector,
      updated: result.exists,
      demotedDirectors: existingDirectorIds,
    },
  }));
}

/** DELETE — { id } 또는 { name } 으로 항목 삭제. */
async function handleDelete(db, req, res, JSON_HEADERS, email) {
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }

  const id = String(body.id || '').trim();
  const name = String(body.name || '').trim();

  if (!id && !name) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'id 또는 name 필수' }));
  }

  // id 우선. id 없고 name 만 있으면 name 으로 조회.
  let targetRefs = [];
  if (id) {
    targetRefs = [db.collection(COLLECTION).doc(id)];
  } else {
    const snap = await db.collection(COLLECTION).where('name', '==', name).get();
    if (snap.empty) {
      res.writeHead(404, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'PLACE_NOT_FOUND' }));
    }
    // 동명(同名) 문서가 2개 이상이면 이름 삭제는 모호 → 거부(id 로 특정 삭제 유도).
    // name 은 고유키가 아니라(슬러그 충돌 시 place-xxxx 별도 저장) 이름 삭제가 이사님 문서까지
    // 함께 지울 위험 → 다건이면 후보만 돌려주고 삭제 안 함.
    if (snap.size > 1) {
      res.writeHead(409, JSON_HEADERS);
      return res.end(JSON.stringify({
        ok: false, error: 'AMBIGUOUS_NAME',
        candidates: snap.docs.map((d) => ({ id: d.id, name: d.data().name, address: d.data().address })),
      }));
    }
    targetRefs = snap.docs.map((d) => d.ref);
  }

  // id 지정인데 문서가 없으면 404.
  if (id) {
    const snap = await targetRefs[0].get();
    if (!snap.exists) {
      res.writeHead(404, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'PLACE_NOT_FOUND' }));
    }
  }

  const deletedIds = [];
  for (const ref of targetRefs) {
    await ref.delete();
    deletedIds.push(ref.id);
  }

  console.log('[mood-places] DELETE', email, '→', deletedIds.join(', '));

  res.writeHead(200, JSON_HEADERS);
  return res.end(JSON.stringify({ ok: true, data: { deletedIds } }));
}
