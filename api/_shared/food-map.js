/**
 * 맛집·카페 지도 이용권 (2026-12-23).
 *
 * 파는 방식: 새 상품을 만들지 않는다. AI 플래너($9.90) 결제가 이미 남기는 주문 장부
 *   users/{uid}/aiPlannerPurchases/{orderID} 를 읽어, 살아 있는 구매가 있으면 60일 동안 전체 목록을 연다.
 *   결제·환불 코드는 고치지 않았다. 환불되면 장부의 status 가 바뀌어 지도도 닫힌다.
 *
 * 🔴 이 저장소는 공개다. 여기에는 누구나 볼 수 있는 맛보기만 있고(food-map-samples.js),
 *   유료 목록은 Firestore food_map_places 에만 둔다(보안 규칙 기본 거부 = 서버만 읽음).
 *   브라우저에는 이름은 물론 동네도 보내지 않고 남은 수만 보낸다.
 */

export const FOOD_MAP_COLLECTION = 'food_map_places';
export const FOOD_MAP_PASS_DAYS = 60;
/** 이 수를 채우기 전에는 지도를 산다는 말을 어디에도 쓰지 않는다 (운영자 2026-12-23: 40곳을 넘은 뒤 판매). */
export const FOOD_MAP_MIN_PLACES_ON_SALE = 40;
/** 확인한 지 이보다 오래된 집은 손님에게 보이지 않는다. */
export const FOOD_MAP_STALE_DAYS = 45;

export const FOOD_MAP_KINDS = ['restaurant', 'bakery'];
const LANGS = ['ko', 'en', 'ja', 'zh'];
const DAY_MS = 86_400_000;
const TIME = /^([01]\d|2[0-4]):[0-5]\d$/;

const text = (v) => typeof v === 'string' && v.trim().length > 0;
const allLangs = (v) => !!v && typeof v === 'object' && LANGS.every((l) => text(v[l]));
const pick = (v) => Object.fromEntries(LANGS.map((l) => [l, v[l].trim()]));

function toMillis(v) {
  if (!v) return NaN;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  return typeof v === 'number' ? v : NaN;
}

/** 'YYYY-MM-DD'(한국 날짜) → 그날 0시(KST). 달력에 없는 날은 NaN. */
export function checkedAtMs(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return NaN;
  const ms = Date.parse(`${day}T00:00:00+09:00`);
  if (!Number.isFinite(ms)) return NaN;
  return new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10) === day ? ms : NaN;
}

/** 한 집의 잘못된 칸 이름. 빈 배열이면 써도 된다. */
export function foodPlaceProblems(raw) {
  const p = raw || {};
  const bad = [];
  if (!/^[a-z0-9-]{3,60}$/.test(String(p.id || ''))) bad.push('id');
  if (!FOOD_MAP_KINDS.includes(p.kind)) bad.push('kind');
  for (const key of ['name', 'area', 'why', 'when']) if (!allLangs(p[key])) bad.push(key);
  if (!p.station || !allLangs(p.station.name)) bad.push('station');
  if (!text(p.mapQuery)) bad.push('mapQuery');
  if (!text(p.sayKo)) bad.push('sayKo');
  if (!Array.isArray(p.order) || !p.order.length
    || !p.order.every((o) => o && allLangs(o.name) && Number.isInteger(o.krw) && o.krw > 0)) bad.push('order');
  if (!Array.isArray(p.hours) || !p.hours.length
    || !p.hours.every((h) => h && [h.from, h.to].every((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      && TIME.test(h.open) && TIME.test(h.close))) bad.push('hours');
  if (!Number.isFinite(checkedAtMs(p.checkedAt))) bad.push('checkedAt');
  return bad;
}

/** 손님에게 보내는 칸만. 내부 메모·근거 주소·점수가 섞여 들어와도 여기서 떨어진다. */
export function toGuestPlace(p) {
  return {
    id: p.id,
    kind: p.kind,
    name: pick(p.name),
    area: pick(p.area),
    why: pick(p.why),
    when: pick(p.when),
    station: {
      name: pick(p.station.name),
      exit: text(p.station.exit) ? p.station.exit : null,
      walkMin: Number.isInteger(p.station.walkMin) ? p.station.walkMin : null,
    },
    order: p.order.map((o) => ({ name: pick(o.name), krw: o.krw })),
    sayKo: p.sayKo.trim(),
    hours: p.hours.map((h) => ({ from: h.from, to: h.to, open: h.open, close: h.close })),
    mainFoods: Array.isArray(p.mainFoods) ? p.mainFoods.filter(text) : [],
    solo: p.solo === true,
    takeoutOnly: p.takeoutOnly === true,
    mapQuery: p.mapQuery.trim(),
    checkedAt: p.checkedAt,
  };
}

/**
 * 맛보기 + 유료 목록을 합쳐 지금 보여도 되는 집만 남긴다.
 * 맛보기와 id 가 같은 DB 문서는 그 맛보기를 내리는 데만 쓴다(live:false — 문을 닫으면 배포 없이 내린다).
 * 🔴 그 문서의 글은 절대 쓰지 않는다. 유료 집을 넣다가 id 가 겹치면 누구에게나 보이는 집이 되기 때문이다.
 */
export function visiblePlaces({ samples, docs, nowMs, keepStale = false }) {
  const byId = new Map(samples.map((p) => [p.id, { ...p, live: true, sample: true }]));
  for (const d of docs) {
    if (!d || !d.id) continue;
    if (!byId.get(d.id)?.sample) byId.set(d.id, { ...d, sample: false });
    else if (d.live === false) byId.delete(d.id);
  }
  return [...byId.values()].filter((p) => {
    if (p.live !== true || foodPlaceProblems(p).length) return false;
    const age = nowMs - checkedAtMs(p.checkedAt);
    return age >= 0 && (keepStale || age < FOOD_MAP_STALE_DAYS * DAY_MS);
  });
}

/** 구매 한 건의 지도 이용권이 끝나는 시각. 환불됐거나 시작 시각이 없으면 0. */
function purchasePassEnd(d) {
  const start = toMillis(d?.activatedAt);
  return d?.status === 'active' && Number.isFinite(start) ? start + FOOD_MAP_PASS_DAYS * DAY_MS : 0;
}

/** 이 주문 한 건이 연 이용권만 본다(전에 산 다른 이용권은 세지 않는다). 없거나 끝났으면 0. */
export async function foodMapOrderPassUntil(db, uid, orderId, nowMs) {
  if (!db || !uid || !orderId) return 0;
  const doc = await db.collection('users').doc(String(uid)).collection('aiPlannerPurchases').doc(String(orderId)).get();
  const until = doc.exists ? purchasePassEnd(doc.data()) : 0;
  return until > nowMs ? until : 0;
}

/** 살아 있는 AI 플래너 구매 가운데 가장 늦게 끝나는 날. 없으면 0. */
export async function foodMapPassUntil(db, uid, nowMs) {
  if (!db || !uid) return 0;
  const snap = await db.collection('users').doc(String(uid)).collection('aiPlannerPurchases').get();
  const until = Math.max(0, ...snap.docs.map((doc) => purchasePassEnd(doc.data())));
  return until > nowMs ? until : 0;
}

/** 화면에 줄 답. 이용권이 없으면 유료 집은 수만 나간다. */
export function buildFoodMapView({ places, passUntil, nowMs }) {
  const open = passUntil > 0;
  const shown = open ? places : places.filter((p) => p.sample);
  const hidden = places.filter((p) => !shown.includes(p));
  return {
    places: shown.map(toGuestPlace),
    locked: Object.fromEntries(FOOD_MAP_KINDS.map((k) => [k, hidden.filter((p) => p.kind === k).length])),
    passUntil: open ? new Date(passUntil).toISOString() : null,
    // 이 답이 맞는 시간. 이용권이 끝나거나, 한국 날짜가 바뀌어 오래된 집이 숨을 때까지다. 손님 기기의 시계는 믿지 않는다.
    goodForMs: Math.min(DAY_MS - ((nowMs + 9 * 3_600_000) % DAY_MS), open ? Math.max(passUntil - nowMs, 0) : DAY_MS),
    onSale: places.length >= FOOD_MAP_MIN_PLACES_ON_SALE,
  };
}
