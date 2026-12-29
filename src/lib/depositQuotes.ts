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
  /** busy = 손님이 내는 중, review = PayPal 을 열어 볼 일, link = 링크로 받음, refunded = 모두 돌려줌, twice = 다른 길로 받았는데 링크로 또 들어옴, extra = 겹쳐 들어온 돈만 돌려줌 */
  pay?: 'busy' | 'review' | 'link' | 'refunded' | 'twice' | 'extra' | null;
  /** PayPal 이 환불을 처리하는 중 */
  refunding?: boolean;
  refundedUsdCents?: number;
}
/** 사이트에서 보증금만 내고 산 예약 하나의 잔금. */
export interface RideBalance { id: string; guestName: string; date: string; product: string; pax: number; totalKRW: number; balanceKRW: number; state: 'due' | 'got'; method: 'card' | 'cash' | null; atMs: number | null }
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
