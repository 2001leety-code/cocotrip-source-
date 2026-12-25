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

/** 사장님이 적은 기사님 번호와 카카오톡 글(링크). 서버에 남지 않아 이 폰에만 있고, 로그아웃하면 지운다. */
const NOTES = 'cc_partner_notes';
export interface Notes { phones: Record<string, string>; texts: Record<string, string> }
export const readNotes = (): Notes => {
  try { const saved = JSON.parse(localStorage.getItem(NOTES) || '{}'); return { phones: saved.phones || {}, texts: saved.texts || {} }; } catch { return { phones: {}, texts: {} }; }
};
export const saveNotes = (notes: Notes) => { try { localStorage.setItem(NOTES, JSON.stringify(notes)); } catch { /* 저장을 막은 폰: 다음에 다시 적으면 된다 */ } };
export const forgetPartnerNotes = () => { try { localStorage.removeItem(NOTES); } catch { /* 적은 것도 없다 */ } };
