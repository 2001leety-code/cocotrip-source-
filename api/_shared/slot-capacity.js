// ─────────────────────────────────────────────────────────────────────────────
// slot-capacity.js — TourSlot 별 잔여석 잠금 헬퍼 (Phase 2, 2026-05-20)
//
// 정책:
//   1. createPaypalOrder.js 가 acquireSlotLock 으로 pending 카운터 +pax 증가.
//      capacity 초과 시 throw SLOT_FULL → PayPal order 생성 자체 차단.
//   2. capturePaypalOrder.js 가 confirmSlotLock 으로 pending → confirmed 전환.
//      timeout 으로 pending 잃은 경우 (cron sweep 이 이미 reverted) capacity
//      재검증 → 여유 있으면 confirmed 만 +pax.
//   3. _crons/slot-pending-sweep.js 가 10분 이상 묵힌 pending 을 lock 해제.
//      bookings/{id} 가 status='confirmed' 가 아니면 revert.
//
// 데이터 위치: tour_availability/{tourId}/dates/{date}
//   {
//     tourId, date, status,
//     slot_bookings:  { [slotId]: confirmedCount },  // optional, P106
//     slot_pending:   { [slotId]: { [orderId]: { count, expiresAt: ISO } } },  // 버그#18 후 orderId 별 엔트리
//     slot_confirmed: { [slotId]: { [orderId]: { count, at: ISO, releasedAt: ISO|null } } },  // 2026-08-09 해제 원장
//   }
//
//   4. cancelBooking / admin-booking-action(mark-refunded·dispatch-cancel) 이 환불 성공 후
//      releaseConfirmedSlot 으로 확정석을 되돌린다. 되돌릴 수 있는 양은 slot_confirmed 원장이
//      증명하는 만큼뿐 — 증거 없이 빼면 다른 손님의 확정석을 지운다(오버부킹).
//
// 버그 #18 (2026-06-14) 회계 누수 수정:
//   기존 구조 slot_pending[slotId] = { count, expiresAt, orderId } 는 한 슬롯에
//   여러 주문이 들어오면 count 는 누적되지만 orderId 는 마지막 주문만 보존 →
//   먼저 capture 하는 주문의 orderId 가 불일치 → pending 미차감 → pax 영구 잔류
//   → 후속 예약 SLOT_FULL 오차단(매출손실). 해결: orderId 별 엔트리로 구조화
//   (slot_pending[slotId] = { [orderId]: { count, expiresAt } }) → acquire/
//   confirm/sweep/summarize 가 주문별로 정확히 가감. 하위호환: 읽을 때 옛 단일
//   엔트리(count/expiresAt/orderId 보유)도 정규화하여 처리.
//
// SAFETY-CRITICAL:
//   - 모든 read-modify-write 는 runTransaction 안에서 (race condition 차단).
//   - slot.is_active=false 면 pre-lock 자체 거부.
//   - capacity null/undefined 면 tour.maxPax fallback.
//   - 이 헬퍼는 tourSlotId 가 명시된 흐름에만 호출 — AI 플래너/charter 등
//     슬롯 없는 상품은 기존 흐름 그대로 (호출자가 분기 책임).
// ─────────────────────────────────────────────────────────────────────────────

import { hhmm } from './pickup-time.js';

const WAIT_TTL_MS = 15 * 60 * 1000; // 돈을 내고 자리를 기다린다는 표시 — 5분마다 보는 스윕이 한 번 걸러도 남는다
const CHARGING_MS = 2 * 60 * 1000; // 청구 한 번이 걸릴 수 있는 시간(결제 기록의 CLAIM_LEASE_MS 와 같다)
const PENDING_TTL_MS = 10 * 60 * 1000; // 10분 — PayPal capture 평균 + safety margin

// 하위호환: orderId 없는 옛 단일 엔트리를 식별하는 합성 키. acquire 가 새로
// 쓰는 엔트리는 항상 실제(또는 PRELOCK) orderId 키를 사용하므로 충돌 없음.
const LEGACY_ENTRY_KEY = '__legacy__';

/**
 * pending 항목이 expired 인지 확인. expiresAt 미설정/잘못된 값은 expired 로 간주.
 * @param {{ expiresAt?: string, count?: number } | undefined} entry
 * @param {number} now
 * @returns {boolean}
 */
export function isPendingExpired(entry, now = Date.now()) {
  if (!entry) return true;
  const exp = entry.expiresAt ? Date.parse(entry.expiresAt) : NaN;
  if (!Number.isFinite(exp)) return true;
  return exp <= now;
}

/**
 * slot_pending[slotId] 가 **옛 단일 엔트리의 루트 스칼라**(슬롯 루트에 count/expiresAt
 * 직접 보유)를 가졌는지 판별. 정규화가 이 루트를 엔트리 하나로 읽어들이므로, 루트를
 * 고쳐야 하는 쪽(neutralizeLegacyRoot → acquire/confirm/sweep)도 같은 기준을 써야
 * 한다 — 판별 규칙 SSOT.
 * @param {*} slotPendingForSlot
 * @returns {boolean}
 */
function looksLegacySingleEntry(slotPendingForSlot) {
  return typeof slotPendingForSlot?.count === 'number'
    || typeof slotPendingForSlot?.expiresAt === 'string';
}

/**
 * slot_pending[slotId] 값을 orderId→{count,expiresAt} 맵으로 정규화.
 *
 * 🔴 옛 구조와 신 구조는 **배타적이지 않다** — 한 맵에 섞인 hybrid 가 정상 상태다.
 *   Firestore set(...,{merge:true}) 는 중첩 맵 키를 지울 수 없어(같은 파일
 *   releaseSlotLock 헤더), 옛 단일 엔트리가 있던 슬롯에 신규 orderId 엔트리를 쓰면
 *   루트 스칼라(count/expiresAt/orderId)와 orderId 키가 공존한다.
 *   어느 한쪽만 읽으면 두 방향으로 다 틀린다:
 *     - 옛 루트만 읽으면 신규 pending 이 안 보여 **과소집계 = 오버부킹**
 *     - 신규만 읽으면 옛 루트가 안 지워져 **오차단(매출손실)**
 *   → 값이 객체인 키는 orderId 엔트리로, 루트 스칼라는 엔트리 하나로 **둘 다** 읽는다.
 *
 * 옛 엔트리 키: 루트 orderId 가 있으면 그 이름, 없으면 LEGACY_ENTRY_KEY.
 * 🔴 **같은 키의 nested 엔트리가 이미 있으면 그쪽이 권위** — 둘은 같은 논리 잠금 하나다.
 *   (구버전 acquire 가 옛 루트를 정규화해 nested 로 다시 쓰면서 merge 가 루트를 남긴 결과.
 *   acquire 재시도로 nested count 가 루트보다 커졌을 수 있어 max/sum 이 아니라 **대체**다.
 *   합산하면 한 주문 좌석을 두 번 세어 정원이 조기 소진된다.)
 *   키가 다르면(= 다른 주문) 둘 다 보존한다.
 * 입력 미존재/형태 불명은 빈 맵.
 *
 * @param {*} slotPendingForSlot   slot_pending[slotId] 원본
 * @returns {Record<string, { count: number, expiresAt?: string }>}
 */
export function normalizeSlotPendingEntry(slotPendingForSlot) {
  if (!slotPendingForSlot || typeof slotPendingForSlot !== 'object') return {};
  const out = {};
  // 신 구조: 값이 객체인 키 = orderId 별 엔트리.
  for (const [k, v] of Object.entries(slotPendingForSlot)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = v;
  }
  // 옛 구조: 루트가 count/expiresAt 를 직접 보유(판별은 looksLegacySingleEntry SSOT).
  if (looksLegacySingleEntry(slotPendingForSlot)) {
    const key = typeof slotPendingForSlot.orderId === 'string' && slotPendingForSlot.orderId
      ? slotPendingForSlot.orderId
      : LEGACY_ENTRY_KEY;
    // 같은 키의 nested = 같은 잠금의 최신 사본 → 루트는 버린다(합산 금지).
    if (!out[key]) {
      out[key] = {
        count: Number(slotPendingForSlot.count || 0),
        expiresAt: slotPendingForSlot.expiresAt,
      };
    }
  }
  return out;
}

/**
 * 쓰기 직전 옛 단일 엔트리의 **루트 스칼라(count/expiresAt)를 만료 처리**해 무력화한다.
 *
 * 왜 필요한가 — acquire/confirm/sweep 은 모두 슬롯의 pending 을 orderId 별 엔트리로
 * 다시 써낸다. Firestore merge 는 루트 스칼라를 지울 수 없으므로(releaseSlotLock 헤더)
 * 그대로 두면 **같은 좌석이 루트와 orderId 엔트리 양쪽에서 두 번** 세어진다.
 * 잔여 pending 은 항상 orderId 엔트리 쪽에 실려 나가므로 여기서 잃는 좌석은 없다.
 *
 * 루트가 없던(신 구조) 슬롯은 그대로 둔다 — 불필요한 스칼라를 새로 만들지 않는다.
 *
 * @param {*} rawSlotValue   읽어온 slot_pending[slotId] 원본
 * @param {Record<string, object>} nextEntries  써낼 orderId 엔트리 맵 (제자리 변경)
 * @param {number} nowMs
 * @returns {Record<string, object>} nextEntries
 */
function neutralizeLegacyRoot(rawSlotValue, nextEntries, nowMs) {
  if (!looksLegacySingleEntry(rawSlotValue)) return nextEntries;
  nextEntries.count = 0;
  nextEntries.expiresAt = new Date(nowMs - 1000).toISOString();
  return nextEntries;
}

/**
 * 한 슬롯의 유효(non-expired) pending pax 합산. orderId 별 엔트리 전부 합산하며
 * 옛 단일 엔트리도 normalizeSlotPendingEntry 로 동일 처리.
 * @param {*} slotPendingForSlot   slot_pending[slotId] 원본
 * @param {number} now
 * @returns {number}
 */
function sumActivePending(slotPendingForSlot, now) {
  const entries = normalizeSlotPendingEntry(slotPendingForSlot);
  let total = 0;
  for (const entry of Object.values(entries)) {
    if (isPendingExpired(entry, now)) continue;
    total += Number(entry?.count || 0);
  }
  return total;
}

/**
 * confirmed + 유효(non-expired) pending 합산 — capacity 비교 기준.
 * pending 은 슬롯의 모든 주문별 엔트리 합(버그#18). 옛 단일 엔트리도 동일 처리.
 * @param {object} data       availability doc data
 * @param {string} slotId
 * @param {number} now
 * @returns {{ confirmed: number, pending: number, total: number }}
 */
export function summarizeSlot(data, slotId, now = Date.now()) {
  const confirmed = Number(data?.slot_bookings?.[slotId] || 0);
  const pending = sumActivePending(data?.slot_pending?.[slotId], now);
  return { confirmed, pending, total: confirmed + pending };
}

/**
 * 슬롯 pre-lock — capacity 검증 + slot_pending 증가. Firestore runTransaction
 * 안에서 호출. 실패 시 throw (호출자가 catch → 400).
 *
 * @param {object} args
 * @param {object} args.adminDb     Firestore Admin instance
 * @param {string} args.tourId
 * @param {string} args.date        YYYY-MM-DD
 * @param {string} args.slotId
 * @param {number} args.pax         예약 인원
 * @param {number} args.capacity    슬롯 정원 (tour.slots[].capacity 또는 tour.maxPax)
 * @param {string} args.orderId     PayPal order id (또는 pre-PayPal 식별자)
 * @param {Date}   [args.now]       (테스트용)
 * @param {{prefixes?: string[], keep?: string[], charging?: boolean}} [args.own]  장바구니만(cart-lines.js). 단건은 주지 않는다 = 아래 규칙 없음.
 *   자리 이름이 "누구의 어느 줄"이라, 같은 이름을 다시 잡으면 더하지 않고 새 인원으로 바꾼다.
 *   prefixes = 같은 손님의 자리 이름 앞부분: 이 요청에 없는 줄(keep 밖)의 자리는 돌려놓는다. 지금 청구하는 중인 자리(charging — 2분 동안만 표시)는 남긴다.
 * @returns {Promise<{ ok: true, remaining: number, renewed: boolean }>}  renewed = 이 이름의 자리가 이미 있었다
 * @throws  Error { code: 'SLOT_FULL'|'SLOT_INVALID_PAX' }
 */
export async function acquireSlotLock({ adminDb, tourId, date, slotId, pax, capacity, orderId, now, own = null }) {
  if (!Number.isFinite(pax) || pax <= 0) {
    const e = new Error(`Invalid pax: ${pax}`);
    e.code = 'SLOT_INVALID_PAX';
    throw e;
  }
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : { tourId, date, status: 'available' };

    // status 'fully_booked'/'blackout' 인 일자는 슬롯 무관 차단.
    if (data.status === 'fully_booked' || data.status === 'blackout') {
      const e = new Error(`Date ${date} is ${data.status}`);
      e.code = 'DATE_UNAVAILABLE';
      throw e;
    }

    const summary = summarizeSlot(data, slotId, nowMs);
    const entries = normalizeSlotPendingEntry(data.slot_pending?.[slotId]);
    const key = orderId || LEGACY_ENTRY_KEY;
    const active = (eid) => !!entries[eid] && !isPendingExpired(entries[eid], nowMs) && Number(entries[eid].count) > 0;
    const given = own ? Object.keys(entries).filter((eid) => eid !== key && active(eid) && !(Number(entries[eid].chargingUntilMs) > nowMs)
      && !(own.keep || []).includes(eid) && (own.prefixes || []).some((prefix) => eid.startsWith(prefix))) : [];
    if (own) summary.pending -= [...given, ...(active(key) ? [key] : [])].reduce((sum, eid) => sum + Number(entries[eid].count), 0);
    if (summary.confirmed + summary.pending + pax > capacity) {
      const e = new Error(
        `Slot full: requested=${pax}, confirmed=${summary.confirmed}, pending=${summary.pending}, capacity=${capacity}`,
      );
      e.code = 'SLOT_FULL';
      throw e;
    }

    const slotPending = { ...(data.slot_pending || {}) };
    // 버그#18: 슬롯의 pending 을 orderId 별 엔트리 맵으로 정규화(옛 단일 엔트리도
    // 처리). 만료된 엔트리는 신규 acquire 기회에 정리(드리프트 방지). 그 후 이
    // 주문의 orderId 키에만 +pax — 다른 주문 pending 을 덮어쓰지 않음.
    const nextEntries = {};
    for (const [eid, entry] of Object.entries(entries)) {
      if (!isPendingExpired(entry, nowMs)) nextEntries[eid] = entry;
    }
    const baseCount = !own && nextEntries[key] && !isPendingExpired(nextEntries[key], nowMs)
      ? Number(nextEntries[key].count || 0)
      : 0;
    nextEntries[key] = {
      count: baseCount + pax,
      expiresAt: new Date(nowMs + PENDING_TTL_MS).toISOString(),
      ...(own ? { chargingUntilMs: own.charging ? nowMs + CHARGING_MS : Number(entries[key]?.chargingUntilMs) || 0 } : {}),
    };
    for (const eid of given) nextEntries[eid] = { count: 0, expiresAt: new Date(nowMs - 1000).toISOString() };
    slotPending[slotId] = neutralizeLegacyRoot(slotPending[slotId], nextEntries, nowMs);

    tx.set(ref, {
      tourId,
      date,
      status: data.status || 'available',
      slot_pending: slotPending,
      updatedAt: new Date(nowMs).toISOString(),
    }, { merge: true });

    return { ok: true, remaining: capacity - (summary.confirmed + summary.pending + pax), renewed: active(key) };
  });
}

/**
 * 슬롯 capture confirm — pending → confirmed 전환. capture endpoint 가 PayPal
 * order capture 성공 후 호출. pending 만료된 경우 (cron sweep 이 reverted) 도
 * capacity 재검증 후 confirmed 만 +pax (lock 없이도 동작; 일관성 우선).
 *
 * 🔁 lineKey (2026-12-25) — 주면 같은 주문의 같은 줄은 몇 번 불러도 한 번만 센다. 결제가 중간에 끊겨 이어서 할 때,
 *   지난번에 확정됐는지 이 문서의 원장이 스스로 답한다(확정과 같은 트랜잭션에 적힌다). 취소로 푼 자리도 다시 잡지 않는다.
 *   bookingId 를 주면 그 예약이 이미 취소·환불로 끝났을 때 자리를 잡지 않는다(취소는 자리 확정 전이라 풀 것이 없었다).
 *   줄 표시가 없는 옛 원장에 이미 좌석이 있으면 어느 줄의 것인지 알 수 없어 SLOT_AMBIGUOUS 로 멈춘다.
 *
 * @param {object} args  same shape as acquireSlotLock + paxConfirmed
 * 🔑 lockKey (2026-12-25) — 주문을 만들 때 자리를 잡아 둔 이름(PRELOCK-…). 주면 그 자리만 확정으로 바꾸고
 *   남이 잡아 둔 자리는 건드리지 않는다(10분이 지나 내 것이 풀렸어도). 정원을 넘기는 두 번째 확정은 SLOT_FULL_AT_CAPTURE 로 알린다. 이전엔 누구의 것이든 오래된 것부터
 *   써 버려서, 늦게 끝난 결제가 지금 결제 중인 손님의 자리를 가져갔다. late = 이름을 모르는 옛 주문을 늦게 끝낼 때도 같은 규칙.
 *
 *   내가 잡아 둔 자리가 풀렸는데 남은 자리를 다른 손님이 지금 결제하려고 잡고 있으면 SLOT_HELD_BY_OTHER — 가져가지도, 넘치게 팔지도 않는다.
 *   그 손님이 내거나 10분이 지나 풀리면 답이 난다(부르는 쪽이 나중에 다시 부른다). 기다리는 동안 그 자리를 새 손님이 잡지 못하게
 *   기다린다는 표시(WAIT…, 부를 때마다 15분)를 남긴다. 여럿이 기다리면 먼저 기다린 쪽이 먼저다.
 *
 * @returns {Promise<{ ok: true, confirmed: number }>}
 * @throws  Error { code: 'SLOT_FULL_AT_CAPTURE' } (드물지만 lock 만료 + 다른 confirmed 가 채워졌을 때)
 */
export async function confirmSlotLock({ adminDb, tourId, date, slotId, pax, capacity, orderId, now, lineKey = '', bookingId = '', lockKey = '', late = false }) {
  if (!Number.isFinite(pax) || pax <= 0) {
    const e = new Error(`Invalid pax: ${pax}`);
    e.code = 'SLOT_INVALID_PAX';
    throw e;
  }
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);

  const result = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : { tourId, date, status: 'available' };
    const bookingSnap = bookingId ? await tx.get(adminDb.collection('bookings').doc(bookingId)) : null;

    const confirmed = Number(data.slot_bookings?.[slotId] || 0);

    // 버그#18: slot_pending 을 orderId 별 엔트리로 정규화(옛 단일 엔트리도 처리).
    const rawSlotPending = data.slot_pending?.[slotId];
    const entries = normalizeSlotPendingEntry(rawSlotPending);
    const myKey = orderId || LEGACY_ENTRY_KEY;
    const bookingStatus = String((bookingSnap && bookingSnap.exists && (bookingSnap.data() || {}).status) || '').toUpperCase();
    if (['CANCELED', 'CANCELLED', 'REFUNDED', 'REFUND_PENDING', 'REFUND_FAILED'].includes(bookingStatus)) return { ok: true, confirmed, stopped: true };
    const done = lineKey ? data.slot_confirmed?.[slotId]?.[myKey] : null;
    if (done && done.lines && done.lines[lineKey]) return { ok: true, confirmed, already: true };
    if (done && !done.lines && Number(done.count) > 0) {
      const e = new Error('Seats of this order are already confirmed, line unknown');
      e.code = 'SLOT_AMBIGUOUS';
      throw e;
    }
    const heldKey = lockKey && entries[lockKey] ? lockKey : myKey;
    const ownOnly = !!lockKey || late;
    const waitKey = `WAIT-${myKey}-${lineKey || 'single'}`;
    const waitingSinceMs = Number(entries[waitKey]?.waitingSinceMs) || nowMs;
    const isMineOrLater = (key, entry) => key === heldKey || key === waitKey || (entry.waiting === true
      && (Number(entry.waitingSinceMs) > waitingSinceMs || (Number(entry.waitingSinceMs) === waitingSinceMs && key > waitKey)));
    const myEntry = entries[heldKey];
    // 우리 lock = 같은 orderId 키의 유효 pending. 이 경로면 우리 pax 가 이미
    // pending 에 포함돼 있어 capacity check 무조건 통과 — confirmed += pax 하고
    // 우리 엔트리만 -pax(주문별 격리 → 다른 주문 pending 잔류 누수 방지).
    const ourPending = !!myEntry && !isPendingExpired(myEntry, nowMs);

    // 확정된 자리만으로 판정한다. 잡아 두기만 한 자리(pending)는 세지 않는다 — 돈을 낸 손님이 먼저고, 안 낼 수도 있는 손님 때문에
    //   낸 손님의 자리를 못 세면 나중에 넘친다. 자기 자리를 잡아 둔 손님도 본다: 늦게 끝난 다른 결제가 그 사이 먼저 확정됐을 수 있다.
    if (!ourPending || ownOnly) {
      if (confirmed + pax > capacity) {
        // 기다린다는 표시가 있으면 지운다 — 못 받게 된 손님의 표시가 다른 손님을 막지 않게.
        if (entries[waitKey]) tx.set(ref, { slot_pending: { [slotId]: { [waitKey]: { count: 0, expiresAt: new Date(nowMs - 1000).toISOString() } } } }, { merge: true });
        return { refused: 'SLOT_FULL_AT_CAPTURE', message: `Slot full at capture: confirmed=${confirmed}, pax=${pax}, capacity=${capacity}` };
      }
      const heldByOthers = ownOnly && !ourPending
        ? Object.entries(entries).reduce((sum, [key, entry]) => (isMineOrLater(key, entry) || isPendingExpired(entry, nowMs) ? sum : sum + Number(entry.count || 0)), 0) : 0;
      if (heldByOthers > 0 && confirmed + pax + heldByOthers > capacity) {
        tx.set(ref, {
          slot_pending: { [slotId]: { [waitKey]: { count: pax, waiting: true, waitingSinceMs, expiresAt: new Date(nowMs + WAIT_TTL_MS).toISOString() } } },
          updatedAt: new Date(nowMs).toISOString(),
        }, { merge: true });
        return { refused: 'SLOT_HELD_BY_OTHER', message: `Seats held by another paying guest: confirmed=${confirmed}, held=${heldByOthers}, pax=${pax}, capacity=${capacity}` };
      }
    }

    const newConfirmed = confirmed + pax;
    const slotBookings = { ...(data.slot_bookings || {}) };
    slotBookings[slotId] = newConfirmed;

    // 🔴 확정 좌석 해제 원장 (2026-08-09) — "이 주문이 이 슬롯에서 확정한 좌석이 몇 개인가".
    //   releaseConfirmedSlot 이 되돌릴 수 있는 **유일한 증거**다. 이게 없으면 취소·환불 때
    //   "pax 만큼 빼기" 밖에 할 수 없는데, confirm 이 건너뛰어진 주문(F2 SLOT_SNAPSHOT_MISSING /
    //   SLOT_FULL_AT_CAPTURE)에서 그렇게 빼면 **다른 손님의 확정석**을 깎아 오버부킹이 된다.
    //   누적(+=)인 이유: cart 는 한 orderID 의 여러 라인이 같은 슬롯을 확정할 수 있다
    //   (captureCartOrder 가 라인마다 같은 orderId 로 confirm) → 대체하면 좌석 회계가 유실된다.
    const slotConfirmed = { ...(data.slot_confirmed || {}) };
    const confirmLedger = { ...(slotConfirmed[slotId] || {}) };
    const priorLedger = Number(confirmLedger[myKey]?.count || 0);
    confirmLedger[myKey] = {
      count: priorLedger + pax,
      at: new Date(nowMs).toISOString(),
      // 재확정(해제 후 같은 orderId 로 다시 확정)에서 옛 해제표시가 남지 않게 명시 초기화.
      // Firestore merge 는 중첩 키를 지우지 못하므로 null 로 덮는다.
      releasedAt: null,
      ...(lineKey ? { lines: { ...(done && done.lines), [lineKey]: pax } } : {}),
    };
    slotConfirmed[slotId] = confirmLedger;

    // pending 차감(버그#18 회계 누수 핵심):
    //   - ourPending: 우리 orderId 엔트리에서만 -pax.
    //   - 키 불일치(PRELOCK 정상 흐름 등): 만료 엔트리는 정리하고, 활성 pending
    //     에서 pax 만큼 소비(만료 임박 순) → PRELOCK pending 이 confirmed 로
    //     전환되며 영구 잔류하지 않게 함.
    const nextEntries = {};
    for (const [eid, entry] of Object.entries(entries)) {
      if (eid !== waitKey && !isPendingExpired(entry, nowMs)) nextEntries[eid] = { ...entry };
    }
    if (ourPending) {
      const remaining = Math.max(0, Number(nextEntries[heldKey].count || 0) - pax);
      if (remaining > 0) nextEntries[heldKey].count = remaining;
      else delete nextEntries[heldKey];
    } else if (!ownOnly) {
      // 활성 pending 을 만료 임박 순(가장 오래된 lock 먼저)으로 pax 소비.
      let toConsume = pax;
      const ordered = Object.entries(nextEntries).filter(([, entry]) => entry.waiting !== true).sort(
        (a, b) => Date.parse(a[1].expiresAt || '') - Date.parse(b[1].expiresAt || ''),
      );
      for (const [eid, entry] of ordered) {
        if (toConsume <= 0) break;
        const take = Math.min(toConsume, Number(entry.count || 0));
        const left = Number(entry.count || 0) - take;
        toConsume -= take;
        if (left > 0) nextEntries[eid].count = left;
        else delete nextEntries[eid];
      }
    }

    // 🔴 소비한 엔트리는 **지우는 게 아니라 만료 표시로 덮어야** 실제로 사라진다.
    //   Firestore `set(..., {merge:true})` 는 중첩 맵을 깊게 병합하므로 JS 객체에서 키를 빼도
    //   문서에서는 그대로 남는다(releaseSlotLock 헤더가 문서화한 같은 성질). 그냥 지우면
    //   confirm 한 pax 가 pending 에 남아 TTL 10분 동안 같은 좌석을 두 번 세고, 남은 정원이
    //   있는데도 다음 손님이 SLOT_FULL 로 오차단된다(버그#18 과 같은 계열의 매출손실).
    //   count 0 + 과거 expiresAt = summarizeSlot 이 즉시 0 으로 센다. 실제 키 제거는 불필요.
    const tombstoneExpiresAt = new Date(nowMs - 1000).toISOString();
    for (const eid of Object.keys(entries)) {
      if (!nextEntries[eid]) nextEntries[eid] = { count: 0, expiresAt: tombstoneExpiresAt };
    }
    // 옛 단일 엔트리는 orderId 키가 아니라 **루트 스칼라**로 앉아 있다 — 위 tombstone 은
    //   중첩 키만 덮으므로 루트는 살아남아 오차단이 계속된다. 루트도 같이 만료 처리.
    const slotPending = { ...(data.slot_pending || {}) };
    slotPending[slotId] = neutralizeLegacyRoot(rawSlotPending, nextEntries, nowMs);

    tx.set(ref, {
      tourId,
      date,
      status: data.status || 'available',
      slot_bookings: slotBookings,
      slot_pending: slotPending,
      slot_confirmed: slotConfirmed,
      updatedAt: new Date(nowMs).toISOString(),
    }, { merge: true });

    return { ok: true, confirmed: newConfirmed };
  });
  if (result.refused) {
    const e = new Error(result.message);
    e.code = result.refused;
    throw e;
  }
  return result;
}

/**
 * 잠금 인자 추출 — 라인/주문 booking 객체에서 tourId·tourSlotId·bookingDate·slotCapacity·
 * passengers 를 **전부 갖췄을 때만** 돌려준다. 하나라도 없으면 null = 잠금 스킵
 * (슬롯 없는 상품 = AI 플래너·차터 보호. 위 SAFETY-CRITICAL "호출자가 분기 책임" 규칙).
 *
 * 반쪽 잠금을 만들지 않는 이유는 프론트 `src/lib/tourSlotBooking.ts` 헤더와 같다 —
 * 정원 강제가 안 걸린 상태를 만들면서 아무 신호도 안 남긴다.
 *
 * Firestore 스냅샷을 왕복한 값이 문자열로 돌아올 수 있어 Number() 로 받되,
 * 0·음수·NaN 은 값이 아니다(capacity 0 = 전원 차단, pax 0 = 잠금 무의미).
 *
 * @param {object|null|undefined} booking
 * @returns {{tourId:string, date:string, slotId:string, capacity:number, pax:number}|null}
 */
export function readSlotFields(booking) {
  if (!booking || typeof booking !== 'object') return null;
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const pos = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const tourId = str(booking.tourId);
  const slotId = str(booking.tourSlotId);
  const date = str(booking.bookingDate);
  const capacity = pos(booking.slotCapacity);
  const pax = pos(booking.passengers);
  if (!tourId || !slotId || !date || !capacity || !pax) return null;
  const lockKey = str(booking.slotLockKey);
  return { tourId, date, slotId, capacity, pax, ...(lockKey ? { lockKey } : {}) };
}

/**
 * 서버 슬롯 정원 재확인 (2026-08-08) — body/카트 스냅샷의 `slotCapacity` 는 클라이언트
 * 출처라 신뢰하지 않는다(부풀린 정원 = SLOT_FULL 무력화 = 오버부킹). 원본 =
 * `tours/{tourId}` 문서의 `slots[]` 배열(어드민 상품 등록이 쓰는 곳 — tours.ts 의
 * "서브컬렉션 저장 가능" 주석은 구현된 곳이 없다). capacity 미설정/0/음수 슬롯은
 * tour.maxPax 폴백 — 이 파일 헤더와 validateSlotNumeric 이 문서화한 기존 규칙 그대로.
 *
 * 반환 계약:
 *   - { ok:true, capacity, priceModifierKrw }  — 검증된 정원·슬롯 금액 조정(없으면 0).
 *   - { ok:false, code }     — 결정적 검증 실패(위조 tourId/slotId·꺼진 슬롯·정원 미설정).
 *     정직한 클라이언트는 같은 tours 문서에서 4필드를 만들었으므로 이 상태를 만들지
 *     않는다 → 호출자는 fail-closed(주문 불성립).
 *   - throw                  — Firestore 읽기 장애. 후퇴(기존 body 신뢰모델) 여부는
 *     호출자가 결정한다 — 여기서 삼키면 장애가 전량 거부로 둔갑한다.
 *
 * 문자열 숫자 허용은 readSlotFields 와 같은 이유(Firestore 왕복 형 변화).
 *
 * @param {{ adminDb: object, tourId: string, slotId: string }} args
 * @returns {Promise<{ok:true, capacity:number, priceModifierKrw:number}|{ok:false, code:string}>}
 */
export async function fetchServerSlotCapacity({ adminDb, tourId, slotId }) {
  const snap = await adminDb.doc(`tours/${tourId}`).get();
  return resolveSlotCapacityFromTour(snap.exists ? (snap.data() || {}) : null, slotId);
}

/**
 * fetchServerSlotCapacity 의 검증 본문(순수 함수, 2026-10-23 ②b 추출) — 트랜잭션 안에서 이미 읽은
 * `tours/{tourId}` 데이터로 같은 판정을 한다(transferConfirmedSlot). 반환 계약은 위와 같다.
 * @param {object|null} tourData  tours 문서 데이터(없으면 null)
 * @param {string} slotId
 * @returns {{ok:true, capacity:number, priceModifierKrw:number}|{ok:false, code:string}}
 */
export function resolveSlotCapacityFromTour(tourData, slotId) {
  if (!tourData) return { ok: false, code: 'SLOT_TOUR_NOT_FOUND' };
  const tour = tourData;
  const slots = Array.isArray(tour.slots) ? tour.slots : [];
  const slot = slots.find((s) => s && typeof s === 'object' && s.id === slotId);
  if (!slot) return { ok: false, code: 'SLOT_NOT_IN_TOUR' };
  if (slot.is_active === false) return { ok: false, code: 'SLOT_INACTIVE' };
  const pos = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const capacity = pos(slot.capacity) || pos(tour.maxPax);
  if (!capacity) return { ok: false, code: 'SLOT_CAPACITY_UNSET' };
  const rawModifier = slot.price_modifier_krw;
  const priceModifierKrw = rawModifier === undefined || rawModifier === null ? 0 : rawModifier;
  if (!Number.isSafeInteger(priceModifierKrw)) {
    return { ok: false, code: 'SLOT_PRICE_MODIFIER_INVALID' };
  }
  const startTime = hhmm(slot.start_time); // 환불 24시간의 기준(주문 스냅샷 slotBooking.startTime) — 꼴이 틀리면 칸을 넣지 않는다
  return { ok: true, capacity, priceModifierKrw, ...(startTime ? { startTime } : {}) };
}

/**
 * 잠금 해제 — 아직 결제로 이어지지 않는 게 확정된 pre-lock 을 되돌린다.
 * 장바구니처럼 **여러 라인을 순차로 잡는 흐름**에서 뒷 라인이 SLOT_FULL 이면 앞 라인의
 * pending 이 남아 다른 손님을 10분간 오차단한다(버그#18 과 같은 계열의 매출손실).
 *
 * 구현 메모 — 엔트리를 지우는 대신 **만료 처리(count 0 + 과거 expiresAt)** 한다.
 *   Firestore `set(..., {merge:true})` 는 중첩 맵을 깊게 병합하므로 JS 객체에서 키를
 *   빼도 문서에서는 안 지워진다. 반면 만료 표시는 병합으로 확실히 덮이고,
 *   summarizeSlot 이 곧바로 0 으로 센다. cron(sweepExpiredPending)도 같은 이유로 같은
 *   tombstone 을 쓴다 — **키를 실제로 지우는 경로는 없다**(지운 척하면 cron 이 영원히
 *   재기록한다). 남은 tombstone 은 집계 0 이라 정원에 영향이 없다.
 *   읽기가 필요 없는 상수 쓰기라 트랜잭션도 필요 없다(다른 주문 엔트리는 건드리지 않음).
 * 🔴 slot_bookings(확정석)은 절대 만지지 않는다 — 이 함수는 pending 전용이다.
 *   확정석 되돌리기는 취소·환불이 **실제로 성공**한 뒤에만 허용되며 별도 함수다
 *   → releaseConfirmedSlot (확정 원장 slot_confirmed 가 증명하는 만큼만).
 *
 * @param {object} args {adminDb, tourId, date, slotId, orderId, now?}
 * @returns {Promise<{ok:true}>}
 */
export async function releaseSlotLock({ adminDb, tourId, date, slotId, orderId, now }) {
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const key = orderId || LEGACY_ENTRY_KEY;
  await adminDb.doc(`tour_availability/${tourId}/dates/${date}`).set({
    slot_pending: {
      [slotId]: {
        [key]: { count: 0, expiresAt: new Date(nowMs - 1000).toISOString() },
      },
    },
    updatedAt: new Date(nowMs).toISOString(),
  }, { merge: true });
  return { ok: true };
}

/**
 * 확정 좌석(slot_bookings) 해제 — 취소·환불이 **실제로 성공한 뒤에만** 호출한다 (2026-08-09).
 *
 * 왜 필요했나: 이 파일에는 pending 을 푸는 releaseSlotLock 만 있었고 confirmed 를 되돌리는
 *   경로가 아예 없었다. 그래서 cancelBooking·admin mark-refunded·dispatch-cancel 이 환불에
 *   성공해도 slot_bookings[slotId] 가 그대로 남아 그 좌석이 영구히 팔리지 않았다(매출손실).
 *
 * 🔴 왜 "pax 만큼 빼기" 가 아닌가 — **확정 원장(slot_confirmed)이 증명하는 만큼만** 뺀다.
 *   capture 는 좌석 confirm 을 건너뛸 수 있다(F2 SLOT_SNAPSHOT_MISSING / SLOT_FULL_AT_CAPTURE →
 *   운영자 알림만 남기고 confirm 포기). 그런 주문에서 pax 를 빼면 confirmed 에 들어 있는 것은
 *   **다른 손님의 좌석**이라 그 좌석을 지워 오버부킹이 된다. 증거가 없으면 아무것도 하지 않고
 *   호출자에게 이유를 돌려준다 — 호출자는 좌석·돈을 임의로 바꾸지 말고 운영자에게 알린다.
 *
 * 멱등성: 원장 엔트리를 지우지 않고 **count 0 + releasedAt 으로 덮는다**(같은 파일 tombstone
 *   규칙 — Firestore merge 는 중첩 키를 지우지 못한다). 두 번째 호출은 count 0 을 보고
 *   ALREADY_RELEASED 로 **아무것도 쓰지 않는다** → 재시도·중복 웹훅·중복 취소에도 1회 차감.
 *
 * pending 은 건드리지 않는다 — 확정된 주문의 pending 은 confirmSlotLock 이 이미 소비했고,
 *   같은 슬롯의 살아있는 다른 주문 pending 을 여기서 죽이면 결제 중인 손님 자리를 뺏는다.
 *
 * @param {object} args {adminDb, tourId, date, slotId, orderId, now?}
 * @returns {Promise<{ok:true, released:boolean, reason?:string, pax?:number, confirmed?:number}>}
 */
export async function releaseConfirmedSlot({ adminDb, tourId, date, slotId, orderId, now }) {
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);
  const key = orderId || LEGACY_ENTRY_KEY;

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: true, released: false, reason: 'NO_CONFIRMED_RECORD' };
    const data = snap.data() || {};

    const entry = data.slot_confirmed?.[slotId]?.[key];
    if (!entry) return { ok: true, released: false, reason: 'NO_CONFIRMED_RECORD' };
    const count = Number(entry.count || 0);
    if (!(count > 0)) return { ok: true, released: false, reason: 'ALREADY_RELEASED' };

    const confirmed = Number(data.slot_bookings?.[slotId] || 0);
    // clamp — 원장과 카운터가 어긋나도(수동 보정·레거시 재구축) 음수 좌석은 만들지 않는다.
    const nextConfirmed = Math.max(0, confirmed - count);

    tx.set(ref, {
      // 슬롯 값은 스칼라라 merge 가 그대로 덮는다. 다른 슬롯은 병합으로 보존.
      slot_bookings: { [slotId]: nextConfirmed },
      slot_confirmed: { [slotId]: { [key]: { count: 0, releasedAt: new Date(nowMs).toISOString() } } },
      updatedAt: new Date(nowMs).toISOString(),
    }, { merge: true });

    return { ok: true, released: true, pax: count, confirmed: nextConfirmed };
  });
}

/**
 * 주문의 서버 슬롯 바인딩 조회 — `paypal_order_snapshots/{orderID}.slotBooking`.
 *
 * 🔴 F2(#1266)와 **같은 SSOT** 다. 어떤 투어/슬롯/날짜/인원을 결제했는지는 create 가 pre-lock
 *   성공 시 남긴 이 스냅샷만이 근거다. 취소 요청 body 나 bookings 문서의 필드를 쓰면 안 된다
 *   (bookings 문서에는 슬롯 4필드가 저장되지도 않는다 — capturePaypalOrder 의 bookingDocPayload).
 * 5필드를 전부 갖춘 바인딩만 통과(readSlotFields) — 반쪽이면 null = 호출자가 보류.
 *
 * @param {{adminDb: object, orderId: string}} args
 * @returns {Promise<{tourId:string, date:string, slotId:string, capacity:number, pax:number}|null>}
 */
export async function fetchOrderSlotBinding({ adminDb, orderId }) {
  if (!orderId) return null;
  const snap = await adminDb.collection('paypal_order_snapshots').doc(orderId).get();
  if (!snap.exists) return null;
  return readSlotFields((snap.data() || {}).slotBooking);
}

/**
 * 날짜 변경(②b)용 바인딩 상태 분류 — fetchOrderSlotBinding 은 "없음" 과 "반쪽" 을 둘 다 null 로 돌려
 * 구분할 수 없다. 차터는 create/capture 가 `slotBooking: null` 을 **저장**하므로(슬롯 없는 상품) 그건
 * none, 그 밖의 값인데 5필드가 안 갖춰진 것은 partial(= 좌석 근거가 깨진 투어 → 변경 거부).
 * @param {{adminDb: object, orderId: string}} args
 * @returns {Promise<{kind:'none'}|{kind:'partial'}|{kind:'ok', binding:{tourId:string, date:string, slotId:string, capacity:number, pax:number}}>}
 */
export async function fetchOrderSlotBindingState({ adminDb, orderId }) {
  if (!orderId) return { kind: 'none' };
  const state = orderSlotBindingState(await adminDb.collection('paypal_order_snapshots').doc(orderId).get());
  if (state.kind !== 'ok') return state;
  return withConfirmedSeat(state, orderId, await seatDayRef(adminDb, state).get());
}

/** 좌석 근거(kind 'ok')의 그날 원장 문서. */
export function seatDayRef(adminDb, { binding }) {
  return adminDb.doc(`tour_availability/${binding.tourId}/dates/${binding.date}`);
}

/** 주문에 좌석이 적혀 있어도 그날 원장에 확정돼 있지 않으면 옮길 수 없다(transferConfirmedSlot 과 같은 조건) → partial. */
export function withConfirmedSeat(state, orderId, daySnap) {
  const { slotId, pax } = state.binding;
  const day = daySnap && daySnap.exists ? (daySnap.data() || {}) : {};
  const entry = day.slot_confirmed && day.slot_confirmed[slotId] ? day.slot_confirmed[slotId][orderId] : null;
  const held = Number((entry && entry.count) || 0);
  return held === pax && Number((day.slot_bookings || {})[slotId] || 0) >= pax ? state : { kind: 'partial' };
}

// 좌석 장부가 없는 상품 = 예약 문서의 날짜만 옮기면 되는 것. 나이트투어는 슬롯 없이 팔고 인원을 예약의 tourDate 로 세므로
// 전세차와 같다(최소 인원이 안 모이면 날짜를 바꾸시라고 안내하는 투어라 거절하면 안 된다).
const NO_LEDGER_RE = /^(charter|tour[-_]seoul[-_]night$)/i;

/** 온라인 날짜 변경이 되는 좌석 상태인가 — 변경 API 와 두 화면(내 예약·예약 관리)이 같은 답을 쓴다 (2026-12-23). partial = 좌석 근거가 깨짐 → 늘 거절. */
export function canMoveSeat(state, productType) {
  return state.kind === 'ok' || (state.kind === 'none' && NO_LEDGER_RE.test(String(productType || '')));
}

/** 이미 읽은 주문 스냅샷 문서 → 바인딩 상태. */
export function orderSlotBindingState(snap) {
  if (!snap || !snap.exists) return { kind: 'none' };
  const data = snap.data() || {};
  if (!('slotBooking' in data) || data.slotBooking === null || data.slotBooking === undefined) return { kind: 'none' };
  const binding = readSlotFields(data.slotBooking);
  return binding ? { kind: 'ok', binding } : { kind: 'partial' };
}

function slotError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

/**
 * 확정 좌석 이전 — 예약 날짜 변경(②b). **한 트랜잭션**에서 읽기 5개(예약·스냅샷·상품·from·to) →
 * 재검증 → 쓰기 4개(from 해제·to 확정·스냅샷 날짜·예약 패치). 어느 검증이든 실패하면 throw(쓰기 0).
 *
 * 왜 releaseConfirmedSlot + confirmSlotLock 두 번 호출이 아닌가 — 그 사이에 실패하면 좌석이 사라지거나
 * 두 날짜에 이중으로 잡힌다. 여기서는 원장 엔트리를 같은 규칙(count 0 + releasedAt / count + releasedAt:null)
 * 으로 한 번에 옮긴다. `slot_pending`·다른 주문 엔트리·`__legacy__` 는 읽기만 한다(merge 로 보존).
 *
 * 스냅샷은 `slotBooking.bookingDate` 만 merge 로 바꾼다 → 나중 취소의 releaseSlotForCanceledOrder 가
 * 다시 읽을 때 **새 날짜**의 좌석을 푼다(tourId/tourSlotId/slotCapacity/passengers 보존).
 *
 * @param {object} args
 * @param {object} args.adminDb
 * @param {string} args.orderId       원장 키(= 스냅샷 문서 id)
 * @param {string} args.tourId
 * @param {string} args.slotId
 * @param {number} args.pax
 * @param {string} args.fromDate
 * @param {string} args.toDate
 * @param {object} args.bookingRef    bookings/{id} 문서 ref
 * @param {object} args.snapshotRef   paypal_order_snapshots/{orderId} 문서 ref
 * @param {object} args.bookingPatch  예약 문서 tx.update 패치
 * @param {(booking: object, nowMs: number, tx: object) => boolean|Promise<boolean>} args.verifyBooking  재시도마다 호출되는 예약 재검증.
 *   같은 tx 로 문서를 더 **읽을** 수 있다(쓰기 전 단계에서 호출된다 — modifyBooking 의 cart_orders 재확인).
 * @param {Date} [args.now]
 * @param {(booking: object, startTime: string, nowMs: number) => object} [args.startPatch]  옮길 때 이 시간대의 지금 시작 시각으로
 *   예약에 더 쓸 칸(운영자가 시간을 바꿨을 때, 시각이 없는 시간대는 ''). 새 날짜가 그 시각으로 너무 가까우면 여기서 던진다.
 * @returns {Promise<{ok:true, capacity:number, remaining:number, priceModifierKrw:number, started:object}>}
 * @throws Error{code: 'BOOKING_CHANGED'|'SLOT_BINDING_MISMATCH'|'DATE_UNAVAILABLE'|'SLOT_FULL'|SLOT_* 상품 코드}
 */
export async function transferConfirmedSlot({
  adminDb, orderId, tourId, slotId, pax, fromDate, toDate, bookingRef, snapshotRef, bookingPatch, verifyBooking, startPatch, now,
}) {
  const fromRef = adminDb.doc(`tour_availability/${tourId}/dates/${fromDate}`);
  const toRef = adminDb.doc(`tour_availability/${tourId}/dates/${toDate}`);
  const tourRef = adminDb.doc(`tours/${tourId}`);

  return adminDb.runTransaction(async (tx) => {
    // 재시도마다 현재 시각으로 다시 판정한다(24h 경계는 시간이 흐르며 바뀐다).
    const nowMs = now instanceof Date ? now.getTime() : Date.now();
    const nowIso = new Date(nowMs).toISOString();

    // ── 읽기 5개(Firestore 트랜잭션은 모든 읽기가 쓰기보다 앞서야 한다) ──
    const bookingSnap = await tx.get(bookingRef);
    const snapshotSnap = await tx.get(snapshotRef);
    const tourSnap = await tx.get(tourRef);
    const fromSnap = await tx.get(fromRef);
    const toSnap = await tx.get(toRef);

    const booking = bookingSnap.exists ? (bookingSnap.data() || {}) : null;
    // 읽기 6번째(있으면): verifyBooking 이 tx 로 추가 문서를 읽는다 — 아래 쓰기보다 반드시 앞.
    if (!booking || !(await verifyBooking(booking, nowMs, tx))) throw slotError('BOOKING_CHANGED', 'Booking changed meanwhile');

    const bound = readSlotFields((snapshotSnap.exists ? (snapshotSnap.data() || {}) : {}).slotBooking);
    if (!bound || bound.tourId !== tourId || bound.slotId !== slotId || bound.date !== fromDate || bound.pax !== pax) {
      throw slotError('SLOT_BINDING_MISMATCH', 'Order slot binding does not match the booking');
    }

    const product = resolveSlotCapacityFromTour(tourSnap.exists ? (tourSnap.data() || {}) : null, slotId);
    if (!product.ok) throw slotError(product.code);
    const started = startPatch ? startPatch(booking, product.startTime || '', nowMs) : {};

    const to = toSnap.exists ? (toSnap.data() || {}) : {};
    if (to.status === 'blackout' || to.status === 'fully_booked') {
      throw slotError('DATE_UNAVAILABLE', `Date ${toDate} is ${to.status}`);
    }
    const toSummary = summarizeSlot(to, slotId, nowMs);
    if (toSummary.total + pax > product.capacity) {
      throw slotError('SLOT_FULL', `Slot full on ${toDate}: total=${toSummary.total}, pax=${pax}, capacity=${product.capacity}`);
    }
    const toEntry = to.slot_confirmed && to.slot_confirmed[slotId] ? to.slot_confirmed[slotId][orderId] : null;
    if (toEntry && Number(toEntry.count || 0) > 0) {
      throw slotError('SLOT_BINDING_MISMATCH', 'Order already holds seats on the target date');
    }

    const from = fromSnap.exists ? (fromSnap.data() || {}) : {};
    const fromEntry = from.slot_confirmed && from.slot_confirmed[slotId] ? from.slot_confirmed[slotId][orderId] : null;
    const confirmedFrom = Number((from.slot_bookings || {})[slotId] || 0);
    if (Number((fromEntry && fromEntry.count) || 0) !== pax || confirmedFrom < pax) {
      throw slotError('SLOT_BINDING_MISMATCH', 'Confirmed seat ledger does not prove this order on the current date');
    }
    const confirmedTo = Number((to.slot_bookings || {})[slotId] || 0);

    // ── 쓰기 4개 — merge 는 비어 있지 않은 중첩 객체로 다른 슬롯·다른 주문 키를 보존한다 ──
    tx.set(fromRef, {
      slot_bookings: { [slotId]: confirmedFrom - pax },
      slot_confirmed: { [slotId]: { [orderId]: { count: 0, releasedAt: nowIso } } },
      updatedAt: nowIso,
    }, { merge: true });
    tx.set(toRef, {
      tourId,
      date: toDate,
      status: to.status || 'available',
      slot_bookings: { [slotId]: confirmedTo + pax },
      slot_confirmed: { [slotId]: { [orderId]: { count: pax, at: nowIso, releasedAt: null } } },
      updatedAt: nowIso,
    }, { merge: true });
    tx.set(snapshotRef, {
      slotBooking: { bookingDate: toDate },
      slotBookingMovedAt: nowIso,
      slotBookingPreviousDate: fromDate,
    }, { merge: true });
    tx.update(bookingRef, { ...bookingPatch, ...started });

    return {
      ok: true,
      started,
      capacity: product.capacity,
      remaining: product.capacity - (toSummary.total + pax),
      priceModifierKrw: product.priceModifierKrw,
    };
  });
}

/**
 * 취소·환불이 성공한 주문의 좌석을 해제하는 **단일 진입점** (cancelBooking / admin-booking-action 공용).
 * 슬롯 근거 조회 → 원장 기반 해제. 어느 단계든 근거가 없으면 좌석을 바꾸지 않고 이유를 돌려준다.
 *
 * ⚠️ 호출자 계약: 환불이 **확정 성공**한 뒤에만 부른다. 실패·결과미상(REFUND_UNKNOWN)·이미 취소된
 *   주문에서 부르면 돈은 안 돌려주고 좌석만 열리는 상태가 된다.
 *
 * @param {{adminDb: object, orderId: string, now?: Date}} args
 * @returns {Promise<{ok:true, released:boolean, reason?:string, pax?:number, slot?:object}>}
 */
export async function releaseSlotForCanceledOrder({ adminDb, orderId, now }) {
  const slot = await fetchOrderSlotBinding({ adminDb, orderId });
  if (!slot) return { ok: true, released: false, reason: 'NO_SNAPSHOT_BINDING' };
  const result = await releaseConfirmedSlot({
    adminDb, tourId: slot.tourId, date: slot.date, slotId: slot.slotId, orderId, now,
  });
  return { ...result, slot };
}

/**
 * 만료된 pending 무력화 (cron 호출). 한 doc 의 모든 slot_pending 을 검사해
 * expiresAt 지난 엔트리를 releaseSlotLock 과 같은 **tombstone**(count 0 + 과거
 * expiresAt)으로 덮는다. confirmed(slot_bookings)는 영향 X.
 *
 * 🔴 지우지 않고 덮는 이유 — Firestore `set(..., {merge:true})` 는 중첩 맵을 깊게
 * 병합한다. 예전 구현처럼 "만료 엔트리를 뺀 맵"을 써도 문서에서는 그 키가 그대로
 * 남아, 5분 cron 이 같은 doc 을 영원히 다시 sweep 했다(쓰기 무한 반복 + doc 성장,
 * swept 가 0 으로 수렴 못 함). 슬롯 값을 merge:false 로 통째 치환하면 트랜잭션이
 * 읽은 뒤 들어온 다른 주문의 pending 을 날릴 수 있어 더 위험하다.
 * 실제 키 삭제는 하지 않는다 — 무력화된 tombstone 은 문서에 남되 집계는 0 이다
 * (summarizeSlot 이 만료 엔트리를 이미 제외 — 이 함수는 정원 계산을 바꾸지 않는다).
 *
 * swept = **이번 호출에서 새로 무력화한 양수 엔트리 수**. 이미 count 0 인
 * tombstone 은 세지 않으므로 두 번째 호출은 swept 0 = 쓰기도 없음(수렴).
 *
 * @param {object} args
 * @param {object} args.adminDb
 * @param {string} args.tourId
 * @param {string} args.date
 * @param {Date}   [args.now]
 * @returns {Promise<{ ok: true, swept: number }>}
 */
export async function sweepExpiredPending({ adminDb, tourId, date, now }) {
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);
  const tombstone = { count: 0, expiresAt: new Date(nowMs - 1000).toISOString() };

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: true, swept: 0 };
    const data = snap.data();
    const rawPending = data.slot_pending || {};
    // 버그#18: slot_pending[slotId] 가 orderId 별 엔트리 맵이므로 슬롯 단위가 아니라
    // orderId 엔트리 단위로 검사. 옛 단일 엔트리도 normalizeSlotPendingEntry 로 동일 처리.
    let swept = 0;
    const next = {};
    for (const [slotId, slotVal] of Object.entries(rawPending)) {
      const entries = normalizeSlotPendingEntry(slotVal);
      const nextEntries = {};
      let slotSwept = 0;
      for (const [eid, entry] of Object.entries(entries)) {
        // 활성 엔트리 · 이미 무력화된 tombstone(count<=0) 은 원본 그대로 둔다.
        // count 0 을 swept 로 세면 cron 이 매 tick 같은 doc 을 영구 재기록한다.
        if (!isPendingExpired(entry, nowMs) || Number(entry?.count || 0) <= 0) {
          nextEntries[eid] = entry;
          continue;
        }
        slotSwept += 1;
        nextEntries[eid] = { ...tombstone };
      }
      if (Object.keys(nextEntries).length === 0) continue;
      swept += slotSwept;
      // 옛 단일 엔트리는 슬롯 **루트**에 count/expiresAt 이 있다 → 중첩 tombstone 만
      // 써서는 다음 tick 에 또 만료 양수로 읽혀 수렴하지 않는다. 루트도 같이 무력화한다.
      // 활성 좌석은 위에서 이미 orderId 키로 재방출됐으므로 루트를 죽여도 잃는 좌석이 없다
      // (acquire/confirm 과 같은 규칙 = neutralizeLegacyRoot, 판별은 looksLegacySingleEntry SSOT).
      next[slotId] = slotSwept > 0 ? neutralizeLegacyRoot(slotVal, nextEntries, nowMs) : nextEntries;
    }
    if (swept === 0) return { ok: true, swept: 0 };

    tx.set(ref, {
      slot_pending: next,
      updatedAt: new Date(nowMs).toISOString(),
    }, { merge: true });
    return { ok: true, swept };
  });
}

export const SLOT_CAPACITY_INTERNAL = { PENDING_TTL_MS };
