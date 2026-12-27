import { adminErrorText } from '@/lib/adminErrorText';

/** 서버에 시킨 일의 답은 셋이다: 됐다, 안 됐다(까닭), 됐는지 모른다. 모를 때는 같은 단추를 다시 내지 않는다. */
export interface Did { ok: boolean; error?: string; unsure?: boolean; json?: Record<string, unknown>; /** 그 상태에서 한 번뿐인 일이 됐다. 장부에 된 것으로 남긴다 */ last?: boolean; /** 된 뒤에도 남겨 둘 수(직접 보낼 금액, 보낸 초안의 번호) */ keep?: number }

type Send = (url: string, init: RequestInit) => Promise<Response>;

/** 서버가 5xx 로 답해도 "돈이나 글이 나가지 않았다"고 분명히 아는 것(api/_shared/paypal-refund.js 등). 나머지 5xx 는 됐는지 모른다. */
const NOT_DONE = new Set(['DB_UNAVAILABLE', 'PAYPAL_REFUND_FAILED', 'REFUND_REQUEST_INVALID', 'NO_CAPTURE_ID', 'NO_IDEMPOTENCY_KEY', 'REFUND_AMOUNT_INVALID', 'PAYPAL_AUTH_FAILED', 'REFUND_FAILED', 'MAIL_FAILED']);
/** 상태 번호가 무엇이든 결과를 모른다고 알려 온 것. */
const NOT_KNOWN = new Set(['REFUND_RESULT_UNKNOWN', 'REFUND_ALREADY_SENT', 'REFUND_UNKNOWN_BLOCKED', 'REFUND_PENDING_VERIFICATION', 'CANCEL_IN_PROGRESS', 'MAIL_RESULT_UNKNOWN', 'OUTCOME_UNKNOWN', 'SEND_IN_PROGRESS']);

const isOk = (json: Record<string, unknown>) => json.ok === true;

/** 답을 셋 중 하나로 읽는다. 읽을 수 없는 답, 빈 답, 까닭 없는 5xx 는 모두 "모른다"이다. 실패라고 하면 같은 돈이 두 번 나갈 수 있다. */
export async function readDid(res: Response, proof: (json: Record<string, unknown>) => boolean = isOk): Promise<Did> {
  const got: unknown = await res.json().catch(() => null);
  const json = got && typeof got === 'object' && !Array.isArray(got) ? got as Record<string, unknown> : null;
  const code = json && typeof json.code === 'string' ? json.code : '';
  if (res.status === 200 && json && proof(json) && !NOT_KNOWN.has(code)) return { ok: true, json };
  const sure = json !== null && !NOT_KNOWN.has(code) && ((res.status >= 400 && res.status < 500 && ![408, 425, 499].includes(res.status)) || (res.status >= 500 && NOT_DONE.has(code)));
  // 모르는 것을 "받지 않았다"고 하면 안 나간 줄 알고 다시 보낸다.
  const error = json && typeof json.error === 'string' && json.error ? json.error : sure ? `서버가 받지 않았어요 (${res.status})` : `됐는지 확인하지 못했어요 (${res.status})`;
  return { ok: false, unsure: !sure, error, json: json || undefined };
}

/** token 을 받은 뒤에 끊기면 보냈는데 답만 못 들은 것이라 unsure 다. */
export async function askServer(token: () => Promise<string>, url: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown, { send = (to, init) => fetch(to, init), proof }: { send?: Send; /** 됐다는 답에 꼭 있어야 할 것 */ proof?: (json: Record<string, unknown>) => boolean } = {}): Promise<Did> {
  let asked = false;
  try {
    const idToken = await token();
    asked = true;
    return await readDid(await send(url, { method, headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), proof);
  } catch (e) {
    console.error('[control]', url, e);
    return { ok: false, unsure: asked, error: adminErrorText(e) };
  }
}
