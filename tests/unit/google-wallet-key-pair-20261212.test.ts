/* eslint-disable @typescript-eslint/no-explicit-any -- JWT payload 디코드 스캐폴딩. */
/**
 * 구글 지갑 카드 서명 짝 = 예약 시트와 같은 서비스 계정 (진행표 web-03-04 "켜기 전 꼭 A", 2026-12-12).
 * 잠그는 것: createWalletPass 의 iss·서명 키 = sheetsCredentials() 의 { email, key } 그대로.
 *   JSON 키면 이메일도 그 JSON 의 client_email (env 이메일과 달라도) · PEM 이면 env 이메일 ·
 *   스위치(ISSUER/CLASS) 꺼짐이면 키가 깨져 있어도 키를 안 읽고 null, 오류 로그 0.
 * 환경 값·비밀 없음 — 시험마다 새 RSA 키를 만든다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';

const { createWalletPass } = await import('../../api/_create-wallet-pass.js');
const { sheetsCredentials } = await import('../../api/_google-sheets.js');

const SAVE_PREFIX = 'https://pay.google.com/gp/v/save/';
const JSON_EMAIL = 'sheet-sa@json-project.iam.gserviceaccount.com';
const ENV_EMAIL = 'other-sa@env-project.iam.gserviceaccount.com';
const CLIENT_EMAIL = 'client-sa@env-project.iam.gserviceaccount.com';

const jsonPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pemPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pemOf = (k: crypto.KeyObject) => String(k.export({ type: 'pkcs8', format: 'pem' }));
const jsonKey = (fields: Record<string, unknown>) => Buffer.from(JSON.stringify(fields)).toString('base64');
const KEY_B64 = jsonKey({ client_email: JSON_EMAIL, private_key: pemOf(jsonPair.privateKey) });
const PEM_ONE_LINE = pemOf(pemPair.privateKey).replace(/\n/g, '\\n');

const booking = { bookingRef: 'CT-20261212-001', transactionId: 'ORDER-KEYPAIR-1', customerName: 'Test Guest', product: 'Seoul City Tour', tourDate: '2026-12-31', paxCount: 2 };

function setEnv(overrides: Record<string, string | undefined> = {}) {
  const base: Record<string, string | undefined> = {
    GOOGLE_WALLET_ISSUER_ID: '3388000000000000001',
    GOOGLE_WALLET_CLASS_ID: 'cocotrip_booking',
    GOOGLE_SERVICE_ACCOUNT_EMAIL: undefined,
    GOOGLE_CLIENT_EMAIL: undefined,
    GOOGLE_PRIVATE_KEY: undefined,
    GOOGLE_SERVICE_ACCOUNT_KEY: undefined,
    ...overrides,
  };
  for (const [k, v] of Object.entries(base)) vi.stubEnv(k, v || '');
}

function decode(url: string | null, publicKey: crypto.KeyObject) {
  expect(url).toBeTypeOf('string');
  expect(url!.startsWith(SAVE_PREFIX)).toBe(true);
  const [h, p, s] = url!.slice(SAVE_PREFIX.length).split('.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url'));
  return { ok, claims: JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as any };
}

let logSpy: ReturnType<typeof vi.spyOn>;
let errSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  logSpy.mockRestore();
  errSpy.mockRestore();
});

describe('createWalletPass — 서명 짝 = sheetsCredentials()', () => {
  it('JSON 키 + 다른 env 이메일 → iss = JSON client_email (시트와 같은 값), JSON 키로 서명', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: KEY_B64, GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
    const { ok, claims } = decode(await createWalletPass(booking), jsonPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(JSON_EMAIL);
    expect(claims.iss).toBe(sheetsCredentials().email);
  });

  it('JSON 키 + env 이메일 없음 → 링크 나옴 (전: null)', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: KEY_B64 });
    const { ok, claims } = decode(await createWalletPass(booking), jsonPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(JSON_EMAIL);
  });

  it('GOOGLE_PRIVATE_KEY(PEM) + JSON 키 둘 다 → PEM 먼저, iss = env 이메일', async () => {
    setEnv({ GOOGLE_PRIVATE_KEY: PEM_ONE_LINE, GOOGLE_SERVICE_ACCOUNT_KEY: KEY_B64, GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
    const { ok, claims } = decode(await createWalletPass(booking), pemPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(ENV_EMAIL);
    expect(claims.iss).toBe(sheetsCredentials().email);
  });

  it('PEM + 이메일 env 없음 → null, 오류 로그 0', async () => {
    setEnv({ GOOGLE_PRIVATE_KEY: PEM_ONE_LINE });
    await expect(createWalletPass(booking)).resolves.toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('PEM + GOOGLE_CLIENT_EMAIL 만 → iss = 그 값', async () => {
    setEnv({ GOOGLE_PRIVATE_KEY: PEM_ONE_LINE, GOOGLE_CLIENT_EMAIL: CLIENT_EMAIL });
    const { ok, claims } = decode(await createWalletPass(booking), pemPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(CLIENT_EMAIL);
  });

  it('GOOGLE_SERVICE_ACCOUNT_KEY 가 PEM 글자(\\n 글자) → 서명됨, iss = env 이메일', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: PEM_ONE_LINE, GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
    const { ok, claims } = decode(await createWalletPass(booking), pemPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(ENV_EMAIL);
  });

  it('JSON 에 client_email 없음 + env 이메일 → iss = env 이메일', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: jsonKey({ private_key: pemOf(jsonPair.privateKey) }), GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
    const { ok, claims } = decode(await createWalletPass(booking), jsonPair.publicKey);
    expect(ok).toBe(true);
    expect(claims.iss).toBe(ENV_EMAIL);
  });

  it('JSON 에 client_email 없음 + 이메일 env 없음 → null, 오류 로그 0', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: jsonKey({ private_key: pemOf(jsonPair.privateKey) }) });
    await expect(createWalletPass(booking)).resolves.toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
  });
});

describe('createWalletPass — 스위치 꺼짐 = 키를 안 읽음 (운영 지금 상태)', () => {
  const broken = Buffer.from('SECRET-KEY-BYTES not json').toString('base64');
  for (const off of ['GOOGLE_WALLET_ISSUER_ID', 'GOOGLE_WALLET_CLASS_ID']) {
    it(`${off} 없음 + 깨진 키 → null, 오류 로그 0, 건너뜀 로그 1번`, async () => {
      setEnv({ [off]: undefined, GOOGLE_SERVICE_ACCOUNT_KEY: broken, GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
      await expect(createWalletPass(booking)).resolves.toBeNull();
      expect(errSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith('[create-wallet-pass] ISSUER_ID/CLASS_ID 미설정 — 건너뜀 (승인 후 활성화)');
    });
  }

  it('스위치 켜짐 + 깨진 JSON 키 → throw 없이 null, 오류 로그에 키 글자 없음', async () => {
    setEnv({ GOOGLE_SERVICE_ACCOUNT_KEY: broken, GOOGLE_SERVICE_ACCOUNT_EMAIL: ENV_EMAIL });
    await expect(createWalletPass(booking)).resolves.toBeNull();
    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(errSpy.mock.calls)).not.toContain('SECRET');
  });
});
