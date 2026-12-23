/** Link between the CocoTrip Control Android app and /api/admin-owner-app-push. Every request follows a press, except `status`. */
export type OwnerAppPushState = 'none' | 'testing' | 'on' | 'off' | 'gone';
/**
 * phone: whether the record is about the phone that asks. delivering false: the server is not sending any urgent alert now.
 * failing: it sends, but the last alerts did not get through. receiver: where alerts go now; 'none' means nowhere.
 * missed: alerts of the last day that did not get through, or maybe not.
 */
export interface OwnerAppPushResult {
  state: OwnerAppPushState; revision: number; tested: boolean; phone?: 'this' | 'other'; delivering?: boolean; failing?: boolean; receiver?: string; missed?: Array<{ kind: string; atMs: number }>; test?: string; error?: string;
}
export interface OwnerAppPushAdapter {
  status: (installationId: string) => Promise<OwnerAppPushResult>;
  register: (installationId: string) => Promise<OwnerAppPushResult>;
  confirm: (revision: number, installationId: string) => Promise<OwnerAppPushResult>;
  resume: (revision: number) => Promise<OwnerAppPushResult>;
  off: (revision: number) => Promise<OwnerAppPushResult>;
}
const STATES: readonly string[] = ['none', 'testing', 'on', 'off', 'gone'];
const FAILED: OwnerAppPushResult = { state: 'none', revision: 0, tested: false, error: 'REQUEST_FAILED' };

/** The app opens this page with `#app=<installation>&alerts=on|off`. A fragment is never sent to a server by the browser. */
export function readOwnerAppHash(hash: string): { installationId: string; alertsAllowed: boolean } {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const id = params.get('app');
  return { installationId: id !== null && /^[A-Za-z0-9_-]{20,64}$/.test(id) ? id : '', alertsAllowed: params.get('alerts') !== 'off' };
}

export function createOwnerAppPushAdapter(account: { getIdToken: () => Promise<string> }): OwnerAppPushAdapter {
  async function request(body: Record<string, unknown>): Promise<OwnerAppPushResult> {
    try {
      const token = await account.getIdToken();
      const response = await fetch('/api/admin-owner-app-push', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20_000),
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok || result?.ok !== true) return { ...FAILED, error: typeof result?.code === 'string' ? result.code : FAILED.error };
      const data = result.data;
      if (!data || !STATES.includes(data.state) || !Number.isSafeInteger(data.revision)) return FAILED;
      return { state: data.state, revision: data.revision, tested: data.tested === true,
        ...(data.phone === 'this' || data.phone === 'other' ? { phone: data.phone } : {}),
        ...(typeof data.delivering === 'boolean' ? { delivering: data.delivering } : {}), ...(data.failing === true ? { failing: true } : {}),
        ...(typeof data.receiver === 'string' ? { receiver: data.receiver } : {}),
        ...(Array.isArray(data.missed) ? { missed: data.missed.filter((item: { kind?: unknown; atMs?: unknown } | null) =>
          typeof item?.kind === 'string' && Number.isSafeInteger(item.atMs)) } : {}), ...(typeof data.test === 'string' ? { test: data.test } : {}) };
    } catch { return FAILED; }
  }
  return {
    status: (installationId) => request({ action: 'status', installationId }),
    register: (installationId) => request({ action: 'register', installationId }),
    confirm: (revision, installationId) => request({ action: 'confirm', revision, installationId }),
    resume: (revision) => request({ action: 'resume', revision }),
    off: (revision) => request({ action: 'off', revision }),
  };
}
