import type { Language } from '@/i18n';

/** /quote 의 글 (2026-12-29). 링크를 받은 손님만 여는 화면이라 언어 파일에 넣지 않고 옆에 둔다. */
export interface QuotePayCopy {
  title: string; hello: (name: string) => string;
  deposit: string; depositWord: string; balance: string; onDay: string; total: string; guests: (n: number) => string;
  cancel: string; agree: [string, string, string]; needAgree: string; payWith: string;
  loading: string; error: string; retry: string; closed: string; late: string; held: string; invalid: string; ask: string;
  opening: string; charging: string; declined: string; notStarted: string; blocked: string;
  paid: string; paidBody: string; refunded: string; refundedBody: string; checking: string; checkingBody: string;
}

export const QUOTE_PAY_COPY: Record<Language, QuotePayCopy> = {
  en: {
    title: 'Your trip deposit', hello: (name) => `Hi ${name}`,
    deposit: 'Pay now', depositWord: 'Deposit', balance: 'on the day', onDay: 'by card or cash', total: 'Total, tax included', guests: (n) => (n === 1 ? '1 guest' : `${n} guests`),
    cancel: 'Free cancellation until 24 hours before the first day starts: we return the full deposit. After that, or if you do not show up, the deposit is not returned.',
    agree: ['I agree to the ', 'terms', ' and the cancellation rule above.'], needAgree: 'Please tick the box to open PayPal.', payWith: 'Pay the deposit with PayPal',
    loading: 'Opening your trip', error: 'We could not open this page. Please check your internet.', retry: 'Try again',
    closed: 'This link is closed. Please message us and we will help you.', late: 'This payment link has expired. Please reply to our message, and we will check your date again.', held: 'We need to check this date before you pay. Please reply to our message.', invalid: 'This link does not work. Please open it again from our message.', ask: 'Message us',
    opening: 'Opening PayPal', charging: 'Finishing your payment. Please keep this page open.', declined: 'The payment did not go through and you were not charged. Please try again or use another card.', notStarted: 'PayPal did not start and you were not charged. Please try again.', blocked: 'PayPal did not open. Please turn off any ad blocker and try again.',
    paid: 'Deposit received', paidBody: 'Your booking is confirmed. PayPal sends you a receipt by email.',
    refunded: 'Deposit returned', refundedBody: 'We returned your full deposit through PayPal. Your booking is cancelled.',
    checking: 'Checking your payment', checkingBody: 'Please do not pay again. This page changes by itself when PayPal answers.',
  },
  ko: {
    title: '여행 보증금', hello: (name) => `${name} 님, 안녕하세요`,
    deposit: '지금 낼 보증금', depositWord: '보증금', balance: '그날 낼 잔금', onDay: '카드나 현금', total: '전체, 세금 포함', guests: (n) => `${n}명`,
    cancel: '첫날 시작 24시간 전까지 취소하면 보증금을 모두 돌려드려요. 그 뒤에 취소하거나 오지 않으면 돌려드리지 않아요.',
    agree: ['', '약관', '과 위의 취소 규칙에 동의해요.'], needAgree: '네모를 누르면 PayPal이 열려요.', payWith: 'PayPal로 보증금 내기',
    loading: '여행을 불러오는 중이에요', error: '화면을 열지 못했어요. 인터넷을 확인해 주세요.', retry: '다시 하기',
    closed: '닫힌 링크예요. 저희에게 알려 주시면 도와드릴게요.', late: '결제 링크의 기한이 지났어요. 답장해 주시면 날짜를 다시 확인할게요.', held: '내기 전에 이 날짜를 확인해야 해요. 답장해 주세요.', invalid: '열리지 않는 링크예요. 보내 드린 글에서 다시 열어 주세요.', ask: '물어보기',
    opening: 'PayPal을 여는 중이에요', charging: '결제를 끝내는 중이에요. 이 화면을 닫지 말아 주세요.', declined: '결제가 되지 않았고 돈은 나가지 않았어요. 다시 하거나 다른 카드를 써 주세요.', notStarted: 'PayPal을 시작하지 못했고 돈은 나가지 않았어요. 다시 눌러 주세요.', blocked: 'PayPal이 열리지 않았어요. 광고 차단을 끄고 다시 해 주세요.',
    paid: '보증금을 받았어요', paidBody: '예약이 확정됐어요. 영수증은 PayPal이 메일로 보내 드려요.',
    refunded: '보증금을 돌려드렸어요', refundedBody: 'PayPal로 보증금을 모두 돌려드렸어요. 예약은 취소됐어요.',
    checking: '결제를 확인하고 있어요', checkingBody: '다시 내지 말아 주세요. PayPal이 답하면 화면이 저절로 바뀌어요.',
  },
  ja: {
    title: 'ご旅行の予約金', hello: (name) => `${name} 様`,
    deposit: '今お支払いの予約金', depositWord: '予約金', balance: '当日の残金', onDay: 'カードまたは現金', total: '合計（税込）', guests: (n) => `${n}名`,
    cancel: '初日の開始24時間前までのキャンセルは予約金を全額返金します。それ以降のキャンセルやご連絡なしの不参加は返金できません。',
    agree: ['', '利用規約', 'と上記のキャンセル規定に同意します。'], needAgree: 'チェックを入れるとPayPalが開きます。', payWith: 'PayPalで予約金を支払う',
    loading: 'ご旅行を読み込んでいます', error: 'ページを開けませんでした。通信環境をご確認ください。', retry: 'もう一度',
    closed: 'このリンクは終了しました。メッセージでお知らせください。', late: 'この支払いリンクは期限が切れました。メッセージにご返信いただければ、ご希望日を確認します。', held: 'お支払いの前に、この日を確認する必要があります。メッセージにご返信ください。', invalid: 'このリンクは開けません。お送りしたメッセージからもう一度開いてください。', ask: '問い合わせる',
    opening: 'PayPalを開いています', charging: 'お支払いを完了しています。このページを閉じないでください。', declined: 'お支払いは完了せず、請求もされていません。もう一度お試しいただくか、別のカードをご利用ください。', notStarted: 'PayPalを開始できず、請求もされていません。もう一度お試しください。', blocked: 'PayPalが開きませんでした。広告ブロックをオフにしてもう一度お試しください。',
    paid: '予約金を受け取りました', paidBody: 'ご予約が確定しました。領収書はPayPalからメールで届きます。',
    refunded: '予約金を返金しました', refundedBody: '予約金の全額をPayPalで返金しました。ご予約はキャンセルされています。',
    checking: 'お支払いを確認しています', checkingBody: 'もう一度お支払いにならないでください。PayPalの回答があると自動で変わります。',
  },
  zh: {
    title: '行程订金', hello: (name) => `${name}，您好`,
    deposit: '现在支付的订金', depositWord: '订金', balance: '当天余款', onDay: '刷卡或现金', total: '总价（含税）', guests: (n) => `${n}人`,
    cancel: '第一天开始前24小时之前取消，订金全额退还。之后取消或未到场，订金不予退还。',
    agree: ['我同意', '服务条款', '及以上取消规则。'], needAgree: '勾选后即可打开PayPal。', payWith: '用PayPal支付订金',
    loading: '正在打开您的行程', error: '页面无法打开，请检查网络。', retry: '重试',
    closed: '此链接已关闭。请联系我们，我们会帮助您。', late: '此付款链接已过期。请回复我们的消息，我们会再次确认您的日期。', held: '付款前我们需要确认该日期。请回复我们的消息。', invalid: '此链接无法打开，请从我们发送的消息中重新打开。', ask: '联系我们',
    opening: '正在打开PayPal', charging: '正在完成付款，请不要关闭此页面。', declined: '付款未成功，也没有扣款。请重试或换一张卡。', notStarted: 'PayPal未能启动，也没有扣款。请重试。', blocked: 'PayPal未能打开。请关闭广告拦截后重试。',
    paid: '已收到订金', paidBody: '您的预订已确认。PayPal会将收据发送到您的邮箱。',
    refunded: '订金已退还', refundedBody: '我们已通过PayPal全额退还您的订金，预订已取消。',
    checking: '正在确认付款', checkingBody: '请不要再次付款。PayPal答复后，此页面会自动更新。',
  },
};
