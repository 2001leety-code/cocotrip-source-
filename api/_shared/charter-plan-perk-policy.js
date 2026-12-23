/**
 * 차터 예약 손님 AI 플래너 무료 이용권 — 규칙과 손님 글의 단일 출처 (2026-12-23, 운영자: "차터 예약하면 ai플래너 무료로 최대5일까지").
 * 순수 모듈(Node·DB 없음): 서버(발급·사용 검사·확인 메일)와 화면이 같은 파일을 읽는다 → 약속한 상품과 주는 상품이 갈라지지 않는다.
 */
export const CHARTER_PLAN_PERK_SOURCE = 'charter-booking';
/** 이용권 코드의 머리 — 화면이 ?coupon= 만 보고 차터 이용권인지 안다(예약이 살아 있는지 서버에 다시 묻는다). */
export const CHARTER_PLAN_PERK_CODE_PREFIX = 'CHARTER-AIPLAN-';
export const CHARTER_PLAN_PERK_MAX_DAYS = 5;
export const CHARTER_PLAN_PERK_VALID_MS = 365 * 24 * 3600 * 1000; // 1년 — 손님 글(terms)과 같이 바꾼다
/** 이 시각 뒤에 만든 예약부터 준다. 이미 예약한 손님에게도 주려면 이 값만 앞당긴다. */
export const CHARTER_PLAN_PERK_FROM_MS = Date.parse('2026-12-23T00:00:00+09:00');
export const CHARTER_PLAN_PERK_PATH = '/mypage?tab=coupons';

/** 차터 상품만: charter_*(당일·시외 이동·여러 날·맞춤 견적), 공항+차터 묶음, 시간제 차터. 공항 픽업만·공연 밴·K-pop 셔틀·투어·플래너는 아니다. */
export function isCharterPlanPerkProduct(productType) {
  const code = typeof productType === 'string' ? productType.trim().replace(/-/g, '_') : '';
  return /^(charter|combo_airport)_[a-z0-9_]+$/.test(code) || code === 'tour_hourly';
}

/**
 * 이 예약이 이용권 시행(CHARTER_PLAN_PERK_FROM_MS) 뒤에 한 것인가. 발급과 확인 메일이 같이 쓴다.
 * QR 예약 문서의 createdAt 은 입금 확인 시각이다 → 손님이 예약한 날은 예약 번호(CT-YYYYMMDD-)로 본다. 만든 때를 모르면 아니다.
 */
export function isCharterPlanPerkPeriod(bookingId, createdAt) {
  const asked = /^CT-(\d{4})(\d{2})(\d{2})-/.exec(String(bookingId));
  if (asked && Date.parse(`${asked[1]}-${asked[2]}-${asked[3]}T00:00:00+09:00`) < CHARTER_PLAN_PERK_FROM_MS) return false;
  const at = createdAt && typeof createdAt.toMillis === 'function' ? createdAt.toMillis()
    : typeof createdAt === 'string' ? Date.parse(createdAt) : Number(createdAt || NaN);
  return at >= CHARTER_PLAN_PERK_FROM_MS;
}

const COPY = {
  en: {
    offer: 'This booking includes one free AI travel plan of up to 5 days. After you book, open My Page > Coupons to use it.',
    title: 'Your free AI travel plan',
    how: 'If you were signed in when you paid with PayPal, use the same account. If not, sign in with the email you gave PayPal. For a QR transfer, use the email entered for the booking. Then open My Page > Coupons. If you cannot sign in with that email, message us on WhatsApp.',
    terms: 'One plan of up to 5 days per charter booking, valid for 1 year. If the booking is cancelled or refunded, an unused pass is cancelled too. If PayPal puts the payment on hold, the pass comes after the payment clears. Extra AI suggestions and route optimization are not included.',
    cta: 'Get my free plan',
    planner: 'Booked a charter with us on or after December 23, 2026? One plan of up to 5 days is free. Open My Page > Coupons.',
    wallet: 'Booked a charter on or after December 23, 2026? One free AI plan of up to 5 days per booking appears here. QR transfers, and PayPal payments that are on hold, appear after the payment clears. If you do not see it, sign in with the account you booked with, the email you gave PayPal, or the email entered for a QR booking, or message us on WhatsApp.',
    passReady: 'You have a free AI plan of up to 5 days from your charter booking.',
    passUse: 'Use my free plan',
    covered: 'Your free coupon covers this plan. No payment is needed.',
    checking: 'Checking your charter bookings for a free plan.',
    failed: 'We could not check your charter bookings.',
    retry: 'Check again',
    wait: 'We are checking whether you have a free plan. Please try again in a moment.',
    tooLong: 'Your free plan covers trips of up to 5 days. Shorten the trip, or pay for this plan and keep the free one for later.',
    payInstead: 'Pay for this plan',
<<<<<<< HEAD
    making: 'Your free pass was already used to start this plan, so it may still be on its way to your email. Please check your email and My Page before you pay, or message us on WhatsApp.',
=======
    making: 'Your free pass was just used to start a plan. It may still be on its way to your email. Please check your email and My Page before you pay, or message us on WhatsApp.',
    unsure: 'We could not confirm whether your free plan was started. Your free pass may still be unused. Please check again before you pay.',
>>>>>>> f44bc648a972bc7351783a645bfd9b833f31eed0
  },
  ko: {
    offer: '이 예약에는 최대 5일 일정의 AI 여행 플랜 1회 무료 이용권이 포함됩니다. 예약 후 마이페이지 > 쿠폰에서 사용하세요.',
    title: 'AI 여행 플랜 무료 이용권',
    how: '로그인한 채 PayPal로 결제하셨다면 같은 계정으로, 아니라면 PayPal에 적은 이메일로 로그인해 주세요. QR 송금은 예약할 때 적은 이메일로 로그인해 주세요. 그다음 마이페이지 > 쿠폰을 열어 주세요. 그 이메일로 로그인할 수 없으면 WhatsApp으로 문의해 주세요.',
    terms: '차터 예약 1건마다 최대 5일 일정 1회, 1년 동안 사용할 수 있습니다. 예약이 취소되거나 환불되면 쓰지 않은 이용권도 취소됩니다. PayPal에서 결제가 보류되면 입금이 확인된 뒤에 들어옵니다. AI 추가 추천과 동선 최적화는 포함되지 않습니다.',
    cta: '무료 플랜 받기',
    planner: '2026년 12월 23일 이후에 차터를 예약하셨나요? 최대 5일 일정 1회가 무료입니다. 마이페이지 > 쿠폰을 확인하세요.',
    wallet: '2026년 12월 23일 이후에 차터를 예약하셨나요? 예약 1건마다 최대 5일 AI 플랜 무료 이용권이 여기에 들어옵니다. QR 송금과 PayPal에서 보류된 결제는 입금이 확인된 뒤에 들어옵니다. 보이지 않으면 예약한 계정, PayPal에 적은 이메일, 또는 QR 예약 때 적은 이메일로 로그인하거나 WhatsApp으로 문의해 주세요.',
    passReady: '차터 예약으로 받은 최대 5일 AI 플랜 무료 이용권이 있습니다.',
    passUse: '무료 이용권 사용하기',
    covered: '무료 쿠폰이 적용되어 결제할 금액이 없습니다.',
    checking: '차터 예약에 딸린 무료 이용권을 확인하고 있습니다.',
    failed: '차터 예약을 확인하지 못했습니다.',
    retry: '다시 확인',
    wait: '무료 이용권이 있는지 확인하고 있습니다. 잠시 후 다시 눌러 주세요.',
    tooLong: '무료 이용권은 최대 5일 일정까지 쓸 수 있습니다. 일정을 줄이시거나, 이번 플랜은 결제하고 이용권은 다음에 쓰세요.',
    payInstead: '이번 플랜 결제하기',
<<<<<<< HEAD
    making: '무료 이용권으로 이 플랜을 이미 만들기 시작했습니다. 이메일로 곧 도착할 수 있으니, 결제하기 전에 이메일과 마이페이지를 확인하시거나 WhatsApp으로 문의해 주세요.',
=======
    making: '방금 무료 이용권으로 플랜 만들기를 시작했습니다. 이메일로 곧 도착할 수 있으니, 결제하기 전에 이메일과 마이페이지를 확인하시거나 WhatsApp으로 문의해 주세요.',
    unsure: '무료 플랜 만들기가 시작됐는지 확인하지 못했습니다. 이용권이 아직 남아 있을 수 있으니, 결제하기 전에 다시 확인해 주세요.',
>>>>>>> f44bc648a972bc7351783a645bfd9b833f31eed0
  },
  ja: {
    offer: 'このご予約には、最大5日間のAI旅行プラン1回分の無料利用券が含まれます。ご予約後、マイページ > クーポンからご利用ください。',
    title: 'AI旅行プランの無料利用券',
    how: 'ログインした状態でPayPalでお支払いの場合は同じアカウントで、それ以外の場合はPayPalに入力したメールアドレスでログインしてください。QR送金の場合はご予約時に入力したメールアドレスをお使いください。その後、マイページ > クーポンを開いてください。そのメールアドレスでログインできない場合は、WhatsAppでお問い合わせください。',
    terms: 'チャーターのご予約1件につき最大5日間のプラン1回分、有効期間は1年です。ご予約がキャンセルまたは返金された場合、未使用の利用券も無効になります。PayPalでお支払いが保留になった場合は、入金確認後に届きます。AIの追加提案とルート最適化は含まれません。',
    cta: '無料プランを受け取る',
    planner: '2026年12月23日以降にチャーターをご予約済みですか？最大5日間のプラン1回分が無料です。マイページ > クーポンをご確認ください。',
    wallet: '2026年12月23日以降にチャーターをご予約済みですか？ご予約1件につき最大5日間のAIプラン無料利用券がここに届きます。QR送金の場合と、PayPalでお支払いが保留中の場合は、入金確認後に届きます。表示されない場合は、ご予約時のアカウント、PayPalに入力したメールアドレス、またはQRでのご予約時に入力したメールアドレスでログインするか、WhatsAppでお問い合わせください。',
    passReady: 'チャーターのご予約で受け取った、最大5日間のAIプラン無料利用券があります。',
    passUse: '無料利用券を使う',
    covered: '無料クーポンが適用され、お支払いは不要です。',
    checking: 'チャーターのご予約に付く無料利用券を確認しています。',
    failed: 'チャーターのご予約を確認できませんでした。',
    retry: 'もう一度確認',
    wait: '無料利用券があるか確認しています。少し待ってからもう一度お試しください。',
    tooLong: '無料利用券は最大5日間の旅程でご利用いただけます。日数を減らすか、今回のプランはお支払いのうえ、利用券は次の機会にお使いください。',
    payInstead: 'このプランを購入する',
<<<<<<< HEAD
    making: '無料利用券でこのプランの作成をすでに開始しています。まもなくメールで届く場合がありますので、お支払いの前にメールとマイページをご確認いただくか、WhatsAppでお問い合わせください。',
=======
    making: '先ほど無料利用券でプランの作成を開始しました。まもなくメールで届く場合がありますので、お支払いの前にメールとマイページをご確認いただくか、WhatsAppでお問い合わせください。',
    unsure: '無料プランの作成が始まったか確認できませんでした。利用券がまだ残っている場合がありますので、お支払いの前にもう一度ご確認ください。',
>>>>>>> f44bc648a972bc7351783a645bfd9b833f31eed0
  },
  zh: {
    offer: '本次预订包含一次最多5天的免费AI旅行计划。预订后请在“我的页面 > 优惠券”中使用。',
    title: '您的免费AI旅行计划',
    how: '如果您登录后用PayPal付款，请使用同一账号；否则请使用您在PayPal填写的邮箱登录。QR转账请使用预订时填写的邮箱登录。然后打开“我的页面 > 优惠券”。如果无法用该邮箱登录，请通过WhatsApp联系我们。',
    terms: '每个包车预订可获得一次最多5天的计划，有效期1年。如预订被取消或退款，未使用的使用券也会一并失效。如果付款被PayPal暂扣，使用券将在确认到账后发放。不包含额外的AI推荐和路线优化。',
    cta: '领取免费计划',
    planner: '2026年12月23日及以后预订了包车？可免费获得一次最多5天的计划。请查看“我的页面 > 优惠券”。',
    wallet: '2026年12月23日及以后预订了包车？每个预订可获得一次最多5天的免费AI计划，会显示在这里。QR转账以及PayPal暂扣中的付款，将在确认到账后显示。如未显示，请使用预订时的账号、您在PayPal填写的邮箱或QR预订时填写的邮箱登录，或通过WhatsApp联系我们。',
    passReady: '您有一张来自包车预订的免费AI计划使用券，最多5天。',
    passUse: '使用免费计划',
    covered: '已使用免费优惠券，无需付款。',
    checking: '正在确认包车预订附带的免费计划。',
    failed: '无法确认您的包车预订。',
    retry: '重新确认',
    wait: '正在确认您是否有免费计划，请稍后再试。',
    tooLong: '免费使用券最多适用于5天的行程。请缩短行程，或为本次计划付款，将使用券留待下次使用。',
    payInstead: '为本次计划付款',
<<<<<<< HEAD
    making: '已使用您的免费使用券开始制作此计划，稍后可能会发送到您的邮箱。付款前请先查看邮箱和我的页面，或通过WhatsApp联系我们。',
=======
    making: '刚刚已用您的免费使用券开始制作计划，稍后可能会发送到您的邮箱。付款前请先查看邮箱和我的页面，或通过WhatsApp联系我们。',
    unsure: '无法确认免费计划是否已开始制作。您的使用券可能仍未使用，付款前请再次确认。',
>>>>>>> f44bc648a972bc7351783a645bfd9b833f31eed0
  },
};

/** 손님 글. 모르는 언어 = 영어. */
export function charterPlanPerkCopy(language) {
  const lang = String(language || '').slice(0, 2).toLowerCase();
  return Object.prototype.hasOwnProperty.call(COPY, lang) ? COPY[lang] : COPY.en;
}

/** 이용권을 쓸 수 있는 예약 상태. */
export const CHARTER_PLAN_PERK_LIVE = new Set(['CONFIRMED', 'COMPLETED', 'MODIFIED', 'PARTIALLY_REFUNDED']);
const ENDED = new Set(['CANCELED', 'CANCELLED', 'REFUNDED']);

/** 예약 상태 → 이용권을 써도 되나. 'unsure'(취소 처리 중·환불 확인 중) = 지금은 못 쓴다. 예약이 다시 확정되면 되살아난다. */
export function charterPlanPerkBookingState(booking) {
  if (!booking) return 'ended';
  if (booking.canceledAt || ENDED.has(booking.status)) return 'ended';
  return CHARTER_PLAN_PERK_LIVE.has(booking.status) ? 'live' : 'unsure';
}
