/**
 * 지난달 장부에서 빠진 것 (2026-12-25). 아침 요약(api/_crons/morning-briefing.js)이 매달 1일에 싣고, 남은 것이 있으면 8일에 한 번 더 싣는다.
 *
 * 읽기만 한다. 손님 이름과 금액은 글에 넣지 않는다. 기사님 수락 기록은 건수만 센다.
 * - 못 읽은 것은 failed 로 돌려준다. 하나라도 못 읽었으면 "빠진 것이 없어요" 라고 하지 않는다.
 * - 예약과 MOOD 는 한 달에 READ_LIMIT 건까지만 읽는다. 넘으면 센 만큼만 적고 failed 에 "일부"라고 남긴다.
 * - 조회는 모두 한 칸짜리(tourDate · date · orderID)라 색인이 필요 없다. 나머지는 코드에서 거른다.
 */
import { isCancelledByAdmin, isClosedBooking } from './admin-cancelled.js';
import { dispatchRefusal } from './dispatch-eligibility.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isNoRideBooking } from './booking-details.js';
import { fixedPriceFor } from './mood-pricing.js';
import { DRIVER_PAY_RECORDS } from './driver-pay.js';
import { escapeTelegram } from './escape.js';
import { paidInWon } from './booking-amount.js';

export const READ_LIMIT = 500;
const SHOWN_REFS = 3;
/** 장부를 기다려 주는 시간. 넘으면 장부만 빼고 아침 요약을 보낸다. */
export const BOOKS_LIMIT_MS = 8000;
const IN_LIMIT = 30; // Firestore 'in' 한 번에 넣을 수 있는 수
// 정산 화면의 비용 여섯 칸(src/lib/profitSettlement.ts CostRow). 추가 수금(overtimeKRW)은 비용이 아니다. 시험이 화면과 맞는지 본다.
export const COST_FIELDS = ['driverFee', 'fuelCost', 'tollCost', 'parkingCost', 'mealCost', 'otherCost'];

const lower = (value) => String(value || '').trim().toLowerCase();
const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** '2027-01-01' → { month: '2026-12', from: '2026-12-01', to: '2027-01-01' } */
export function lastMonthOf(todayISO) {
  const [year, month] = todayISO.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  return { month: last, from: `${last}-01`, to: `${todayISO.slice(0, 7)}-01` };
}

const positive = (value) => (Number(value) > 0 ? Number(value) : 0);
/** 관리자 환불은 원화로 적힌다. 달러 금액만 있는 예약은 결제한 날 환율로 바꿔야 일부 환불인지 견줄 수 있다. */
const withWonPaid = (b) => (positive(b.amountKRW) ? b : { ...b, amountKRW: positive(b.amountUSD) * positive(b.capturedExchangeRate) });
const isTest = (b) => isKnownTestBooking(b.id, b) || isAdminBypassBooking(b);

/** 장부에 있어야 하는 예약: 시험, 취소·전액 환불, 확정 전, 환불이 끝나지 않은 예약은 뺀다. 일부 환불은 다녀온 예약이다. */
export function isBookedRide(booking) {
  const b = withWonPaid(booking);
  return !isTest(b) && !isClosedBooking(b) && lower(b.status) !== 'pending' && dispatchRefusal(null, b) === '';
}

/** 돌려준 원화는 적혀 있는데 낸 원화도 결제한 날 환율도 없어, 일부 환불인지 전액 환불인지 모르는 예약. */
export function isRefundUnclear(b) {
  return !isTest(b) && !isCancelledByAdmin(b) && lower(b.status) === 'refunded' && !!b.refundedByAdminUid
    && positive(b.refundedKRW) > 0 && !(positive(b.amountUSD) && positive(b.refundedUSDTotal)) && !positive(withWonPaid(b).amountKRW);
}

/** 정산이 필요한데 아직인 MOOD 운행. 공항은 정액이라 정산하지 않는다(mood-settle.js AIRPORT_NO_SETTLE). */
const needsMoodSettle = (m) => lower(m.status) === 'confirmed' && fixedPriceFor(m.serviceType) === null;
/** 다녀올 운행과 다녀온 운행만. 취소·환불된 기록만 있는 달을 "빠진 것이 없어요" 라고 하지 않는다. */
const isRealMood = (m) => ['confirmed', 'completed'].includes(lower(m.status));

const day = (iso) => `${Number(String(iso).slice(5, 7))}/${Number(String(iso).slice(8, 10))}`;
/** 정산 화면이 보이는 앞 16자와 같은 번호. */
const bookingRef = (b) => `${day(b.tourDate)} ${b.id.slice(0, 16)}`;
const moodRef = (m) => `${day(m.date)}${m.startTime ? ` ${m.startTime}` : ''}`;
const counted = (rows, ref) => ({ count: rows.length, refs: rows.slice(0, SHOWN_REFS).map(ref) });

/**
 * 순수 함수. 못 읽은 것은 null 로 넘기고, 그 줄은 null 로 돌아온다(0건이라는 뜻이 아니다).
 * @param {{ bookings: object[]|null, costs: Map<string, object>|null, payOrderIds: Set<string>|null, moodTrips: object[]|null }} data
 *   bookings·moodTrips 는 { id, ...문서 }
 */
export function monthlyBooksGaps({ bookings, costs, payOrderIds, moodTrips }) {
  const booked = bookings && bookings.filter(isBookedRide);
  const rides = booked && booked.filter((b) => !isNoRideBooking(b));
  const mood = moodTrips && moodTrips.filter(isRealMood);
  const unsettled = mood && mood.filter(needsMoodSettle);
  const entered = (b, fields) => fields.some((field) => Number((costs.get(b.id) || {})[field]) > 0);
  return {
    real: (booked || []).length + (mood || []).length,
    refundUnclear: bookings && counted(bookings.filter(isRefundUnclear), bookingRef),
    noCost: rides && costs && counted(rides.filter((b) => !entered(b, COST_FIELDS)), bookingRef),
    // accountingExport.ts 가 '추정(현재환율)' 로 적는 예약. 달러 금액이 없으면 어림할 것도 없다.
    noRate: booked && counted(booked.filter((b) => Number(b.amountUSD) > 0 && !paidInWon(b) && !(Number(b.capturedExchangeRate) > 0)), bookingRef),
    payWithoutCost: rides && costs && payOrderIds
      && { count: rides.filter((b) => payOrderIds.has(b.id) && !entered(b, ['driverFee'])).length },
    moodUnsettled: unsettled && {
      ...counted(unsettled, moodRef),
      waitingMood: unsettled.filter((m) => (m.settlementApproval || {}).status === 'awaiting_mood').length,
    },
  };
}

/**
 * 순수 함수. 텔레그램에 실을 줄(HTML). 실을 말이 없으면 [].
 * @param {string} month 'YYYY-MM' · @param {{ complete: boolean }} options complete = 다 읽었고 "빠진 것이 없어요" 를 말할 날(1일)인가
 */
export function monthlyBooksLines(month, gaps, { complete }) {
  const { noCost, noRate, payWithoutCost, moodUnsettled, refundUnclear } = gaps;
  const has = (gap) => !!gap && gap.count > 0;
  const refs = ({ count, refs: list }) => ` (${list.map(escapeTelegram).join(', ')}${count > list.length ? ` 외 ${count - list.length}건` : ''})`;
  const lines = [];
  if (has(noCost)) lines.push(`  · 비용이 비어 있는 예약 <b>${noCost.count}건</b>${refs(noCost)}`);
  if (has(payWithoutCost)) lines.push(`  · 기사님 수락 기록은 있는데 기사비가 빈 예약 <b>${payWithoutCost.count}건</b>`);
  if (lines.length) lines.push('  → 관리자 정산에서 지난달로 넘겨 채워요');
  if (has(noRate)) lines.push(`  · 결제한 날 환율이 없어 회계 엑셀에 '추정'으로 들어갈 예약 <b>${noRate.count}건</b>${refs(noRate)}`);
  if (has(refundUnclear)) lines.push(`  · 일부만 환불했는지 알 수 없어 직접 확인할 예약 <b>${refundUnclear.count}건</b>${refs(refundUnclear)}`);
  if (has(moodUnsettled)) {
    const waiting = moodUnsettled.waitingMood ? ` 그중 ${moodUnsettled.waitingMood}건은 MOOD 확인을 기다려요` : '';
    lines.push(`  · MOOD 화면에서 정산할 운행 <b>${moodUnsettled.count}건</b>${refs(moodUnsettled)}${waiting}`);
  }
  const monthText = `(${Number(month.slice(5))}월)`;
  if (lines.length) return [`📒 <b>지난달 장부에서 채울 것</b> ${monthText}`, ...lines]; // 굵은 제목에는 변수를 넣지 않는다(discord-safe-text)
  return complete && gaps.real > 0 ? [`📒 지난달 장부는 빠진 것이 없어요 ${monthText}`] : [];
}

/** 1일과 8일이 아니면 아무것도 읽지 않는다. @returns {Promise<{ lines: string[], failed: string[] }>} */
export async function collectMonthlyBooks(db, todayISO) {
  const isFirst = todayISO.endsWith('-01');
  if (!isFirst && !todayISO.endsWith('-08')) return { lines: [], failed: [] };
  const { month, from, to } = lastMonthOf(todayISO);
  const failed = [];
  const read = async (label, load) => {
    try {
      return await load();
    } catch (error) {
      console.error(`[monthly-books] ${label} 조회 실패:`, error && error.message);
      failed.push(label);
      return null;
    }
  };
  const readMonth = (label, collection, field) => read(label, async () => {
    const { docs } = await db.collection(collection).where(field, '>=', from).where(field, '<', to).limit(READ_LIMIT + 1).get();
    if (docs.length > READ_LIMIT) failed.push(`${label} 일부(${READ_LIMIT}건까지만 봄)`);
    return docs.slice(0, READ_LIMIT).map((doc) => ({ ...doc.data(), id: doc.id }));
  });

  const [bookings, moodTrips] = await Promise.all([
    readMonth('지난달 예약 장부', 'bookings', 'tourDate'),
    readMonth('지난달 MOOD 장부', 'mood_bookings', 'date'),
  ]);
  const ids = (bookings || []).filter((b) => isBookedRide(b) && !isNoRideBooking(b)).map((b) => b.id);
  // 비용과 수락 기록은 예약 번호로 찾는다. 날짜로 찾으면 수락한 뒤 날짜를 옮긴 예약을 놓친다.
  const [costs, payOrderIds] = await Promise.all([
    read('지난달 비용', async () => {
      const snaps = ids.length ? await db.getAll(...ids.map((id) => db.collection('booking_costs').doc(id))) : [];
      return new Map(snaps.filter((snap) => snap.exists).map((snap) => [snap.id, snap.data()]));
    }),
    read('지난달 기사님 수락 기록', async () => {
      const snaps = await Promise.all(chunk(ids, IN_LIMIT).map((some) => db.collection(DRIVER_PAY_RECORDS).where('orderID', 'in', some).get()));
      return new Set(snaps.flatMap((snap) => snap.docs.map((doc) => doc.data().orderID)));
    }),
  ]);
  const gaps = monthlyBooksGaps({ bookings, costs, payOrderIds, moodTrips });
  return { lines: monthlyBooksLines(month, gaps, { complete: isFirst && failed.length === 0 }), failed };
}

/** 아침 요약이 부르는 문. 던지지 않고 limitMs 안에 끝난다. 계산하다 멈추거나 너무 느리면 "못 불러온 것" 에 남는다. */
export async function monthlyBooksForBriefing(db, todayISO, limitMs = BOOKS_LIMIT_MS) {
  let timer;
  try {
    return await Promise.race([
      collectMonthlyBooks(db, todayISO),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('시간 초과')), limitMs); }),
    ]);
  } catch (error) {
    console.error('[monthly-books] 장부를 확인하지 못함:', error && error.message);
    return { lines: [], failed: ['지난달 장부'] };
  } finally {
    clearTimeout(timer);
  }
}
