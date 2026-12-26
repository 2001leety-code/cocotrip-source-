/** 서버나 PayPal 이 외국어로만 알려 준 실패를 쉬운 말로. 한글이 있으면 그대로 쓰고, 원래 글은 알아볼 수 있게 뒤에 남긴다. */
export function plainTrouble(text: string): string {
  if (/[가-힣]/.test(text)) return text;
  return /paypal/i.test(text)
    ? `PayPal이 환불을 받아 주지 않았어요. PayPal에서 이 결제를 먼저 봐 주세요. (${text})`
    : `사이트가 처리하지 못했어요. 상태를 먼저 봐 주세요. (${text})`;
}
