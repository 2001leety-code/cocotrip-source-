// 기기 잠금: 등록한 기기에서 본인 확인을 한 로그인만 운영자로 본다.
import { describe, expect, it } from 'vitest';
import { FRESH_MS, IDLE_MS, LONGEST_MS, createControlKeys } from '../../api/_shared/control-keys.js';
import { CONTROL_LOCKED, checkControlLock, controlClosedFor } from '../../api/_shared/control-lock.js';
import { lockDb } from './helpers/lockDb';
import { SoftKey, type SoftKeyOptions } from './helpers/softKey';

const T0 = Date.UTC(2026, 11, 27, 9);
const ORIGIN = 'https://cocotripkr.com';
const req = { headers: { host: 'cocotripkr.com' } };
const phoneInfo = { kind: 'phone', model: 'SM-S918N' };

function world() {
  const store = lockDb();
  const told: string[] = [];
  const env: Record<string, string> = { CONTROL_LOCK_ENABLED: 'true', CONTROL_LOCK_SETUP_UNTIL: new Date(T0 + 30 * 60_000).toISOString(), VERCEL_ENV: 'production' };
  const w = {
    ...store, told, env, at: T0,
    keys: createControlKeys({ db: store.db, env, now: () => w.at, mintToken: async (_uid: string, claims: { ctl: string }) => claims.ctl, alert: async (text: string) => { told.push(text); } } as never),
    check: (owner: object) => checkControlLock(owner, { env, loadDb: () => store.db, now: () => w.at } as never),
    /** 등록하고 그 브라우저의 로그인(ctl 이 든 표)을 돌려준다. */
    async register(owner: { uid: string; ctl?: string }, key: SoftKey, code?: string, how: Partial<SoftKeyOptions> = {}, device: object = phoneInfo) {
      const { id, options } = await w.keys.registerStart(owner, req, code ? { code } : {});
      const done = await w.keys.registerFinish(owner, req, { id, response: key.register(options, { origin: ORIGIN, ...how }), device });
      return { uid: owner.uid, ctl: done.customToken || owner.ctl };
    },
    async unlock(owner: { uid: string; ctl?: string }, key: SoftKey, how: Partial<SoftKeyOptions> = {}) {
      const { id, options } = await w.keys.unlockStart(owner, req);
      const done = await w.keys.unlockFinish(owner, req, { id, response: key.sign(options, { origin: ORIGIN, ...how }) });
      return { uid: owner.uid, ctl: done.customToken || owner.ctl };
    },
    /** 폰 등록, 비상 번호, 켜기까지 */
    async ready() {
      const key = new SoftKey();
      const phone = await w.register({ uid: 'me' }, key);
      const { codes } = await w.keys.makeCodes(phone);
      await w.keys.confirmCodes(phone, { code: codes[0] });
      await w.keys.turnOn(phone);
      return { key, phone, codes };
    },
  };
  return w;
}
const code = (work: Promise<unknown>) => work.then(() => 'ok', (error) => error.code || String(error));

describe('켜기 전', () => {
  it('환경값이 없으면 아무것도 읽지 않고 예전처럼 통과한다', async () => {
    const { db, reads } = lockDb();
    expect(await checkControlLock({ uid: 'me' }, { env: {}, loadDb: () => db } as never)).toEqual({ ok: true });
    expect(await controlClosedFor({}, { env: {}, loadDb: () => db } as never)).toBe(false);
    expect(await createControlKeys({ db, env: {} } as never).status({ uid: 'me' })).toEqual({ enabled: false });
    expect(reads).toEqual([]);
  });
  it('환경값만 켜고 잠금을 안 켰으면 구글 로그인으로 열린다', async () => {
    const w = world();
    expect((await w.check({ uid: 'me' })).ok).toBe(true);
  });
  it('첫 등록은 정한 시간에, 한 기기만 된다', async () => {
    const w = world();
    w.at = T0 + 31 * 60_000;
    expect(await code(w.keys.registerStart({ uid: 'me' }, req, {}))).toBe('NOT_ALLOWED');
    w.at = T0;
    const [a, b] = [new SoftKey(), new SoftKey()];
    const both = await Promise.all([w.keys.registerStart({ uid: 'me' }, req, {}), w.keys.registerStart({ uid: 'me' }, req, {})]);
    const ends = await Promise.all([a, b].map((key, i) => code(w.keys.registerFinish({ uid: 'me' }, req, { id: both[i].id, response: key.register(both[i].options, { origin: ORIGIN }), device: phoneInfo }))));
    expect(ends.sort()).toEqual(['NOT_ALLOWED', 'ok']);
    expect(await code(w.keys.registerStart({ uid: 'me' }, req, {}))).toBe('NOT_ALLOWED');
  });
  it('첫 등록을 하루 넘게 열어 둔 값은 듣지 않는다', async () => {
    const w = world();
    w.env.CONTROL_LOCK_SETUP_UNTIL = new Date(T0 + 48 * 3600_000).toISOString();
    expect(await code(w.keys.registerStart({ uid: 'me' }, req, {}))).toBe('NOT_ALLOWED');
  });
  it('비상 번호를 종이에 적어 보기 전에는 켜지지 않는다', async () => {
    const w = world();
    const phone = await w.register({ uid: 'me' }, new SoftKey());
    expect(await code(w.keys.turnOn(phone))).toBe('NO_CODES');
    await w.keys.makeCodes(phone);
    expect(await code(w.keys.turnOn(phone))).toBe('NO_CODES');
    expect(await code(w.keys.confirmCodes(phone, { code: '000000000000' }))).toBe('WRONG_CODE');
  });
});

describe('본인 확인', () => {
  it('지문을 안 댄 답, 다른 사이트의 답, 다른 열쇠의 답은 받지 않는다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    expect(await code(w.unlock(phone, key, { verified: false }))).toBe('NOT_VERIFIED');
    expect(await code(w.unlock(phone, key, { origin: 'https://cocotripkr.com.evil.example' }))).toBe('NOT_VERIFIED');
    expect(await code(w.unlock(phone, new SoftKey()))).toBe('UNKNOWN_DEVICE');
    expect(await code(w.register(phone, new SoftKey(), undefined, { verified: false }))).toBe('NOT_VERIFIED');
  });
  it('물음 하나는 한 번만, 물은 사람에게만 쓴다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    const { id, options } = await w.keys.unlockStart(phone, req);
    const response = key.sign(options, { origin: ORIGIN });
    expect(await code(w.keys.unlockFinish({ uid: 'someone' }, req, { id, response }))).not.toBe('ok');
    const again = await w.keys.unlockStart(phone, req);
    const good = key.sign(again.options, { origin: ORIGIN });
    expect(await code(w.keys.unlockFinish(phone, req, { id: again.id, response: good }))).toBe('ok');
    expect(await code(w.keys.unlockFinish(phone, req, { id: again.id, response: good }))).toBe('TRY_AGAIN');
  });
  it('한 서버에서 켜면 다른 서버도 다음 요청부터 막는다', async () => {
    const w = world();
    const phone = await w.register({ uid: 'me' }, new SoftKey());
    const { codes } = await w.keys.makeCodes(phone);
    await w.keys.confirmCodes(phone, { code: codes[0] });
    expect((await w.check({ uid: 'me' })).ok).toBe(true);
    w.docs.set('control_lock/state', { on: true });
    expect((await w.check({ uid: 'me' })).ok).toBe(false);
  });
  it('등록하는 사이에 빼거나 닫힌 창은 등록을 끝내지 못한다', async () => {
    const w = world();
    const { phone } = await w.ready();
    const key = new SoftKey();
    const { id, options } = await w.keys.registerStart(phone, req, {});
    await w.keys.close(phone);
    expect(await code(w.keys.registerFinish(phone, req, { id, response: key.register(options, { origin: ORIGIN }), device: phoneInfo }))).toBe('NOT_ALLOWED');
  });
  it('구글 로그인만 있으면 막히고, 연 브라우저만 통과한다', async () => {
    const w = world();
    const { phone } = await w.ready();
    expect(await w.check({ uid: 'me' })).toEqual({ ok: false, status: 403, error: CONTROL_LOCKED });
    expect((await w.check({ uid: 'other', ctl: phone.ctl })).ok).toBe(false);
    expect((await w.check(phone)).ok).toBe(true);
    const shown = await w.keys.status({ uid: 'me' });
    expect(shown).toMatchObject({ on: true, open: false, deviceCount: 1 });
    expect(shown).not.toHaveProperty('devices');
  });
  it('안 쓰면 닫히고, 쓰고 있어도 반나절이 지나면 다시 묻는다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    w.at += IDLE_MS + 1;
    expect((await w.check(phone)).ok).toBe(false);
    expect(await w.keys.touch(phone)).toMatchObject({ open: false });
    const start = w.at;
    await w.unlock(phone, key);
    while (w.at < start + LONGEST_MS - 5 * 60_000) { w.at += 5 * 60_000; expect(await w.keys.touch(phone)).toMatchObject({ open: true }); }
    // 화면이 스스로 가릴 수 있게 남은 시간을 알려 준다: 쓰는 동안은 12분, 끝날 무렵에는 남은 만큼만
    w.at = start + LONGEST_MS - 60_000;
    expect(await w.keys.touch(phone)).toMatchObject({ open: true, leftMs: 60_000 });
    expect(await w.keys.status(phone)).toMatchObject({ open: true, leftMs: 60_000 });
    w.at = start + LONGEST_MS + 1;
    expect((await w.check(phone)).ok).toBe(false);
    expect(await w.keys.touch(phone)).toMatchObject({ open: false });
  });
  it('이메일로 문을 여는 곳에서도 운영자 본인에게만 걸리고, 시험 계정은 그대로다', async () => {
    const w = world();
    const { phone } = await w.ready();
    const closed = (decoded: object) => controlClosedFor({ headers: { authorization: 'Bearer t' } }, { env: { ...w.env, ADMIN_EMAIL: 'owner@example.com' }, loadDb: () => w.db, now: () => w.at, verify: async () => decoded } as never);
    expect(await closed({ uid: 'me', email: 'owner@example.com' })).toBe(true);
    expect(await closed({ ...phone, email: 'Owner@example.com' })).toBe(false);
    expect(await closed({ uid: 'tester', email: 'tester@example.com' })).toBe(false);
  });
  it('켜져 있는데 못 읽으면 막는다', async () => {
    const w = world();
    expect(await checkControlLock({ uid: 'me' }, { env: w.env, loadDb: () => null } as never)).toMatchObject({ ok: false, status: 503 });
    expect(await controlClosedFor({ headers: {} }, { env: w.env, loadDb: () => { throw new Error('down'); } } as never)).toBe(true);
  });
});

describe('바꾸는 일은 방금 지문을 댔을 때만', () => {
  it('기기 더하기, 빼기, 번호 만들기, 켜고 끄기', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    w.at += FRESH_MS + 1;
    for (const work of [() => w.keys.pair(phone), () => w.keys.makeCodes(phone), () => w.keys.remove(phone, { deviceId: key.id }), () => w.keys.turnOff(phone), () => w.keys.turnOff({ uid: 'me' })]) expect(await code(work())).toBe('PROVE');
    await w.unlock(phone, key);
    expect(await code(w.keys.turnOff(phone))).toBe('ok');
  });
  it('새 기기 번호는 한 번만 쓰고, 다섯 번 틀리면 없어지고, 10분이 지나면 안 된다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    const pc = { uid: 'me' };
    const first = await w.keys.pair(phone);
    for (let i = 0; i < 5; i += 1) expect(await code(w.keys.registerStart(pc, req, { code: first.code === '00000000' ? '11111111' : '00000000' }))).toBe(i < 4 ? 'WRONG_CODE' : 'NO_CODE');
    expect(await code(w.keys.registerStart(pc, req, { code: first.code }))).toBe('NO_CODE');
    const late = await w.keys.pair(phone);
    w.at += 10 * 60_000 + 1;
    expect(await code(w.keys.registerStart(pc, req, { code: late.code }))).toBe('NO_CODE');
    await w.unlock(phone, key);
    const good = await w.keys.pair(phone);
    const opened = await w.register(pc, new SoftKey(), good.code, { synced: true }, { kind: 'pc', model: 'Windows' });
    expect((await w.check(opened)).ok).toBe(true);
    expect(await code(w.keys.registerStart(pc, req, { code: good.code }))).toBe('NO_CODE');
    expect((await w.keys.status(opened)).devices).toMatchObject([{ kind: 'phone', synced: false }, { kind: 'pc', synced: true }]);
  });
  it('뺀 기기는 바로 막히고, 켜져 있을 때 하나 남은 기기는 못 뺀다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    const pcKey = new SoftKey();
    const pc = await w.register({ uid: 'me' }, pcKey, (await w.keys.pair(phone)).code);
    await w.keys.remove(pc, { deviceId: key.id });
    expect((await w.check(phone)).ok).toBe(false);
    expect(await code(w.unlock(phone, key))).toBe('UNKNOWN_DEVICE');
    expect(await code(w.keys.remove(pc, { deviceId: pcKey.id }))).toBe('LAST_DEVICE');
  });
});

describe('지문이 안 될 때', () => {
  it('비상 번호로 들어오고, 그 번호는 다시 안 되고, 폰을 새로 등록한다', async () => {
    const w = world();
    const { key, codes } = await w.ready();
    const entered = await w.keys.useCode({ uid: 'me' }, { code: codes[2].replace(/(\d{4})/g, '$1-') });
    const mine = { uid: 'me', ctl: entered.customToken };
    expect(entered.left).toBe(7);
    expect((await w.check(mine)).ok).toBe(true);
    expect(await code(w.keys.useCode({ uid: 'me' }, { code: codes[2] }))).toBe('WRONG_CODE');
    await w.register(mine, new SoftKey());
    expect(await code(w.keys.remove(mine, { deviceId: key.id }))).toBe('ok');
  });
  it('비상 번호로 들어와 오래 다른 일을 해도 새 기기를 등록하고 번호를 새로 만들 수 있다', async () => {
    const w = world();
    const { codes } = await w.ready();
    let mine = { uid: 'me', ctl: '' };
    for (const code of codes) mine = { uid: 'me', ctl: (await w.keys.useCode({ uid: 'me' }, { code })).customToken };
    expect((await w.keys.status(mine)).codesLeft).toBe(0);
    for (let i = 0; i < 8; i += 1) { w.at += 5 * 60_000; await w.keys.touch(mine); }
    expect(await code(w.keys.makeCodes(mine))).toBe('ok');
    expect(await code(w.register(mine, new SoftKey()))).toBe('ok');
    w.at += FRESH_MS + 1;
    expect(await code(w.keys.turnOff(mine))).toBe('PROVE');
  });
  it('마지막 비상 번호는 기기를 등록하거나 새 번호를 확인할 때까지 다시 쓸 수 있다', async () => {
    const w = world();
    const { codes } = await w.ready();
    for (const code of codes.slice(0, 7)) await w.keys.useCode({ uid: 'me' }, { code });
    const last = { code: codes[7] };
    const once = await w.keys.useCode({ uid: 'me' }, last);
    expect(once.left).toBe(0);
    expect(w.told.at(-1)).toContain('마지막 번호예요');
    await w.keys.makeCodes({ uid: 'me', ctl: once.customToken });
    w.at += 15 * 60_000; // 새 번호를 적다가 자리를 비워 창이 닫혔다
    expect((await w.check({ uid: 'me', ctl: once.customToken })).ok).toBe(false);
    const mine = { uid: 'me', ctl: (await w.keys.useCode({ uid: 'me' }, last)).customToken };
    expect(await code(w.keys.turnOn(mine))).toBe('NO_CODES');
    await w.register(mine, new SoftKey());
    expect(await code(w.keys.useCode({ uid: 'me' }, last))).toBe('WRONG_CODE');
  });
  it('새 비상 번호를 확인하면 옛 마지막 번호는 끝나고 새 번호로 들어온다', async () => {
    const w = world();
    const { codes } = await w.ready();
    let mine = { uid: 'me', ctl: '' };
    for (const code of codes) mine = { uid: 'me', ctl: (await w.keys.useCode({ uid: 'me' }, { code })).customToken };
    const made = await w.keys.makeCodes(mine);
    await w.keys.confirmCodes(mine, { code: made.codes[0] });
    expect(await code(w.keys.useCode({ uid: 'me' }, { code: codes[7] }))).toBe('WRONG_CODE');
    expect((await w.keys.useCode({ uid: 'me' }, { code: made.codes[0] })).left).toBe(7);
  });
  it('비상 번호로 들어온 지 5분이 넘으면 빼기와 끄기는 이 기기를 등록한 뒤에 된다', async () => {
    const w = world();
    const { key, codes } = await w.ready();
    const mine = { uid: 'me', ctl: (await w.keys.useCode({ uid: 'me' }, { code: codes[0] })).customToken };
    w.at += FRESH_MS + 1;
    expect(await code(w.keys.remove(mine, { deviceId: key.id }))).toBe('REGISTER_FIRST');
    expect(await code(w.keys.turnOff(mine))).toBe('REGISTER_FIRST');
    expect(await code(w.keys.pair(mine))).toBe('ok');
    await w.register(mine, new SoftKey());
    expect(await code(w.keys.remove(mine, { deviceId: key.id }))).toBe('ok');
  });
  it('새 로그인을 못 만들면 비상 번호도 쓰지 않은 것으로 남는다', async () => {
    const w = world();
    const { codes } = await w.ready();
    const broken = createControlKeys({ db: w.db, env: w.env, now: () => w.at, mintToken: async () => { throw new Error('down'); }, alert: async () => undefined } as never);
    expect(await code(broken.useCode({ uid: 'me' }, { code: codes[1] }))).not.toBe('ok');
    expect(await code(w.keys.useCode({ uid: 'me' }, { code: codes[1] }))).toBe('ok');
  });
  it('구글 계정이 새서 로그인 번호가 바뀌어도 등록한 기기로 그대로 들어온다', async () => {
    const w = world();
    const { key, phone } = await w.ready();
    const reborn = await w.unlock({ uid: 'new-me' }, key);
    expect(reborn.ctl).not.toBe(phone.ctl);
    expect((await w.check(reborn)).ok).toBe(true);
    expect((await w.check({ uid: 'new-me', ctl: phone.ctl })).ok).toBe(false);
  });
  it('여러 번 틀려도 진짜 번호는 막히지 않는다. 알림은 한 시간에 한 번만', async () => {
    const w = world();
    const { codes } = await w.ready();
    w.told.length = 0;
    for (let i = 0; i < 12; i += 1) expect(await code(w.keys.useCode({ uid: 'me' }, { code: `99999999${String(i).padStart(4, '0')}` }))).toBe('WRONG_CODE');
    expect(w.told).toHaveLength(1);
    w.at += 60 * 60_000;
    await code(w.keys.useCode({ uid: 'me' }, { code: '888888888888' }));
    expect(w.told).toHaveLength(2);
    expect(w.told[1]).toContain('8번');
    expect(await code(w.keys.useCode({ uid: 'me' }, { code: codes[1] }))).toBe('ok');
  });
  it('비상 번호와 새 기기 번호는 그대로 저장하지 않고, 알림에도 적지 않는다', async () => {
    const w = world();
    const { phone, codes } = await w.ready();
    const { code: pair } = await w.keys.pair(phone);
    const kept = JSON.stringify([...w.docs]) + w.told.join();
    for (const secret of [...codes, pair]) expect(kept).not.toContain(secret);
    expect(kept).not.toContain('99999999');
  });
  it('기기를 더하고 빼고, 번호를 쓰고, 켜고 끄면 알린다', async () => {
    const w = world();
    const { phone, codes } = await w.ready();
    await w.keys.useCode({ uid: 'me' }, { code: codes[4] });
    await w.keys.turnOff(phone);
    expect(w.told.length).toBeGreaterThanOrEqual(5);
  });
});
