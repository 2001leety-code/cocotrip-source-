/**
 * 운영 앱(CocoTrip Control) 알림의 제목과 글 — "무엇에 대한 알림인지" (2026-12-25, 운영자: "알람에서 뭐에대한건지 못올려?").
 *
 * 알림은 잠금 화면에 뜨고 구글(FCM)을 거쳐 간다. 그래서 막을 말이 아니라 "실을 수 있는 것"만 정해 둔다:
 *   - 종류, 우리 상품 이름, 날짜, 인원, 결제 금액, 지역 이름(dispatch-area.js 표의 글자만 — 호텔·주소는 안 나온다)
 *   - 손님이 쓴 글에서는 아래 TOPICS 의 우리 이름표만. 손님 글 자체·이름·전화·메일·예약번호는 싣지 않는다.
 *   - 왓츠앱은 이름표만(날짜·인원·지역도 빼기): 처리방침 제1조가 "그 알림에는 글, 전화번호, 사용자 번호를 넣지 않습니다"라고 약속한다.
 * 모르는 칸은 빼고, 지어내지 않는다. 무엇을 읽다 실패해도 null 을 돌려준다 → 예전 고정 문구로 간다(알림은 늦지 않는다).
 */
import { discordSafeText } from './discord-safe-text.js';
import { dispatchArea } from './dispatch-area.js';
import { customerServiceLabel } from './customer-labels.js';
import { bookingPickupTime } from './pickup-time.js';
import { openOwnerRef, sealOwnerRef } from './owner-alert-ref.js';
import { ADMIN_SCREENS, PAYMENT_ALERT_TITLES, usdText, krwText } from './payment-alert-text.js';

export const OWNER_VIEW_TIMEOUT_MS = 2500;
const TITLE_MAX = 60;
const BODY_MAX = 280; // 앱은 300자에서 자른다(OwnerPush.java MAX_TEXT).
const TEXT_MAX = 2000;
const str = (v) => (typeof v === 'string' ? v : '');

/** 손님 글 → 우리 이름표. 앞에 있는 것이 제목이 된다. 건강·종교처럼 민감한 이름표는 만들지 않는다. */
const TOPICS = [
  ['취소·환불', /\bcancel|\brefund|취소|환불|キャンセル|返金|取消|退款/i],
  ['놓고 내린 물건', /\blost\b|\bleft (?:my|our|it|something)\b|분실|두고 내|놓고 내|忘れ物|落とし物|遗失|遗忘|落在/i],
  ['날짜·시간 변경', /\breschedul|\b(?:change|move|postpone)\b.{0,30}\b(?:date|time|day|booking|reservation|pick-?up)\b|변경|바꾸|変更|改期|更改/i],
  ['공항 픽업', /\bairport\b|공항|空港|机场|機場|接机|接機|\bICN\b|\bGMP\b/i],
  ['공연 이동', /\bconcert|\bk-?pop\b|콘서트|공연|コンサート|ライブ|演唱会|演唱會/i],
  ['스키장', /\bski\b|\bskiing\b|\bsnowboard|\bski resort|스키|スキー|滑雪/i],
  ['투어', /\btours?\b|\bday trip|\bsightseeing|투어|관광|ツアー|観光|旅游|一日游|\bDMZ\b/i],
  ['차량 대절', /\bcharter|\bprivate (?:car|van|driver|transfer|vehicle)|\bminibus\b|차터|대절|전세|貸切|チャーター|包车|包車/i],
  ['요금·견적', /\bprices?\b|\bpricing\b|\bcosts?\b|\bquot(?:e|ation)|\bhow much\b|요금|가격|얼마|견적|料金|値段|いくら|見積|价格|價格|多少钱|报价|费用/i],
  ['결제', /\bpay(?:ment|ing)?\b|\bpaypal\b|\bcredit card|결제|입금|支払|決済|付款|支付/i],
  ['카시트', /\b(?:car|child|baby|infant|booster|toddler)[ -]?seats?\b|\bbooster\b|카시트|유아용? ?시트|チャイルドシート|ベビーシート|儿童座椅|安全座椅|兒童座椅/i],
  ['짐', /\bluggage|\bsuitcases?\b|\bbaggage|수하물|캐리어|짐(?=[이을은도 ]|$)|荷物|スーツケース|行李/i],
  ['기사님', /\bdrivers?\b|기사님|ドライバー|運転手|司机/i],
  ['예약 확인', /\bbooking|\breserv(?:e|ation)|\bconfirm|예약|予約|预订|預訂|预约/i],
];
export function guestTopics(text, max = 3) {
  const sample = ownWords(text);
  return sample ? TOPICS.filter(([, re]) => re.test(sample)).map(([name]) => name).slice(0, max) : [];
}

/** 메일의 인용(앞에 주고받은 글)은 빼고 이번에 쓴 글만 본다. */
function ownWords(text) {
  const lines = str(text).slice(0, TEXT_MAX * 2).split('\n');
  const quoted = lines.findIndex((line) => /^\s*>|^\s*On .{5,200} wrote:\s*$|^-{2,}\s*(?:Original|Forwarded) Message|^\s*\d{4}년 .{5,120} (?:작성|님이 작성)/i.test(line));
  return (quoted >= 0 ? lines.slice(0, quoted) : lines).join('\n').slice(0, TEXT_MAX);
}

// ── 날짜 ──
const WEEK = '일월화수목금토';
const ISO = /(?<!\d)(20\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?!\d)/;
function koDay(y, m, d, now) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return '';
  const year = new Date(now + 9 * 3_600_000).getUTCFullYear();
  return `${y === year ? '' : `${y}년 `}${m}월 ${d}일(${WEEK[date.getUTCDay()]})`;
}
/** "2026-12-30" · "2026-12-30 → 2027-01-02" → 읽기 쉬운 날짜. 날짜가 없으면 빈 글. */
export function koDates(value, now) {
  const found = [...str(value).matchAll(new RegExp(ISO, 'g'))].slice(0, 2).map((m) => koDay(+m[1], +m[2], +m[3], now)).filter(Boolean);
  return [...new Set(found)].join(' → ');
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY = '(0?[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?(?!\\d)';
/** 생년월일·여권 날짜일 수 있는 글. 하나라도 있으면 그 글의 날짜는 아예 읽지 않는다. */
const PERSONAL_DAY = /생년|생일|태어|출생|여권|비자|만료|만\s?\d+\s?세|\d+\s?살|birth|\bborn\b|\bd\.?o\.?b\b|passport|\bvisa\b|expir|\bvalid (?:until|thru|through)|years? old|\baged?\b|生年月日|誕生|生まれ|パスポート|旅券|有効期|歳|出生|生日|护照|護照|签证|簽證|有效期|岁|歲/i;
const AHEAD_MS = 550 * 86_400_000;
/**
 * 글 속의 날짜. 여행 날짜가 분명할 때만 말한다: 글에 날짜가 꼭 하나이고, 생년월일·여권 이야기가 없고, 오늘부터 1년 반 안이다.
 * 12/30 처럼 나라마다 다르게 읽는 꼴은 안 읽는다. 조금이라도 헷갈리면 빈 글.
 */
function dayInText(text, now) {
  if (PERSONAL_DAY.test(text)) return '';
  const found = [];
  let rest = text;
  const take = (re, pick) => { rest = rest.replace(new RegExp(re, 'gi'), (...m) => { found.push(pick(m)); return ' | '; }); };
  const month = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const YEAR = '(?:,?\\s*((?:19|20)\\d\\d)(?!\\d))?';
  take('(?<!\\d)((?:19|20)\\d\\d)[-./](\\d{1,2})[-./](\\d{1,2})(?!\\d)', (m) => [+m[1], +m[2], +m[3]]);
  take('(?:(?<!\\d)((?:19|20)?\\d\\d)\\s?[년年]\\s?)?(?<!\\d)(1[0-2]|0?[1-9])\\s?[월月]\\s?(3[01]|[12]\\d|0?[1-9])\\s?[일日号號]', (m) => [m[1] ? +m[1] : 0, +m[2], +m[3]]);
  take(`\\b${MONTH}\\s+${DAY}${YEAR}`, (m) => [+(m[3] || 0), month(m[1]), +m[2]]);
  take(`\\b${DAY}\\s+(?:of\\s+)?${MONTH}${YEAR}`, (m) => [+(m[3] || 0), month(m[2]), +m[1]]);
  const days = [...new Set(found.map((d) => d.join('-')))];
  // 해가 따로 떨어져 있거나(1990 …) 숫자 날짜가 더 있으면 어느 날인지 모른다.
  if (days.length !== 1 || /(?<!\d)(?:19|20)\d\d(?!\d)|\d{1,2}[-./]\d{1,2}[-./]\d{2,4}/.test(rest)) return '';
  const [y, m, d] = found[0];
  if (!y) return koDay(2028, m, d, now) ? `${m}월 ${d}일` : ''; // 2028 = 2월 29일이 있는 해
  const at = Date.UTC(y, m - 1, d);
  return at >= now - 2 * 86_400_000 && at <= now + AHEAD_MS ? koDay(y, m, d, now) : '';
}
function peopleInText(text) {
  const m = /(?<![\d.,-])([1-9]\d?)\s*(?:people|persons?|pax|passengers?|adults?|of us|명|人|位)(?![a-z])/i.exec(text);
  return m ? `${+m[1]}명` : '';
}

const area = (value) => { try { return dispatchArea(str(value)); } catch { return ''; } };
/** 지역 이름만. 한쪽을 모르면 아는 쪽만 말한다. */
function route(from, to) {
  const a = area(from);
  const b = area(to);
  if (a && b) return a === b ? a : `${a} → ${b}`;
  return a ? `${a}에서` : b ? `${b}까지` : '';
}
/** 우리 상품표에 있는 이름만 — 관리자나 손님이 손으로 쓴 이름은 뺀다. */
function product(booking) {
  const raw = (str(booking.product) || str(booking.productType)).trim();
  if (!raw) return '';
  const label = customerServiceLabel(booking, 'ko');
  return label && label !== raw && label !== customerServiceLabel({}, 'ko') ? label.slice(0, 40) : '';
}
function people(...values) {
  const n = values.map(Number).find((v) => Number.isInteger(v) && v > 0 && v < 1000);
  return n ? `${n}명` : '';
}
const join = (...parts) => parts.filter(Boolean).join(' · ');
const lines = (...parts) => parts.filter(Boolean).join('\n');

const EMAIL = /[^\s<>()@]+@[^\s<>()@]+/;
const LINK = /https?:|www\./i;
const NUMBER = /\b(?:CT|INQ|MOOD|MANUAL|TEST|ADMIN-BYPASS)-[\w-]{3,}/; // 예약번호·문의 번호는 글에 싣지 않는다
const PATH = /^\/admin\/[a-z-]+(?:\?(?:focus|date|inbox|chat|tab)=[\w.%-]{1,200})?$/;
/** 마지막 문. 꼴이 이상하면 통째로 버린다(고정 문구로 간다). 저장된 줄을 다시 읽을 때도 같은 문을 지난다. */
export function safeOwnerView(view) {
  if (!view || typeof view !== 'object') return null;
  const title = str(view.title).trim();
  const body = str(view.body).trim();
  const path = str(view.path);
  if (!title || !body || title.length > TITLE_MAX || body.length > BODY_MAX || !PATH.test(path)) return null;
  const all = `${title}\n${body}`;
  const numbers = all.replace(/\d{1,3}(?:,\d{3})+/g, '').match(/\+?\d[\d ().-]{7,}\d/g) || [];
  if (EMAIL.test(all) || LINK.test(all) || NUMBER.test(all) || /[<>]/.test(all) || numbers.some((n) => n.replace(/\D/g, '').length > 8)) return null;
  return { title, body, path };
}
const OPENS = /^(\/admin\/[a-z-]+)\?((?:focus|inbox|chat)=[\w.%-]{1,200})$/;
/** 장부에 남길 꼴: 어느 예약·문의인지는 잠가서 ref 에 둔다. */
export function sealOwnerView(view, secret) {
  const safe = safeOwnerView(view);
  const target = safe && OPENS.exec(safe.path);
  if (!target) return safe;
  const ref = sealOwnerRef(target[2], secret);
  return { ...safe, path: target[1], ...(ref ? { ref } : {}) };
}
/** 관리자가 목록을 열 때만 쓴다. */
export function openOwnerView(view, secret) {
  const safe = safeOwnerView(view);
  const target = safe && view.ref ? openOwnerRef(view.ref, secret) : '';
  return target ? safeOwnerView({ ...safe, path: `${safe.path}?${target}` }) || safe : safe;
}
/** 급한 일 쪽지에서도 예약번호는 잠근다. */
export function sealOwnerNote(note, secret) {
  if (!note) return null;
  const { ref, ...rest } = note;
  const sealed = ref ? sealOwnerRef(ref, secret) : '';
  const kept = { ...rest, ...(sealed ? { ref: sealed } : {}) };
  return Object.keys(kept).length ? kept : null;
}
const cut = (value, max) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const make = (title, body, path) => safeOwnerView({ title: cut(title, TITLE_MAX), body: cut(body, BODY_MAX), path });

// ── 예약 ──
function tripLine(b, now) {
  const time = (() => { try { return bookingPickupTime(b) || ''; } catch { return ''; } })();
  const day = koDates(str(b.tourDate) || str(b.dateStart) || str(b.bookingDate), now);
  return join(day && time ? `${day} ${time}` : day, route(b.pickupLocation, b.dropoffLocation), people(b.paxCount, b.passengers));
}
const bookingPath = (ref) => (/^[\w-]{1,80}$/.test(str(ref)) ? `/admin/all-bookings?focus=${ref}` : '/admin/all-bookings');
const READ = '눌러서 읽어 보세요.';

export function bookingView(id, b, now, pending = false) {
  const waits = pending && str(b.status).toUpperCase() !== 'CONFIRMED';
  const usd = usdText(b.amountUSD || b.priceUSD);
  return make(join(waits ? '새 예약, 입금 확인 필요' : '새 예약', product(b)),
    lines(tripLine(b, now), b.parentOrderID ? '장바구니로 함께 산 예약이 더 있을 수 있어요.' : usd || krwText(b.amountKRW || b.priceKRW)) || '눌러서 예약을 확인해 주세요.', bookingPath(str(b.bookingRef) || id));
}
export function moodView(id, b, now) {
  const time = /^\d{2}:\d{2}$/.test(str(b.startTime)) ? b.startTime : '';
  const place = (v) => (v && typeof v === 'object' ? str(v.address) || str(v.name) || str(v.label) : v);
  const from = b.breakdown || {};
  return make('새 예약 · MOOD', join([koDates(b.date, now), time].filter(Boolean).join(' '), route(place(from.origin), place(from.destination)))
    || '눌러서 예약을 확인해 주세요.', bookingPath(id));
}

// ── 문의 ──
/** detail = 글 속 날짜·지역·인원도 말해도 되는 길(왓츠앱은 안 된다). */
function guestTextView(name, text, path, now, detail) {
  const [first, ...rest] = guestTopics(text);
  const words = ownWords(text);
  const facts = detail ? [dayInText(words, now), area(words), peopleInText(words)].filter(Boolean).join(', ') : '';
  return make(first ? `${name} · ${first}` : `새 ${name}`, lines(facts ? `글에 적힌 것: ${facts}` : '', rest.length ? `함께 물은 것: ${rest.join(', ')}` : '') || READ, path);
}
const QUOTES = { bus: '대형버스', tour_custom: '맞춤 투어', charter: 'AI 일정 차량' };
export function quoteView(id, q, now) {
  const wizard = q.wizardSnapshot && typeof q.wizardSnapshot === 'object' ? q.wizardSnapshot : {};
  const kind = Object.hasOwn(QUOTES, str(q.vehicle)) ? QUOTES[q.vehicle] : '';
  const days = koDates(`${str(q.eventDate)} ${str(wizard.endDate)}`, now) || dayInText(str(q.eventDate), now);
  const topics = guestTopics(q.details);
  return make(join('견적 문의', kind), lines(
    join(days, route(wizard.origin || wizard.address, wizard.destinationCustom || wizard.destinationKey || q.region), people(q.pax)),
    topics.length ? `물은 것: ${topics.join(', ')}` : '') || READ, `/admin/claims?focus=${id}`);
}
export function ticketView(_id, t) {
  const topics = guestTopics(t.issue);
  return make(join(['high', 'urgent', 'critical'].includes(str(t.priority)) ? '급한 손님 문의' : '손님 문의', topics[0]),
    topics.length > 1 ? `함께 적힌 것: ${topics.slice(1).join(', ')}` : READ, '/admin/ops?tab=review');
}
const NOT_TEXT = { image: '사진', video: '동영상', audio: '음성', document: '파일', location: '위치', contacts: '연락처', sticker: '스티커' };
export function inboxView(id, m, now) {
  const path = `/admin/ai-center?inbox=${id}`;
  if (m.channel !== 'whatsapp') return guestTextView('메일', `${str(m.subject)}\n${str(m.text)}`, path, now, true);
  const other = Object.hasOwn(NOT_TEXT, str(m.kind)) ? NOT_TEXT[m.kind] : '';
  return other ? make(`왓츠앱 문의 · ${other}`, '글이 아니라 다른 것을 보내셨어요. 눌러서 확인해 주세요.', path) : guestTextView('왓츠앱 문의', m.text, path, now, false);
}
export const chatView = (id, text, now) => guestTextView('사이트 채팅', text, `/admin/ai-center?chat=${encodeURIComponent(id)}`, now, true);

// ── 급한 일(owner_alerts) ──
const ALERT_TITLE = { cancellation: '예약 취소', refund: '취소·환불', payment_issue: '결제 확인', booking_change: '예약 변경', driver_unassigned: '기사님 미정' };
const MONEY = ['환불할 금액', '환불액', '이번 환불', '받은 금액', '들어온 돈', '금액'];
/**
 * 텔레그램 글 → 기록에 남길 짧은 쪽지. 디스코드와 같은 문(discordSafeText)을 지난 줄만 읽으므로 이름·연락처·손님 글은 들어오지 않는다.
 * 읽을 것이 없거나 실패하면 null.
 */
export function ownerAlertNote(html) {
  try {
    if (typeof html !== 'string' || !html) return null;
    const out = discordSafeText(html).split('\n').slice(0, -1); // 끝 줄 = 관리자 주소
    const heads = out.filter((line) => /^\*\*.+\*\*$/.test(line)).map((line) => line.slice(2, -2).replace(/^[^\p{L}\p{N}[]+/u, '').trim());
    const facts = new Map(out.map((line) => /^([^:]{1,20}): (.+)$/.exec(line)).filter(Boolean).map((m) => [m[1], m[2]]));
    const todoAt = out.indexOf('지금 하실 일');
    const money = MONEY.find((label) => facts.has(label));
    const link = /href="https:\/\/cocotripkr\.com(\/admin\/[a-z-]+)"/.exec(html.slice(Math.max(0, html.indexOf('지금 하실 일'))));
    const note = {
      what: heads.find((h) => PAYMENT_ALERT_TITLES.has(h)) || '', // 우리 문장만. 다른 첫 줄은 잠금 화면에 올리지 않는다
      mood: heads.some((h) => h.startsWith('MOOD 예약')),
      ref: facts.get('예약번호') || '',
      count: out.filter((line) => /^- /.test(line)).length,
      date: facts.get('날짜') || '',
      product: facts.get('상품') || '',
      money: money ? `${money} ${facts.get(money)}` : '',
      todo: todoAt >= 0 ? (out[todoAt + 1] || '').replace(/^1\. /, '') : '',
      screen: link && Object.values(ADMIN_SCREENS).includes(link[1]) ? link[1] : '',
    };
    const kept = Object.fromEntries(Object.entries(note).filter(([, v]) => v).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 160) : v]));
    return Object.keys(kept).length ? kept : null;
  } catch { return null; }
}

/** booking = 예약번호로 찾은 우리 예약(못 찾으면 null). */
export function alertView(kind, note, booking, now) {
  if (!Object.hasOwn(ALERT_TITLE, kind)) return null;
  const n = note && typeof note === 'object' ? note : {};
  const b = booking || {};
  const name = product(b) || str(n.product);
  const day = koDates(n.date, now);
  const trip = tripLine(b, now);
  const isoDay = ISO.exec(str(b.tourDate) || str(b.dateStart) || str(n.date));
  const calendar = isoDay ? `/admin/calendar?date=${isoDay[0]}` : '/admin/calendar';
  if (kind === 'driver_unassigned') {
    if (n.count > 1) return make(`기사님 미정 · 예약 ${n.count}건`, '기사님이 아직 없어요. 배차를 확인해 주세요.', '/admin/calendar');
    return make(join(ALERT_TITLE[kind], name), lines(trip || day, '기사님이 아직 없어요. 다시 배차해 주세요.'), calendar);
  }
  const screen = n.screen === ADMIN_SCREENS['예약 캘린더'] ? calendar : n.screen && n.screen !== ADMIN_SCREENS['모든 예약'] ? n.screen : bookingPath(n.ref);
  if (kind === 'payment_issue') {
    if (!n.what && !n.ref && !n.product) return null;
    // 무슨 일인지가 제목이다. 제목 칸을 넘으면 글의 첫 줄로 내린다.
    const what = str(n.what);
    const short = Boolean(what) && what.length <= 34;
    return make(short ? what : join(ALERT_TITLE[kind], name), lines(short ? '' : what, join(short ? name : '', trip || day, str(n.money)), n.todo ? `하실 일: ${n.todo}` : '') || '눌러서 확인해 주세요.', screen);
  }
  const changed = kind === 'booking_change' && day.includes('→') ? `날짜: ${day}` : '';
  const mood = n.mood === true ? 'MOOD' : '';
  return make(join(ALERT_TITLE[kind], name || mood), lines(changed, changed ? join(route(b.pickupLocation, b.dropoffLocation), people(b.paxCount, b.passengers)) : trip || day,
    str(n.money), n.what && kind === 'refund' ? n.what : '') || '눌러서 확인해 주세요.', kind === 'refund' ? screen : bookingPath(n.ref));
}

// ── 읽기 ──
const BOOKING_FIELDS = ['status', 'product', 'productType', 'memo', 'tourDate', 'dateStart', 'bookingDate', 'startTime', 'pickupTime', 'airport', 'paxCount', 'passengers',
  'pickupLocation', 'dropoffLocation', 'amountUSD', 'amountKRW', 'priceUSD', 'priceKRW', 'bookingRef', 'parentOrderID'];
/** 알림 글을 만들 때만 읽는 칸. 손님 글(details·issue·text·subject)은 이름표를 고르는 데만 쓰고 어디에도 남기지 않는다. */
export const OWNER_VIEW_FIELDS = Object.freeze({
  pending_bookings: BOOKING_FIELDS,
  bookings: BOOKING_FIELDS,
  mood_bookings: ['date', 'startTime', 'breakdown'],
  charter_inquiries: ['vehicle', 'eventDate', 'pax', 'region', 'wizardSnapshot', 'details'],
  cs_tickets: ['priority', 'issue'],
  external_inbox_messages: ['channel', 'kind', 'subject', 'text'],
  messages: ['from', 'text', 'ts'],
});

async function readOne({ db, documentId }, name, id) {
  const snap = await db.collection(name).where(documentId, '==', id).select(...OWNER_VIEW_FIELDS[name]).limit(1).get();
  return snap.docs[0] ? snap.docs[0].data() : null;
}
async function lastGuestText({ db }, sessionId) {
  const snap = await db.collection('chat_sessions').doc(sessionId).collection('messages').orderBy('ts', 'desc').select(...OWNER_VIEW_FIELDS.messages).limit(5).get();
  const row = snap.docs.map((doc) => doc.data()).find((m) => m.from === 'customer');
  return row ? row.text : '';
}

async function build(services, source, id, data, now, secret) {
  if (source === 'owner_alerts') {
    const note = data.note && typeof data.note === 'object' ? data.note : null;
    const opened = note ? openOwnerRef(note.ref, secret) : '';
    const ref = /^[\w-]{1,80}$/.test(opened) ? opened : '';
    const booking = ref ? await readOne(services, 'bookings', ref) || await readOne(services, 'pending_bookings', ref) : null;
    return alertView(data.kind, note && { ...note, ref }, booking, now);
  }
  if (source === 'chat_sessions') return chatView(id, await lastGuestText(services, id), now);
  const row = await readOne(services, source, id);
  if (!row) return null;
  if (source === 'pending_bookings') return bookingView(id, row, now, true);
  if (source === 'bookings') return bookingView(id, row, now);
  if (source === 'mood_bookings') return moodView(id, row, now);
  if (source === 'charter_inquiries') return quoteView(id, row, now);
  if (source === 'cs_tickets') return ticketView(id, row);
  if (source === 'external_inbox_messages') return inboxView(id, row, now);
  return null;
}

/** 절대 throw 하지 않고 정한 시간을 넘기지 않는다. null = 예전 고정 문구로 보낸다. */
export async function loadOwnerView(services, source, id, data, now, { secret = '', timeoutMs = OWNER_VIEW_TIMEOUT_MS } = {}) {
  let timer;
  try {
    return await Promise.race([
      build(services, source, id, data, now, secret).catch(() => null),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
  } catch { return null; } finally { clearTimeout(timer); }
}
