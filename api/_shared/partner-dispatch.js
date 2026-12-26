/**
 * 초대한 사장님이 올리는 배차 (2026-12-25). 우리 예약(bookings)과 섞지 않고 partner_dispatches 에 따로 둔다.
 *
 *   - 올릴 수 있는 일: 차와 기사님이 같은 회사(렌터카, 전세버스, 택시)에서 나오는 일만. 자가용은 고를 수 없고, 렌터카는 외국인 손님 이름으로
 *     빌린 차여야 한다. 서버는 회사를 직접 알아볼 수 없어, 올릴 때마다 사장님의 확인을 받아 때를 적고 확인이 없으면 거절한다(여객자동차 운수사업법 제34조, 제81조). 다른 회사의 차에 기사를 이어 주는 일은 돈을 받지 않아도 처벌된다.
 *   - 손님 이름과 연락처는 받지 않는다. 칸이 없고, 적는 글에 번호나 메일이 있으면 거절한다.
 *   - 지역 칸에 적은 글은 그대로 쓰지 않는다. 그 글에서 알아본 시, 군, 동네 이름(표의 글자)만 적고 보낸다(areaOf).
 *   - 초대한 기사님(memberId)께는 링크를 만들지 않는다. 구글로 로그인한 배차 바로가기에서만 답한다. 그 밖의 기사님은 이름과 번호를 적어 링크로 보낸다.
 *   - 초대는 알림과 바로가기를 쓰는 자격이다. 초대하지 않은 기사님께 링크로 보내는 것은 사장님이 정한다. 다만 초대된(초대가 지워진) 기사님과 같은 이름은
 *     링크로 받지 않는다(USE_MEMBER, REMOVED_DRIVER): 바로가기로 답할 분이 모르는 사이에 링크로 바뀌지 않게. 서버는 번호로 사람을 알아볼 수 없다.
 *   - 기사님 한 분께 링크 하나. 문서 이름은 열쇠의 해시다. 기사님 번호는 열쇠와 섞은 해시로만 둔다(driver-offer.js 와 같다).
 *   - 수락 전에는 지역까지만, 정확한 주소는 수락한 기사님께만. 주소는 운행 7일 뒤, 기록은 30일 뒤 지운다.
 *   - 한 운행에 두 분이 확정되지 않게: 앞 배차가 살아 있으면 다시 올릴 수 없고, 통신이 끊겨 다시 누른 같은 요청은 새 배차를 만들지 않는다(key).
 *   - 사장님은 자기가 올린 것만 본다. 스위치 partner_dispatch_enabled 가 꺼져 있으면 어떤 길로도 열리지 않는다.
 *
 * nextAtMs 하나로 할 일을 찾는다: 10분 무응답 알림 → 답할 시간 끝 → 주소 지우기 → 기록 지우기.
 */
import { createHash } from 'node:crypto';
import { isCalendarDate, kstDatePlusDays, tourDateEndKstMs } from './calendar-date.js';
import { dispatchArea } from './dispatch-area.js';
import { agreedTo, DISPATCH_APP_FLAG, DISPATCH_MEMBERS, PARTNER_FLAG, sessionLeftMs } from './dispatch-member-keys.js';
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
const clean = (value, max) => String(value || '').normalize('NFC').replace(/[\p{C}<>]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max + 1);
/** 주소 칸에 적은 메일이나 전화번호. 번지와 우편번호는 지나간다. 전화번호처럼 보이는 "12 101-1203"도 막는다("101동 1203호"는 지나간다). 긴 대시(–, —)나 가운뎃점으로 이은 번호도 같은 번호다. */
const hasContact = (text) => /@|\+\s?\d[\d\s().-]{6,}|(?<!\d)01[016789][\s().-]*\d{3,4}[\s().-]*\d{4}(?!\d)|(?<!\d)\(?\d{1,4}\)?[\s().-]+\d{3,4}[\s.-]+\d{4}(?!\d)|\d{8,}/.test(text.normalize('NFKC').replace(/[\p{Pd}\u2212·•‧∙_]/gu, '-'));
/** dispatch-area.js 의 표에 없는 시와 군. */
const MORE_TOWNS = '구리 군포 시흥 오산 의왕 과천 안성 동두천 양주 연천 영월 화천 양구 음성 진천 괴산 보은 옥천 영동 증평 논산 계룡 당진 서산 금산 홍성 예산 서천 청양 익산 정읍 김제 완주 진안 장수 임실 순창 고창 부안 나주 광양 곡성 구례 고흥 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안 김천 영주 영천 상주 문경 경산 의성 청송 영양 영덕 청도 고령 성주 칠곡 예천 봉화 울진 울릉 사천 밀양 의령 함안 창녕 하동 산청 함양 거창 합천'.split(' ');
/** 적은 글에서 알아본 지역 이름. 돌려주는 글자는 늘 표의 것이라 호텔 이름, 주소, 번호는 새지 않는다. 못 알아보면 ''. */
const areaOf = (value) => {
  const text = clean(value, 60);
  return dispatchArea(text) || MORE_TOWNS.find((town) => new RegExp(`(?<![가-힣])${town}[시군]?(?![가-힣])`).test(text)) || '';
};

/** 스위치 두 개가 다 켜져 있을 때만. 읽지 못하면 꺼짐. */
export async function partnerOn(db) {
  return (await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG)) && getFailClosedRuntimeFlag(db, PARTNER_FLAG);
}

function readForm(form, nowMs) {
  const f = form && typeof form === 'object' ? form : {};
  const trip = {
    to: areaOf(f.to), from: areaOf(f.from), pickup: clean(f.pickup, 120), dropoff: clean(f.dropoff, 120),
    date: String(f.date || ''), time: String(f.time || ''), pax: Number(f.pax), payKrw: Number(f.payKrw), payWhen: String(f.payWhen || ''), carrier: String(f.carrier || ''),
  };
  const bad = (code) => ({ code });
  if (!trip.to || !trip.from) return bad('INVALID_AREA');
  if (!trip.pickup || !trip.dropoff || trip.pickup.length > 120 || trip.dropoff.length > 120) return bad('INVALID_ADDRESS');
  if ([trip.pickup, trip.dropoff].some(hasContact)) return bad('NO_GUEST_CONTACT');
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

/** 띄어쓰기와 "기사님" 같은 말을 뺀 이름. "김가짜 기사님"은 "김가짜"와 같다. */
const coreName = (text) => { const name = text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase(); return name.replace(/(?<=..)(?:기사|사장|실장|부장|대표|선생)?님?$/, '') || name; };

/** 이 사장님의 기사님 명단이 몇 번 바뀌었는지. 잇거나 끊거나 초대를 지울 때마다 오른다 */
export const listNoOf = (owner) => owner.listNo || 0;

/**
 * 볼 사장님이 없는 확정 운행이 끝나는 때. 기사님이 "끝났어요"를 눌렀으면 그때다(되돌릴 수 없어 화면이 한 번 더 묻는다: driver-offer-page.js). 바로 주소를 거두고 기록을 지운다.
 * 출발 시각보다 먼저 누른 것은 잘못 누른 것으로 본다. 누르지 않았으면 운행으로 보는 시간이 끝날 때.
 */
const goneAt = (one) => {
  const { done = 0 } = one.steps || {};
  return done >= startMs(one) ? Math.min(done, liveUntil(one)) : liveUntil(one);
};
/**
 * 열어 둔 화면이 "끝난 운행"으로 닫히는 때까지. 그 전에도 화면은 1분마다 다시 묻고, 10분 동안 확인받지 못하면 스스로 주소를 가린다(driver-offer-page.js 의 STALE):
 * 다른 폰에서 운행을 끝냈으면 앞서 열어 둔 화면의 주소는 통신이 되면 1분 안에, 끊겼으면 10분 안에 사라진다. 끊긴 화면의 10분은 모든 배차 화면에 정해 둔 한계다: 더 줄이면 터널에서 운행 중인 주소가 닫힌다. 화면을 끄거나 다른 앱으로 넘어가면 그 순간 가린다. 운행이 끝나는 때에 한 번 닫고, 끝난 뒤에는 2분마다 다시 확인된 때만 보인다(화면은 1분마다 묻는다):
 * 그 사이 사장님의 초대가 끝났으면 통신이 끊긴 화면에도 끝난 운행의 주소가 남지 않는다. 링크를 다시 열면 기한(7일) 안에는 볼 수 있다.
 */
const openMs = (one, nowMs) => (nowMs < goneAt(one) ? goneAt(one) - nowMs : Math.min(keepUntil(one).address - nowMs, 2 * MINUTE));
/**
 * 사장님의 초대가 끝날 때의 배차. 바로 지우되, 확정된 운행은 그 운행이 끝날 때까지만 남긴다: 그 뒤의 7일과 30일은 사장님이 볼 기록이라 볼 분이 없으면 두지 않는다(sweepPartnerDispatches).
 * 먼저 읽고, 돌려준 함수가 쓴다.
 */
export async function ridesWithoutOwner(db, tx, ownerId, nowMs) {
  const { docs } = await tx.get(db.collection(PARTNER_DISPATCHES).where('ownerId', '==', ownerId));
  return () => {
    for (const doc of docs) {
      const one = doc.data();
      if (one.status === 'accepted' && goneAt(one) > nowMs) tx.update(doc.ref, { ownerGone: true, nextAtMs: goneAt(one) });
      else tx.delete(doc.ref);
    }
  };
}

/** 답을 기다리거나 확정된 배차. 이런 배차가 있는 운행은 또 올리지 않는다. */
const liveUntil = (one) => Math.max(endMs(one), startMs(one) + 12 * 60 * MINUTE); // 밤늦은 운행은 자정이 지나도 아직 하는 중이다
const isLive = (one, nowMs) => (one.status === 'accepted' ? liveUntil(one) >= nowMs : one.status === 'sent' && one.expiresAtMs > nowMs);
const rideKey = (one) => JSON.stringify([one.date, one.time, one.pickup, one.dropoff].map((text) => text.replace(/[\s,.]/g, '').toLowerCase()));

const areaSummary = (one) => ({ date: one.date, lastDay: '', time: one.time, afterShow: false, pax: one.pax, from: one.from, to: one.to, ask: [] });
const seenKey = (one, id) => sha256(JSON.stringify([id, one.payKrw, one.payWhen, areaSummary(one)])).slice(0, 16);

const dayText = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
const timeText = (time) => { const [h, m] = time.split(':').map(Number); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`; };
/** 카카오톡으로 보낼 글. 금액과 정확한 주소는 적지 않는다. */
const shareText = (one, url) => `[${one.company}] 새 배차예요.\n${dayText(one.date)} ${timeText(one.time)}, ${one.pax}명\n${one.from}에서 ${one.to}까지\n${one.memberId ? '배차 바로가기에서' : '링크를 열어'} 답해 주세요.\n${url}`;

/**
 * 사장님이 배차 하나를 올린다. 부르는 쪽이 스위치와 사장님(owner.company)을 확인한 뒤에만 부른다.
 * driver = { memberId } 이 사장님의 배차를 받기로 한 초대 기사님(아니면 MEMBER_CHANGED), 또는 { name, phone, checked } 링크로 답할 기사님
 *   이름이 초대된 분과 같으면 USE_MEMBER, 초대가 지워진 분과 같으면 REMOVED_DRIVER. 별명으로 적으면 이름으로는 알 수 없어서,
 *   링크로 보낼 때마다 명단에 있는 분도 초대가 지워진 분도 아니라는 사장님의 확인을 받는다. checked = 확인할 때 화면에 있던 명단의 번호.
 *   없거나 그 사이 명단이 한 번이라도 바뀌었으면(되돌아왔어도) CHECK_DRIVER
 * key = 화면이 만든 256비트 값. 같은 key 는 같은 배차다: 답을 못 받아 다시 보내도 하나만 생긴다. 적은 것이 다르면 ALREADY_SENT
 * againOf = 다시 올리는 앞 배차. 그 배차나, 그 배차에서 이어 올린 다른 배차가 아직 살아 있으면 STILL_LIVE. 날짜를 바꿔도 같은 운행으로 본다(자정을 넘겨 늦어진 픽업)
 * 이어 올린 것이 아니어도 날짜와 시간, 두 주소가 모두 같은 배차가 살아 있으면 SAME_RIDE
 */
export async function sendPartnerDispatch({ db, owner, form, driver, key, againOf = '', origin, nowMs = Date.now() }) {
  if (!isOfferSecret(key)) return { ok: false, code: 'MISSING_KEY' };
  const { trip, code } = readForm(form, nowMs);
  if (code) return { ok: false, code };
  const memberId = String((driver && driver.memberId) || '');
  const linked = await linkedDrivers(db, owner.id);
  const invited = linked.filter((one) => !one.declined);
  const member = memberId ? invited.find((one) => one.id === memberId) : null;
  if (memberId && !member) return { ok: false, code: 'MEMBER_CHANGED' };
  const name = member ? member.name : clean(driver && driver.name, 40);
  const mobile = member ? '' : mobileOf(driver && driver.phone);
  if (!name || name.length > 40 || /\d{3,}|@/.test(name.normalize('NFKC'))) return { ok: false, code: 'INVALID_DRIVER' };
  if (!member && !mobile) return { ok: false, code: 'DRIVER_PHONE_REQUIRED' };
  const sameName = (one) => coreName(one) === coreName(name);
  if (!member && invited.some((one) => sameName(one.name))) return { ok: false, code: 'USE_MEMBER' };
  const all = db.collection(PARTNER_DISPATCHES);
  const ownerRef = db.collection(DISPATCH_MEMBERS).doc(owner.id);
  const token = createHash('sha256').update(`${owner.id}:${key}`).digest('base64url');
  const id = sha256(token);

  const expiresAtMs = Math.min(nowMs + OPEN_MS, startMs(trip));
  const one = {
    ...trip, ownerId: owner.id, company: owner.company, driverName: name, memberId, phoneHash: mobile ? phoneHashOf(token, mobile) : '',
    status: 'sent', sentAtMs: nowMs, confirmedAtMs: nowMs, expiresAtMs, nextAtMs: Math.min(nowMs + NUDGE_MS, expiresAtMs),
  };
  const made = (saved) => ({ ok: true, id, expiresAtMs: saved.expiresAtMs, text: shareText(saved, saved.memberId ? `${origin}/driver` : `${origin}/driver/offer#t=${token}`), summary: areaSummary(saved), memberId: saved.status === 'sent' ? memberId : '', alerted: saved.alerted === true });
  return db.runTransaction(async (tx) => {
    // 이 사장님의 다른 올리기와 부딪치게 초대 문서도 함께 읽고 쓴다 — 두 화면에서 같이 눌러도 한 운행에 배차 하나
    const boss = await tx.get(ownerRef);
    if (!boss.exists) return { ok: false, code: 'NOT_INVITED' };
    // 답을 못 받아 다시 보낸 것도 지금 명단으로 본다 — 그 사이 초대가 지워진 분의 링크를 돌려주지 않게
    if (!member && driver.checked !== listNoOf(boss.data())) return { ok: false, code: 'CHECK_DRIVER' };
    const mine = (await tx.get(all.where('ownerId', '==', owner.id))).docs.map((doc) => ({ id: doc.id, ref: doc.ref, ...doc.data() }));
    // 바로가기로 보냈던 분인데 지금은 명단에 없다(초대를 지웠거나 이 사장님과 끊었다). 스스로 카카오톡 링크를 고른 분은 링크로 보낸다
    if (!member && mine.some((item) => item.memberId && !linked.some((one) => one.declined && one.id === item.memberId) && sameName(item.driverName))) return { ok: false, code: 'REMOVED_DRIVER' };
    const before = await tx.get(all.doc(id));
    if (before.exists) {
      const saved = before.data();
      return [...Object.keys(trip), 'ownerId', 'driverName', 'memberId', 'phoneHash'].every((name) => saved[name] === one[name]) ? made(saved) : { ok: false, code: 'ALREADY_SENT' };
    }
    const live = mine.filter((item) => isLive(item, nowMs));
    if (live.filter((item) => item.status === 'sent').length >= MAX_OPEN) return { ok: false, code: 'TOO_MANY' };
    const last = mine.find((item) => item.id === againOf);
    // 이어 올린 배차들은 날짜를 바꿔도 한 운행이고, 그 가운데 하나라도 살아 있으면 더 올리지 않는다. 그 날짜가 모두 지났을 때만 본으로 쓴 새 운행이다
    const chain = last ? last.ride || last.id : '';
    if (live.some((item) => item.id === againOf || (chain && (item.ride || item.id) === chain))) return { ok: false, code: 'STILL_LIVE' };
    const ride = chain && mine.some((item) => (item.ride || item.id) === chain && liveUntil(item) >= nowMs) ? chain : id;
    if (live.some((item) => rideKey(item) === rideKey(one))) return { ok: false, code: 'SAME_RIDE' };
    if (last && last.status === 'sent') tx.update(last.ref, { status: 'expired', nextAtMs: keepUntil(last).address }); // 정리 작업보다 먼저 닫는다
    tx.update(ownerRef, { postedAtMs: nowMs });
    tx.set(all.doc(id), { ...one, ride });
    return made(one);
  });
}

/** 이 사장님의 배차를 받기로 태윤 님이 이어 둔 기사님들. declined = 바로가기 대신 카카오톡 링크로 받겠다고 했다 */
async function linkedDrivers(db, ownerId) {
  const snap = await db.collection(DISPATCH_MEMBERS).where('from', 'array-contains', ownerId).get();
  return snap.docs.map((doc) => ({ id: doc.id, name: doc.data().name, uid: doc.data().uid, declined: !!doc.data().declinedAtMs }));
}
/** 그 가운데 바로가기로 보낼 수 있는 분들. 다른 기사님은 보이지 않는다. */
export async function driversOf(db, ownerId) {
  return (await linkedDrivers(db, ownerId)).filter((one) => !one.declined);
}

/** 사장님 화면의 목록. 자기가 올린 것만, 새로 올린 것부터. */
export async function listPartnerDispatches({ db, ownerId, nowMs = Date.now() }) {
  const snap = await db.collection(PARTNER_DISPATCHES).where('ownerId', '==', ownerId).get();
  return snap.docs.map((doc) => {
    const one = doc.data();
    const state = one.status === 'sent' && one.expiresAtMs <= nowMs ? 'expired' : one.status;
    const { to, from, pickup, dropoff, date, time, pax, payKrw, payWhen, carrier, driverName, memberId, sentAtMs, expiresAtMs, openedAtMs = 0, alerted = false, steps = {} } = one;
    return { id: doc.id, state, to, from, ...(nowMs < keepUntil(one).address ? { pickup, dropoff } : { pickup: '', dropoff: '' }), date, time, pax, payKrw, payWhen, carrier, driverName, memberId, sentAtMs, expiresAtMs, openedAtMs, alerted, steps, over: (one.status === 'accepted' ? liveUntil(one) : endMs(one)) < nowMs }; // 확정된 것은 서버가 살아 있다고 보는 동안 취소할 수 있어야 한다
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
    if (nowMs >= keepUntil(one).address || !one.pickup || (one.ownerGone && nowMs >= goneAt(one))) return say('ended');
    if (known ? !one.viaApp : !deviceHash || deviceHash !== one.deviceHash) return say('other_device');
    if (!full) return say('accepted');
    return say('accepted', {
      payKrw: one.payKrw, payNote: payNote(one), summary: areaSummary(one), changedAfter: false, closesInMs: openMs(one, nowMs), stops: [], day: { open: stepsOpen(areaSummary(one), nowMs), steps: one.steps || {}, map: { pickup: mapQuery(one.pickup), dropoff: mapQuery(one.dropoff) } },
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
      if (!(expiresAtMs > nowMs) || !member.exists || !agreedTo(member.data(), 'driver') || !sessionLeftMs(member.data(), session, nowMs) || !snap.exists || snap.data().memberId !== memberId) return { result: { state: 'reopen' }, changed: '' };
      id = offerId;
    }
    if (!(await partnerOn(db))) return { result: { state: known ? 'reopen' : 'check' }, changed: '' };
    const one = snap.data();
    // 사장님 초대가 지워졌으면 그 회사의 배차는 답을 받지 않는다. 이미 수락한 운행의 주소는 기사님이 계속 본다
    const owner = await tx.get(db.collection(DISPATCH_MEMBERS).doc(one.ownerId));
    if (one.status === 'sent' && (!owner.exists || !owner.data().company)) return { result: { state: 'check', sender: one.company }, changed: '', known };
    if (one.memberId && !known) return { result: { state: 'reopen' }, changed: '' }; // 초대한 기사님은 바로가기에서만 답한다
    if (one.status === 'sent' && one.memberId && !(await tx.get(db.collection(DISPATCH_MEMBERS).doc(one.memberId))).exists) return { result: { state: 'check', sender: one.company }, changed: '', known };
    const ref = all.doc(id);
    const now = describe({ one, id, deviceHash, nowMs, full: action === 'guest' || action === 'step', known });
    if (action === 'step' && now.state === 'accepted') {
      const steps = now.day.open ? takeStep(one.steps, step, nowMs) : null;
      const said = { state: 'accepted', driverName: one.driverName, sender: one.company, day: { open: now.day.open, steps: steps || now.day.steps } }; // 주소는 guest 로 물은 답에만
      if (!steps) return { result: said, changed: '', known };
      const over = one.ownerGone && goneAt({ ...one, steps }) <= nowMs; // 볼 사장님도 없고 운행도 끝났다. 열어 둔 화면도 이 답으로 주소를 거둔다
      tx.update(ref, { steps, ...(over ? { pickup: '', dropoff: '', nextAtMs: nowMs } : {}) });
      return { result: over ? describe({ one: { ...one, pickup: '' }, id, deviceHash, nowMs, known }) : said, changed: step, one, id, known };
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
    // 이 목록이 배차를 여는 유일한 길이다. 자정을 넘긴 운행도 끝날 때까지, 취소된 배차도 그 운행이 지날 때까지 보인다
    .filter(({ one }) => isLive(one, nowMs) || (one.status === 'cancelled' && liveUntil(one) >= nowMs))
    .map(({ id, one }) => ({ id, state: one.status === 'sent' ? 'open' : one.status, msLeft: one.status === 'sent' ? one.expiresAtMs - nowMs : 0, summary: areaSummary(one), sender: one.company }));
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
        if (one.ownerGone) { tx.delete(doc.ref); return 'deleted'; }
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
