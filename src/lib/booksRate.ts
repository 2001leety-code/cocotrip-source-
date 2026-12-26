/**
 * 관리자 화면의 참고 원화 (2026-12-26). 서버(api/_exchange-rate.js getBooksRate)가 실제로 받은 환율만 쓴다.
 * 못 받았으면 null 이고, 그때는 원화를 지어내지 않고 달러만 보인다.
 */
export type BooksRate = number | null | undefined;

/** "₩133,910". 환율이 없으면 빈 글. */
export function booksWon(usd: number, rate: BooksRate): string {
  return rate ? `₩${Math.round(usd * rate).toLocaleString('ko-KR')}` : '';
}

/** 화면 아래에 적는 한 줄: 얼마로 바꿨고 언제 받은 환율인지. */
export function booksRateNote(rate: BooksRate, at?: string | null): string {
  if (!rate) return '실제 환율을 받지 못해 달러 금액만 보여 줍니다';
  const day = at ? new Date(at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }) : '';
  return `원화는 1달러 ${rate.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원으로 바꾼 참고 금액${day ? ` (${day}에 받은 실제 환율)` : ''}`;
}
