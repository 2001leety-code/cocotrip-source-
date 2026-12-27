/** 서버나 PayPal 이 외국어로만 알려 준 실패를 쉬운 말로. 한글이 있으면 그대로 쓰고, 원래 글은 알아볼 수 있게 뒤에 남긴다. */
export function plainTrouble(text: string): string {
  // api/admin-issue-coupon.js 의 404
  if (text.startsWith('이메일로 사용자를 찾지 못함')) return '이 이메일로 가입한 손님이 없어요. 이메일을 다시 봐 주세요.';
  if (/[가-힣]/.test(text)) return text;
  return /paypal/i.test(text) && /refund/i.test(text)
    ? `PayPal에서 환불이 안 됐어요. PayPal에서 이 결제를 먼저 봐 주세요. (${text})`
    : `사이트가 처리하지 못했어요. 상태를 먼저 봐 주세요. (${text})`;
}
