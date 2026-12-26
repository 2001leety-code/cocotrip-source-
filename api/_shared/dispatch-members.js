/**
 * 배차 바로가기(/driver)에 들어올 수 있는 분들의 명단과, 그분들께 보내는 알림 (2026-12-25).
 *
 *   - 운영자가 초대한 구글 계정만 들어온다. 스스로 가입하는 길은 없다.
 *   - 문서 이름은 초대할 때마다 새로 정한다: 지웠다가 같은 이메일로 다시 초대해도 앞 분의 배차가 따라오지 않는다. 같은 이메일과 같은 이름은 한 번씩만 들어간다.
 *   - 적는 것: 이메일, 이름, 초대한 때, 처음 들어올 때의 계정 번호(uid, 알림을 보낼 곳을 찾는 데만). 휴대폰 번호와 받는 금액은 적지 않는다.
 *   - company 가 있으면 배차를 올리는 사장님이다(partner-dispatch.js). from = 이 기사님이 배차를 받기로 한 사장님들. 태윤 님이 잇고 끊는다.
 *   - 서버만 읽고 쓴다(firestore.rules 에 없는 문서는 모두 막힌다).
 */
import { randomBytes } from 'node:crypto';
import { sendPushToUser } from '../_send-push.js';
import { DISPATCH_APP_FLAG, DISPATCH_MEMBERS, SESSION_MS, sessionHash, sessionLeftMs } from './dispatch-member-keys.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { makeOfferPass } from './driver-offer.js';

const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;
const ID_RE = /^[0-9a-f]{64}$/;
const emailOf = (value) => String(value || '').trim().toLowerCase();
const members = (db) => db.collection(DISPATCH_MEMBERS);
const nameOf = (value) => String(value || '').normalize('NFC').replace(/[\p{C}<>]/gu, '').trim().slice(0, 40).trim();
const bare = (name) => name.replace(/\s/g, '');

/** @returns {Promise<{ id: string, email: string, name: string, joined: boolean, company: string, from: string[] }[]>} joined = 한 번이라도 로그인했다 */
export async function listMembers(db) {
  const snap = await members(db).get();
  return snap.docs.map((doc) => { const { email, name, uid, company = '', from = [] } = doc.data(); return { id: doc.id, email, name, joined: !!uid, company, from }; })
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
    tx.set(members(db).doc(randomBytes(32).toString('hex')), { email: mail, name: who, uid: '', invitedAtMs: nowMs, ...(firm ? { company: firm } : {}) });
    return { ok: true };
  });
}

/** 이 사장님들의 기사님 명단이 바뀌었다. 번호가 오르면 사장님이 앞 명단을 보고 한 확인은 통하지 않는다(partner-dispatch.js). 읽고 나서 쓴다 */
async function listChanged(db, tx, owners) {
  const found = [];
  for (const id of new Set(owners)) found.push(await tx.get(members(db).doc(id)));
  for (const one of found) if (one.exists) tx.update(one.ref, { listNo: (one.data().listNo || 0) + 1 });
}

/** 초대를 지운다. 바로 그 순간부터 로그인도 임시 열쇠도 통하지 않는다. */
export async function removeMember(db, id) {
  if (!ID_RE.test(String(id || ''))) return { ok: false, code: 'NOT_FOUND' };
  return db.runTransaction(async (tx) => {
    const ref = members(db).doc(id);
    const snap = await tx.get(ref);
    if (snap.exists) await listChanged(db, tx, snap.data().from || []);
    tx.delete(ref);
    return { ok: true };
  });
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

/** 로그인한 분이 초대한 분인지. 구글이 확인한 이메일만 믿는다. 처음이거나 계정이 바뀌었으면 계정 번호를 적는다. */
export async function memberOfLogin(db, auth) {
  if (!auth || !auth.ok || !auth.emailVerified) return null;
  const [doc] = (await members(db).where('email', '==', emailOf(auth.email)).limit(1).get()).docs;
  if (!doc) return null;
  const member = { id: doc.id, ...doc.data() };
  if (member.uid === auth.uid) return member;
  await members(db).doc(member.id).update({ uid: auth.uid, sessions: [] }); // 계정이 새로 만들어졌으면 앞 계정의 로그인 표시는 통하지 않는다
  return { ...member, uid: auth.uid, sessions: [] };
}

/**
 * 이 브라우저가 로그인한 것을 적는다. 새로 심을 쿠키 값을 준다. 이미 넉넉히 남았거나, 이 로그인(loginAt)이 이미 로그아웃했으면 ''.
 * loginAt = 구글로 로그인한 때(토큰의 auth_time). 로그아웃과 엇갈려 늦게 온 물음이 로그인 표시를 되살리지 못하게 로그인마다 가린다.
 */
export async function keepSession(db, member, session, loginAt, nowMs = Date.now()) {
  if (sessionLeftMs(member, session, nowMs) > SESSION_MS * 0.75) return '';
  const fresh = randomBytes(32).toString('base64url');
  const ref = members(db).doc(member.id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || (snap.data().ended || []).includes(loginAt)) return '';
    const others = (snap.data().sessions || []).filter((one) => one.untilMs > nowMs && !(session && one.hash === sessionHash(session)));
    tx.update(ref, { sessions: [{ hash: sessionHash(fresh), untilMs: nowMs + SESSION_MS, loginAt }, ...others].slice(0, 10) });
    return fresh;
  });
}
/** 이 로그인으로 심은 표시를 모두 지우고, 같은 로그인으로는 다시 심지 않는다. */
export async function endSession(db, member, session, loginAt) {
  const ref = members(db).doc(member.id);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const { sessions = [], ended = [] } = snap.data();
    tx.update(ref, { sessions: sessions.filter((one) => one.loginAt !== loginAt && !(session && one.hash === sessionHash(session))), ended: [loginAt, ...ended.filter((one) => one !== loginAt)].slice(0, 20) });
  });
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
export async function alertMember({ db, member, offerId, summary, expiresAtMs, company = '', nowMs = Date.now(), push = sendPushToUser }) {
  if (!member.uid) return false;
  try {
    // 링크를 만드는 사이에 스위치를 껐거나 초대를 지웠으면 보내지 않는다
    if (!(await getFailClosedRuntimeFlag(db, DISPATCH_APP_FLAG)) || !(await memberById(db, member.id))) return false;
    const pass = await makeOfferPass({ db, offerId, memberId: member.id, partner: !!company, nowMs });
    const { sent } = await push(db, member.uid, { ...offerAlertText(summary, expiresAtMs), ...(company ? { title: `${company} 새 배차` } : {}), url: `/driver/offer#t=${pass}`, tag: `dispatch-${offerId.slice(0, 16)}` });
    return sent > 0;
  } catch (err) {
    console.error('[dispatch-members] 알림 실패:', err.message); // 열쇠와 이메일은 남기지 않는다
    return false;
  }
}

/** 운행 미리 알림. 눌러서 그 배차를 바로 연다. */
export async function remindMember({ db, memberId, title, body, offerId, partner = false, nowMs = Date.now(), push = sendPushToUser }) {
  const member = await memberById(db, memberId);
  if (!member || !member.uid) return false;
  const pass = await makeOfferPass({ db, offerId, memberId, partner, nowMs });
  return (await push(db, member.uid, { title, body, url: `/driver/offer#t=${pass}`, tag: `ride-${offerId.slice(0, 16)}` })).sent > 0;
}

/** 짧은 소식(답이 왔다, 취소됐다). 가지 않아도 화면에는 그대로 보인다. */
export async function tellMember({ db, member, title, body, tag, push = sendPushToUser }) {
  if (!member || !member.uid) return false;
  try {
    return (await push(db, member.uid, { title, body, url: '/driver', tag })).sent > 0;
  } catch (err) {
    console.error('[dispatch-members] 소식 실패:', err.message);
    return false;
  }
}
