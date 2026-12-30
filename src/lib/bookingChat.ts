/**
 * 예약 손님 메신저의 서버 길 (api/booking-chat.js). 여는 증명은 넷 가운데 하나다.
 *   manageToken(예약 관리 화면) · chatToken(메일의 #t=): 서버가 이 대화만 여는 쿠키를 준다
 *   bookingID(내 예약) · chatId(다시 열기)
 * 로그인했으면 언제나 함께 싣는다: 링크로 받은 쿠키도 그 로그인에만 맞는다. 다른 회원으로 바꿔 로그인하면 앞 손님의 대화가 열리지 않는다.
 */
import type { Language } from '@/i18n';
import { authFetch } from '@/lib/authFetch';
import { closeGuestChats, inCookieOrder, rememberGuestChat } from '@/lib/guestChatCookies';

export type ChatProof = { manageToken: string } | { chatToken: string } | { bookingID: string } | { chatId: string };
export type ChatMessage = { id: string; from: 'customer' | 'ai' | 'admin'; text: string; ts: number };
export type ChatView = {
  chatId: string;
  messages: ChatMessage[];
  trip: { date: string; service: string };
  /** 지금 누가 답하는가. waiting = 담당자에게 전했고 답을 기다린다 */
  turn: 'ai' | 'waiting' | 'staff';
  /** 답장 알림을 켠 기기들의 이름 */
  phones: string[];
};
export type ChatAction =
  | { action: 'open' | 'poll' | 'person' }
  | { action: 'send'; text: string }
  | { action: 'alerts'; on: boolean; phone: unknown };
export type ChatResult = { ok: true; view: ChatView } | { ok: false; status: number; code: string };

export async function bookingChat(
  proof: ChatProof,
  request: ChatAction & { language: Language; after?: number; afterId?: string; seen?: number; seenIds?: string[]; looking?: boolean },
): Promise<ChatResult> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    body: JSON.stringify({ ...request, ...proof }),
  };
  const network = { ok: false, status: 0, code: 'NETWORK' } as const;
  try {
    // 로그인이 아직 안 읽혔으면 기다린다: 로그인한 손님을 로그인 안 한 손님으로 보내지 않는다.
    const { auth } = await import('@/lib/firebase-auth');
    const currentUid = () => auth.currentUser && auth.currentUser.uid;
    const initialUid = currentUid();
    await auth.authStateReady();
    const uid = currentUid();
    if (initialUid && initialUid !== uid) return network;
    if (!await closeGuestChats()) return network;
    const guestRead = uid === null && (request.action === 'open' || request.action === 'poll');
    const send = async (): Promise<ChatResult> => {
      if (currentUid() !== uid) return network;
      if (guestRead && !rememberGuestChat()) return network;
      const res = await authFetch('/api/booking-chat', init);
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json.data) {
        return { ok: true, view: json.data as ChatView };
      }
      return { ok: false, status: res.status, code: String(json?.code || '') };
    };
    return await (guestRead ? inCookieOrder(send) : send());
  } catch {
    return network;
  }
}
