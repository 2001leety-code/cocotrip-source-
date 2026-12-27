/** 기기 열쇠(패스키)로 운영자 화면을 열고 등록하는 일. /api/admin-keys 와 짝이다 (2026-12-27). */
import { signInWithCustomToken, type User } from 'firebase/auth';
import { browserSupportsWebAuthn, startAuthentication, startRegistration, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { auth } from '@/lib/firebase-auth';
import { markOpened, openControl, rememberKeyHere, nextAsk, steadyNow, trustFor } from '@/lib/controlLockState';

export interface KeyDevice { id: string; name: string; kind: 'phone' | 'pc'; synced: boolean; createdAt: number; lastUsedAt: number }
export interface KeyStatus {
  enabled: boolean; on?: boolean; open?: boolean; setup?: boolean; deviceCount?: number;
  leftMs?: number; fresh?: boolean; here?: string; devices?: KeyDevice[]; codesLeft?: number;
}
type Account = Pick<User, 'getIdToken'>;

export class KeyTrouble extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}

const WORDS: Record<string, string> = {
  CANCELLED: '지문을 확인하지 못했어요. 손을 닦고 다시 대 보세요.',
  NOT_VERIFIED: '지문을 확인하지 못했어요. 다시 해 보세요.',
  TRY_AGAIN: '시간이 지났어요. 다시 해 보세요.',
  UNKNOWN_DEVICE: '등록하지 않았거나 뺀 기기예요. 아래에서 다른 길로 들어오세요.',
  NO_DEVICE: '아직 등록한 기기가 없어요.',
  NO_CODE: '번호가 없어졌어요. 이미 들어온 기기에서 새 번호를 받아 주세요.',
  WRONG_CODE: '번호가 맞지 않아요. 다시 보고 쳐 주세요.',
  NO_CODES: '비상 번호를 아직 안 만들었어요. 먼저 만들어 주세요.',
  MAKE_AGAIN: '시간이 지났어요. 비상 번호를 새로 만들어 주세요.',
  NOT_ALLOWED: '지금은 이 기기를 등록할 수 없어요. 이미 들어온 기기에서 번호를 받아 주세요.',
  ALREADY: '이미 등록한 기기예요.',
  LAST_DEVICE: '하나 남은 기기라 뺄 수 없어요. 새 기기를 먼저 더해 주세요.',
  TOO_MANY: '기기는 10대까지예요. 안 쓰는 기기를 먼저 빼 주세요. 비상 번호로 들어왔으면 들어온 지 5분 안에 뺄 수 있어요.',
  REGISTER_FIRST: '비상 번호로 들어온 지 5분이 지났어요. 이 기기를 먼저 등록한 뒤 다시 해 주세요.',
  NO_SENSOR: '이 기기에는 지문이나 화면 잠금이 없어요. 기기 설정에서 화면 잠금을 먼저 만들어 주세요.',
  NO_BROWSER: '이 브라우저에서는 지문을 쓸 수 없어요. 크롬에서 cocotripkr.com/admin 을 열어 주세요.',
  OFFLINE: '인터넷이 끊겼어요. 연결을 보고 다시 해 주세요.',
};
export const keyTroubleText = (error: unknown) => {
  const code = error instanceof KeyTrouble ? error.code : '';
  return Object.hasOwn(WORDS, code) ? WORDS[code] : '지금은 열지 못했어요. 잠시 뒤 다시 해 보세요.';
};

async function ask<T>(account: Account, body?: Record<string, unknown>): Promise<T> {
  let response: Response;
  const askedAt = steadyNow();
  const turn = nextAsk();
  const signal = AbortSignal.timeout(15_000);
  try {
    const token = await Promise.race([account.getIdToken(), new Promise<never>((_, late) => { signal.addEventListener('abort', () => late(signal.reason)); })]);
    response = await fetch('/api/admin-keys', {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new KeyTrouble(navigator.onLine === false ? 'OFFLINE' : 'UNAVAILABLE'); }
  const answer = await response.json().catch(() => null) as ({ ok?: boolean; code?: string; open?: boolean; leftMs?: number } & T) | null;
  if (!response.ok || !answer?.ok) throw new KeyTrouble(answer?.code || 'UNAVAILABLE');
  if (typeof answer.leftMs === 'number' && Number.isFinite(answer.leftMs)) {
    // 답하는 사이에 끝났다
    if (answer.leftMs <= 0) { if (answer.open === undefined) throw new KeyTrouble('TRY_AGAIN'); return { ...answer, open: false }; }
    trustFor(answer.leftMs, askedAt, turn);
  }
  return answer;
}

/** 지문 창에서 그만두거나 시간이 지난 것과, 이 기기가 못 하는 것을 가른다. */
async function withKey<T>(run: () => Promise<T>): Promise<T> {
  if (!browserSupportsWebAuthn()) throw new KeyTrouble('NO_BROWSER');
  try { return await run(); } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'InvalidStateError') throw new KeyTrouble('ALREADY');
    if (name === 'NotSupportedError' || name === 'ConstraintError') throw new KeyTrouble('NO_SENSOR');
    throw new KeyTrouble('CANCELLED');
  }
}

/** 새 로그인을 받았으면 그것으로 바꾸고 화면을 처음부터 다시 읽는다(열린 화면들이 옛 로그인을 들고 있다). */
async function enter(result: { customToken?: string }, next = ''): Promise<void> {
  if (!result.customToken && !next) { openControl(); return; }
  if (result.customToken) await signInWithCustomToken(auth, result.customToken);
  markOpened();
  if (next && window.location.pathname !== next) window.location.assign(next); else window.location.reload();
  await new Promise(() => { /* 다시 읽을 때까지 단추를 눌린 채로 둔다 */ });
}

export const readKeyStatus = (account: Account) => ask<KeyStatus>(account);
export const touchControl = (account: Account) => ask<{ open: boolean }>(account, { op: 'touch' });
export const closeOnServer = (account: Account) => ask(account, { op: 'close' });

export async function unlockWithKey(account: Account) {
  const { id, options } = await ask<{ id: string; options: PublicKeyCredentialRequestOptionsJSON }>(account, { op: 'unlock-start' });
  const response = await withKey(() => startAuthentication({ optionsJSON: options }));
  const result = await ask<{ customToken?: string }>(account, { op: 'unlock-finish', id, response });
  rememberKeyHere();
  await enter(result);
}

async function thisDevice() {
  const data = (navigator as Navigator & { userAgentData?: { mobile?: boolean; getHighEntropyValues?: (names: string[]) => Promise<{ model?: string }> } }).userAgentData;
  const phone = data?.mobile === true || /Android|iPhone|iPad/i.test(navigator.userAgent);
  const model = phone && data?.getHighEntropyValues ? await data.getHighEntropyValues(['model']).then((found) => found.model || '', () => '') : '';
  return { kind: phone ? 'phone' : 'pc', model: model || (/Windows/i.test(navigator.userAgent) ? 'Windows' : '') };
}

export async function registerThisDevice(account: Account, code?: string) {
  const { id, options } = await ask<{ id: string; options: PublicKeyCredentialCreationOptionsJSON }>(account, { op: 'register-start', ...(code ? { code } : {}) });
  const response = await withKey(() => startRegistration({ optionsJSON: options }));
  const result = await ask<{ customToken?: string }>(account, { op: 'register-finish', id, response, device: await thisDevice() });
  rememberKeyHere();
  await enter(result);
}

/** 비상 번호로 들어오면 새 기기를 등록하는 화면부터 연다. 그냥 두면 다음에 또 번호를 써야 한다. */
export async function openWithCode(account: Account, code: string) {
  await enter(await ask<{ customToken?: string }>(account, { op: 'use-code', code }), '/admin/keys');
}

/** 방금 지문을 댔을 때만 되는 일. 오래됐으면 지문을 한 번 묻고 다시 한다. */
export async function provenOp<T = object>(account: Account, body: { op: string } & Record<string, unknown>): Promise<T> {
  try { return await ask<T>(account, body); } catch (error) {
    if (!(error instanceof KeyTrouble) || error.code !== 'PROVE') throw error;
    await unlockWithKey(account);
    return ask<T>(account, body);
  }
}
