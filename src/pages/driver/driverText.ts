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

/** 사람이 적은 수. "4명", "50,000원", "50000"만 수로 읽는다. "성인 2명 아동 1명"이나 "50,000.00"처럼 다르게 읽힐 수 있으면 NaN. 숫자 사이를 띈 것도 붙여 읽지 않는다 */
export function wholeNumber(text: string): number {
  const bare = text.trim().replace(/\s*[명원]$/, '');
  return /^(\d+|\d{1,3}(,\d{3})+)$/.test(bare) ? Number(bare.replace(/,/g, '')) : NaN;
}

/** 배차 하나의 열쇠. 답을 못 받아 다시 보내도 서버가 같은 배차로 알아본다. */
export const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * 사장님이 적은 기사님 번호와 카카오톡 글(링크). 서버에는 적지 않고 이 폰에만, 서버가 가진 열쇠(noteKey)로 잠가서 적는다.
 * 그래서 그 계정으로 들어와야 읽을 수 있다. 로그아웃하면 지우고, 다른 초대로 들어오거나 30일 동안 열지 않으면 열쇠가 달라 읽을 수 없다.
 * 열어 둔 동안에는 목록을 읽을 때마다 기한을 본다: 글은 답할 시간까지, 배차에 적은 번호는 운행 7일 뒤까지, 자주 부르는 기사님은 90일 동안 안 부를 때까지.
 */
const NOTES = 'cc_partner_notes';
const OUT = 'cc_partner_out'; // 마지막으로 지운 표시. 다른 탭에서 로그아웃한 것도 이것으로 안다
const DAY_MS = 86_400_000;
export interface SavedDriver { name: string; phone: string; memberId: string; atMs: number }
export interface Notes { drivers: SavedDriver[]; sent: Record<string, { text: string; textUntilMs: number; phone: string; untilMs: number }> }
export const NO_NOTES: Notes = { drivers: [], sent: {} };
export const noteUntilMs = (date: string) => Date.parse(`${date}T00:00:00+09:00`) + 8 * DAY_MS;
/** 기한이 지난 것을 뺀다. 뺄 것이 없으면 받은 것을 그대로 돌려준다. */
export const pruneNotes = (notes: Notes, now = Date.now()): Notes => {
  const sent = Object.entries(notes.sent);
  if (notes.drivers.every((one) => one.atMs > now - 90 * DAY_MS) && sent.every(([, one]) => one.untilMs > now && (!one.text || one.textUntilMs > now))) return notes;
  return {
    drivers: notes.drivers.filter((one) => one.atMs > now - 90 * DAY_MS),
    sent: Object.fromEntries(sent.filter(([, one]) => one.untilMs > now).map(([id, one]) => [id, one.textUntilMs > now ? one : { ...one, text: '' }])),
  };
};

const toText = (bytes: Uint8Array) => btoa(Array.from(bytes, (one) => String.fromCharCode(one)).join(''));
const toBytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (one) => one.charCodeAt(0));
const lockOf = (noteKey: string) => crypto.subtle.importKey('raw', toBytes(noteKey), 'AES-GCM', false, ['encrypt', 'decrypt']);

export const readNotes = async (noteKey: string, now = Date.now()): Promise<Notes> => {
  let saved: string | null = null;
  try { saved = localStorage.getItem(NOTES); } catch { /* 저장을 막은 폰 */ }
  if (!saved) return NO_NOTES;
  try {
    const { iv, data } = JSON.parse(saved);
    const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(iv) }, await lockOf(noteKey), toBytes(data));
    const notes = JSON.parse(new TextDecoder().decode(open)) as Notes;
    const kept = pruneNotes(notes, now);
    if (kept !== notes) await saveNotes(kept, noteKey);
    return kept;
  } catch {
    forgetPartnerNotes(); // 다른 초대의 것이거나 열쇠가 바뀌었다
    return NO_NOTES;
  }
};
/** 이 폰에 적은 것을 지운 횟수. 보내는 사이 어느 탭에서든 로그아웃했으면, 늦게 온 답이 다시 적지 않게 보낼 때의 값과 견준다. */
let wiped = 0;
export const noteTurn = () => { try { return `${wiped} ${localStorage.getItem(OUT) || ''}`; } catch { return `${wiped}`; } };
export const saveNotes = async (notes: Notes, noteKey: string, turn = noteTurn()) => {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await lockOf(noteKey), new TextEncoder().encode(JSON.stringify(notes)));
    if (turn === noteTurn()) localStorage.setItem(NOTES, JSON.stringify({ iv: toText(iv), data: toText(new Uint8Array(data)) }));
  } catch { /* 저장을 막았거나 가득 찬 폰: 열어 둔 화면에는 남아 있다 */ }
};
export const forgetPartnerNotes = () => {
  wiped++;
  try { localStorage.removeItem(NOTES); localStorage.setItem(OUT, newKey().slice(0, 8)); } catch { /* 적은 것도 없다 */ }
};
