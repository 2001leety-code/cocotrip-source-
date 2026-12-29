import type { Language } from '@/i18n';

/**
 * Words of /booking/view (2026-12-29). They live next to the page, not in the locale files: en.json is part of the
 * first screen every guest downloads, and this page opens only from a booking mail.
 */
export interface BookingViewCopy {
  title: string;
  confirmed: string; checking: string; canceled: string;
  checkingBody: string; canceledBody: string;
  koreaTime: string;
  pickup: string; meeting: string; dropoff: string;
  tour: string; name: string; guests: string; vehicle: string; ref: string;
  people: (n: number) => string;
  share: string; copied: string; shareFailed: string;
  openUntil: (date: string) => string;
  viewOnly: string;
  stale: (at: string) => string;
  recheck: string;
  loading: string; error: string; retry: string;
  closed: string; invalid: string; ask: string;
}

export const BOOKING_VIEW_COPY: Record<Language, BookingViewCopy> = {
  en: {
    title: 'Your booking',
    confirmed: 'Confirmed', checking: 'Being checked', canceled: 'Canceled',
    checkingBody: 'We are checking this booking. Please message us before your trip.',
    canceledBody: 'This booking is canceled. There is no pickup.',
    koreaTime: 'Korea time',
    pickup: 'Pickup', meeting: 'Meeting point', dropoff: 'Drop-off',
    tour: 'Trip', name: 'Name', guests: 'Guests', vehicle: 'Vehicle', ref: 'Booking no.',
    people: (n) => String(n),
    share: 'Send this page', copied: 'Link copied. Paste it into a message.', shareFailed: 'The link could not be copied. Please forward this screen as a screenshot.',
    openUntil: (date) => `You can open this page until ${date} (Korea time). A screenshot helps when you have no internet.`,
    viewOnly: 'This page only shows the booking. To cancel or change it, use “Manage booking” in your email, or My Page.',
    recheck: 'Not up to date',
    stale: (at) => `We could not check for updates. This is your booking as of ${at}; it may have changed since.`,
    loading: 'Loading your booking…', error: 'The booking did not load. Check your internet and try again. The date, time and place are in your email too.', retry: 'Try again',
    closed: 'This page has closed. It stays open until 7 days after the trip.',
    invalid: 'This link does not work. Please open it again from your latest booking email.',
    ask: 'Ask on WhatsApp',
  },
  ko: {
    title: '예약 내용',
    confirmed: '예약 확정', checking: '확인 중', canceled: '취소됨',
    checkingBody: '이 예약을 확인하고 있습니다. 이용하시기 전에 저희에게 메시지를 보내 주세요.',
    canceledBody: '취소된 예약입니다. 픽업이 없습니다.',
    koreaTime: '한국 시간',
    pickup: '타는 곳', meeting: '집합 장소', dropoff: '내리는 곳',
    tour: '상품', name: '이름', guests: '인원', vehicle: '차량', ref: '예약 번호',
    people: (n) => `${n}명`,
    share: '이 화면 보내기', copied: '링크를 복사했습니다. 메시지에 붙여 넣어 주세요.', shareFailed: '링크를 복사하지 못했습니다. 화면을 캡처해서 보내 주세요.',
    openUntil: (date) => `${date}까지 열 수 있습니다(한국 시간). 인터넷이 안 될 때를 위해 캡처해 두시면 좋습니다.`,
    viewOnly: '이 화면은 예약을 보여 주기만 합니다. 취소나 변경은 메일의 “예약 관리”나 마이페이지에서 하실 수 있습니다.',
    recheck: '다시 확인 필요',
    stale: (at) => `지금 예약을 다시 확인하지 못했습니다. ${at}에 확인한 예약이며, 그 뒤에 바뀌었을 수 있습니다.`,
    loading: '예약을 불러오는 중…', error: '예약을 불러오지 못했습니다. 인터넷을 확인하고 다시 눌러 주세요. 날짜, 시간, 장소는 메일에도 있습니다.', retry: '다시 불러오기',
    closed: '닫힌 화면입니다. 여행이 끝나고 7일까지만 열립니다.',
    invalid: '열리지 않는 링크입니다. 가장 최근 예약 메일에서 다시 열어 주세요.',
    ask: 'WhatsApp으로 묻기',
  },
  ja: {
    title: 'ご予約内容',
    confirmed: '予約確定', checking: '確認中', canceled: 'キャンセル済み',
    checkingBody: 'このご予約を確認しています。ご利用前にメッセージでお問い合わせください。',
    canceledBody: 'このご予約はキャンセルされています。お迎えはありません。',
    koreaTime: '韓国時間',
    pickup: '乗車場所', meeting: '集合場所', dropoff: '降車場所',
    tour: '内容', name: 'お名前', guests: '人数', vehicle: '車両', ref: '予約番号',
    people: (n) => `${n}名`,
    share: 'この画面を送る', copied: 'リンクをコピーしました。メッセージに貼り付けてください。', shareFailed: 'リンクをコピーできませんでした。画面のスクリーンショットをお送りください。',
    openUntil: (date) => `${date}まで開くことができます（韓国時間）。インターネットが使えないときのために、スクリーンショットの保存をおすすめします。`,
    viewOnly: 'この画面は予約内容の表示のみです。キャンセルや変更は、メールの「予約管理」またはマイページからお願いします。',
    recheck: '要再確認',
    stale: (at) => `最新のご予約を確認できませんでした。${at}時点の内容で、その後変更されている場合があります。`,
    loading: 'ご予約を読み込んでいます…', error: 'ご予約を読み込めませんでした。インターネット接続を確認して、もう一度お試しください。日付・時刻・場所はメールにも記載されています。', retry: 'もう一度読み込む',
    closed: 'この画面は閉じられました。ご旅行終了の7日後まで開くことができます。',
    invalid: 'このリンクは開けません。最新の予約メールからもう一度開いてください。',
    ask: 'WhatsAppで質問する',
  },
  zh: {
    title: '预订内容',
    confirmed: '预订已确认', checking: '确认中', canceled: '已取消',
    checkingBody: '我们正在确认此预订。请在出行前给我们发消息。',
    canceledBody: '此预订已取消，不会有车辆接送。',
    koreaTime: '韩国时间',
    pickup: '上车地点', meeting: '集合地点', dropoff: '下车地点',
    tour: '服务', name: '姓名', guests: '人数', vehicle: '车辆', ref: '预订编号',
    people: (n) => `${n}人`,
    share: '发送此页面', copied: '链接已复制，请粘贴到消息中。', shareFailed: '无法复制链接。请发送此页面的截图。',
    openUntil: (date) => `此页面可打开至${date}（韩国时间）。建议截图保存，以便没有网络时使用。`,
    viewOnly: '此页面仅显示预订内容。如需取消或更改，请使用邮件中的“管理预订”或“我的页面”。',
    recheck: '需重新确认',
    stale: (at) => `未能获取最新预订。这是${at}时的内容，之后可能有变更。`,
    loading: '正在加载您的预订…', error: '无法加载预订。请检查网络后重试。日期、时间和地点也在您的邮件中。', retry: '重新加载',
    closed: '此页面已关闭。仅在行程结束后7天内可以打开。',
    invalid: '此链接无法打开。请从最新的预订邮件中重新打开。',
    ask: '通过WhatsApp咨询',
  },
};
