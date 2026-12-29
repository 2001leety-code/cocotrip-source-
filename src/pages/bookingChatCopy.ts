import type { Language } from '@/i18n';
import { MESSENGER_HOURS } from '../../api/_shared/messenger-hours.js';

/** 예약 손님 메신저의 글. 담당자가 답하는 시간은 메신저만 매일 9~21시다(messenger-hours.js). */
type Copy = {
  title: string; back: string; opening: string;
  hello: string; helloHint: string; quick: [string, string, string];
  aiTurn: string; staffTurn: string; waitTurn: string; staffHours: string; person: string;
  ai: string; staff: string; write: string; send: string; sending: string;
  alertAsk: string; alertOn: string; alertIsOn: string; alertOff: string; alertDenied: string; alertFailed: string; mailNote: string;
  notSent: string; retry: string; tooMany: string; offline: string;
  denied: string; closed: string; failed: string; reopen: string; whatsapp: string;
};

export const BOOKING_CHAT_COPY: Record<Language, Copy> = {
  ko: {
    title: '메시지', back: '뒤로', opening: '대화를 여는 중이에요',
    hello: '무엇이든 편하게 물어보세요', helloHint: '여행이 끝날 때까지 이 대화가 이어져요.',
    quick: ['기사님은 어디서 만나요?', '픽업 장소를 바꾸고 싶어요', '무엇을 가져가면 되나요?'],
    aiTurn: '지금은 AI가 먼저 답해요', staffTurn: '이제 담당자가 답해요', waitTurn: '담당자에게 전했어요', staffHours: MESSENGER_HOURS.ko, person: '사람과 이야기하기',
    ai: 'AI 답변', staff: 'CocoTrip 담당자', write: '메시지 쓰기', send: '보내기', sending: '보내는 중',
    alertAsk: '답장이 오면 이 폰으로 알려 드릴까요?', alertOn: '알림 받기', alertIsOn: '답장 알림이 켜져 있어요', alertOff: '끄기',
    alertDenied: '폰 설정에서 알림이 막혀 있어요. 답장은 메일로도 알려 드려요.', alertFailed: '알림을 켜지 못했어요. 다시 눌러 주세요.', mailNote: '화면을 닫아도 담당자가 답하면 메일로 알려 드려요.',
    notSent: '보내지 못했어요', retry: '다시 보내기', tooMany: '메시지가 많았어요. 잠시 뒤에 다시 보내 주세요.', offline: '연결이 끊겼어요. 다시 잇는 중이에요.',
    denied: '이 대화를 열 수 없어요. 내 예약이나 메일의 링크에서 다시 열어 주세요.', closed: '여행이 끝나 이 대화는 닫혔어요. 더 궁금한 점은 WhatsApp으로 보내 주세요.',
    failed: '대화를 불러오지 못했어요.', reopen: '다시 열기', whatsapp: 'WhatsApp으로 묻기',
  },
  en: {
    title: 'Messages', back: 'Back', opening: 'Opening your conversation',
    hello: 'Ask us anything', helloHint: 'This conversation stays open until your trip is over.',
    quick: ['Where do I meet my driver?', 'I want to change my pickup place', 'What should I bring?'],
    aiTurn: 'Our AI answers first', staffTurn: 'Our team is answering now', waitTurn: 'We told our team', staffHours: MESSENGER_HOURS.en, person: 'Talk to a person',
    ai: 'AI answer', staff: 'CocoTrip team', write: 'Write a message', send: 'Send', sending: 'Sending',
    alertAsk: 'Want an alert on this phone when we reply?', alertOn: 'Alert me', alertIsOn: 'Reply alerts are on', alertOff: 'Turn off',
    alertDenied: 'Alerts are blocked in your phone settings. We also email you when we reply.', alertFailed: 'Could not turn on alerts. Please try again.', mailNote: 'You can close this page. We email you when our team replies.',
    notSent: 'Not sent', retry: 'Send again', tooMany: 'That was a lot of messages. Please try again in a moment.', offline: 'Connection lost. Reconnecting.',
    denied: 'We cannot open this conversation. Please open it again from your booking or from our email.', closed: 'Your trip is over, so this conversation is closed. Please message us on WhatsApp.',
    failed: 'We could not load the conversation.', reopen: 'Try again', whatsapp: 'Ask on WhatsApp',
  },
  ja: {
    title: 'メッセージ', back: '戻る', opening: '会話を開いています',
    hello: 'お気軽にご質問ください', helloHint: 'ご旅行が終わるまで、この会話を続けられます。',
    quick: ['ドライバーとはどこで会いますか？', 'ピックアップ場所を変更したいです', '何を持っていけばいいですか？'],
    aiTurn: 'まずAIがお答えします', staffTurn: 'ただいま担当者が対応しています', waitTurn: '担当者に伝えました', staffHours: MESSENGER_HOURS.ja, person: '担当者と話す',
    ai: 'AIの回答', staff: 'CocoTrip 担当者', write: 'メッセージを書く', send: '送信', sending: '送信中',
    alertAsk: '返信が届いたら、このスマホにお知らせしますか？', alertOn: '通知を受け取る', alertIsOn: '返信の通知はオンです', alertOff: 'オフにする',
    alertDenied: 'スマホの設定で通知がブロックされています。返信はメールでもお知らせします。', alertFailed: '通知をオンにできませんでした。もう一度お試しください。', mailNote: '画面を閉じても、担当者が返信したらメールでお知らせします。',
    notSent: '送信できませんでした', retry: 'もう一度送る', tooMany: 'メッセージが続いています。少し待ってからお送りください。', offline: '接続が切れました。再接続しています。',
    denied: 'この会話を開けません。ご予約の画面、またはメールのリンクからもう一度開いてください。', closed: 'ご旅行が終わったため、この会話は終了しました。WhatsAppでご連絡ください。',
    failed: '会話を読み込めませんでした。', reopen: 'もう一度開く', whatsapp: 'WhatsAppで質問する',
  },
  zh: {
    title: '消息', back: '返回', opening: '正在打开对话',
    hello: '有任何问题都可以问我们', helloHint: '在行程结束之前，这个对话会一直保留。',
    quick: ['我在哪里和司机见面？', '我想更改上车地点', '需要带什么？'],
    aiTurn: '目前由AI先回答', staffTurn: '现在由工作人员回答', waitTurn: '已转告工作人员', staffHours: MESSENGER_HOURS.zh, person: '联系工作人员',
    ai: 'AI回答', staff: 'CocoTrip 工作人员', write: '输入消息', send: '发送', sending: '发送中',
    alertAsk: '收到回复时，要在这部手机上提醒您吗？', alertOn: '开启提醒', alertIsOn: '回复提醒已开启', alertOff: '关闭',
    alertDenied: '手机设置中已禁止通知。我们也会通过邮件通知您。', alertFailed: '未能开启提醒，请重试。', mailNote: '您可以关闭此页面。工作人员回复后，我们会发邮件通知您。',
    notSent: '未发送', retry: '重新发送', tooMany: '消息较多，请稍后再发送。', offline: '连接已断开，正在重新连接。',
    denied: '无法打开此对话。请从您的预订页面或邮件中的链接重新打开。', closed: '行程已结束，此对话已关闭。如有问题，请通过WhatsApp联系我们。',
    failed: '未能加载对话。', reopen: '重新打开', whatsapp: '通过WhatsApp咨询',
  },
};

/** 예약 카드와 예약 관리 화면의 단추. */
export const MESSAGE_BUTTON: Record<Language, { label: string; unread: string }> = {
  ko: { label: '메시지 보내기', unread: '새 답장' },
  en: { label: 'Message us', unread: 'New reply' },
  ja: { label: 'メッセージを送る', unread: '新しい返信' },
  zh: { label: '发消息', unread: '新回复' },
};
