/** 배차 바로가기 화면들이 같이 쓰는 말과 부름, 이 폰에만 적어 두는 것. */
import { authFetch } from '@/lib/authFetch';

export const day = (iso: string) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
export const clock = (time: string) => {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}시${minute ? ` ${minute}분` : ''}`;
};
/** 한국 시간의 오늘에서 plus 일 뒤 (YYYY-MM-DD) */
export const koreanDate = (plus = 0, now = Date.now()) => new Date(now + 9 * 3_600_000 + plus * 86_400_000).toISOString().slice(0, 10);
export const koreanTime = (ms: number) => clock(new Date(ms + 9 * 3_600_000).toISOString().slice(11, 16));
export const minutesLeft = (ms: number) => `${Math.max(1, Math.ceil(ms / 60_000))}분`;

/** 서버의 답에서 data 를 꺼낸다. 안 되면 code 를 던진다. */
export async function askServer<T>(url: string, body?: object): Promise<T> {
  const res = await authFetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) throw new Error(json.code || 'failed');
  return json.data as T;
}

/** 사람이 적은 수. "4명", "50,000원", "50000"만 수로 읽는다. "성인 2명 아동 1명"이나 "50,000.00"처럼 다르게 읽힐 수 있으면 NaN */
export function wholeNumber(text: string): number {
  const bare = text.replace(/\s/g, '').replace(/[명원]$/, '');
  return /^(\d+|\d{1,3}(,\d{3})+)$/.test(bare) ? Number(bare.replace(/,/g, '')) : NaN;
}

/** 배차 하나의 열쇠. 답을 못 받아 다시 보내도 서버가 같은 배차로 알아본다. */
export const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * 사장님이 적은 기사님 번호와 카카오톡 글(링크). 서버에 남지 않아 이 폰에만 있다.
 * 로그아웃하거나 다른 계정으로 들어오면 지운다. 글은 답할 시간이 지나면, 배차에 적은 번호는 운행 30일 뒤에, 자주 부르는 기사님은 90일 동안 안 부르면 지운다.
 */
const NOTES = 'cc_partner_notes';
const DAY_MS = 86_400_000;
export interface SavedDriver { name: string; phone: string; memberId: string; atMs: number }
export interface Notes { uid: string; drivers: SavedDriver[]; sent: Record<string, { text: string; textUntilMs: number; phone: string; untilMs: number }> }
export const noteUntilMs = (date: string) => Date.parse(`${date}T00:00:00+09:00`) + 31 * DAY_MS;
export const readNotes = (uid: string, now = Date.now()): Notes => {
  const empty: Notes = { uid, drivers: [], sent: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(NOTES) || 'null') as Notes | null;
    if (!saved) return empty;
    if (saved.uid !== uid || !Array.isArray(saved.drivers)) { forgetPartnerNotes(); return empty; }
    const kept: Notes = {
      uid,
      drivers: saved.drivers.filter((one) => one.atMs > now - 90 * DAY_MS),
      sent: Object.fromEntries(Object.entries(saved.sent || {}).filter(([, one]) => one.untilMs > now).map(([id, one]) => [id, one.textUntilMs > now ? one : { ...one, text: '' }])),
    };
    saveNotes(kept);
    return kept;
  } catch { return empty; }
};
export const saveNotes = (notes: Notes) => { try { localStorage.setItem(NOTES, JSON.stringify(notes)); } catch { /* 저장을 막은 폰: 다음에 다시 적으면 된다 */ } };
export const forgetPartnerNotes = () => { try { localStorage.removeItem(NOTES); } catch { /* 적은 것도 없다 */ } };
