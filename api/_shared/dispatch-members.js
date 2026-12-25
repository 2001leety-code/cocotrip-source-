/**
 * 배차 바로가기(/driver)에 들어올 수 있는 분들의 명단과, 그분들께 보내는 알림 (2026-12-25).
 *
 *   - 운영자가 초대한 구글 계정만 들어온다. 스스로 가입하는 길은 없다.
 *   - 문서 이름은 초대할 때마다 새로 정한다: 지웠다가 같은 이메일로 다시 초대해도 앞 분의 배차가 따라오지 않는다. 같은 이메일과 같은 이름은 한 번씩만 들어간다.
 *   - 적는 것: 이메일, 이름, 초대한 때, 개인정보 글에 동의한 때와 그 글의 판, 계정 번호(uid), 배차 알림을 켠 폰의 주소(phones), 동의한 분의 구글 계정을 알아보는 해시(who). 휴대폰 번호와 받는 금액은 적지 않는다.
 *   - 같은 메일 주소를 다른 사람이 이어받아도 앞 분의 배차는 열리지 않는다: who 가 다르면 들어오지 못하고, 초대를 지우고 다시 해야 한다.
 *     아직 who 가 없으면(처음) 운영자가 카카오톡으로 그분께 알려 드린 확인 번호를 맞혀야 한다. 서버에는 해시만 있고, 다섯 번 틀리면 새 번호를 만들어야 한다.
 *   - 동의하기 전에는 계정 번호도 로그인 표시도 적지 않는다. uid 가 있으면 동의한 분이다: 알림은 uid 가 있는 분께만 간다.
 *   - 배차 알림을 켠 폰의 주소는 이 문서의 phones 에만 있다. 초대가 끝나면(지우기, 1년 동안 안 들어옴) 함께 사라진다. 사장님이면 올린 배차도 같은 순간에 지우고, 확정된 운행만 끝날 때까지 둔다.
 *   - company 가 있으면 배차를 올리는 사장님이다(partner-dispatch.js). from = 이 기사님이 배차를 받기로 한 사장님들. 태윤 님이 잇고 끊는다.
 *   - 서버만 읽고 쓴다(firestore.rules 에 없는 문서는 모두 막힌다).
 */
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { sendPushToPhones } from '../_send-push.js';
import { DISPATCH_APP_FLAG, DISPATCH_MEMBERS, SESSION_MS, sessionHash, sessionLeftMs, VISIT_GAP_MS } from './dispatch-member-keys.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { DRIVER_OFFER_PASSES, makeOfferPass } from './driver-offer.js';
import { ridesWithoutOwner } from './partner-dispatch.js';

const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;
const ID_RE = /^[0-9a-f]{64}$/;
const DAY_MS = 86_400_000;
/** 이만큼 들어오지 않은 초대는 지운다. endsAtMs = 그때. 초대한 때, 카카오톡 링크를 고른 때, 동의한 분이 마지막으로 들어온 때부터 센다(동의하지 않은 분의 방문은 본인인지 모르니 세지 않는다). 화면을 켜 두면 1분마다 묻기 때문에 방문은 10분에 한 번만 적고, 적지 않은 방문보다 먼저 지우지 않게 그 10분을 더 둔다 */
const UNUSED_MS = 365 * DAY_MS;
const afterVisit = (nowMs) => nowMs + UNUSED_MS + VISIT_GAP_MS;
const MAX_WRONG_CODES = 5;
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const codeHashOf = (id, code) => createHash('sha256').update(`${id}:${String(code || '').replace(/\D/g, '')}`).digest('hex');
const NO_LOGIN = { uid: '', sessions: [], phones: [], agreedAtMs: 0, agreedText: '' };
const emailOf = (value) => String(value || '').trim().toLowerCase();
const members = (db) => db.collection(DISPATCH_MEMBERS);
const nameOf = (value) => String(value || '').normalize('NFC').replace(/[\p{C}<>]/gu, '').trim().slice(0, 40).trim();
const bare = (name) => name.replace(/\s/g, '');

/** @returns {Promise<{ id: string, email: string, name: string, joined: boolean, known: boolean, declined: boolean, company: string, from: string[] }[]>} joined = 로그인해 동의했다, known = 동의한 적이 있어 확인 번호가 필요 없다, declined = 카카오톡 링크로 받겠다고 했다 */
export async function listMembers(db) {
  const snap = await members(db).get();
  return snap.docs.map((doc) => { const { email, name, uid, who, declinedAtMs, company = '', from = [] } = doc.data(); return { id: doc.id, email, name, joined: !!uid, known: !!who, declined: !!declinedAtMs, company, from }; })
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

export async function addMember(db, { email, name, company, nowMs = Date.now() }) {
  const [mail, who] = [emailOf(email), nameOf(name)];
  if (!EMAIL_RE.test(mail) || mail.length > 254) return { ok: false, code: 'INVALID_EMAIL' };
  if (!who) return { ok: false, code: 'INVALID_NAME' };
  return db.runTransaction(async (tx) => {
    const all = (await tx.get(members(db))).docs.map((doc) => doc.data());
    if (all.some((one) => one.email === mail)) return { ok: false, code: 'ALREADY_INVITED' };
    // 배차할 때 이름으로 고른다 — 같은 이름이 둘이면 다른 분께 손님 정보가 갈 수 있다
    if (all.some((one) => bare(one.name) === bare(who))) return { ok: false, code: 'SAME_NAME' };
    const firm = nameOf(company);
    const [id, code] = [randomBytes(32).toString('hex'), newCode()];
    tx.set(members(db).doc(id), { email: mail, name: who, uid: '', codeHash: codeHashOf(id, code), invitedAtMs: nowMs, endsAtMs: nowMs + UNUSED_MS, ...(firm ? { company: firm } : {}) });
    return { ok: true, id, code };
  });
}

/** 확인 번호를 새로 만든다. 앞 번호는 바로 통하지 않는다. 이미 한 번 동의한 분은 구글 계정으로 알아보니 번호가 필요 없다. */
export async function renewCode(db, id) {
  if (!ID_RE.test(String(id || ''))) return { ok: false, code: 'NOT_FOUND' };
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(members(db).doc(id));
    if (!snap.exists || snap.data().who) return { ok: false, code: 'NOT_FOUND' };
    const code = newCode();
    tx.update(snap.ref, { codeHash: codeHashOf(id, code), wrongCodes: 0 });
    return { ok: true, id, code };
  });
}

async function ownersOf(db, tx, ids) {
  const found = [];
  for (const id of new Set(ids)) found.push(await tx.get(members(db).doc(id)));
  return found;
}
/** 이 사장님들의 기사님 명단이 바뀌었다. 번호가 오르면 사장님이 앞 명단을 보고 한 확인은 통하지 않는다(partner-dispatch.js) */
function listMoved(tx, owners) {
  for (const one of owners) if (one.exists) tx.update(one.ref, { listNo: (one.data().listNo || 0) + 1 });
}
/** 읽고 나서 쓴다 */
const listChanged = async (db, tx, ids) => listMoved(tx, await ownersOf(db, tx, ids));

/** 이 브라우저의 알림 주소를 가리키는 이름. 화면의 usePushSubscription 과 같은 셈이다. */
const phoneIdOf = (endpoint) => Buffer.from(endpoint, 'latin1').toString('base64').slice(-32);
/** 처리방침에 적은 두 곳(구글, 애플)이 전하는 주소만. 다른 브라우저의 주소나 엉뚱한 서버로는 보내지 않는다. */
function pushAddress(phone) {
  const { endpoint, keys } = phone || {};
  let url;
  try { url = new URL(String(endpoint)); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || String(endpoint).length > 1000 || !/(^|\.)(googleapis\.com|google\.com|push\.apple\.com)$/.test(url.hostname)) return null;
  const [p256dh, auth] = [keys && keys.p256dh, keys && keys.auth];
  return [p256dh, auth].every((key) => typeof key === 'string' && /^[\w=-]{10,200}$/.test(key)) ? { endpoint: String(endpoint), keys: { p256dh, auth } } : null;
}

/**
 * 이 폰의 배차 알림을 켠다. 주소는 초대 문서의 phones 에만 적는다: 초대가 끝나거나 카카오톡 링크로 바꾸면 같은 순간에 사라지고,
 * 다시 초대해도 예전 폰은 따라오지 않는다. 사이트의 다른 알림(push_subscriptions)은 읽지도 고치지도 않는다.
 * 알림은 그 폰의 로그인(loginAt)과 함께 끝난다: 로그아웃했거나 30일 동안 쓰지 않아 로그인이 끝난 폰은 켤 수도 없고 보내지도 않는다(livePhones). 한 폰을 여럿이 쓰면 마지막에 켠 분께만 간다.
 * 다만 사이트에서 알림을 끄면 브라우저가 주소를 없애 배차도 오지 않는다. 그때 배차 화면은 꺼짐으로 보인다(phoneId 가 비어서).
 */
export async function addPhone(db, { id, uid, loginAt, phone, browser = '', nowMs = Date.now() }) {
  const address = pushAddress(phone);
  if (!address) return { ok: false, code: 'PUSH_NOT_SUPPORTED' };
  return db.runTransaction(async (tx) => {
    const { docs } = await tx.get(members(db));
    const mine = docs.find((doc) => doc.id === id);
    if (!mine || mine.data().uid !== uid) return { ok: false, code: 'NOT_INVITED' };
    const one = { id: phoneIdOf(address.endpoint), ...address, loginAt, browser: String(browser).slice(0, 300) };
    if (!livePhones({ ...mine.data(), phones: [one] }, nowMs).length) return { ok: false, code: 'SIGNED_OUT' };
    const others = (doc) => (doc.data().phones || []).filter((old) => old.id !== one.id);
    for (const doc of docs) if (doc !== mine && others(doc).length < (doc.data().phones || []).length) tx.update(doc.ref, { phones: others(doc) });
    tx.update(mine.ref, { phones: [one, ...others(mine)].slice(0, 10) });
    return { ok: true };
  });
}

/** 알림을 켠 폰 가운데 로그인이 아직 통하는 것. */
export const livePhones = ({ phones = [], sessions = [] }, nowMs = Date.now()) => phones.filter((phone) => sessions.some((one) => one.loginAt === phone.loginAt && one.untilMs > nowMs));

/** 이 폰들의 배차 알림을 끄고, 로그인이 끝난 폰의 주소도 지운다. 지우는 순간의 기록으로 가려, 그 사이 다시 켠 폰은 남는다. 본인 초대의 것만. */
export async function dropPhones(db, id, ids, nowMs = Date.now()) {
  await db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    const phones = (snap.exists && snap.data().phones) || [];
    const left = livePhones(snap.exists ? snap.data() : {}, nowMs).filter((one) => !ids.includes(one.id));
    if (left.length < phones.length) tx.update(ref, { phones: left });
  });
}

/** 초대를 지운다. 바로 그 순간부터 로그인도 임시 열쇠도 통하지 않는다. unusedAt 을 주면 그때까지 1년 동안 들어오지 않은 초대만 지운다. */
export async function removeMember(db, id, { unusedAt = 0, nowMs = Date.now() } = {}) {
  if (!ID_RE.test(String(id || ''))) return { ok: false, code: 'NOT_FOUND' };
  return db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    if (unusedAt && !(snap.exists && snap.data().endsAtMs <= unusedAt)) return { ok: false, code: 'STILL_USED' };
    const closeRides = snap.exists && snap.data().company ? await ridesWithoutOwner(db, tx, id, nowMs) : () => {};
    if (snap.exists) await listChanged(db, tx, snap.data().from || []);
    closeRides();
    tx.delete(ref);
    return { ok: true };
  });
}

/** 5분마다: 1년 동안 들어오지 않은 초대를 지운다. 스위치가 꺼져 있어도 지운다. */
export async function sweepMembers({ db, nowMs = Date.now() }) {
  let deleted = 0;
  for (const doc of (await members(db).where('endsAtMs', '<=', nowMs).limit(20).get()).docs) if ((await removeMember(db, doc.id, { unusedAt: nowMs, nowMs })).ok) deleted++;
  return { deleted };
}

/** 이 기사님이 그 사장님의 배차를 받을지 잇거나 끊는다. 끊어도 이미 받은 배차는 그대로다. */
export async function linkMember(db, { id, ownerId, on }) {
  if (![id, ownerId].every((one) => ID_RE.test(String(one || '')))) return { ok: false, code: 'NOT_FOUND' };
  return db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const [driver, owner] = [await tx.get(ref), await tx.get(members(db).doc(ownerId))];
    if (!driver.exists || driver.data().company || !owner.exists || !owner.data().company) return { ok: false, code: 'NOT_FOUND' };
    const from = (driver.data().from || []).filter((one) => one !== ownerId);
    await listChanged(db, tx, [ownerId]);
    tx.update(ref, { from: on === true ? [...from, ownerId] : from });
    return { ok: true };
  });
}

export async function memberById(db, id) {
  if (!ID_RE.test(String(id || ''))) return null;
  const snap = await members(db).doc(id).get();
  return snap.exists ? { id, ...snap.data() } : null;
}

/** 동의한 분을 알아보는 값. 초대마다 다른 해시라 이 값으로 구글 계정을 되짚거나 다른 초대와 맞춰 볼 수 없다. */
const whoOf = (id, account) => createHash('sha256').update(`${id}:${account}`).digest('hex');
/** 초대에 처음 동의한 그 분인가. 아직 아무도 동의하지 않았으면 모른다(확인 번호로 가린다: proven). */
const samePerson = (member, auth) => !member.who || [auth.googleId, auth.uid].some((account) => account && whoOf(member.id, account) === member.who);

/**
 * 로그인한 분이 초대한 분인지. 구글이 확인한 이메일만 믿는다. 아직 동의하지 않은 분이면 uid 가 '' 이고 아무것도 적지 않는다.
 * 같은 분의 계정이 새로 만들어졌으면 앞 계정의 로그인 표시와 알림은 지우고 동의부터 다시 받는다.
 * 메일 주소를 다른 사람이 이어받았으면 { otherPerson: true } 뿐이다. 앞 분의 로그인 표시와 알림도 지운다.
 */
export async function memberOfLogin(db, auth, nowMs = Date.now()) {
  if (!auth || !auth.ok || !auth.emailVerified) return null;
  const [doc] = (await members(db).where('email', '==', emailOf(auth.email)).limit(1).get()).docs;
  if (!doc) return null;
  const member = { id: doc.id, ...doc.data() };
  if (!samePerson(member, auth)) {
    if (member.uid) await signOffMember(db, member.id, member.uid);
    return { otherPerson: true };
  }
  if (member.uid === auth.uid) {
    if (!(member.endsAtMs >= nowMs + UNUSED_MS)) await members(db).doc(member.id).update({ endsAtMs: afterVisit(nowMs) });
    return member;
  }
  if (member.uid) await signOffMember(db, member.id, member.uid);
  return { ...member, ...NO_LOGIN };
}

/**
 * 답을 적기 전에 초대한 그 분인지 본다. 앞서 동의했던 분은 구글 계정으로, 처음이면 확인 번호로. 틀린 수만 적는다.
 * @returns {string} '' 이면 그 분이다
 */
function proven(tx, snap, auth, code) {
  if (!snap.exists || !samePerson({ id: snap.id, ...snap.data() }, auth)) return 'NOT_INVITED';
  const { who, codeHash, wrongCodes = 0 } = snap.data();
  if (who) return '';
  if (!codeHash || wrongCodes >= MAX_WRONG_CODES) return 'CODE_LOCKED';
  if (codeHashOf(snap.id, code) === codeHash) return '';
  if (!code) return 'WRONG_CODE';
  tx.update(snap.ref, { wrongCodes: wrongCodes + 1 });
  return wrongCodes + 1 >= MAX_WRONG_CODES ? 'CODE_LOCKED' : 'WRONG_CODE';
}

/** 동의한 때와 글의 판, 계정 번호를 적는다. 그 사이 초대가 지워졌거나 다른 사람이 먼저 동의했거나 확인 번호가 틀리면 적지 않는다. @returns {Promise<string>} '' 이면 적었다 */
export async function agreeMember(db, { id, auth, text, code, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    const back = snap.exists && snap.data().declinedAtMs ? await ownersOf(db, tx, snap.data().from || []) : []; // 사장님들의 명단에 다시 보인다
    const why = proven(tx, snap, auth, code);
    if (why) return why;
    listMoved(tx, back);
    tx.update(ref, { uid: auth.uid, who: whoOf(id, auth.googleId || auth.uid), codeHash: '', agreedAtMs: nowMs, agreedText: text, declinedAtMs: 0, endsAtMs: afterVisit(nowMs) });
    return '';
  });
}

/** 카카오톡 링크로 받겠다고 했다. 초대는 두고 그 뜻만 적는다. 앞서 동의했던 분이면 계정 번호와 로그인 표시, 알림 주소를 지운다. who 는 초대가 끝날 때까지 둔다: 받아 둔 배차가 다른 사람에게 열리지 않게. @returns {Promise<string>} '' 이면 적었다 */
export async function declineMember(db, { id, auth, code, nowMs = Date.now() }) {
  return db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    const owners = snap.exists ? await ownersOf(db, tx, snap.data().from || []) : [];
    const why = proven(tx, snap, auth, code);
    if (why) return why;
    listMoved(tx, owners);
    tx.update(ref, { ...NO_LOGIN, declinedAtMs: nowMs, endsAtMs: afterVisit(nowMs) });
    return '';
  });
}

/** 이 계정으로 들어온 표시와 배차 알림을 지운다. 그 사이 다른 계정으로 바뀌었으면 그대로 둔다. */
async function signOffMember(db, id, uid) {
  await db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().uid !== uid) return;
    tx.update(ref, NO_LOGIN);
  });
}

/**
 * 이 브라우저가 로그인한 것을 적고, 쓸 때마다 그 자리에서 늘린다: 로그인은 마지막으로 쓴 때부터 30일, 초대는 1년(1분마다 묻기 때문에 10분에 한 번만 적고 그 10분을 더 둔다).
 * 심을 쿠키 값을 준다. 방금 적었거나, 이 로그인(loginAt)이 이미 로그아웃했으면 ''. 늘릴 때는 값이 그대로라 함께 열린 화면이 끊기지 않는다.
 * loginAt = 구글로 로그인한 때(토큰의 auth_time). 로그아웃과 엇갈려 늦게 온 물음이 로그인 표시를 되살리지 못하게 로그인마다 가린다.
 * 같은 브라우저(session)에서 다시 로그인했으면 앞 로그인은 끝난 것으로 적고, 앞 로그인으로 켠 폰은 새 로그인의 것으로 옮긴다. 앞 로그인의 늦은 요청이 로그아웃한 뒤에 되살리지 못한다.
 * 로그인이 끝난 폰의 알림 주소도 이때 지운다.
 */
export async function keepSession(db, member, session, loginAt, nowMs = Date.now()) {
  const mine = (one) => !!session && one.hash === sessionHash(session) && one.untilMs > nowMs;
  const known = (member.sessions || []).find(mine);
  if (known && known.loginAt === loginAt && known.untilMs >= nowMs + SESSION_MS && member.endsAtMs >= nowMs + UNUSED_MS) return '';
  const ref = members(db).doc(member.id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().uid !== member.uid) return ''; // 그 사이 초대가 끝났거나 카카오톡 링크로 바꿨다
    const { sessions: old = [], ended = [], phones = [] } = snap.data();
    if (ended.includes(loginAt)) return '';
    const before = old.find(mine);
    const value = before && before.loginAt === loginAt ? session : randomBytes(32).toString('base64url');
    const again = !!before && before.loginAt < loginAt;
    const sessions = [{ hash: sessionHash(value), untilMs: nowMs + SESSION_MS + VISIT_GAP_MS, loginAt }, ...old.filter((one) => one.untilMs > nowMs && !mine(one))].slice(0, 10);
    const moved = again ? phones.map((one) => (one.loginAt === before.loginAt ? { ...one, loginAt } : one)) : phones;
    tx.update(ref, { sessions, phones: livePhones({ phones: moved, sessions }, nowMs), endsAtMs: afterVisit(nowMs), ...(again ? { ended: [before.loginAt, ...ended].slice(0, 20) } : {}) });
    return value;
  });
}
/** 알림을 눌러 배차를 연 것도 쓴 것으로 본다. 배차 목록을 열지 않고 알림으로만 답하는 분의 로그인과 알림이 30일 만에 끝나지 않게 늘린다. 새 쿠키 값이나 ''. */
export async function renewSession(db, token, session, nowMs = Date.now()) {
  const pass = await db.collection(DRIVER_OFFER_PASSES).doc(createHash('sha256').update(token).digest('hex')).get();
  const member = pass.exists ? await memberById(db, pass.data().memberId) : null;
  if (!member || !sessionLeftMs(member, session, nowMs)) return '';
  return keepSession(db, member, session, member.sessions.find((one) => one.hash === sessionHash(session)).loginAt, nowMs);
}

/** 이 로그인으로 심은 표시와 이 폰(phone, 이 로그인으로 켠 폰)의 배차 알림을 한 번에 지우고, 같은 로그인으로는 다시 심지도 켜지도 않는다. 앞서 로그인이 끝난 폰의 주소도 함께 지운다. */
export async function endSession(db, member, session, loginAt, phone = '', nowMs = Date.now()) {
  const ref = members(db).doc(member.id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const { sessions = [], ended = [], phones = [] } = snap.data();
    // 이 브라우저의 표시가 앞 로그인의 것이면(다시 로그인한 뒤 바로 로그아웃) 그 로그인도 끝낸다
    const over = [...new Set([loginAt, ...sessions.filter((one) => session && one.hash === sessionHash(session)).map((one) => one.loginAt)])];
    const left = sessions.filter((one) => !over.includes(one.loginAt));
    tx.update(ref, { phones: livePhones({ phones, sessions: left }, nowMs).filter((one) => one.id !== phone), sessions: left, ended: [...over, ...ended.filter((one) => !over.includes(one))].slice(0, 20) });
  });
}

/** 이 초대에서 알림을 켠 폰에만 보낸다. 켠 폰은 보내기 바로 전에 다시 읽는다: 그 사이 초대가 끝났거나 로그아웃했거나 다른 계정이 됐으면 보내지 않는다. 더는 없는 주소와 로그인이 끝난 폰은 지운다. */
export async function pushDispatch(db, member, payload) {
  const now = await memberById(db, member.id);
  if (!now || !now.uid || now.uid !== member.uid) return { sent: 0 };
  const live = livePhones(now);
  const { sent, gone } = await sendPushToPhones(live, payload);
  if (gone.length || live.length < (now.phones || []).length) await dropPhones(db, member.id, gone).catch((err) => console.error('[dispatch-members] 지난 알림 주소를 지우지 못함:', err.message));
  return { sent };
}

const clock = (hour, minute) => `${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}시${minute ? ` ${minute}분` : ''}`;
/** 잠금 화면에 뜨는 글. 지역까지만 적고, 금액과 손님 정보는 적지 않는다. */
export function offerAlertText(summary, expiresAtMs) {
  const { date, lastDay, time, afterShow, pax, from, to } = summary;
  const day = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
  const at = afterShow ? '공연이 끝난 뒤' : /^\d{2}:\d{2}$/.test(time) ? clock(Number(time.slice(0, 2)), Number(time.slice(3))) : '';
  const until = new Date(expiresAtMs + 9 * 3_600_000);
  return {
    title: '새 배차가 왔어요',
    body: [
      [[date && day(date), lastDay && `~ ${day(lastDay)}`, at].filter(Boolean).join(' '), pax && `${pax}명`].filter(Boolean).join(', '),
      from && to ? `${from}에서 ${to}까지` : from || to,
      `${clock(until.getUTCHours(), until.getUTCMinutes())}까지 답해 주세요.`,
    ].filter(Boolean).join('\n'),
  };
}

/**
 * 새 배차 알림을 보낸다. 보내지 못해도 링크는 이미 만들어져 있다.
 * @returns {Promise<boolean>} 알림을 받은 폰이 하나라도 있으면 true. false 면 카카오톡으로 보내야 한다.
 */
export async function alertMember({ db, member, offerId, summary, expiresAtMs, company = '', nowMs = Date.now(), push = pushDispatch }) {
  if (!member.uid) return false;
  try {
    // 링크를 만드는 사이에 스위치를 껐거나 초대를 지웠으면 보내지 않는다
    if (!(await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG))) return false;
    if (!(await memberById(db, member.id))) return false;
    const pass = await makeOfferPass({ db, offerId, memberId: member.id, partner: !!company, nowMs });
    const { sent } = await push(db, member, { ...offerAlertText(summary, expiresAtMs), ...(company ? { title: `${company} 새 배차` } : {}), url: `/driver/offer#t=${pass}`, tag: `dispatch-${offerId.slice(0, 16)}` });
    return sent > 0;
  } catch (err) {
    console.error('[dispatch-members] 알림 실패:', err.message); // 열쇠와 이메일은 남기지 않는다
    return false;
  }
}

/** 운행 미리 알림. 눌러서 그 배차를 바로 연다. */
export async function remindMember({ db, memberId, title, body, offerId, partner = false, nowMs = Date.now(), push = pushDispatch }) {
  const member = await memberById(db, memberId);
  if (!member || !member.uid) return false;
  const pass = await makeOfferPass({ db, offerId, memberId, partner, nowMs });
  return (await push(db, member, { title, body, url: `/driver/offer#t=${pass}`, tag: `ride-${offerId.slice(0, 16)}` })).sent > 0;
}

/** 짧은 소식(답이 왔다, 취소됐다). 가지 않아도 화면에는 그대로 보인다. */
export async function tellMember({ db, member, title, body, tag, push = pushDispatch }) {
  if (!member || !member.uid) return false;
  try {
    return (await push(db, member, { title, body, url: '/driver', tag })).sent > 0;
  } catch (err) {
    console.error('[dispatch-members] 소식 실패:', err.message);
    return false;
  }
}
