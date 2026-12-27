// 기기 잠금이 운영자 문마다 걸려 있는가. 새 문이 이 잠금을 빼먹으면 여기서 멈춘다.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lockDb } from './helpers/lockDb';

const text = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? files(join(dir, item.name)) : item.name.endsWith('.js') ? [join(dir, item.name)] : []));

describe('문마다', () => {
  it('운영자 이메일로 문을 여는 서버 파일은 모두 잠금을 본다', () => {
    // 이메일을 문이 아니라 받는 사람, 걸러 내기, 문구에만 쓰는 곳. 새 파일을 넣기 전에 정말 문이 아닌지 본다.
    const notDoors = ['admin-bypass-detector.js', 'company-gmail-inbox-registry.js', 'owner-notification-diagnostics.js', 'owner-notification-policy.js', 'capturePaypalOrder.js', 'paymentGate.js', 'control-lock.js', 'control-keys.js'];
    const missing = files('api').filter((path) => /ADMIN_EMAIL|getAdminBypassEmails|PRIMARY_MOOD_ADMIN_EMAIL|2001leety@/.test(text(path)))
      .filter((path) => !/verifyAdminToken\(|controlClosedFor\(|getMoodAllowlist\(/.test(text(path)))
      .filter((path) => !notDoors.some((name) => path.endsWith(name)));
    expect(missing).toEqual([]);
    // 결제 문은 부른 쪽이 넘긴 확인을 쓴다
    expect(text('api/_ai_core/handlerCore.js')).toContain('ownerClosed: () => controlClosedFor(req)');
    expect(text('api/_ai_core/paymentGate.js').match(/await ownerClosed\(\)/g)).toHaveLength(2);
  });
  it('무드 문은 요청을 함께 넘긴다', () => {
    const calls = files('api').flatMap((path) => [...text(path).matchAll(/getMoodAllowlist\(([^)]*)\)/g)].map((found) => found[1]));
    expect(calls.length).toBeGreaterThan(18);
    expect(calls.filter((args) => !/,\s*req$/.test(args))).toEqual([]);
  });
  it('잠금을 건너뛰는 서버 파일은 하나뿐이다', () => {
    expect(files('api').filter((path) => /skipControlLock: true/.test(text(path)))).toEqual([join('api', 'admin-keys.js')]);
  });
  it('관리 화면은 모두 같은 문 안에 있다', () => {
    const app = text('src/App.tsx');
    const outside = [...app.matchAll(/path="(\/admin[^"]*)"\s*element=\{(.{0,80})/gs)].filter((found) => !found[2].includes('<AdminRoute')).map((found) => found[1]);
    expect(outside.filter((path) => !path.startsWith('/admin/preview-'))).toEqual([]);
    expect(text('src/components/AdminRoute.tsx')).toMatch(/<OwnerGuard user=\{user\}>[\s\S]*\{children\}[\s\S]*<AdminBottomNav \/>[\s\S]*<\/OwnerGuard>/);
    expect(text('src/pages/MoodPortal.tsx')).toContain('<GuardIfOwner><Portal /></GuardIfOwner>');
  });

  it('잠금 화면과 로그인 화면은 관리 주소를 열 때만 받는다(손님 첫 화면 파일에 섞이지 않는다)', () => {
    const route = text('src/components/AdminRoute.tsx');
    for (const file of ['@/components/OwnerGuard', '@/components/admin/AdminDoor', '@/components/admin/AdminBottomNav']) {
      expect(route).toContain(`import('${file}')`);
      expect(route).not.toContain(`from '${file}'`);
    }
  });
  it('데이터베이스와 사진 규칙의 운영자 문은 하나이고 잠금을 본다', () => {
    const store = text('firestore.rules');
    const photos = text('storage.rules');
    for (const rules of [store, photos]) {
      expect(rules.match(/token\.email == /g)).toHaveLength(1);
      expect(rules).toMatch(/token\.email == '[^']+'\s*&& request\.auth\.token\.email_verified == true && controlOpen\(\)/);
      expect(rules).toMatch(/session\.uid == request\.auth\.uid && session\.until > request\.time\.toMillis\(\)/);
    }
    for (const name of ['control_lock', 'control_devices', 'control_sessions', 'control_challenges']) expect(store).toMatch(new RegExp(`match /${name}/\\{id\\}\\s+\\{ allow read, write: if false; \\}`));
  });
});

const verifyIdToken = vi.fn();
const store = lockDb();
vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn(), cert: vi.fn(), getApps: () => [{ name: '[DEFAULT]' }] }));
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken }) }));
vi.mock('../../api/_shared/firebase-admin.js', async (load) => ({ ...(await load<object>()), initAdminApp: () => ({}), initAdminDb: () => store.db }));

describe('서버의 운영자 확인', () => {
  const before = { ...process.env };
  const req = { headers: { authorization: 'Bearer t' } };
  beforeEach(() => { process.env.ADMIN_EMAIL = 'owner@example.com'; verifyIdToken.mockResolvedValue({ uid: 'me', email: 'owner@example.com', email_verified: true }); store.docs.clear(); store.reads.length = 0; });
  afterEach(() => { process.env = { ...before }; vi.resetModules(); });
  const load = async () => (await import('../../api/_shared/admin-auth.js')).verifyAdminToken;

  it('환경값이 없으면 예전 그대로이고 아무것도 읽지 않는다', async () => {
    delete process.env.CONTROL_LOCK_ENABLED;
    store.docs.set('control_lock/state', { on: true });
    expect(await (await load())(req)).toMatchObject({ ok: true, email: 'owner@example.com' });
    expect(store.reads).toEqual([]);
  });
  it('켜져 있으면 연 로그인만, 푸는 문은 늘', async () => {
    process.env.CONTROL_LOCK_ENABLED = 'true';
    store.docs.set('control_lock/state', { on: true });
    const verify = await load();
    expect(await verify(req)).toEqual({ ok: false, status: 403, error: 'CONTROL_LOCKED' });
    expect(await verify(req, { skipControlLock: true })).toMatchObject({ ok: true });
    const ctl = 'a'.repeat(32);
    store.docs.set(`control_sessions/${ctl}`, { uid: 'me', until: Date.now() + 60_000 });
    verifyIdToken.mockResolvedValue({ uid: 'me', email: 'owner@example.com', email_verified: true, ctl });
    expect(await verify(req)).toMatchObject({ ok: true });
  });
  it('무드 목록에서 운영자 이메일만 빠진다', async () => {
    process.env.CONTROL_LOCK_ENABLED = 'true';
    const { getMoodAllowlist, PRIMARY_MOOD_ADMIN_EMAIL: me } = await import('../../api/_shared/mood-allowlist.js');
    store.docs.set('mood_config/allowlist', { emails: [me, 'agency@example.com'], admins: [me], settlementApproverEmails: [], clientId: 'c' });
    expect((await getMoodAllowlist(store.db, req)).admins).toEqual([me]);
    store.docs.set('control_lock/state', { on: true });
    expect(await getMoodAllowlist(store.db, req)).toMatchObject({ emails: ['agency@example.com'], admins: [] });
  });
});
