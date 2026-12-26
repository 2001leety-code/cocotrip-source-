import { adminErrorText } from '@/lib/adminErrorText';

/** 서버에 시킨 일의 답은 셋이다: 됐다, 안 됐다(까닭), 됐는지 모른다. 모를 때는 같은 단추를 다시 내지 않는다. */
export interface Did { ok: boolean; error?: string; unsure?: boolean; json?: Record<string, unknown> }

type Send = (url: string, init: RequestInit) => Promise<Response>;

/**
 * token 을 받은 뒤에 끊기면 보냈는데 답만 못 들은 것이라 unsure 다. 서버가 JSON 아닌 것(시간 넘김 화면 등)을 줘도 같다.
 */
export async function askServer(token: () => Promise<string>, url: string, method: 'POST' | 'PATCH' | 'DELETE', body: unknown, send: Send = (to, init) => fetch(to, init)): Promise<Did> {
  let asked = false;
  try {
    const idToken = await token();
    asked = true;
    const res = await send(url, { method, headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json() as Record<string, unknown>;
    if (res.ok && json.ok !== false) return { ok: true, json };
    return { ok: false, error: typeof json.error === 'string' && json.error ? json.error : `서버가 받지 않았어요 (${res.status})`, json };
  } catch (e) {
    console.error('[control]', url, e);
    return { ok: false, unsure: asked, error: adminErrorText(e) };
  }
}
