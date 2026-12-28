// The home page is the only page the service worker keeps on the phone. Until 2026-12-28 it was always answered from that
// copy, so a returning guest saw the old home after a release (six menu items instead of four), and kept seeing it as long
// as a tab stayed open and was touched before the quiet-moment update. Every other page already comes from the network.
export const HOME_WAIT_MS = 2_000;

export function isHomeNavigation(request: Pick<Request, 'mode'>, url: URL): boolean {
  return request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
}

/** Today's home when the network answers in time, otherwise (offline, slow, server error) the copy kept on the phone. */
export async function freshHome(
  load: () => Promise<Response>, saved: () => Promise<Response | undefined>, waitMs = HOME_WAIT_MS,
): Promise<Response> {
  const network = load();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
  const first = await Promise.race([network.catch(() => null), late]);
  clearTimeout(timer);
  if (first && (first.ok || first.type === 'opaqueredirect')) return first;
  return (await saved()) || network;
}
