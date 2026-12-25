/**
 * 초대한 사장님이 올리는 배차 (2026-12-25). 우리 예약(bookings)과 섞지 않고 partner_dispatches 에 따로 둔다.
 *
 *   - 올릴 수 있는 일: 차와 기사님이 같은 회사(렌터카, 전세버스, 택시)에서 나오는 일만. 자가용은 고를 수 없고, 렌터카는 외국인 손님 이름으로
 *     빌린 차여야 한다. 서버는 회사를 직접 알아볼 수 없어, 올릴 때마다 사장님의 확인을 받아 때를 적고 확인이 없으면 거절한다(여객자동차 운수사업법 제34조, 제81조). 다른 회사의 차에 기사를 이어 주는 일은 돈을 받지 않아도 처벌된다.
 *   - 손님 이름과 연락처는 받지 않는다. 칸이 없고, 적는 글에 번호나 메일이 있으면 거절한다.
 *   - 기사님 한 분께 링크 하나. 문서 이름은 열쇠의 해시다. 기사님 번호는 열쇠와 섞은 해시로만 둔다(driver-offer.js 와 같다).
 *   - 수락 전에는 지역까지만, 정확한 주소는 수락한 기사님께만. 주소는 운행 7일 뒤, 기록은 30일 뒤 지운다.
 *   - 한 운행에 두 분이 확정되지 않게: 앞 배차가 살아 있으면 다시 올릴 수 없고, 통신이 끊겨 다시 누른 같은 요청은 새 배차를 만들지 않는다(key).
 *   - 사장님은 자기가 올린 것만 본다. 스위치 partner_dispatch_enabled 가 꺼져 있으면 어떤 길로도 열리지 않는다.
 *
 * nextAtMs 하나로 할 일을 찾는다: 10분 무응답 알림 → 답할 시간 끝 → 주소 지우기 → 기록 지우기.
 */
import { createHash, randomBytes } from 'node:crypto';
import { isCalendarDate, kstDatePlusDays, tourDateEndKstMs } from './calendar-date.js';
import { DISPATCH_APP_FLAG, DISPATCH_MEMBERS, PARTNER_FLAG, sessionLeftMs } from './dispatch-member-keys.js';
import { DRIVER_OFFER_PASSES, isOfferSecret, mobileOf, phoneHashOf, sha256 } from './driver-offer.js';
import { validPayKrw } from './driver-pay.js';
import { mapQuery, reminderText, rideReminder, stepNews, stepsOpen, takeStep } from './ride-day.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';

const ID_RE = /^[0-9a-f]{64}$/;
export const PARTNER_DISPATCHES = 'partner_dispatches';
const MINUTE = 60_000;
const DAY_MS = 86_400_000;
const OPEN_MS = 30 * MINUTE;
const NUDGE_MS = 10 * MINUTE;
const MAX_OPEN = 30; // 한 회사가 한꺼번에 기다리는 배차
const MAX_WRONG_PHONES = 5;
/** 차와 기사님이 함께 나오는 회사. 자가용은 일부러 없다. */
const CARRIERS = new Set(['rental', 'bus', 'taxi']);
const PAY_WHEN = { day: '운행한 날', next: '운행한 다음 날', month: '운행한 달 말일에' };

const RECORD_DAYS = 30;
const NOTE_DAYS = 30;
const clean = (value, max) => String(value || '').normalize('NFC').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max + 1);
/** 메일이나 전화번호. 주소의 번지와 우편번호는 지나간다. */
const hasContact = (text) => /@|\+\s?\d[\d\s().-]{6,}|(?<!\d)01[016789][\s().-]*\d{3,4}[\s().-]*\d{4}(?!\d)|(?<!\d)0\d{1,2}[\s().-]+\d{3,4}[\s.-]+\d{4}(?!\d)|(?<!\d)\(?\d{3}\)?([\s.-])\s?\d{3}\1\d{4}(?!\d)|\d{8,}/.test(text.normalize('NFKC'));
/** 지역은 카톡 글과 잠금 화면, 수락 전 화면에 나온다. 숫자는 "을지로3가", "제2터미널", "1호선", "3번 출구", "제3땅굴"처럼 지역 이름에 붙는 것만 받는다. 남은 숫자는 번지나 층, 호수, 전화번호로 본다. 숫자가 없어도 사는 집 이름은 받지 않는다. */
const HOME = /아파트|빌라|오피스텔|맨션|원룸|주택|지하(?!철|상가)|(?<![가-힣])[가나다라마바사]동(?![가-힣])|\b(?:apt|apartments?|villas?|room|unit|suite|floor|residence|condo)\b/i;
const hasStreet = (text) => HOME.test(text) || /\p{N}/u.test(text.normalize('NFKC').replace(/(?<=[가-힣])\d가(?=역|동|[^가-힣]|$)|제\s?\d\s?땅굴|(?<!\d)63빌딩|(?<![\d.])4[.·]?19(?=\s?(?:민주|묘지|기념))|(?<!\d)(?:제\s?)?\d\s?(?:여객\s?)?터미널|(?<!\d)\d{1,2}(?:호선|번\s?출구)|\bterminal\s?\d(?!\d)|\bT\d(?!\d)/gi, ' '));

/** 스위치 두 개가 다 켜져 있을 때만. 읽지 못하면 꺼짐. */
export async function partnerOn(db) {
  return (await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG)) && getFailClosedRuntimeFlag(db, PARTNER_FLAG);
}

function readForm(form, nowMs) {
  const f = form && typeof form === 'object' ? form : {};
  const trip = {
    to: clean(f.to, 20), from: clean(f.from, 20), pickup: clean(f.pickup, 120), dropoff: clean(f.dropoff, 120),
    date: String(f.date || ''), time: String(f.time || ''), pax: Number(f.pax), payKrw: Number(f.payKrw), payWhen: String(f.payWhen || ''), carrier: String(f.carrier || ''),
  };
  const bad = (code) => ({ code });
  if (!trip.to || !trip.from || trip.to.length > 20 || trip.from.length > 20) return bad('INVALID_AREA');
  if (!trip.pickup || !trip.dropoff || trip.pickup.length > 120 || trip.dropoff.length > 120) return bad('INVALID_ADDRESS');
  if ([trip.to, trip.from, trip.pickup, trip.dropoff].some(hasContact)) return bad('NO_GUEST_CONTACT');
  if ([trip.to, trip.from].some(hasStreet)) return bad('AREA_ONLY');
  if (!isCalendarDate(trip.date) || trip.date < kstDatePlusDays(nowMs) || trip.date > kstDatePlusDays(nowMs, 365)) return bad('INVALID_DATE');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trip.time) || startMs(trip) <= nowMs) return bad('INVALID_TIME');
  if (!Number.isInteger(trip.pax) || trip.pax < 1 || trip.pax > 60) return bad('INVALID_PAX');
  if (!validPayKrw(trip.payKrw)) return bad('PAY_REQUIRED');
  if (!Object.hasOwn(PAY_WHEN, trip.payWhen)) return bad('INVALID_PAY_WHEN');
  if (!CARRIERS.has(trip.carrier)) return bad('INVALID_CARRIER');
  if (f.confirmed !== trip.carrier) return bad(trip.carrier === 'rental' ? 'RENTAL_NOT_GUEST' : 'NOT_SAME_COMPANY'); // 회사 종류를 바꾸면 확인도 새로 받는다
  return { trip };
}
const startMs = ({ date, time }) => Date.parse(`${date}T${time}:00+09:00`);
const endMs = (one) => tourDateEndKstMs(one.date);

/** 답을 기다리거나 확정된 배차. 이런 배차가 있는 운행은 또 올리지 않는다. */
const liveUntil = (one) => Math.max(endMs(one), startMs(one) + 6 * 60 * MINUTE); // 밤늦은 운행은 자정이 지나도 아직 하는 중이다
const isLive = (one, nowMs) => (one.status === 'accepted' ? liveUntil(one) >= nowMs : one.status === 'sent' && one.expiresAtMs > nowMs);
const rideKey = (one) => JSON.stringify([one.date, one.time, one.pickup, one.dropoff].map((text) => text.replace(/[\s,.]/g, '').toLowerCase()));

const areaSummary = (one) => ({ date: one.date, lastDay: '', time: one.time, afterShow: false, pax: one.pax, from: one.from, to: one.to, ask: [] });
const seenKey = (one, id) => sha256(JSON.stringify([id, one.payKrw, one.payWhen, areaSummary(one)])).slice(0, 16);

const dayText = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
const timeText = (time) => { const [h, m] = time.split(':').map(Number); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`; };
/** 카카오톡으로 보낼 글. 금액과 정확한 주소는 적지 않는다. */
const shareText = (one, url) => `[${one.company}] 새 배차예요.\n${dayText(one.date)} ${timeText(one.time)}, ${one.pax}명\n${one.from}에서 ${one.to}까지\n링크를 열어 답해 주세요.\n${url}`;

/**
 * 사장님이 배차 하나를 올린다. 부르는 쪽이 스위치와 사장님(owner.company)을 확인한 뒤에만 부른다.
 * driver.memberId = 이 사장님의 배차를 받기로 한 초대 기사님. 다르면 MEMBER_CHANGED
 * key = 화면이 만든 256비트 값. 같은 key 는 같은 배차다: 답을 못 받아 다시 보내도 하나만 생긴다. 적은 것이 다르면 ALREADY_SENT
 * againOf = 다시 올리는 앞 배차. 그 배차나, 그 배차에서 이어 올린 다른 배차가 아직 살아 있으면 STILL_LIVE. 날짜를 바꿔도 같은 운행으로 본다(자정을 넘겨 늦어진 픽업)
 * 이어 올린 것이 아니어도 날짜와 시간, 두 주소가 모두 같은 배차가 살아 있으면 SAME_RIDE
 */
export async function sendPartnerDispatch({ db, owner, form, driver, key, againOf = '', origin, nowMs = Date.now() }) {
  if (!isOfferSecret(key)) return { ok: false, code: 'MISSING_KEY' };
  const { trip, code } = readForm(form, nowMs);
  if (code) return { ok: false, code };
  const name = clean(driver && driver.name, 40);
  const mobile = mobileOf(driver && driver.phone);
  if (!name || name.length > 40 || /\d{3,}|@/.test(name.normalize('NFKC'))) return { ok: false, code: 'INVALID_DRIVER' };
  if (!mobile) return { ok: false, code: 'DRIVER_PHONE_REQUIRED' };
  let memberId = '';
  if (driver.memberId) {
    const mine = (await driversOf(db, owner.id)).find((one) => one.id === driver.memberId);
    if (!mine || mine.name !== name) return { ok: false, code: 'MEMBER_CHANGED' };
    memberId = mine.id;
  }
  const all = db.collection(PARTNER_DISPATCHES);
  const ownerRef = db.collection(DISPATCH_MEMBERS).doc(owner.id);
  const token = createHash('sha256').update(`${owner.id}:${key}`).digest('base64url');
  const id = sha256(token);

  const expiresAtMs = Math.min(nowMs + OPEN_MS, startMs(trip));
  const one = {
    ...trip, ownerId: owner.id, company: owner.company, driverName: name, memberId, phoneHash: phoneHashOf(token, mobile),
    status: 'sent', sentAtMs: nowMs, confirmedAtMs: nowMs, expiresAtMs, nextAtMs: Math.min(nowMs + NUDGE_MS, expiresAtMs),
  };
  const made = (saved) => ({ ok: true, id, expiresAtMs: saved.expiresAtMs, text: shareText(saved, `${origin}/driver/offer#t=${token}`), summary: areaSummary(saved), memberId: saved.status === 'sent' ? memberId : '', alerted: saved.alerted === true });
  return db.runTransaction(async (tx) => {
    const before = await tx.get(all.doc(id));
    if (before.exists) {
      const saved = before.data();
      return [...Object.keys(trip), 'ownerId', 'driverName', 'memberId', 'phoneHash'].every((name) => saved[name] === one[name]) ? made(saved) : { ok: false, code: 'ALREADY_SENT' };
    }
    // 이 사장님의 다른 올리기와 부딪치게 초대 문서도 함께 읽고 쓴다 — 두 화면에서 같이 눌러도 한 운행에 배차 하나
    if (!(await tx.get(ownerRef)).exists) return { ok: false, code: 'NOT_INVITED' };
    const mine = (await tx.get(all.where('ownerId', '==', owner.id))).docs.map((doc) => ({ id: doc.id, ref: doc.ref, ...doc.data() }));
    const live = mine.filter((item) => isLive(item, nowMs));
    if (live.filter((item) => item.status === 'sent').length >= MAX_OPEN) return { ok: false, code: 'TOO_MANY' };
    const last = mine.find((item) => item.id === againOf);
    // 끝난 운행을 본으로 새로 올리면 새 운행이고, 아니면 앞 배차와 같은 운행이다
    const ride = last && liveUntil(last) >= nowMs ? last.ride || last.id : id;
    if (live.some((item) => item.id === againOf || (item.ride || item.id) === ride)) return { ok: false, code: 'STILL_LIVE' };
    if (live.some((item) => rideKey(item) === rideKey(one))) return { ok: false, code: 'SAME_RIDE' };
    // 고른 기사님의 초대가 지워졌는데 이름을 그대로 두고 링크로 바꿔 올리지 못하게
    if (last && last.memberId && !memberId && last.driverName === name && !(await tx.get(db.collection(DISPATCH_MEMBERS).doc(last.memberId))).exists) return { ok: false, code: 'MEMBER_CHANGED' };
    if (last && last.status === 'sent') tx.update(last.ref, { status: 'expired', nextAtMs: keepUntil(last).address }); // 정리 작업보다 먼저 닫는다
    tx.update(ownerRef, { postedAtMs: nowMs });
    tx.set(all.doc(id), { ...one, ride });
    return made(one);
  });
}

/**
 * 사장님 폰에 적어 두는 기사님 번호와 링크를 잠그는 열쇠. 폰에는 잠근 글만 있고 열쇠는 여기에만 있다.
 * 초대마다 다르고, 초대를 지우면 함께 없어지고, 30일 동안 들어오지 않으면 새로 바뀐다. 그러면 폰에 남은 글은 아무도 읽지 못한다.
 */
export async function noteKeyOf(db, owner, nowMs = Date.now()) {
  if (owner.noteKey && owner.noteKeyAtMs > nowMs - DAY_MS) return owner.noteKey;
  const ref = db.collection(DISPATCH_MEMBERS).doc(owner.id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return '';
    const { noteKey: old, noteKeyAtMs } = snap.data();
    const noteKey = old && noteKeyAtMs > nowMs - NOTE_DAYS * DAY_MS ? old : randomBytes(32).toString('base64url');
    tx.update(ref, { noteKey, noteKeyAtMs: nowMs });
    return noteKey;
  });
}

/** 이 사장님의 배차를 받기로 태윤 님이 이어 둔 기사님들. 다른 기사님은 보이지 않는다. */
export async function driversOf(db, ownerId) {
  const snap = await db.collection(DISPATCH_MEMBERS).where('from', 'array-contains', ownerId).get();
  return snap.docs.map((doc) => ({ id: doc.id, name: doc.data().name, uid: doc.data().uid }));
}

/** 사장님 화면의 목록. 자기가 올린 것만, 새로 올린 것부터. */
export async function listPartnerDispatches({ db, ownerId, nowMs = Date.now() }) {
  const snap = await db.collection(PARTNER_DISPATCHES).where('ownerId', '==', ownerId).get();
  return snap.docs.map((doc) => {
    const one = doc.data();
    const state = one.status === 'sent' && one.expiresAtMs <= nowMs ? 'expired' : one.status;
    const { to, from, pickup, dropoff, date, time, pax, payKrw, payWhen, carrier, driverName, memberId, sentAtMs, expiresAtMs, openedAtMs = 0, alerted = false, steps = {} } = one;
    return { id: doc.id, state, to, from, ...(nowMs < keepUntil(one).address ? { pickup, dropoff } : { pickup: '', dropoff: '' }), date, time, pax, payKrw, payWhen, carrier, driverName, memberId, sentAtMs, expiresAtMs, openedAtMs, alerted, steps, over: endMs(one) < nowMs };
  }).sort((a, b) => b.sentAtMs - a.sentAtMs);
}

/** 태윤 님께 보이는 것은 수뿐이다. 기록이 남아 있는 동안(운행 뒤 30일)만 센다. */
export async function countPartnerDispatches({ db, ownerId }) {
  return (await db.collection(PARTNER_DISPATCHES).where('ownerId', '==', ownerId).get()).docs.length;
}

const NEVER = Number.MAX_SAFE_INTEGER; // 미리 알릴 것이 없다
const keepUntil = (one) => ({ address: endMs(one) + 7 * DAY_MS, record: endMs(one) + RECORD_DAYS * DAY_MS });
const closed = (one, status, nowMs) => ({ status, respondedAtMs: nowMs, nextAtMs: keepUntil(one).address, remindAtMs: NEVER });

/** 사장님이 거둔다. 기사님 화면은 바로 "취소된 배차예요"가 된다. wasAccepted 면 전화로도 알려야 한다. */
export async function cancelPartnerDispatch({ db, ownerId, id, nowMs = Date.now() }) {
  if (!ID_RE.test(String(id || ''))) return { ok: false, code: 'NOT_FOUND' };
  const ref = db.collection(PARTNER_DISPATCHES).doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().ownerId !== ownerId) return { ok: false, code: 'NOT_FOUND' };
    const one = snap.data();
    if (one.status !== 'sent' && one.status !== 'accepted') return { ok: false, code: 'ALREADY_CLOSED' };
    tx.update(ref, closed(one, 'cancelled', nowMs));
    return { ok: true, wasAccepted: one.status === 'accepted', one };
  });
}

function describe({ one, id, deviceHash, nowMs, full, known }) {
  const say = (state, more = {}) => ({ state, driverName: one.driverName, sender: one.company, ...more });
  if (one.status === 'cancelled') return say('cancelled');
  if (one.status === 'accepted') {
    if (nowMs >= keepUntil(one).address || !one.pickup) return say('ended');
    if (known ? !one.viaApp : !deviceHash || deviceHash !== one.deviceHash) return say('other_device');
    if (!full) return say('accepted');
    return say('accepted', {
      payKrw: one.payKrw, payNote: payNote(one), summary: areaSummary(one), changedAfter: false, closesInMs: keepUntil(one).address - nowMs, stops: [], day: { open: stepsOpen(areaSummary(one), nowMs), steps: one.steps || {}, map: { pickup: mapQuery(one.pickup), dropoff: mapQuery(one.dropoff) } },
      details: { product: '', missing: [], guest: '', phone: '', tel: '', messenger: '', pickup: one.pickup, dropoff: one.dropoff, van: false, flight: '', notes: [] },
    });
  }
  if (one.status === 'rejected' || one.status === 'locked') return say(one.status);
  if (one.status !== 'sent' || nowMs >= one.expiresAtMs) return say('expired');
  return say('open', { payKrw: one.payKrw, payNote: payNote(one), summary: areaSummary(one), seen: seenKey(one, id), msLeft: one.expiresAtMs - nowMs });
}
const payNote = (one) => `기름값·통행료 포함. ${PAY_WHEN[one.payWhen]} ${one.company}에서 드려요.`;

/**
 * 기사님 화면의 요청 하나. 답의 꼴은 handleDriverOffer 와 같고 sender(보낸 회사)가 더 있다. 모르는 열쇠면 invalid.
 * @returns {Promise<{ result: object, changed: '' | 'accepted' | 'rejected' | 'locked' | 'go' | 'here' | 'aboard' | 'done', one?: object, id?: string }>}
 */
export async function handlePartnerOffer({ db, action, token, device, seen, phone, step, session = '', nowMs = Date.now() }) {
  if (!isOfferSecret(token)) return { result: { state: 'invalid' }, changed: '' };
  const all = db.collection(PARTNER_DISPATCHES);
  const deviceHash = isOfferSecret(device) ? sha256(device) : '';
  const answered = await db.runTransaction(async (tx) => {
    let id = sha256(token);
    let snap = await tx.get(all.doc(id));
    const known = !snap.exists;
    if (known) {
      const pass = await tx.get(db.collection(DRIVER_OFFER_PASSES).doc(id));
      if (!pass.exists || pass.data().partner !== true) return { result: { state: 'invalid' }, changed: '' };
      const { offerId, memberId, expiresAtMs } = pass.data();
      const member = await tx.get(db.collection(DISPATCH_MEMBERS).doc(memberId));
      snap = await tx.get(all.doc(offerId));
      if (!(expiresAtMs > nowMs) || !member.exists || !sessionLeftMs(member.data(), session, nowMs) || !snap.exists || snap.data().memberId !== memberId) return { result: { state: 'reopen' }, changed: '' };
      id = offerId;
    }
    if (!(await partnerOn(db))) return { result: { state: known ? 'reopen' : 'check' }, changed: '' };
    const one = snap.data();
    // 사장님 초대가 지워졌으면 그 회사의 배차는 답을 받지 않는다. 이미 수락한 운행의 주소는 기사님이 계속 본다
    const owner = await tx.get(db.collection(DISPATCH_MEMBERS).doc(one.ownerId));
    if (one.status === 'sent' && (!owner.exists || !owner.data().company)) return { result: { state: 'check', sender: one.company }, changed: '', known };
    // 초대가 지워진 기사님은 받아 둔 카톡 링크로도 새로 수락하지 못한다
    if (one.status === 'sent' && one.memberId && !(await tx.get(db.collection(DISPATCH_MEMBERS).doc(one.memberId))).exists) return { result: { state: 'check', sender: one.company }, changed: '', known };
    const ref = all.doc(id);
    const now = describe({ one, id, deviceHash, nowMs, full: action === 'guest' || action === 'step', known });
    if (action === 'step' && now.state === 'accepted') {
      const steps = now.day.open ? takeStep(one.steps, step, nowMs) : null;
      const said = { state: 'accepted', driverName: one.driverName, sender: one.company, day: { open: now.day.open, steps: steps || now.day.steps } }; // 주소는 guest 로 물은 답에만
      if (!steps) return { result: said, changed: '', known };
      tx.update(ref, { steps });
      return { result: said, changed: step, one, id, known };
    }
    if (now.state !== 'open') return { result: now, changed: '', known };
    if (action !== 'accept' && action !== 'reject') {
      if (!one.openedAtMs) tx.update(ref, { openedAtMs: nowMs });
      return { result: now, changed: '', known };
    }
    const mobile = mobileOf(phone);
    if (!known && !mobile) return { result: { ...now, notice: 'phone' }, changed: '' };
    if (!known && phoneHashOf(token, mobile) !== one.phoneHash) {
      const wrongPhones = (one.wrongPhones || 0) + 1;
      if (wrongPhones < MAX_WRONG_PHONES) { tx.update(ref, { wrongPhones }); return { result: { ...now, notice: 'wrong_phone' }, changed: '' }; }
      tx.update(ref, { wrongPhones, ...closed(one, 'locked', nowMs) });
      return { result: describe({ one: { ...one, status: 'locked' }, id, deviceHash, nowMs }), changed: 'locked', one, id };
    }
    if (action === 'accept') {
      if (!deviceHash) return { result: { ...now, notice: 'device' }, changed: '', known };
      if (seen !== now.seen) return { result: { ...now, notice: 'changed' }, changed: '', known };
    }
    const status = action === 'accept' ? 'accepted' : 'rejected';
    const patch = { ...closed(one, status, nowMs), ...(status === 'accepted' ? { deviceHash, ...(known ? { viaApp: true, remindAtMs: nowMs } : {}) } : {}) };
    tx.update(ref, patch);
    return { result: describe({ one: { ...one, ...patch }, id, deviceHash, nowMs, known }), changed: status, one, id, known };
  });
  const { known, ...answer } = answered;
  return known ? { ...answer, result: { ...answer.result, known: true } } : answer;
}

/** 배차 바로가기에 보일, 이 기사님께 온 사장님들의 배차. 꼴은 memberOffers 와 같고 sender 가 더 있다. */
export async function memberPartnerOffers({ db, memberId, nowMs = Date.now() }) {
  const snap = await db.collection(PARTNER_DISPATCHES).where('memberId', '==', memberId).get();
  return snap.docs.map((doc) => ({ id: doc.id, one: doc.data() }))
    .filter(({ one }) => (one.status === 'sent' && one.expiresAtMs > nowMs) || (one.status === 'accepted' && endMs(one) >= nowMs))
    .map(({ id, one }) => ({ id, state: one.status === 'sent' ? 'open' : 'accepted', msLeft: one.status === 'sent' ? one.expiresAtMs - nowMs : 0, summary: areaSummary(one), sender: one.company }));
}

/**
 * 5분마다: 10분 동안 답이 없으면 사장님께 한 번 알리고, 시간이 지나면 닫고, 기한이 지난 주소와 기록을 지운다.
 * 스위치가 꺼져 있어도 지우는 일은 한다.
 * @param {{ db: any, tell: (what: 'silent' | 'expired', one: object, id: string) => Promise<unknown>, nowMs?: number }} args
 */
export async function sweepPartnerDispatches({ db, tell, nowMs = Date.now() }) {
  const count = { silent: 0, expired: 0, cleaned: 0, deleted: 0 };
  // 하루에 지울 것이 많아도 남기지 않게 묶음마다 다시 찾는다
  for (let round = 0; round < 10; round++) {
    const due = await db.collection(PARTNER_DISPATCHES).where('nextAtMs', '<=', nowMs).limit(100).get();
    for (const doc of due.docs) {
      const did = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(doc.ref);
        if (!fresh.exists || !(fresh.data().nextAtMs <= nowMs)) return '';
        const one = fresh.data();
        const keep = keepUntil(one);
        if (one.status === 'sent' && nowMs < one.expiresAtMs) { tx.update(doc.ref, { nextAtMs: one.expiresAtMs }); return 'silent'; }
        if (one.status === 'sent') { tx.update(doc.ref, { status: 'expired', nextAtMs: keep.address }); return 'expired'; }
        if (nowMs < keep.record) { tx.update(doc.ref, { pickup: '', dropoff: '', nextAtMs: keep.record }); return 'cleaned'; }
        tx.delete(doc.ref);
        return 'deleted';
      });
      if (!did) continue;
      count[did]++;
      if (did === 'silent' || did === 'expired') await Promise.resolve(tell(did, doc.data(), doc.id)).catch((err) => console.error('[partner-dispatch] 알림 실패:', err.message));
    }
    if (due.docs.length < 100) break;
  }
  return count;
}

/** 5분마다: 바로가기로 받은 기사님께 운행 전날 저녁과 2시간 전에 알린다. 부르는 쪽이 스위치를 본다. */
export async function sweepPartnerReminders({ db, remind, nowMs = Date.now() }) {
  const due = await db.collection(PARTNER_DISPATCHES).where('remindAtMs', '<=', nowMs).limit(100).get();
  let sent = 0;
  for (const doc of due.docs) {
    const go = await db.runTransaction(async (tx) => { // 보내기 바로 전에 다시 읽고, 보내기 전에 적는다(driver-offer.js 와 같다)
      const fresh = await tx.get(doc.ref);
      if (!fresh.exists || !(fresh.data().remindAtMs <= nowMs)) return null;
      const one = fresh.data();
      if (one.status !== 'accepted' || !one.viaApp) { tx.update(doc.ref, { remindAtMs: NEVER }); return null; }
      const next = rideReminder({ summary: areaSummary(one), acceptedAtMs: one.respondedAtMs, sent: one.reminded, nowMs });
      tx.update(doc.ref, { remindAtMs: next.nextAtMs === null ? NEVER : next.nextAtMs, ...(next.due ? { reminded: [...(one.reminded || []), next.key] } : {}) });
      return next.due ? { due: next.due, one } : null;
    });
    if (!go) continue;
    sent++;
    await Promise.resolve(remind(go.one.memberId, { ...reminderText(go.due, areaSummary(go.one), nowMs), offerId: doc.id, partner: true })).catch((err) => console.error('[partner-dispatch] 미리 알림 실패:', err.message));
  }
  return { sent };
}

/** 올린 사장님께 보내는 소식. 정확한 주소와 금액은 적지 않는다. */
export function partnerNews(what, one) {
  const trip = `${dayText(one.date)} ${timeText(one.time)} ${one.to} 배차`; // 같은 날 두 번 가는 곳도 가려진다
  const who = `${one.driverName} 기사님`;
  if (stepNews(what)) return { title: `${who}이 ${stepNews(what)}`, body: `${trip}예요.` };
  return {
    accepted: { title: '배차가 확정됐어요', body: `${who}이 ${trip}를 수락했어요.` },
    rejected: { title: '이번엔 어렵대요', body: `${who}이 ${trip}를 못 간다고 했어요. 다른 기사님께 다시 올려 주세요.` },
    locked: { title: '배차 링크가 잠겼어요', body: `${trip}: 휴대폰 번호가 다섯 번 틀렸어요. 맞는 기사님께 보냈는지 확인해 주세요.` },
    silent: { title: '10분 동안 답이 없어요', body: `${who}, ${trip}예요. 카카오톡으로 보내거나 전화해 보세요.` },
    expired: { title: '답할 시간이 지났어요', body: `${who}이 답하지 않아 ${trip}를 닫았어요. 다시 올려 주세요.` },
  }[what];
}
