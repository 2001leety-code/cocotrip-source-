/** Link between the CocoTrip Control Android app and /api/admin-owner-app-push. Every request follows a press, except `status`. */
export type OwnerAppPushState = 'none' | 'testing' | 'on' | 'off' | 'gone';
export interface OwnerAppPushResult { state: OwnerAppPushState; revision: number; tested: boolean; test?: string; error?: string }
export interface OwnerAppPushAdapter {
  status: () => Promise<OwnerAppPushResult>;
  register: (installationId: string) => Promise<OwnerAppPushResult>;
  confirm: (revision: number) => Promise<OwnerAppPushResult>;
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
      return { state: data.state, revision: data.revision, tested: data.tested === true, ...(typeof data.test === 'string' ? { test: data.test } : {}) };
    } catch { return FAILED; }
  }
  return {
    status: () => request({ action: 'status' }),
    register: (installationId) => request({ action: 'register', installationId }),
    confirm: (revision) => request({ action: 'confirm', revision }),
    off: (revision) => request({ action: 'off', revision }),
  };
}
