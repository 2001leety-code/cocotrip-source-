/**
 * 견적 손님의 보증금과 현장 잔금 (2026-12-29, 운영자 "보증금 먼저받고 나머지는 현장에서 받겠다" "28만원씩 나눠서").
 *
 * 돈을 어떻게 받든(사이트 결제, PayPal 인보이스, 손으로) 같은 셈과 같은 순서를 쓰려고 여기 한 곳에 둔다. 화면(src/)과 서버가 같이 읽는다.
 * 읽고 계산해서 말하기만 한다: 저장, 발송, 결제는 하지 않는다.
 *
 * 규칙
 *   - 원화는 정수. 전체 = 보증금 + 날마다의 잔금. 1원이라도 어긋나면 받지 않는다.
 *   - 달러는 보증금에만, 사이트와 같은 고정환율로 1달러에 맞춘다. 저장은 센트(정수). 만들 때 한 번 정하고 그 뒤에는 바뀌지 않는다.
 *   - 상태는 앞으로만 간다: draft → sent → paid(보증금 들어옴) → done(잔금 끝). 돈이 들어오기 전에만 canceled 로 갈 수 있다.
 */
import { cleanContactEmail, cleanContactName } from './booking-contact.js';
import { isCalendarDate } from './calendar-date.js';

export const DEPOSIT_QUOTES = 'deposit_quotes';
export const DEPOSIT_QUOTE_FLAG = 'deposit_quote_enabled';
/** 사이트가 달러로 받을 때 쓰는 환율(charter_usd_fix_rate)과 같다. 시험이 가격표와 견준다. */
export const QUOTE_KRW_PER_USD = 1350;
export const QUOTE_LANGUAGES = Object.freeze(['en', 'ja', 'zh']);
export const DEPOSIT_PERCENTS = Object.freeze([20, 30, 50]);
export const MAX_QUOTE_DAYS = 10;
const MIN_TOTAL_KRW = 10_000;
const MAX_TOTAL_KRW = 30_000_000;
/** 현금으로 이만큼 받으면 손님이 말하지 않아도 현금영수증을 끊는다(여행업은 의무 업종). */
export const CASH_RECEIPT_KRW = 100_000;
const ID_RE = /^q[a-z0-9]{16,40}$/;

const whole = (value) => typeof value === 'number' && Number.isSafeInteger(value);
export const isQuoteId = (value) => typeof value === 'string' && ID_RE.test(value);

/** 전체에서 보증금. 천 원에 맞춘다. */
export const depositOf = (totalKRW, percent) => Math.round((totalKRW * percent) / 100 / 1000) * 1000;

/** 잔금을 날마다 똑같이. 천 원 아래 남는 돈은 첫날에 붙인다(뒤로 미루면 못 받을 돈이 커진다). */
export function splitBalance(restKRW, days) {
  if (!whole(restKRW) || !whole(days) || restKRW < 0 || days < 1) return [];
  const each = Math.floor(restKRW / days / 1000) * 1000;
  return Array.from({ length: days }, (_, i) => (i === 0 ? restKRW - each * (days - 1) : each));
}

/** 손님께 알린 원화를 그대로 바꾼 달러(센트까지). 140,000원은 $103.70. 사이트 상품처럼 1달러에 맞추면 알린 금액과 달라진다. */
export const usdCentsOf = (krw) => Math.round((krw * 100) / QUOTE_KRW_PER_USD);
/** 센트를 날마다 나눈다. 나머지는 첫날에. 합은 늘 처음 센트와 같다. */
export function splitCents(cents, days) {
  const each = Math.floor(cents / days);
  return Array.from({ length: days }, (_, i) => (i === 0 ? cents - each * (days - 1) : each));
}
export const usdText = (cents) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
export const krwText = (krw) => krw.toLocaleString('en-US');

const no = (code, error) => ({ ok: false, code, error });
const text = (value, max) => (typeof value === 'string' ? value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * 화면이 보낸 견적을 읽는다. 금액은 화면이 정하되(운영자가 정한 값), 합이 맞는지와 달러는 서버가 다시 센다.
 * @param {any} input
 * @param {{ today: string }} opts today = 한국 날짜 YYYY-MM-DD
 */
export function readQuote(input, { today }) {
  const q = input && typeof input === 'object' ? input : {};
  const guestName = cleanContactName(q.guestName);
  if (!guestName) return no('NAME', '손님 이름을 적어 주세요.');
  const guestEmail = cleanContactEmail(q.guestEmail);
  if (q.guestEmail && !guestEmail) return no('EMAIL', '손님 메일 주소가 이상해요. 다시 봐 주세요.');
  if (!QUOTE_LANGUAGES.includes(q.language)) return no('LANGUAGE', '손님 말을 골라 주세요.');
  if (!whole(q.pax) || q.pax < 1 || q.pax > 45) return no('PAX', '몇 명인지 다시 봐 주세요.');
  if (!whole(q.totalKRW) || q.totalKRW < MIN_TOTAL_KRW || q.totalKRW > MAX_TOTAL_KRW) return no('TOTAL', '전체 금액을 다시 봐 주세요.');
  if (!whole(q.depositKRW) || q.depositKRW <= 0 || q.depositKRW >= q.totalKRW) return no('DEPOSIT', '보증금은 전체보다 작아야 해요.');
  if (!Array.isArray(q.days) || !q.days.length || q.days.length > MAX_QUOTE_DAYS) return no('DAYS', '날짜를 하루 이상 골라 주세요.');
  const days = [];
  for (const day of q.days) {
    const date = day && day.date;
    if (!isCalendarDate(date) || date < today) return no('DATE', '날짜를 다시 봐 주세요. 지난 날은 안 돼요.');
    if (days.some((other) => other.date === date)) return no('SAME_DATE', '같은 날짜가 두 번 있어요.');
    if (!whole(day.balanceKRW) || day.balanceKRW < 0) return no('BALANCE', '잔금을 다시 봐 주세요.');
    days.push({ date, place: text(day.place, 40), balanceKRW: day.balanceKRW, state: day.balanceKRW ? 'due' : 'none' });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (days.reduce((sum, day) => sum + day.balanceKRW, q.depositKRW) !== q.totalKRW) return no('SUM', '보증금과 잔금을 더하면 전체 금액과 달라요.');
  return {
    ok: true,
    quote: {
      guestName, guestEmail, language: q.language, pax: q.pax, days,
      totalKRW: q.totalKRW, depositKRW: q.depositKRW, depositUsdCents: usdCentsOf(q.depositKRW), krwPerUsd: QUOTE_KRW_PER_USD,
      ...(q.stopWait === true ? { stopWait: true } : {}),
    },
  };
}

const METHODS = Object.freeze({ card: '카드', cash: '현금' });
export const isCollected = (day) => day.state === 'none' || day.state === 'got' || day.state === 'missed';
/** 지금까지 현장에서 받은 돈 */
export const collectedKRW = (quote) => quote.days.reduce((sum, day) => sum + (day.state === 'got' ? day.balanceKRW : 0), 0);
/** 아직 받을 잔금 */
export const dueKRW = (quote) => quote.days.reduce((sum, day) => sum + (day.state === 'due' ? day.balanceKRW : 0), 0);
/** 손님이 안 와서 못 받은 잔금 */
export const missedKRW = (quote) => quote.days.reduce((sum, day) => sum + (day.state === 'missed' ? day.balanceKRW : 0), 0);
export const nextDay = (quote) => quote.days.find((day) => day.state === 'due') || null;

/**
 * 한 걸음. 바뀐 칸만 돌려준다. 이미 된 일을 또 시키면 같은 답을 주고 아무것도 바꾸지 않는다(답이 끊겨 다시 눌러도 두 번 되지 않게).
 * @returns {{ ok: true, patch: Record<string, any>|null } | { ok: false, code: string, error: string }}
 */
export function stepQuote(quote, action, { date, method, nowMs, by, online = false, other = false } = {}) {
  const at = { updatedAtMs: nowMs, updatedBy: by };
  const later = no('STATE', '그사이 이 견적이 바뀌었어요. 새로 읽고 다시 봐 주세요.');
  if (action === 'sent') {
    if (quote.status === 'sent') return { ok: true, patch: null };
    return quote.status === 'draft' ? { ok: true, patch: { status: 'sent', sentAtMs: nowMs, ...at } } : later;
  }
  if (action === 'deposit') {
    if (quote.status === 'paid' || quote.status === 'done') return { ok: true, patch: null };
    // 손님이 링크로 냈으면(online) 운영자가 '보냈어요'를 아직 안 눌렀어도 받은 것이다.
    // 그만둔 견적에 뒤늦게 들어온 돈은 저절로 되살리지 않고, 운영자가 보고 눌러 되살린다.
    // 링크 돈을 돌려준 뒤 다른 길로 받은 보증금(other)은 적을 수 있다.
    if (quote.pay && quote.pay.state === 'refunded' && !other) return no('REFUNDED', '보증금을 이미 돌려준 견적이에요. 다시 하려면 새 견적을 만들어 주세요.');
    if (!(online ? ['draft', 'sent'] : ['sent', 'canceled']).includes(quote.status)) return later;
    return { ok: true, patch: { status: quote.days.every(isCollected) ? 'done' : 'paid', depositAtMs: nowMs, depositBy: by, ...at } };
  }
  if (action === 'cancel') {
    if (quote.status === 'canceled') return { ok: true, patch: null };
    if (quote.status === 'paid' || quote.status === 'done') return no('DEPOSIT_IN', '보증금을 받은 견적이에요. 돈을 돌려드리는 일이 먼저라 여기서 그만둘 수 없어요.');
    return { ok: true, patch: { status: 'canceled', canceledAtMs: nowMs, ...at } };
  }
  const i = quote.days.findIndex((day) => day.date === date);
  if (i < 0) return no('DATE', '그 날짜가 이 견적에 없어요.');
  if (quote.status !== 'paid' && quote.status !== 'done') return later;
  const day = quote.days[i];
  let next;
  if (action === 'collect') {
    if (!Object.hasOwn(METHODS, method)) return no('METHOD', '카드인지 현금인지 골라 주세요.');
    if (day.state === 'got' && day.method === method) return { ok: true, patch: null };
    if (day.state !== 'due') return later;
    next = { ...day, state: 'got', method, atMs: nowMs, by };
  } else if (action === 'missed') {
    if (day.state === 'missed') return { ok: true, patch: null };
    if (day.state !== 'due') return later;
    next = { ...day, state: 'missed', atMs: nowMs, by };
  } else if (action === 'undo') {
    if (day.state === 'due') return { ok: true, patch: null };
    if (day.state === 'none') return later;
    next = { date: day.date, place: day.place, balanceKRW: day.balanceKRW, state: 'due' };
  } else return no('ACTION', '모르는 일이에요.');
  const days = quote.days.map((item, at2) => (at2 === i ? next : item));
  return { ok: true, patch: { days, status: days.every(isCollected) ? 'done' : 'paid', ...at } };
}

export const quoteBookingId = (id, i) => `MANUAL-${id}-${i + 1}`;

const CAR = { staria_9: '스타리아 9인승', sprinter: '스프린터', bus: '버스' };
/** 시각, 타고 내리는 곳, 차, 짐. 그날 이동이 둘이면 둘째부터는 메모에 적는다. */
function rideFields(quote, rides) {
  const [first] = rides;
  const at = (words, ko) => (ko && ko !== words ? `${words} (${ko})` : words);
  const line = (ride) => `${ride.time}${ride.arrival ? ' 도착 편' : ''} ${[at(ride.from, ride.fromKo), at(ride.to, ride.toKo)].filter(Boolean).join(' → ')}`.trim();
  const stops = rides.flatMap((ride) => ride.stops || []).map((stop) => `${at(stop.name, stop.ko)} ${stop.minutes}분`);
  return {
    pickupTime: first.time, pickupLocation: at(first.from, first.fromKo), dropoffLocation: at(first.to, first.toKo), vehicleType: CAR[quote.vehicle] || '', requireCarSeat: quote.childSeats > 0,
    memo: [first.arrival ? '적힌 시각은 비행기 도착 시각이에요' : '', rides.length > 1 ? `이날 이동: ${rides.map(line).join(', ')}` : '', stops.length ? `들르는 곳: ${stops.join(', ')}` : '', Number.isInteger(quote.bags) ? `캐리어 ${quote.bags}개` : '', quote.childSeats ? `카시트 ${quote.childSeats}개` : ''].filter(Boolean).join('. '),
  };
}

/** 보증금이 들어오면 예약 캘린더에 넣을 예약. 날마다 하나. 손으로 넣은 예약과 같은 꼴이고, 그날 받을 잔금만 더 있다. */
export function quoteBookings(id, quote) {
  const cents = splitCents(quote.depositUsdCents, quote.days.length);
  return quote.days.map((day, i) => {
    const ref = quoteBookingId(id, i);
    const rides = (quote.rides || []).filter((ride) => ride.date === day.date); // 문의에서 채운 견적에만 있다
    return {
      id: ref,
      data: {
        bookingRef: ref, orderID: ref, createdBy: 'admin', quoteId: id,
        tourDate: day.date, payerName: quote.guestName, userEmail: '', paxCount: quote.pax,
        productType: day.place || '견적 차량', status: 'confirmed', adminStatus: 'confirmed', pickupLocation: '',
        ...(quote.guestEmail ? { guestEmail: quote.guestEmail, salesChannel: 'direct' } : {}),
        vehicleType: '', driver: '', memo: '', tourDuration: 10, extraCharge: 30000, requireCarSeat: false, requirePicket: false,
        ...(rides.length ? rideFields(quote, rides) : {}),
        amountUSD: cents[i] / 100, // 이날 몫의 보증금. 잔금은 원화로 따로 적는다
        balanceDueKRW: day.balanceKRW,
      },
    };
  });
}

/** 잔금을 받거나 되돌릴 때 그날 예약에 함께 적을 것. */
export function bookingBalance(day) {
  return day.state === 'got' ? { balancePaidKRW: day.balanceKRW, balancePaidMethod: day.method, balancePaidAtMs: day.atMs } : { balancePaidKRW: 0, balancePaidMethod: '', balancePaidAtMs: null };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE = {
  en: (m, d) => `${MONTHS[m - 1]} ${d}`,
  ja: (m, d) => `${m}月${d}日`,
  zh: (m, d) => `${m}月${d}日`,
  ko: (m, d) => `${m}월 ${d}일`,
};
/** 가는 길에 잠깐 들르는 곳(스키 빌리는 가게 같은 곳)에서 기다리는 시간. 견적에서 고른 경우에만 글과 결제 화면에 나온다. */
export const STOP_WAIT = Object.freeze({
  en: 'Short stops on the way, such as a ski rental shop, include up to 30 minutes of waiting each time. After that it is KRW 15,000 for every extra 30 minutes.',
  ja: '途中の立ち寄り（スキーレンタル店など）は、1回につき30分までの待ち時間を含みます。30分を超えると、30分ごとに15,000ウォンが加算されます。',
  zh: '途中短暂停留（例如滑雪租赁店），每次包含30分钟等候时间。超过后每30分钟加收15,000韩元。',
  ko: '가는 길에 스키 빌리는 가게 같은 곳에 들르면 한 번에 30분까지 포함이에요. 넘으면 30분마다 15,000원이에요.',
});
const LETTER = {
  en: {
    subject: 'Your CocoTrip price and deposit',
    body: (v) => [`Hi ${v.name},`, 'Thank you for choosing CocoTrip. Here is your final price for a private car with a driver.',
      [`Total: KRW ${v.total} (tax included)`, `Deposit now: KRW ${v.deposit} (US${v.usd}) by PayPal`, ...v.days.map((d) => `${d.date}: KRW ${d.krw} on the day, by card or cash`)].join('\n'),
      ...(v.stopWait ? [STOP_WAIT.en] : []),
      `Your booking is confirmed once we receive the deposit. You can pay it here:\n${v.link}`, 'If anything is unclear, just reply to this message.', 'CocoTrip'],
    link: '[deposit link]',
  },
  ja: {
    subject: 'CocoTrip 最終料金と予約金のご案内',
    body: (v) => [`${v.name} 様`, 'CocoTripをお選びいただきありがとうございます。ドライバー付き専用車の最終料金をご案内します。',
      [`合計: ${v.total}ウォン（税込）`, `今お支払いいただく予約金: ${v.deposit}ウォン（US${v.usd}）PayPal`, ...v.days.map((d) => `${d.date}: 当日 ${d.krw}ウォン（カードまたは現金）`)].join('\n'),
      ...(v.stopWait ? [STOP_WAIT.ja] : []),
      `予約金を確認した時点でご予約が確定します。こちらからお支払いください。\n${v.link}`, 'ご不明な点は、このメッセージにそのままご返信ください。', 'CocoTrip'],
    link: '[予約金リンク]',
  },
  zh: {
    subject: 'CocoTrip 最终价格与订金',
    body: (v) => [`${v.name}，您好：`, '感谢您选择CocoTrip。以下是含司机专车的最终价格。',
      [`总价：${v.total}韩元（含税）`, `现在支付订金：${v.deposit}韩元（US${v.usd}），通过PayPal`, ...v.days.map((d) => `${d.date}：当天支付${d.krw}韩元（刷卡或现金）`)].join('\n'),
      ...(v.stopWait ? [STOP_WAIT.zh] : []),
      `收到订金后，您的预订即确认。请通过以下链接支付：\n${v.link}`, '如有疑问，直接回复此消息即可。', 'CocoTrip'],
    link: '[订金链接]',
  },
  ko: {
    subject: '코코트립 마지막 금액과 보증금',
    body: (v) => [`${v.name} 님, 안녕하세요.`, '코코트립을 골라 주셔서 고맙습니다. 기사님이 함께하는 전용 차의 마지막 금액이에요.',
      [`전체: ${v.total}원 (세금 포함)`, `지금 낼 보증금: ${v.deposit}원 (${v.usd}), PayPal`, ...v.days.map((d) => `${d.date}: 그날 ${d.krw}원, 카드나 현금`)].join('\n'),
      ...(v.stopWait ? [STOP_WAIT.ko] : []),
      `보증금이 들어오면 예약이 확정돼요. 여기서 내실 수 있어요.\n${v.link}`, '궁금한 것은 이 글에 그대로 답해 주세요.', '코코트립'],
    link: '[보증금 링크]',
  },
};

/** 손님께 갈 글과 그 한국어 뜻. 같은 값으로 만들어 뜻이 어긋나지 않는다. */
export function quoteLetter(quote, link = '') {
  const write = (language) => {
    const copy = LETTER[language];
    const day = (date) => DATE[language](Number(date.slice(5, 7)), Number(date.slice(8, 10)));
    return {
      subject: copy.subject,
      text: copy.body({
        name: quote.guestName, total: krwText(quote.totalKRW), deposit: krwText(quote.depositKRW), usd: usdText(quote.depositUsdCents), link: link || copy.link, stopWait: quote.stopWait === true,
        days: quote.days.filter((d) => d.balanceKRW > 0).map((d) => ({ date: day(d.date), krw: krwText(d.balanceKRW) })),
      }).join('\n\n'),
    };
  };
  return { guest: write(quote.language), korean: write('ko') };
}
