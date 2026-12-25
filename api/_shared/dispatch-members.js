/**
 * 배차 바로가기(/driver)에 들어올 수 있는 분들의 명단과, 그분들께 보내는 알림 (2026-12-25).
 *
 *   - 운영자가 초대한 구글 계정만 들어온다. 스스로 가입하는 길은 없다.
 *   - 문서 이름은 이메일의 해시다: 같은 이메일이 두 번 들어가지 않는다.
 *   - 적는 것: 이메일, 이름, 초대한 때, 처음 들어올 때의 계정 번호(uid, 알림을 보낼 곳을 찾는 데만). 휴대폰 번호와 받는 금액은 적지 않는다.
 *   - company 가 있으면 배차를 올리는 사장님이다(partner-dispatch.js). from = 이 기사님이 배차를 받기로 한 사장님들. 태윤 님이 잇고 끊는다.
 *   - 서버만 읽고 쓴다(firestore.rules 에 없는 문서는 모두 막힌다).
 */
import { createHash } from 'node:crypto';
import { sendPushToUser } from '../_send-push.js';
import { DISPATCH_MEMBERS } from './dispatch-member-keys.js';
import { makeOfferPass } from './driver-offer.js';

const EMAIL_RE = /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/;
const ID_RE = /^[0-9a-f]{64}$/;
const emailOf = (value) => String(value || '').trim().toLowerCase();
const memberIdOf = (email) => createHash('sha256').update(email).digest('hex');
const members = (db) => db.collection(DISPATCH_MEMBERS);
const nameOf = (value) => String(value || '').normalize('NFC').replace(/[\p{C}<>]/gu, '').trim().slice(0, 40).trim();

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
  const ref = members(db).doc(memberIdOf(mail));
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return { ok: false, code: 'ALREADY_INVITED' };
    const firm = nameOf(company);
    tx.set(ref, { email: mail, name: who, uid: '', invitedAtMs: nowMs, ...(firm ? { company: firm } : {}) });
    return { ok: true };
  });
}

/** 초대를 지운다. 바로 그 순간부터 로그인도 임시 열쇠도 통하지 않는다. */
export async function removeMember(db, id) {
  if (!ID_RE.test(String(id || ''))) return { ok: false, code: 'NOT_FOUND' };
  await members(db).doc(id).delete();
  return { ok: true };
}

/** 이 기사님이 그 사장님의 배차를 받을지 잇거나 끊는다. 끊어도 이미 받은 배차는 그대로다. */
export async function linkMember(db, { id, ownerId, on }) {
  const [driver, owner] = [await memberById(db, id), await memberById(db, ownerId)];
  if (!driver || driver.company || !owner || !owner.company) return { ok: false, code: 'NOT_FOUND' };
  const from = (driver.from || []).filter((one) => one !== ownerId);
  await members(db).doc(id).update({ from: on === true ? [...from, ownerId] : from });
  return { ok: true };
}

export async function memberById(db, id) {
  if (!ID_RE.test(String(id || ''))) return null;
  const snap = await members(db).doc(id).get();
  return snap.exists ? { id, ...snap.data() } : null;
}

/** 로그인한 분이 초대한 분인지. 구글이 확인한 이메일만 믿는다. 처음이거나 계정이 바뀌었으면 계정 번호를 적는다. */
export async function memberOfLogin(db, auth) {
  if (!auth || !auth.ok || !auth.emailVerified) return null;
  const member = await memberById(db, memberIdOf(emailOf(auth.email)));
  if (!member) return null;
  if (member.uid !== auth.uid) await members(db).doc(member.id).update({ uid: auth.uid });
  return { ...member, uid: auth.uid };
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
