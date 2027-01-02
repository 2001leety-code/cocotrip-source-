/** api/admin-quotes.js 가 주는 견적 하나. */
export type QuoteLanguage = 'en' | 'ja' | 'zh';
export interface QuoteDay { date: string; place: string; balanceKRW: number; state: 'due' | 'got' | 'missed' | 'none'; method: 'card' | 'cash' | null; atMs: number | null }
export interface DepositQuote {
  id: string; guestName: string; guestEmail: string; language: QuoteLanguage; pax: number; days: QuoteDay[];
  totalKRW: number; depositKRW: number; depositUsdCents: number; krwPerUsd: number;
  status: 'draft' | 'sent' | 'paid' | 'done' | 'canceled'; rev: number; createdAtMs: number; updatedAtMs: number; sentAtMs: number | null; depositAtMs: number | null;
  stopWait?: boolean;
  /** 손님이 낼 링크. 스위치가 꺼져 있으면 null */
  payLink?: string | null;
  /** busy = 손님이 내는 중, review = PayPal 을 열어 볼 일, link = 링크로 받음, refunded = 모두 돌려줌, twice = 보증금이 두 번 들어와 있음, extra = 다른 길로 받았고 링크의 돈은 돌려줌 */
  pay?: 'busy' | 'review' | 'link' | 'refunded' | 'twice' | 'extra' | null;
  /** PayPal 이 환불을 처리하는 중 */
  refunding?: boolean;
  /** 환불이 실패했다. 다시 돌려주거나 그대로 두기로 할 때까지 */
  refundFailed?: boolean;
  refundedUsdCents?: number;
  /** 문의에서 저절로 채운 견적. letter = 서버가 지은 글 그대로 */
  fromInquiry?: boolean; letter?: { guest: string; korean: string }; payByMs?: number | null; tour?: string; vehicle?: string;
  /** 첫 차가 떠나는 때. 지나면 링크로 낼 수 없다 */
  leavesAtMs?: number | null;
  /** 보냈는데 갔는지 모른다 */
  maybeSent?: boolean;
  /** 메일 서버가 답하지 않아 몇 분 뒤 다시 보낸다. 아직 손님께 안 갔다 */
  sendWait?: boolean;
  /** 다시 보내도 안 나갔다 */
  sendFailed?: boolean;
  /** 보증금을 받은 뒤 차와 기사님을 정했다 */
  arranged?: boolean;
  /** 아무도 누르지 않고 저절로 나갔다 */
  auto?: boolean;
  /** 손님이 내려고 했는데 그날이 차서 멈췄다 */
  held?: boolean;
}
export interface ReadyRide { date: string; time: string; arrival: boolean; from: string; to: string; fromKo: string; toKo: string; stops: { name: string; minutes: number }[]; priceKRW: number | null; lines: { key: string; krw: number }[]; km: number | null; found: string[] }
/** 문의를 읽어 미리 채운 견적(api/_shared/auto-quote-send.js shownReady). quote = 이대로 보낼 수 있음, ask = 되물을 글, fill = 금액이나 차를 먼저 넣어야 함 */
export interface ReadyQuote {
  id: string; rev: number; kind: 'quote' | 'ask' | 'fill'; channel: string; source: string; createdAtMs: number; guestName: string; language: QuoteLanguage;
  pax: number | null; bags: number | null; childSeats: number; vehicle: string; tour: string; rides: ReadyRide[];
  totalKRW: number | null; depositKRW: number | null; problem: string; reasons: string[]; missing: string[]; edited: boolean; letter: { guest: string; korean: string } | null;
}
/** 문의 화면에서 견적 만들기로 넘어올 때 함께 가져오는 것. 주소창에 남지 않게 화면 상태로만 넘긴다. */
export interface QuoteSeed { guestName?: string; guestEmail?: string; date?: string; pax?: number }

export const QUOTES_PAGE = '/admin/quotes';

/** 받은 메일의 보낸 사람 '이름 <주소>' 에서 이름과 주소. 이름이 없으면 비워 두고 운영자가 적는다. */
export function seedFromSender(sender: string): QuoteSeed {
  const found = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(sender);
  if (found) return { guestName: found[1].includes('@') ? '' : found[1], guestEmail: found[2] };
  return /^\S+@\S+$/.test(sender.trim()) ? { guestEmail: sender.trim() } : {};
}

/** 새 견적의 번호. 화면이 만들어, 답이 끊겨 다시 눌러도 같은 견적이 된다. */
export function newQuoteId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `q${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
