import type { Language } from '@/i18n';

/**
 * 단건 예약은 동일 이메일 조회가 가능하지만 장바구니는 결제 시 회원 계정으로만 조회한다.
 * 비회원 장바구니에는 관리 링크가 없으므로 상품별 확인 메일을 안내한다.
 * 로그인 처리는 부모가 전달한 콜백으로만 실행한다.
 */
interface Props {
  language: Language;
  bookingKind?: 'single' | 'cart';
  email?: string | null;
  onGoogleLogin: () => void;
  authLoading: boolean;
  authError: string | null;
}

type Notice = { title: string; body: (email?: string | null) => string };

const CART_NOTICE: Record<Language, Notice> = {
  ko: {
    title: '비회원 예약 확인 방법',
    body: (email) =>
      `PayPal 결제 이메일 주소${email ? `(${email})` : ''}로 받은 상품별 예약 확인 메일을 열어 보세요. 가입은 선택 사항이며, 이번 예약은 계정에 자동으로 추가되지 않습니다.`,
  },
  en: {
    title: 'Guest booking details',
    body: (email) =>
      `Open the confirmation email for each item. We send it to your PayPal email address${email ? ` (${email})` : ''}. Signing up is optional and won’t automatically add this booking to your account.`,
  },
  ja: {
    title: 'ゲスト予約の確認方法',
    body: (email) =>
      `PayPalのお支払いに使用したメールアドレス${email ? `（${email}）` : ''}に届く、商品ごとの予約確認メールをご覧ください。会員登録は任意です。登録しても今回の予約はアカウントに自動的に追加されません。`,
  },
  zh: {
    title: '如何查看游客预订',
    body: (email) =>
      `请在 PayPal 付款邮箱${email ? `（${email}）` : ''}中查看每个项目的预订确认邮件。无需注册。即使注册，本次预订也不会自动添加到您的账户。`,
  },
};

const NUDGE_LABELS: Record<Language, Notice & { cta: string; loading: string }> = {
  ko: {
    title: '가입하고 이 예약을 마이페이지에서 확인하세요',
    body: (email) =>
      `결제에 사용한 이메일과 같은 구글 계정으로 가입하면 이 예약이 자동으로 연결돼요${email ? ` (${email})` : ''}. 가입 시 쿠폰 3장도 드려요.`,
    cta: '구글로 계속하기',
    loading: '연결 중...',
  },
  en: {
    title: 'Sign up to see this booking in My Page',
    body: (email) =>
      `Sign up with the Google account that uses the same email as your payment${email ? ` (${email})` : ''}, and this booking links to your account automatically. You'll also get 3 sign-up coupons.`,
    cta: 'Continue with Google',
    loading: 'Connecting...',
  },
  ja: {
    title: '会員登録してこの予約をマイページで確認',
    body: (email) =>
      `お支払いに使ったメールと同じGoogleアカウントで登録すると、この予約が自動的にアカウントに連携されます${email ? `（${email}）` : ''}。登録特典として3枚のクーポンもプレゼントします。`,
    cta: 'Googleで続ける',
    loading: '接続中...',
  },
  zh: {
    title: '注册后即可在"我的"页面查看此预订',
    body: (email) =>
      `使用与付款邮箱相同的Google账号注册${email ? `（${email}）` : ''}，此预订会自动关联到您的账户。注册还可获得3张优惠券。`,
    cta: '使用Google继续',
    loading: '连接中...',
  },
};

export function GuestSignupNudge({ language, bookingKind = 'single', email, onGoogleLogin, authLoading, authError }: Props) {
  const t = NUDGE_LABELS[language] || NUDGE_LABELS.en;
  const notice = bookingKind === 'cart' ? CART_NOTICE[language] || CART_NOTICE.en : t;
  return (
    <div className="bg-white/[0.04] border border-[#7C5CFC]/25 rounded-2xl p-4 space-y-3">
      <div>
        <p className="text-sm font-semibold text-white/90">{notice.title}</p>
        <p className="text-xs text-white/55 mt-1 leading-relaxed">{notice.body(email)}</p>
      </div>
      <button
        type="button"
        onClick={onGoogleLogin}
        disabled={authLoading}
        style={{ opacity: authLoading ? 0.6 : 1 }}
        className="w-full min-h-[40px] rounded-xl bg-white text-[#1a1a1a] text-sm font-semibold flex items-center justify-center gap-2 disabled:cursor-not-allowed"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
        </svg>
        {authLoading ? t.loading : t.cta}
      </button>
      {authError && <p className="text-xs text-red-400 text-center">{authError}</p>}
    </div>
  );
}
