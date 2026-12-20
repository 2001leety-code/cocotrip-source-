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

const PENDING_TTL_MS = 10 * 60 * 1000; // 10분 — PayPal capture 평균 + safety margin
// 2026-12-20: 청구를 시작한 주문의 자리(chargeUntil)는 10분이 지나도 팔지 않는다 — 돈을 냈는데 예약 저장이 늦어지거나 결과를 아직
//   모르는 동안 다른 손님에게 팔리면, 둘 다 돈을 내고 한 명은 자리를 잃는다. 안 낸 것이 확실해지면 바로 뗀다(reconcileCapture).
//   72시간 = 그 사이 운영자가 긴급 알림을 보고 처리할 시간. 끝내 아무도 확인하지 않은 주문이 자리를 영영 막지는 않는다.
//   나중에 돈을 낸 것이 확인되면 그때부터 다시 72시간이다(keepPaidSeat) — 확인이 늦어도 처리할 시간은 남는다.
const CHARGE_TTL_MS = 72 * 60 * 60 * 1000;

// 하위호환: orderId 없는 옛 단일 엔트리를 식별하는 합성 키. acquire 가 새로
// 쓰는 엔트리는 항상 실제(또는 PRELOCK) orderId 키를 사용하므로 충돌 없음.
const LEGACY_ENTRY_KEY = '__legacy__';
// 2026-12-20: 주문이 자기 자리 번호를 저장하는 새 주문의 임시 번호(UUID). 그 전 번호는 시각(숫자 13자리)이었다.
const OWNED_LOCK_ID = /^(CART-)?PRELOCK-[0-9a-f]{8}-/;

/**
 * pending 항목이 expired 인지 확인. expiresAt 미설정/잘못된 값은 expired 로 간주.
 *   2026-12-20: 청구를 시작한 자리는 chargeUntil 까지 산다 — 자리의 수명을 정하는 곳은 여기 하나다.
 * @param {{ expiresAt?: string, chargeUntil?: string|null, count?: number } | undefined} entry
 * @param {number} now
 * @returns {boolean}
 */
export function isPendingExpired(entry, now = Date.now()) {
  if (!entry) return true;
  const until = (at) => (at ? Date.parse(at) || 0 : 0);
  return Math.max(until(entry.expiresAt), until(entry.chargeUntil)) <= now;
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
 * @param {boolean} [args.forCharge] 2026-12-20: 청구 직전 재확인 — orderId = 이 주문이 이미 잡은 번호. 자기 자리만 빼고 **모두** 세어 자리가
 *   있을 때만 청구 표시(chargeUntil)를 붙인다. 없으면 throw = 청구하지 않는다. expiresAt 은 그대로 둔다(표시를 떼면 청구 전 상태로 돌아간다).
 *   번호를 적어 두지 않던 옛 주문은 자기 주문 번호를 쓴다: 주인을 모르는 옛 임시 좌석은 자기 것일 수 있어 세지 않고,
 *   새 주문의 자리와 청구 중인 자리는 센다.
 * @returns {Promise<{ ok: true, remaining: number }>}
 * @throws  Error { code: 'SLOT_FULL'|'DATE_UNAVAILABLE'|'SLOT_INVALID_PAX' }
 */
export async function acquireSlotLock({ adminDb, tourId, date, slotId, pax, capacity, orderId, now, forCharge = false }) {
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
    const held = normalizeSlotPendingEntry(data.slot_pending?.[slotId]);
    const own = forCharge ? held[orderId] : null;
    const mayBeOwn = (eid, entry) => eid === orderId
      || (!OWNED_LOCK_ID.test(orderId) && !OWNED_LOCK_ID.test(eid) && isPendingExpired({ expiresAt: entry.chargeUntil }, nowMs));
    const ownCount = forCharge ? Object.entries(held).reduce((sum, [eid, entry]) => (
      !isPendingExpired(entry, nowMs) && mayBeOwn(eid, entry) ? sum + Number(entry.count || 0) : sum), 0) : 0;

    // status 'fully_booked'/'blackout' 인 일자는 슬롯 무관 차단.
    if (data.status === 'fully_booked' || data.status === 'blackout') {
      const e = new Error(`Date ${date} is ${data.status}`);
      e.code = 'DATE_UNAVAILABLE';
      throw e;
    }

    const summary = summarizeSlot(data, slotId, nowMs);
    const others = summary.total - ownCount;
    if (others + pax > capacity) {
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
    const entries = normalizeSlotPendingEntry(slotPending[slotId]);
    const nextEntries = {};
    for (const [eid, entry] of Object.entries(entries)) {
      if (!isPendingExpired(entry, nowMs)) nextEntries[eid] = entry;
    }
    const key = orderId || LEGACY_ENTRY_KEY;
    const baseCount = nextEntries[key] && !isPendingExpired(nextEntries[key], nowMs)
      ? Number(nextEntries[key].count || 0)
      : 0;
    nextEntries[key] = forCharge ? {
      count: pax,
      expiresAt: own?.expiresAt || new Date(nowMs).toISOString(),
      chargeUntil: new Date(nowMs + CHARGE_TTL_MS).toISOString(),
    } : {
      count: baseCount + pax,
      expiresAt: new Date(nowMs + PENDING_TTL_MS).toISOString(),
    };
    slotPending[slotId] = neutralizeLegacyRoot(slotPending[slotId], nextEntries, nowMs);

    tx.set(ref, {
      tourId,
      date,
      status: data.status || 'available',
      slot_pending: slotPending,
      updatedAt: new Date(nowMs).toISOString(),
    }, { merge: true });

    return { ok: true, remaining: capacity - (others + pax) };
  });
}

/**
 * 슬롯 capture confirm — pending → confirmed 전환. capture endpoint 가 PayPal
 * order capture 성공 후 호출. pending 만료된 경우 (cron sweep 이 reverted) 도
 * capacity 재검증 후 confirmed 만 +pax (lock 없이도 동작; 일관성 우선).
 *
 * 2026-12-20 lockId = 주문이 저장한 자기 임시 좌석 번호(acquire 때의 PRELOCK-*). 있으면 **그 자리만** 확정으로 바꾼다.
 *   그 자리가 이미 만료됐으면 아무 것도 차감하지 않는다 — 남의 임시 좌석을 가져가면 그만큼 자리가 남은 것으로 계산돼
 *   이미 잡아 둔 손님이 돈을 내고도 자리를 못 받는다. 정원 판정(확정석 + 내 인원)은 전과 같다(돈은 이미 받은 뒤).
 *   번호를 저장하지 않던 옛 주문은 결제 함수가 주문 번호로 만든 번호를 준다 — 이때는 주인을 모르는 옛 임시 좌석도 전처럼 내 인원만큼
 *   지운다(그중 하나가 자기 것이라, 남겨 두면 같은 자리를 두 번 센다). lockId 없이 부르면 전과 같다. 확정 원장의 키는 언제나 orderId(환불·취소가 이 키로 찾는다).
 *   원장이 확정한 lockId 를 기억한다(locks) → **같은 자리는 몇 번을 불러도 한 번만** 확정된다(환불로 풀린 뒤에도 다시 확정하지 않음).
 *
 * @param {object} args  same shape as acquireSlotLock + lockId
 * @returns {Promise<{ ok: true, confirmed: number }>}
 * @throws  Error { code: 'SLOT_FULL_AT_CAPTURE' } (드물지만 lock 만료 + 다른 confirmed 가 채워졌을 때)
 */
export async function confirmSlotLock({ adminDb, tourId, date, slotId, pax, capacity, orderId, lockId = null, now }) {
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

    const confirmed = Number(data.slot_bookings?.[slotId] || 0);
    const confirmedLocks = data.slot_confirmed?.[slotId]?.[orderId || LEGACY_ENTRY_KEY]?.locks || {};
    if (lockId && confirmedLocks[lockId]) return { ok: true, confirmed };

    // 버그#18: slot_pending 을 orderId 별 엔트리로 정규화(옛 단일 엔트리도 처리).
    const rawSlotPending = data.slot_pending?.[slotId];
    const entries = normalizeSlotPendingEntry(rawSlotPending);
    const myKey = orderId || LEGACY_ENTRY_KEY;
    const pendingKey = lockId || myKey;
    const myEntry = entries[pendingKey];
    // 우리 lock = 같은 orderId 키의 유효 pending. 이 경로면 우리 pax 가 이미
    // pending 에 포함돼 있어 capacity check 무조건 통과 — confirmed += pax 하고
    // 우리 엔트리만 -pax(주문별 격리 → 다른 주문 pending 잔류 누수 방지).
    const ourPending = !!myEntry && !isPendingExpired(myEntry, nowMs);

    if (!ourPending || lockId) {
      // lock 잃었음(만료/sweep) 또는 orderId 키 불일치(정상 PRELOCK 흐름:
      // acquire 는 PRELOCK-* 키, capture 는 실제 PayPal orderId) — 재검증.
      // 기존 동작 보존: confirmed + pax 만으로 capacity 판정.
      if (confirmed + pax > capacity) {
        const e = new Error(
          `Slot full at capture: confirmed=${confirmed}, pax=${pax}, capacity=${capacity}`,
        );
        e.code = 'SLOT_FULL_AT_CAPTURE';
        throw e;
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
      ...(lockId ? { locks: { ...confirmedLocks, [lockId]: true } } : {}),
    };
    slotConfirmed[slotId] = confirmLedger;

    // pending 차감(버그#18 회계 누수 핵심):
    //   - ourPending: 우리 orderId 엔트리에서만 -pax.
    //   - 키 불일치(PRELOCK 정상 흐름 등): 만료 엔트리는 정리하고, 활성 pending
    //     에서 pax 만큼 소비(만료 임박 순) → PRELOCK pending 이 confirmed 로
    //     전환되며 영구 잔류하지 않게 함.
    const nextEntries = {};
    for (const [eid, entry] of Object.entries(entries)) {
      if (!isPendingExpired(entry, nowMs)) nextEntries[eid] = { ...entry };
    }
    if (ourPending) {
      const remaining = Math.max(0, Number(nextEntries[pendingKey].count || 0) - pax);
      if (remaining > 0) nextEntries[pendingKey].count = remaining;
      else delete nextEntries[pendingKey];
    }
    if (lockId ? !OWNED_LOCK_ID.test(lockId) : !ourPending) {
      // 활성 pending 을 만료 임박 순(가장 오래된 lock 먼저)으로 pax 소비.
      //   2026-12-20: 새 주문의 자리(번호에 UUID)는 건드리지 않는다 — 그 자리는 주문마다 자기 것만 확정하고, 결제 없이 닫히면
      //   바로 풀린다. 옛 주문이 먼저 가져가면 자리가 남은 것으로 계산돼, 자리를 잡아 둔 다른 손님이 돈을 내고도 못 받는다.
      //   청구 중인 자리(chargeUntil)도 같은 이유로 건드리지 않는다.
      let toConsume = pax;
      const ordered = Object.entries(nextEntries).filter(([eid, entry]) => (
        eid !== pendingKey && !OWNED_LOCK_ID.test(eid) && isPendingExpired({ expiresAt: entry.chargeUntil }, nowMs))).sort(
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
  return { tourId, date, slotId, capacity, pax };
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
  return { ok: true, capacity, priceModifierKrw };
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
 * @param {object} args {adminDb, tourId, date, slotId, orderId, now?, tx?, chargeOnly?} tx = write inside the caller's transaction ·
 *   chargeOnly = 청구 표시만 뗀다(forCharge 의 반대) — 자리는 청구 전에 남아 있던 시간만큼만 산다.
 * @returns {Promise<{ok:true}>}
 */
export async function releaseSlotLock({ adminDb, tourId, date, slotId, orderId, now, tx, chargeOnly = false }) {
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const key = orderId || LEGACY_ENTRY_KEY;
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);
  const freed = {
    slot_pending: {
      [slotId]: {
        [key]: chargeOnly ? { chargeUntil: null } : { count: 0, expiresAt: new Date(nowMs - 1000).toISOString() },
      },
    },
    updatedAt: new Date(nowMs).toISOString(),
  };
  if (tx) tx.set(ref, freed, { merge: true });
  else await ref.set(freed, { merge: true });
  return { ok: true };
}

/**
 * 2026-12-20: 청구한 지 한참 뒤에 돈을 낸 것이 확인된 주문의 자리 — 예약이 저장되고 확정(confirmSlotLock)될 때까지 다시 72시간 지킨다.
 * 정원은 보지 않는다(돈은 이미 받았다). 이미 확정한 자리면 아무 것도 쓰지 않는다(확정석 위에 한 번 더 세지 않게). 원장에 locks 가 없으면
 * 이 기능 전의 코드가 확정한 주문이다.
 * @param {object} args {adminDb, tourId, date, slotId, pax, orderId = PayPal 주문 번호, lockId = 이 주문이 잡은 자리 번호, now?}
 */
export async function keepPaidSeat({ adminDb, tourId, date, slotId, pax, orderId, lockId, now }) {
  const nowMs = (now instanceof Date ? now.getTime() : Date.now());
  const nowIso = new Date(nowMs).toISOString();
  const chargeUntil = new Date(nowMs + CHARGE_TTL_MS).toISOString();
  const ref = adminDb.doc(`tour_availability/${tourId}/dates/${date}`);
  await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const ledger = ((snap.exists && snap.data()) || {}).slot_confirmed?.[slotId]?.[orderId];
    if (ledger && (!ledger.locks || ledger.locks[lockId])) return;
    tx.set(ref, {
      tourId, date, slot_pending: { [slotId]: { [lockId]: { count: pax, expiresAt: nowIso, chargeUntil } } }, updatedAt: nowIso,
    }, { merge: true });
  });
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
  const snap = await adminDb.collection('paypal_order_snapshots').doc(orderId).get();
  if (!snap.exists) return { kind: 'none' };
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
 * @returns {Promise<{ok:true, capacity:number, remaining:number, priceModifierKrw:number}>}
 * @throws Error{code: 'BOOKING_CHANGED'|'SLOT_BINDING_MISMATCH'|'DATE_UNAVAILABLE'|'SLOT_FULL'|SLOT_* 상품 코드}
 */
export async function transferConfirmedSlot({
  adminDb, orderId, tourId, slotId, pax, fromDate, toDate, bookingRef, snapshotRef, bookingPatch, verifyBooking, now,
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
      slot_confirmed: { [slotId]: { [orderId]: { count: pax, at: nowIso, releasedAt: null, ...(fromEntry.locks ? { locks: fromEntry.locks } : {}) } } },
      updatedAt: nowIso,
    }, { merge: true });
    tx.set(snapshotRef, {
      slotBooking: { bookingDate: toDate },
      slotBookingMovedAt: nowIso,
      slotBookingPreviousDate: fromDate,
    }, { merge: true });
    tx.update(bookingRef, bookingPatch);

    return {
      ok: true,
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
