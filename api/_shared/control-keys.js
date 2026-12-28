/**
 * 운영자 화면의 기기 열쇠(패스키) — 등록, 열기, 비상 번호, 켜고 끄기 (2026-12-27).
 * 문을 지키는 쪽은 control-lock.js. 이 파일은 문을 여는 쪽이고 api/admin-keys.js 만 부른다.
 *
 * 규칙
 *   - 첫 기기는 정해 둔 시간(CONTROL_LOCK_SETUP_UNTIL) 안에만 등록된다. 그 뒤로는 이미 연 기기가 준 번호나 비상 번호로만 더한다.
 *   - 메일, 문자, 텔레그램으로 여는 길은 없다. 건너뛰기도 없다.
 *   - 번호들은 원래 값을 저장하지 않고 한 번 쓰면 끝이다. 새 기기 번호(8자리, 10분)는 다섯 번 틀리면 없어진다.
 *     비상 번호(12자리)는 틀려도 막지 않는다. 막으면 구글 계정을 훔친 사람이 일부러 틀려서 주인을 못 들어오게 할 수 있다. 다섯 번마다 알린다.
 *   - 기기를 더하고 빼기, 비상 번호, 켜고 끄기는 방금(5분 안) 본인 확인을 한 화면에서만 된다. 모두 알림이 간다.
 */
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import {
  CHALLENGE_COLLECTION, DEVICE_COLLECTION, LOCK_COLLECTION, SESSION_COLLECTION,
  controlLockEnabled, readLockOn, sessionIdOf, sessionIsOpen,
} from './control-lock.js';

const MINUTE = 60_000;
/** 화면을 보고 있으면 4분마다 늘어난다. 안 보면 이만큼 뒤 서버가 스스로 닫는다. */
export const IDLE_MS = 12 * MINUTE;
export const LONGEST_MS = 12 * 60 * MINUTE;
export const FRESH_MS = 5 * MINUTE;
const CHALLENGE_MS = 5 * MINUTE;
const PAIR_MS = 10 * MINUTE;
const PENDING_CODES_MS = 30 * MINUTE;
const TRIES = 5;
const BY_CODE = 'recovery'; // 비상 번호로 연 자리의 deviceId
// 마지막 번호는 쓰고도 바로 버리지 않는다(lastAt). 새 기기를 등록하거나 새 번호를 확인하기 전에 창이 잠기면 돌아올 길이 없기 때문이다. 남은 수에는 세지 않는다.
const isLeft = (item) => !item.usedAt && !item.lastAt;
const MISS_ALERT_MS = 60 * 60_000;
const LONGEST_SETUP_MS = 24 * 60 * MINUTE;
const CODE_COUNT = 8;
const MAX_DEVICES = 10;
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{16,1024}$/;

export class KeyError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
const fail = (status, code) => { throw new KeyError(status, code); };

export function setupIsOpen(env, now) {
  const until = Date.parse(String(env.CONTROL_LOCK_SETUP_UNTIL || ''));
  return Number.isFinite(until) && until > now && until - now <= LONGEST_SETUP_MS;
}

/** 열쇠가 묶이는 주소. 운영은 정해 둔 두 주소뿐이고, 시험은 그 시험 주소 하나뿐이다. */
export function relyingParty(req, env = process.env) {
  if (env.VERCEL_ENV === 'production') return { id: 'cocotripkr.com', origins: ['https://cocotripkr.com', 'https://www.cocotripkr.com'] };
  const host = String(req?.headers?.host || '').toLowerCase();
  if (env.VERCEL_ENV === 'preview') return /^cocotrip-[a-z0-9-]+\.vercel\.app$/.test(host) ? { id: host, origins: [`https://${host}`] } : fail(400, 'WRONG_ADDRESS');
  return /^localhost(:\d+)?$/.test(host) ? { id: 'localhost', origins: [`http://${host}`] } : fail(400, 'WRONG_ADDRESS');
}

const digits = (value, length) => { const only = String(value ?? '').replace(/[\s-]/g, ''); return new RegExp(`^\\d{${length}}$`).test(only) ? only : ''; };
const hashCode = (code, salt) => scryptSync(code, salt, 32).toString('base64url');
const sameHash = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
const makeDigits = (length) => Array.from({ length }, () => randomInt(10)).join('');

function deviceName(raw) {
  const kind = raw?.kind === 'pc' ? 'pc' : 'phone';
  const model = String(raw?.model || '').replace(/[^A-Za-z0-9가-힣 ._-]/g, '').trim().slice(0, 24);
  return { kind, name: `${kind === 'pc' ? 'PC' : '폰'}${model ? ` (${model})` : ''}` };
}

/**
 * @param {{ db: object, env?: object, now?: () => number, mintToken: (uid: string, claims: object) => Promise<string>, alert: (text: string) => Promise<unknown> }} services
 */
export function createControlKeys({ db, env = process.env, now = Date.now, mintToken, alert }) {
  const lock = (id) => db.collection(LOCK_COLLECTION).doc(id);
  const device = (id) => db.collection(DEVICE_COLLECTION).doc(id);
  const session = (id) => db.collection(SESSION_COLLECTION).doc(id);
  const challenge = (id) => db.collection(CHALLENGE_COLLECTION).doc(id);

  const tell = async (text) => { try { await alert(text); } catch { console.warn('[control-keys] alert failed'); } };
  const allDevices = async () => (await db.collection(DEVICE_COLLECTION).get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));

  async function current(owner) {
    const id = sessionIdOf(owner);
    if (!id) return null;
    const snap = await session(id).get();
    return snap.exists && sessionIsOpen(snap.data(), owner.uid, now()) ? { id, ...snap.data() } : null;
  }
  const isFresh = (open) => Boolean(open) && now() - open.provenAt < FRESH_MS;
  // 비상 번호로 들어온 창은 다시 댈 지문이 없다. 열려 있는 동안은 새 기기를 등록하고 번호를 새로 만들 수 있어야 돌아올 길이 남는다. 빼기와 켜고 끄기는 여기 들지 않는다.
  const mayRecover = (open) => isFresh(open) || open?.deviceId === BY_CODE;
  async function mustBeFresh(owner, enough = isFresh) {
    const open = await current(owner);
    if (!enough(open)) fail(428, open?.deviceId === BY_CODE ? 'REGISTER_FIRST' : 'PROVE');
    return open;
  }

  /** 이 브라우저의 로그인에 이미 번호가 있으면 그 번호를 다시 열고, 없으면 새 번호가 든 로그인을 만들어 준다. 트랜잭션 안에서 부른다. */
  async function planSession(tx, owner, newId = randomBytes(24).toString('base64url')) {
    const id = sessionIdOf(owner);
    if (id) {
      const snap = await tx.get(session(id));
      if (snap.exists && snap.data().uid === owner.uid) return { id, isNew: false };
    }
    return { id: newId, isNew: true };
  }
  function writeSession(tx, plan, owner, deviceId) {
    const at = now();
    const row = { uid: owner.uid, deviceId, provenAt: at, until: at + IDLE_MS, hardUntil: at + LONGEST_MS };
    tx.set(session(plan.id), row);
    return row;
  }
  /** 화면이 스스로 가릴 때까지 남은 시간. 기기의 시계가 틀려도 맞게 끝나는 시각 대신 남은 길이로 준다. */
  const leftOf = (until) => Math.max(0, until - now());
  async function opened(plan, owner, row) {
    return { until: row.until, leftMs: leftOf(row.until), ...(plan.isNew ? { customToken: await mintToken(owner.uid, { ctl: plan.id }) } : {}) };
  }

  async function newChallenge(owner, type, value, extra = {}) {
    const id = randomBytes(18).toString('base64url');
    // 묻기만 하고 안 쓴 옛것을 조금씩 치운다. 못 치워도 여는 일은 막지 않는다.
    await db.collection(CHALLENGE_COLLECTION).where('expiresAt', '<', now()).limit(10).get()
      .then((old) => Promise.all(old.docs.map((doc) => doc.ref.delete()))).catch(() => {});
    await challenge(id).set({ uid: owner.uid, type, challenge: value, expiresAt: now() + CHALLENGE_MS, ...extra });
    return id;
  }
  /** 문제는 한 번만 쓴다. 틀려도 다시 못 쓴다. */
  async function takeChallenge(owner, type, id) {
    if (!/^[A-Za-z0-9_-]{24}$/.test(String(id || ''))) fail(400, 'TRY_AGAIN');
    const row = await db.runTransaction(async (tx) => {
      const snap = await tx.get(challenge(id));
      if (!snap.exists) return null;
      tx.delete(challenge(id));
      return snap.data();
    });
    if (!row || row.uid !== owner.uid || row.type !== type || row.expiresAt <= now()) fail(400, 'TRY_AGAIN');
    return row;
  }

  /** 새 기기 번호가 맞는지. 맞으면 등록이 끝날 때까지 그대로 두고, 다섯 번 틀리면 없앤다. */
  async function checkPair(code) {
    const typed = digits(code, 8);
    const got = await db.runTransaction(async (tx) => {
      const snap = await tx.get(lock('pair'));
      const row = snap.data();
      if (!snap.exists || row.expiresAt <= now()) return { error: 'NO_CODE' };
      if (typed && sameHash(row.hash, hashCode(typed, row.salt))) return { hash: row.hash };
      const wrong = row.wrong + 1;
      if (wrong >= TRIES) tx.delete(lock('pair')); else tx.set(lock('pair'), { ...row, wrong });
      return { error: wrong >= TRIES ? 'NO_CODE' : 'WRONG_CODE' };
    });
    if (got.error) fail(400, got.error);
    return got.hash;
  }

  /** 새 기기를 더해도 되는 까닭. 셋 중 하나여야 한다. */
  async function mayRegister(owner, code) {
    if (mayRecover(await current(owner))) return { why: 'open' };
    if (code !== undefined && code !== null && code !== '') {
      return { why: 'pair', pairHash: await checkPair(code) };
    }
    if (setupIsOpen(env, now()) && !(await readLockOn(db)) && (await allDevices()).length === 0) return { why: 'setup' };
    return fail(403, 'NOT_ALLOWED');
  }

  /**
   * 틀린 비상 번호를 센다. 막지는 않는다(남이 일부러 틀려 태윤 님을 못 들어오게 할 수 있다).
   * 진짜 번호와 다른 문서에 적어, 누가 계속 틀려도 맞는 번호를 치는 일이 밀리지 않는다. 다섯 번이 되면 알리고, 그 뒤로는 한 시간에 한 번만 알린다.
   */
  async function countMiss() {
    return db.runTransaction(async (tx) => {
      const row = (await tx.get(lock('misses'))).data() || { count: 0, toldAt: 0 };
      const count = row.count + 1;
      const say = count >= TRIES && now() - row.toldAt >= MISS_ALERT_MS;
      tx.set(lock('misses'), say ? { count: 0, toldAt: now() } : { ...row, count });
      return say ? count : 0;
    }).catch(() => 0);
  }

  return {
    async status(owner) {
      if (!controlLockEnabled(env)) return { enabled: false };
      const [on, open, devices, codes] = await Promise.all([readLockOn(db), current(owner), allDevices(), lock('recovery').get()]);
      const base = { enabled: true, on, open: false, setup: setupIsOpen(env, now()), deviceCount: devices.length };
      if (!open) return base;
      const leftMs = leftOf(open.until);
      if (!leftMs) return base; // 읽는 사이에 끝났다
      const recovery = codes.data();
      return {
        ...base, open: true, fresh: mayRecover(open), until: open.until, leftMs, here: open.deviceId,
        devices: devices.sort((a, b) => a.createdAt - b.createdAt).map(({ id, name, kind, synced, createdAt, lastUsedAt }) => ({ id, name, kind, synced: synced === true, createdAt, lastUsedAt })),
        codesLeft: (recovery?.codes || []).filter(isLeft).length,
      };
    },

    async registerStart(owner, req, { code } = {}) {
      const rp = relyingParty(req, env);
      const allowed = await mayRegister(owner, code);
      const devices = await allDevices();
      if (devices.length >= MAX_DEVICES) fail(409, 'TOO_MANY');
      const options = await generateRegistrationOptions({
        rpName: 'CocoTrip Control', rpID: rp.id, userName: 'CocoTrip Control', userID: new TextEncoder().encode(owner.uid), timeout: 120_000, attestationType: 'none',
        excludeCredentials: devices.map(({ id, transports }) => ({ id, transports })),
        // 그 기기에만 남는 열쇠를 부탁한다(discouraged). 구글 계정으로 옮겨지는 종류로 만들어졌는지는 등록할 때 보고 적는다.
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'discouraged', userVerification: 'required' },
      });
      return { id: await newChallenge(owner, 'register', options.challenge, allowed), options };
    },

    async registerFinish(owner, req, { id, response, device: about } = {}) {
      const rp = relyingParty(req, env);
      const asked = await takeChallenge(owner, 'register', id);
      const result = await verifyRegistrationResponse({
        response, expectedChallenge: asked.challenge, expectedOrigin: rp.origins, expectedRPID: rp.id, requireUserVerification: true,
      }).catch(() => null);
      if (!result?.verified || !result.registrationInfo?.userVerified) fail(400, 'NOT_VERIFIED');
      const { credential, credentialDeviceType } = result.registrationInfo;
      if (!CREDENTIAL_ID.test(credential.id)) fail(400, 'NOT_VERIFIED');
      const { name, kind } = deviceName(about);
      const done = await db.runTransaction(async (tx) => {
        const state = await tx.get(lock('state'));
        const first = await tx.get(lock('first'));
        const pair = await tx.get(lock('pair'));
        const same = await tx.get(device(credential.id));
        const mine = sessionIdOf(owner) ? (await tx.get(session(sessionIdOf(owner)))).data() : null;
        const recovery = (await tx.get(lock('recovery'))).data();
        const plan = await planSession(tx, owner);
        if (same.exists) return { error: 'ALREADY' };
        // 등록하는 사이에 이 창이 닫혔거나 이 기기를 뺐으면 끝내지 않는다.
        if (asked.why === 'open' && !sessionIsOpen(mine, owner.uid, now())) return { error: 'NOT_ALLOWED' };
        // 첫 기기는 하나뿐이다. 같은 시간에 둘이 눌러도 먼저 끝난 하나만 된다.
        if (asked.why === 'setup' && (first.exists || state.data()?.on === true || !setupIsOpen(env, now()))) return { error: 'NOT_ALLOWED' };
        if (asked.why === 'pair' && (!pair.exists || pair.data().hash !== asked.pairHash || pair.data().expiresAt <= now())) return { error: 'NOT_ALLOWED' };
        if (asked.why === 'setup') tx.set(lock('first'), { at: now() });
        if (asked.why === 'pair') tx.delete(lock('pair'));
        // 들어올 기기가 생겼으니 미뤄 둔 마지막 번호를 이제 버린다.
        if (recovery?.codes.some((item) => item.lastAt && !item.usedAt)) tx.set(lock('recovery'), { ...recovery, codes: recovery.codes.map((item) => (item.lastAt ? { ...item, usedAt: now() } : item)) });
        tx.set(device(credential.id), {
          uid: owner.uid, name, kind, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter,
          transports: Array.isArray(credential.transports) ? credential.transports.filter((item) => typeof item === 'string').slice(0, 6) : [],
          synced: credentialDeviceType === 'multiDevice', createdAt: now(), lastUsedAt: now(),
        });
        return { plan, row: writeSession(tx, plan, owner, credential.id) };
      });
      if (done.error) fail(done.error === 'ALREADY' ? 409 : 403, done.error);
      await tell(`🔑 Control에 들어올 수 있는 기기가 하나 늘었어요: ${name}\n직접 하신 것이 아니면 전체 메뉴의 "들어올 수 있는 기기"에서 바로 빼 주세요.`);
      return opened(done.plan, owner, done.row);
    },

    async unlockStart(owner, req) {
      const rp = relyingParty(req, env);
      const devices = await allDevices();
      if (!devices.length) fail(409, 'NO_DEVICE');
      const options = await generateAuthenticationOptions({
        rpID: rp.id, userVerification: 'required', timeout: 120_000, allowCredentials: devices.map(({ id, transports }) => ({ id, transports })),
      });
      return { id: await newChallenge(owner, 'unlock', options.challenge), options };
    },

    async unlockFinish(owner, req, { id, response } = {}) {
      const rp = relyingParty(req, env);
      const asked = await takeChallenge(owner, 'unlock', id);
      const credentialId = String(response?.id || '');
      if (!CREDENTIAL_ID.test(credentialId)) fail(400, 'NOT_VERIFIED');
      const saved = (await device(credentialId).get()).data();
      // 로그인 번호(uid)는 견주지 않는다. 구글 계정이 새면 남이 로그인 번호를 새로 만들게 할 수 있어, 그때 등록한 기기가 모두 못 쓰게 된다.
      // 운영자 본인인지는 admin-keys.js 가, 그 기기인지는 서명이 증명한다.
      if (!saved) fail(403, 'UNKNOWN_DEVICE');
      const result = await verifyAuthenticationResponse({
        response, expectedChallenge: asked.challenge, expectedOrigin: rp.origins, expectedRPID: rp.id, requireUserVerification: true,
        credential: { id: credentialId, publicKey: new Uint8Array(Buffer.from(saved.publicKey, 'base64url')), counter: saved.counter, transports: saved.transports },
      }).catch(() => null);
      if (!result?.verified || !result.authenticationInfo?.userVerified) fail(400, 'NOT_VERIFIED');
      const done = await db.runTransaction(async (tx) => {
        const still = await tx.get(device(credentialId)); // 그사이 뺀 기기면 열지 않는다
        const plan = await planSession(tx, owner);
        if (!still.exists) return null;
        tx.set(device(credentialId), { ...still.data(), counter: result.authenticationInfo.newCounter, lastUsedAt: now() });
        return { plan, row: writeSession(tx, plan, owner, credentialId) };
      });
      if (!done) fail(403, 'UNKNOWN_DEVICE');
      return opened(done.plan, owner, done.row);
    },

    /** 보고 있는 동안 조금씩 늘린다. 닫힌 것을 다시 열지는 않는다. */
    async touch(owner) {
      const id = sessionIdOf(owner);
      if (!id) return { open: false };
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(session(id));
        const row = snap.data();
        if (!snap.exists || !sessionIsOpen(row, owner.uid, now())) return { open: false };
        const until = Math.min(now() + IDLE_MS, row.hardUntil);
        tx.set(session(id), { ...row, until });
        const leftMs = leftOf(until);
        return { open: leftMs > 0, until, leftMs };
      });
    },

    async close(owner) {
      const id = sessionIdOf(owner);
      if (!id) return {};
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(session(id));
        if (snap.exists && snap.data().uid === owner.uid) tx.set(session(id), { ...snap.data(), until: 0 });
      });
      return {};
    },

    /** 새 기기에 칠 번호. 10분 동안 한 번. */
    async pair(owner) {
      await mustBeFresh(owner, mayRecover);
      const code = makeDigits(8);
      const salt = randomBytes(16).toString('base64url');
      await lock('pair').set({ salt, hash: hashCode(code, salt), expiresAt: now() + PAIR_MS, wrong: 0 });
      return { code, expiresAt: now() + PAIR_MS };
    },

    async makeCodes(owner) {
      await mustBeFresh(owner, mayRecover);
      const codes = Array.from({ length: CODE_COUNT }, () => makeDigits(12));
      const salt = randomBytes(16).toString('base64url');
      await lock('recovery-new').set({ salt, codes: codes.map((code) => ({ hash: hashCode(code, salt), usedAt: 0 })), at: now() });
      return { codes };
    },
    /** 적은 번호 하나를 쳐 봐야 새 번호가 된다. 그 전까지는 옛 번호가 그대로 된다. */
    async confirmCodes(owner, { code } = {}) {
      if (!(await current(owner))) fail(428, 'PROVE');
      const typed = digits(code, 12);
      const done = await db.runTransaction(async (tx) => {
        const snap = await tx.get(lock('recovery-new'));
        const row = snap.data();
        if (!snap.exists || now() - row.at > PENDING_CODES_MS) return 'MAKE_AGAIN';
        if (!typed || !row.codes.some((item) => sameHash(item.hash, hashCode(typed, row.salt)))) return 'WRONG_CODE';
        tx.set(lock('recovery'), { salt: row.salt, codes: row.codes, at: now() });
        tx.delete(lock('recovery-new'));
        return '';
      });
      if (done) fail(400, done);
      await tell('📄 Control의 비상 번호를 새로 만들었어요. 전에 적어 둔 번호는 이제 안 돼요.');
      return {};
    },
    async useCode(owner, { code } = {}) {
      const typed = digits(code, 12);
      // 새 로그인을 먼저 만들어 둔다. 번호를 쓴 뒤에 만들다 실패하면 번호만 사라진다. 자리(session)가 생기기 전에는 아무 힘이 없다.
      const newId = randomBytes(24).toString('base64url');
      const customToken = typed ? await mintToken(owner.uid, { ctl: newId }) : '';
      const got = await db.runTransaction(async (tx) => {
        const snap = await tx.get(lock('recovery'));
        const row = snap.data();
        if (!snap.exists) return { error: 'NO_CODES' };
        const hash = typed && hashCode(typed, row.salt);
        const index = hash ? row.codes.findIndex((item) => !item.usedAt && sameHash(item.hash, hash)) : -1;
        if (index < 0) {
          return { error: 'WRONG_CODE', counted: true };
        }
        const plan = await planSession(tx, owner, newId);
        const last = row.codes.filter((item) => !item.usedAt).length === 1;
        const codes = row.codes.map((item, at) => (at === index ? { ...item, [last ? 'lastAt' : 'usedAt']: now() } : item));
        tx.set(lock('recovery'), { ...row, codes });
        return { plan, row: writeSession(tx, plan, owner, BY_CODE), left: codes.filter(isLeft).length };
      });
      if (got.error) {
        const misses = got.counted ? await countMiss() : 0;
        if (misses) await tell(`🚨 누가 Control의 비상 번호를 ${misses}번 틀렸어요.\n직접 하신 것이 아니면 구글 비밀번호를 바꿔 주세요.`);
        fail(400, got.error);
      }
      await tell(`🚨 비상 번호로 Control을 열었어요. ${got.left ? `남은 번호는 ${got.left}개예요.` : '마지막 번호예요. 기기를 등록하거나 새로 만든 번호를 확인할 때까지만 다시 쓸 수 있어요.'}\n직접 하신 것이 아니면 구글 비밀번호를 바꾸고, 전체 메뉴의 "들어올 수 있는 기기"를 확인해 주세요.`);
      return { until: got.row.until, leftMs: leftOf(got.row.until), left: got.left, ...(got.plan.isNew ? { customToken } : {}) };
    },

    async remove(owner, { deviceId } = {}) {
      await mustBeFresh(owner);
      if (!CREDENTIAL_ID.test(String(deviceId || ''))) fail(400, 'UNKNOWN_DEVICE');
      const done = await db.runTransaction(async (tx) => {
        const state = await tx.get(lock('state'));
        const devices = await tx.get(db.collection(DEVICE_COLLECTION));
        const live = await tx.get(db.collection(SESSION_COLLECTION).where('deviceId', '==', deviceId));
        const target = devices.docs.find((doc) => doc.id === deviceId);
        if (!target) return { error: 'UNKNOWN_DEVICE' };
        const last = devices.docs.length === 1;
        if (last && state.data()?.on === true) return { error: 'LAST_DEVICE' };
        if (last) tx.delete(lock('first')); // 잠금을 끈 채 다 뺐으면 처음부터 다시 등록할 수 있다
        tx.delete(device(deviceId));
        live.docs.forEach((doc) => tx.delete(doc.ref)); // 그 기기로 연 자리도 함께
        return { name: target.data().name };
      });
      if (done.error) fail(409, done.error);
      await tell(`🔒 Control에서 기기를 뺐어요: ${done.name}\n그 기기로는 이제 못 들어와요.`);
      return {};
    },

    async turnOn(owner) {
      await mustBeFresh(owner);
      const [devices, recovery] = await Promise.all([allDevices(), lock('recovery').get()]);
      if (!devices.length) fail(409, 'NO_DEVICE');
      if (!(recovery.data()?.codes || []).some(isLeft)) fail(409, 'NO_CODES');
      await lock('state').set({ on: true, at: now() });
      await tell('🔒 Control 잠금을 켰어요. 이제 등록한 기기에서 지문을 대야 열려요.');
      return {};
    },
    async turnOff(owner) {
      await mustBeFresh(owner);
      await lock('state').set({ on: false, at: now() });
      await tell('🔓 Control 잠금을 껐어요. 구글 로그인만으로 열려요.\n직접 하신 것이 아니면 바로 알려 주세요.');
      return {};
    },
  };
}
