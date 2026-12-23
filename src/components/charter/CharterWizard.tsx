// CharterWizard — 6단계 스테퍼.
// 2026-05-07 정책 B: matrix miss → Geocoding 우선. Bus/VIP 차량은 가격 카드 대신 InquiryForm.
// 2026-05-10 (B9-35 잔여): wizard 진행 자동 저장 + 24h 이내 재진입 시 ResumeWizardModal.
import { lazy, useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { isOldConcertLink } from './charterQueryPrefill';
import { charterDraft, hasCharterChoices, hasGuestDetails, type CharterSnapshotValues } from './charterSnapshotContent';
import { ChevronLeft, ChevronRight, Clock3, CreditCard, Loader2, MapPin, ShieldCheck, Sparkles } from 'lucide-react';
import { CocoStepper } from '@/components/coco/CocoUI';
import { useQuoteCalculator } from '@/hooks/useQuoteCalculator';
import { useCharterRouteKm } from '@/lib/charterRouteKm';
import { useIsMobile } from '@/hooks/use-mobile';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useProfileContactSync } from '@/hooks/useProfileContactSync';
import { useAuth } from '@/hooks/useAuth';
import { signInWithGoogle } from '@/lib/firebase-auth';
import { mergeProfileDefaults, normalizeProfilePhone } from '@/lib/profilePrefill';
import { useCharterFunnelTracking } from './useCharterFunnelTracking';
import { originCodeLabel, resolveDestinationKeyLabel } from './destinationDisplayLabels';
import { INITIAL_WIZARD_STATE } from './types';
import { BUS_SUMMARY_HEAD } from './vehicleInfo';
import type { WizardState } from './types';
import { charterEndDateSuffix } from './charterDateSummary';
import { Step1Origin } from './Step1Origin';
import { getWizardI18n, serviceModeLabel } from './wizard-i18n';
import { isValidInternationalPhone } from '@/lib/phone-validation';
import { charterHasGuestName } from './charterStep5Missing';
import { cleanContactEmail } from '../../../api/_shared/booking-contact.js';
import { resolveProductType } from './resolveProductType';
import { isPastCutoff } from '@/lib/bookingCutoff';
import { isClosedDay } from '../../../api/_shared/closed-days.js';
import {
  loadWizardSnapshot,
  saveWizardSnapshot,
  useWizardPersistence,
  clearWizardSnapshot,
  clearOwnSnapshot,
  ownSnapshot,
} from '@/hooks/useWizardPersistence';
import type { OwnSnapshot, WizardSnapshot } from '@/hooks/useWizardPersistence';
import { isTripButton, useTripExpiry, useTripIdle } from '@/lib/tripExpiry';
import { ResumeWizardModal } from '@/components/ResumeWizardModal';
import { VEHICLE_TYPES } from '@/data/charterPricing';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { revealStepTop } from '@/lib/motion';
// 🔴 2026-07-30: 헤더 칩이 "12시간 전 마감" 이라고 적혀 있었다. 실제 정책은 전세차량 1시간·
//   투어 8시간(api/_shared/booking-cutoff.js = lib/bookingCutoff)이라 화면만 거짓이었다.
//   숫자는 정책 상수에서 파생한다 — 하드코딩 재발은 booking-cutoff-parity 테스트가 막는다.
import { CHARTER_VEHICLE_CUTOFF_HOURS, getCutoffHours } from '@/lib/bookingCutoff';
import type { GuardianConsent } from '@/lib/guardianConsent';
import { CONCERT_VAN_ON } from '@/lib/concertVanFlag';

const Step2Service = lazy(() => import('./Step2Service').then(({ Step2Service }) => ({ default: Step2Service })));
const Step3Destination = lazy(() => import('./Step3Destination').then(({ Step3Destination }) => ({ default: Step3Destination })));
const Step4PaxVehicle = lazy(() => import('./Step4PaxVehicle').then(({ Step4PaxVehicle }) => ({ default: Step4PaxVehicle })));
const Step5DateOptions = lazy(() => import('./Step5DateOptions').then(({ Step5DateOptions }) => ({ default: Step5DateOptions })));
const Step6Quote = lazy(() => import('./Step6Quote').then(({ Step6Quote }) => ({ default: Step6Quote })));
const InquiryForm = lazy(() => import('./InquiryForm').then(({ InquiryForm }) => ({ default: InquiryForm })));

type CharterWizardProps = {
  initialState?: Partial<WizardState>;
  // 2026-06-30 트립닷컴식 예약정보 (SMS 인증 제거 운영자): consent 는 WizardState(스냅샷 저장)에
  //   안 넣고 — 매 결제마다 재동의 — onComplete 두 번째 인자로 결제 패널에 전달. 미전달=하위호환.
  onComplete?: (state: WizardState, consent?: { termsAgreed: boolean; marketingConsent: boolean; guardian?: GuardianConsent | null }, manualKm?: number | null, changedAt?: number) => void;
  /** 결제 화면에서 "수정"으로 돌아왔다 — 저장본과 같은 꼴(연락처·주소를 뺀 여정). 이어서 할지 묻지 않고 그 단계로 연다. */
  returning?: WizardSnapshot<CharterSnapshotValues> | null;
  /** 24시간이 지나 처음 화면으로 돌아갈 때. 페이지가 들고 있는 같은 여정(returning)도 이때 버린다. */
  onExpire?: () => void;
  /** 결제 화면을 30분 넘게 비워 이 화면으로 돌아왔다(여정은 returning) → 까닭과, 이미 결제한 손님이 할 일을 알린다. */
  leftPayment?: boolean;
  language?: 'ko' | 'en' | 'ja' | 'zh';
};

// distanceSource 라벨 — 사용자에게 거리 출처 투명하게 노출.
function distanceSourceLabel(source: 'matrix' | 'geocoding' | 'manual' | null, lang: string): string {
  if (source === 'matrix') {
    return lang === 'ko' ? '매트릭스 직접' : lang === 'ja' ? 'マトリクス' : lang === 'zh' ? '矩阵查询' : 'Matrix lookup';
  }
  if (source === 'geocoding') {
    return lang === 'ko' ? '지도 추정' : lang === 'ja' ? '地図推定' : lang === 'zh' ? '地图估算' : 'Map estimate';
  }
  if (source === 'manual') {
    return lang === 'ko' ? '직접 입력' : lang === 'ja' ? '直接入力' : lang === 'zh' ? '手动输入' : 'Manual';
  }
  return '';
}

function geocodingFailedLabel(lang: string): string {
  if (lang === 'ko') return '자동 거리 계산 실패. km 직접 입력해주세요.';
  if (lang === 'ja') return '自動距離計算失敗。kmを直接入力してください。';
  if (lang === 'zh') return '自动距离计算失败。请手动输入公里数。';
  return 'Auto distance failed. Please enter km manually.';
}

function manualKmLabel(lang: string): string {
  if (lang === 'ko') return '거리 직접 입력 (km)';
  if (lang === 'ja') return '距離直接入力 (km)';
  if (lang === 'zh') return '手动输入距离 (km)';
  return 'Enter distance (km)';
}

// 2026-06-19 (운영자 B 결정): 비로그인도 견적 보게 — 하드 로그인 게이트 제거하고 6단계에
// "가입하면 최대 10% 할인" 소프트 유도 카드로 전환. 가입 5% 웰컴쿠폰 + 왕복 공항 5% = 최대 10%
// (곱연산 실제 ~9.75% → #968 따라 '최대 10%' 정직 표기, 표시=청구 일치, 광고법 안전).
const CARROT_TITLE: Record<string, string> = {
  en: 'Sign up & save up to 10%',
  ko: '가입하고 최대 10% 할인 받기',
  ja: '登録して最大10%割引',
  zh: '注册立享最高10%折扣',
};
const CARROT_BODY: Record<string, string> = {
  en: '5% welcome coupon + 5% on round-trip airport pickup & drop-off = up to 10% off',
  ko: '5% 웰컴 쿠폰 + 공항 픽업·샌딩 왕복 예약 5% = 최대 10% 할인',
  ja: '5%ウェルカムクーポン + 空港送迎往復予約5% = 最大10%割引',
  zh: '5%欢迎优惠券 + 机场接送往返预订5% = 最高10%折扣',
};
const CARROT_CTA: Record<string, string> = {
  en: 'Sign up to save',
  ko: '가입하고 할인 받기',
  ja: '登録して割引を受ける',
  zh: '注册领取折扣',
};

const STEP_HELP: Record<string, string[]> = {
  en: [
    'Start with the pickup point. Airports, hotel zones, and custom addresses all work.',
    'Pick the job type so the quote only asks for details that matter.',
    'Choose a fixed zone or search a precise address for custom routes.',
    'Set passengers and vehicle. The recommendation updates with your group size.',
    'Add timing, contact details, luggage, and required booking consent.',
    'Review the final fare before moving to secure checkout.',
  ],
  ko: [
    '픽업 지점부터 정합니다. 공항, 호텔 권역, 직접 주소 모두 가능합니다.',
    '필요한 서비스 종류를 고르면 이후 질문이 딱 맞게 줄어듭니다.',
    '고정 권역을 고르거나 정확한 주소를 검색해 맞춤 동선을 만들 수 있습니다.',
    '인원과 차종을 정합니다. 인원에 따라 추천 차량이 함께 바뀝니다.',
    '날짜, 연락처, 수하물, 필수 약관 동의를 한 번에 정리합니다.',
    '결제 전 최종 금액과 포함 내용을 확인합니다.',
  ],
  ja: [
    'まずは出発地点を選びます。空港、ホテルエリア、住所検索に対応しています。',
    'サービス種類を選ぶと、必要な質問だけに絞られます。',
    '固定エリアまたは住所検索で目的地を指定できます。',
    '人数と車両を選びます。人数に合わせておすすめ車両が変わります。',
    '日時、連絡先、荷物、必須同意をまとめて入力します。',
    '決済前に最終料金と含まれる内容を確認します。',
  ],
  zh: [
    '先选择上车地点。机场、酒店区域和自定义地址都可以。',
    '选择服务类型后，只显示相关问题。',
    '选择固定区域，或搜索精确地址生成路线。',
    '设置人数和车型。推荐车型会随人数更新。',
    '填写日期、联系方式、行李和必要同意。',
    '支付前确认最终费用和包含项目。',
  ],
};

function compactValue(value: string | undefined | null, fallback: string): string {
  const v = value?.trim();
  return v && v.length > 0 ? v : fallback;
}

function vehicleSummaryLabel(vehicle: WizardState['vehicle'], lang: 'ko' | 'en' | 'ja' | 'zh'): string {
  if (!vehicle) return '-';
  if (vehicle === 'staria') {
    if (lang === 'ko') return '프리미엄 비즈니스';
    if (lang === 'ja') return 'プレミアムビジネス';
    if (lang === 'zh') return '高端商务';
    return 'Premium Business';
  }
  return VEHICLE_TYPES[vehicle]?.name[lang] ?? vehicle;
}

// 종료일 정리: 여러 날 전세는 종료일이 출발일보다 이르면, 공항 픽업은 종료일이 없으므로 종료일만 비운다
function clearInvalidEndDate(s: WizardState): WizardState {
  if (s.service === 'multi_day' && s.startDate && s.endDate && s.endDate < s.startDate) {
    return { ...s, endDate: '' };
  }
  if (s.service === 'airport_transfer' && s.endDate) {
    return { ...s, endDate: '' };
  }
  return s;
}

// 2026-12-20: 이제 안 파는 K-pop 셔틀로 저장된 견적은 이어 갈 상품이 없다 → 없는 것으로 본다(새 값이 곧 덮는다).
// 2026-12-23: 처음 값(2명)뿐인 저장본도 이어 갈 것이 없다 → 창을 띄우지 않는다.
//   옛 저장본에 남은 손님 정보는 읽지 않을 뿐 아니라 기기에서도 지운다: 뺀 값으로 바로 고쳐 쓰고(저장 시각은 그대로 — 보관이 늘지 않게),
//   이어 갈 것이 없으면 저장본째 지운다. 'charter_paused' 는 이제 안 쓰는 이름이라 남아 있으면 지운다.
function loadCharterSnapshot() {
  clearWizardSnapshot('charter_paused');
  const snap = loadWizardSnapshot<CharterSnapshotValues>('charter');
  if (!snap) return null;
  // 시계가 앞서 있던 기기에서 찍힌 저장본(지금보다 1분 넘게 뒤)은 나이를 알 수 없다 → 지난 것으로 본다. 기한이 지난 것은 loadWizardSnapshot 이 지운다.
  if (snap.ts - Date.now() > 60_000) { clearWizardSnapshot('charter'); return null; }
  // 손님 정보를 뺀 뒤에 본다 — 주소로 찾은 곳만 골랐던 저장본은 이어 갈 것이 남지 않는다.
  const stored = snap.values && snap.values.state;
  // 편명 칸이 있는 저장본은 2026-12-23 전 것이다(적었다 지웠으면 ''). 터미널을 손님이 골랐는지 조회가 골랐는지 몰라 다시 고르게 한다.
  if (stored && stored.airport && typeof stored.airport.flightNumber === 'string') stored.airport.terminalLookedUp = true;
  const draft = stored ? charterDraft(stored, snap.values.manualKm, snap.step, snap.values.stopsRemoved) : null;
  if (!draft || !hasCharterChoices(draft.state, draft.manualKm) || (draft.state.service as string | undefined) === 'kpop_shuttle') {
    clearWizardSnapshot('charter');
    return null;
  }
  const { step, ...values } = draft;
  saveWizardSnapshot('charter', values, step, snap.ts);
  return { step, values, ts: snap.ts };
}

/** 기한이 지나면 위저드를 통째로 새로 연다 — 고른 것·연락처·동의·이어하기 창이 모두 처음으로 돌아간다. */
export function CharterWizard({ onExpire, ...props }: CharterWizardProps) {
  const { user } = useAuth();
  const [visit, setVisit] = useState<{ n: number; returning?: CharterWizardProps['returning']; left?: LeftScreen; leftPayment?: boolean }>(
    { n: 0, returning: props.returning, leftPayment: props.leftPayment });
  const startOver = useCallback(() => { onExpire?.(); setVisit(({ n }) => ({ n: n + 1 })); }, [onExpire]);
  // 30분 넘게 비운 화면은 새로 연다. 결제 화면의 "수정"과 같은 길이라 여정만 남고 연락처·주소·동의는 다시 받는다.
  const leave = (back: NonNullable<CharterWizardProps['returning']>, own: LeftScreen['own']) => {
    setVisit(({ n }) => ({ n: n + 1, returning: back, left: { own } }));
    setAccountAsked(!!user);
  };
  // 비운 사이 로그인이 남아 있으면 지금 손님의 계정인지부터 묻는다 — 답하기 전에는 위저드가 없어 그 계정의 이름·번호를 채우지도, 그 계정으로 예약하지도 않는다(Astra 2b413b56).
  const [accountAsked, setAccountAsked] = useState(!!props.leftPayment && !!user);
  if (accountAsked && !user) setAccountAsked(false); // 로그아웃했다 — 이제 새로 로그인하는 사람은 지금 손님이다
  if (accountAsked && user) return <AccountQuestion email={user.email} language={props.language || 'en'} leftPayment={!!visit.leftPayment} onMine={() => setAccountAsked(false)} />;
  return <WizardVisit key={visit.n} {...props} returning={visit.returning} left={visit.left} leftPayment={visit.leftPayment} onLeave={leave} onExpire={startOver} />;
}

/** 자리를 비워 손님 정보를 치운 화면은 이 탭이 쓰던 저장본(own)을 이어받는다. */
interface LeftScreen { own: { current: OwnSnapshot } }

const LEFT_NOTICE: Record<string, string> = {
  ko: '화면을 30분 넘게 비워 두셔서 연락처와 직접 찾은 주소를 지웠어요. 고른 일정은 그대로예요.',
  en: 'This screen was left for over 30 minutes, so we cleared the contact details and any address you searched for. Your trip choices are still here.',
  ja: '30分以上操作がなかったため、連絡先と検索した住所を消しました。選んだ日程はそのままです。',
  zh: '页面超过30分钟没有操作，我们已清除联系方式和您搜索的地址。已选的行程仍然保留。',
};
const LEFT_PAYMENT_NOTICE: Record<string, string> = {
  ko: '이미 결제하셨다면 다시 결제하지 마세요. 확인 메일이 오지 않았거나, QR로 송금하고 아직 알리지 못하셨다면 연락 주세요:',
  en: 'If you already paid, please do not pay again. If no confirmation email arrived, or you sent a QR transfer and have not reported it yet, contact us:',
  ja: 'すでにお支払い済みの場合は、もう一度お支払いしないでください。確認メールが届かない場合や、QRで送金してまだご連絡いただいていない場合はこちらへ:',
  zh: '如果您已付款，请不要再次付款。如果没有收到确认邮件，或已通过二维码转账但尚未告知我们，请联系：',
};

const ACCOUNT_QUESTION: Record<string, { ask: (email: string) => string; mine: string; notMine: string; failed: string }> = {
  ko: { ask: (e) => `이 기기는 ${e} 계정으로 로그인되어 있어요. 본인 계정인가요?`, mine: '네, 제 계정이에요', notMine: '아니요, 로그아웃할게요', failed: '로그아웃하지 못했어요. 다시 눌러 주세요.' },
  en: { ask: (e) => `This device is signed in as ${e}. Is this your account?`, mine: 'Yes, it is mine', notMine: 'No, sign out', failed: 'Sign-out did not work. Please try again.' },
  ja: { ask: (e) => `この端末は ${e} でログイン中です。ご本人のアカウントですか？`, mine: 'はい、私のアカウントです', notMine: 'いいえ、ログアウトします', failed: 'ログアウトできませんでした。もう一度お試しください。' },
  zh: { ask: (e) => `此设备当前登录的账号是 ${e}。这是您的账号吗？`, mine: '是，这是我的账号', notMine: '不是，退出登录', failed: '退出登录失败，请重试。' },
};

/** 앞 손님의 주소를 다음 손님에게 다 보이지 않는다 — 본인은 첫 글자와 도메인으로 알아본다. */
const hiddenEmail = (email: string | null | undefined) => (email && email.includes('@') ? `${email[0]}•••${email.slice(email.indexOf('@'))}` : '•••');

function LeftNotice({ language, leftPayment }: { language: string; leftPayment: boolean }) {
  return (
    <p role="status" className="charter-funnel-note mb-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[13px] text-white/70">
      {LEFT_NOTICE[language] || LEFT_NOTICE.en}
      {leftPayment && <> {LEFT_PAYMENT_NOTICE[language] || LEFT_PAYMENT_NOTICE.en} <a href="https://wa.me/821087140611" target="_blank" rel="noopener noreferrer" className="underline">WhatsApp</a></>}
    </p>
  );
}

function AccountQuestion({ email, language, leftPayment, onMine }: { email: string | null | undefined; language: string; leftPayment: boolean; onMine: () => void }) {
  const text = ACCOUNT_QUESTION[language] || ACCOUNT_QUESTION.en;
  const [failed, setFailed] = useState(false);
  const signOutHere = async () => {
    setFailed(false);
    try {
      const [{ signOut }, { auth }] = await Promise.all([import('firebase/auth'), import('@/lib/firebase-auth')]);
      await signOut(auth);
    } catch (e) {
      console.warn('[CharterWizard] sign-out failed:', e);
      setFailed(true);
    }
  };
  return (
    <div className="mx-auto max-w-xl py-4">
      <LeftNotice language={language} leftPayment={leftPayment} />
      <p className="charter-funnel-body mb-3 text-sm text-white/80">{text.ask(hiddenEmail(email))}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onMine} className="charter-funnel-action-secondary min-h-[44px] rounded-xl border border-white/12 bg-white/[0.05] px-4 text-sm font-semibold text-white/85">{text.mine}</button>
        <button type="button" onClick={signOutHere} className="charter-funnel-action-secondary min-h-[44px] rounded-xl border border-white/12 bg-white/[0.05] px-4 text-sm font-semibold text-white/85">{text.notMine}</button>
      </div>
      {failed && <p role="alert" className="charter-funnel-note mt-2 text-xs text-amber-300/80">{text.failed}</p>}
    </div>
  );
}

function WizardVisit({ initialState, onComplete, returning = null, language = 'en', onExpire, onLeave, left, leftPayment = false }: CharterWizardProps & {
  onExpire: () => void; left?: LeftScreen; onLeave: (back: NonNullable<CharterWizardProps['returning']>, own: LeftScreen['own']) => void;
}) {
  // 2026-05-10 (B9-35 잔여): 마운트 시 24h 이내 미완 snapshot 있으면 modal 노출.
  // initialState (caller 가 명시 prefill) 이 있으면 snapshot 무시 — caller intent 우선.
  // 저장본은 어느 길로 열든 한 번 읽는다 — 옛 저장본의 손님 정보를 그때 지운다.
  const [resumable] = useState(() => {
    const snap = loadCharterSnapshot();
    return returning || (initialState && Object.keys(initialState).length > 0) ? null : snap;
  });
  const initialSnap = resumable && resumable.values;

  const [startState] = useState<WizardState>(() => {
    const filtered = Object.fromEntries(
      Object.entries(initialState ?? {}).filter(([, v]) => v !== undefined),
    );
    return clearInvalidEndDate({ ...INITIAL_WIZARD_STATE, ...filtered });
  });
  const [state, setState] = useState<WizardState>(returning ? returning.values.state : startState);
  const [currentStep, setCurrentStep] = useState(returning ? Math.min(5, returning.step) : 1);
  // 저장본에서 뺀 경유지를 다시 넣으라는 안내 — 3단계를 지나갈 때까지 남는다(저장본에도).
  const [stopsRemoved, setStopsRemoved] = useState(!!returning && !!returning.values.stopsRemoved);
  // user — 6단계 가입 유도 카드 노출 판단(!user) + 프로필 prefill. (구 로그인 게이트는 2026-06-19 제거)
  const { user } = useAuth();
  // 사용자 manual km override — Geocoding 실패 또는 직접 보정.
  const [manualKm, setManualKm] = useState<number | null>(returning ? returning.values.manualKm : null);
  // 2026-06-30 트립닷컴식 예약정보 (SMS 인증 제거 운영자): Step 5 결제 직전 약관 동의.
  //   세션 상태 — snapshot(WizardState)에 저장 안 함(매 결제마다 재동의).
  const [termsAgreed, setTermsAgreed] = useState<boolean>(false);
  // 2026-06-29 마케팅(선택) 동의 — 약관과 독립. canAdvance(case5/case6) 게이트에 절대 미포함
  //   (미동의해도 결제 진행). onComplete 로 결제 패널 → capture body 보존.
  const [marketingConsent, setMarketingConsent] = useState<boolean>(false);
  // 2026-11-22 보호자 동의(만 14세 미만) — 약관처럼 세션 상태(snapshot 미저장, 다시 오면 다시 동의).
  //   Step5 재마운트 복원 + 결제 패널의 예약 memo 기록용. 결제 게이트는 여전히 termsAgreed 하나.
  const [guardian, setGuardian] = useState<GuardianConsent | null>(null);
  // Resume modal — 사용자가 '이어서/새로 시작' 결정할 때까지 main snapshot 보존.
  const [resumeOpen, setResumeOpen] = useState<boolean>(!!initialSnap);

  // FEATURE_CHARTER_WAYPOINTS: 경유지 좌표 → /api/charter-route-km 경로 km. 견적/영수증에 주입해
  //   표시가==청구가(백 createPaypalOrder 도 동일 좌표 재조회). 무경유/플래그OFF = routeKm null(무영향).
  const { routeKm } = useCharterRouteKm(state);
  const { quote, loading, geocodingFailed, distanceSource } = useQuoteCalculator(state, manualKm, routeKm);

  // 차터 견적 퍼널 계측 — 동의 상태까지 다루므로 훅으로 분리했다(주석·규칙은 그 파일에).
  useCharterFunnelTracking({
    currentStep,
    quoteReady:
      currentStep >= 6 && !!quote && (quote.needsCustomQuote || quote.subtotalKRW > 0),
    vehicleType: state.vehicle || '',
    // 이어하기 모달이 떠 있는 동안은 currentStep 이 아직 1 이다(복원 전). 그대로 찍으면
    // 5단계를 이어받은 세션에 1단계까지 함께 기록돼 이탈률이 부풀려진다.
    paused: resumeOpen,
  });

  // 2026-06-11 가입 프로필 prefill — customerName/customerPhone 빈 필드만 (메신저는 프로필 미수집 → 무변경).
  // resume 결정 전(resumeOpen)엔 주입 안 함(snapshot 복원 충돌 방지) + 마운트당 1회 + fill-only-empty(사용자/snapshot 안 덮음).
  const { profile: prefillProfile } = useUserProfile();
  const profilePrefilled = useRef(false);
  useEffect(() => {
    if (profilePrefilled.current || !prefillProfile || resumeOpen) return;
    profilePrefilled.current = true; // 프로필 도착 + resume 결정 후 1회만 (critique #4)
    setState((prev) => mergeProfileDefaults(prev, {
      customerName: prefillProfile.name || prefillProfile.nickname,
      customerPhone: normalizeProfilePhone(prefillProfile.phone, prefillProfile.countryCode),
    }, ['customerName', 'customerPhone']));
  }, [prefillProfile, resumeOpen]);

  // 2026-07-26: 위 prefill 이 읽는 값을 쓰는 코드가 없어 매 예약마다 재입력이었다 → 저장 배선.
  useProfileContactSync(state.customerPhone);

  // 2026-12-23: 손님이 뭔가 고르거나 다음 단계로 간 뒤부터 저장한다. 한 번 시작하면 고른 것을 다시 지워도
  //   계속 저장한다 — 지우기 전 저장본이 남아 다음에 창으로 뜨지 않게.
  const [started, setStarted] = useState(false);
  if (!started && (currentStep > 1 || hasCharterChoices(state, manualKm, startState))) setStarted(true);

  // Resume modal 이 떠 있는 동안은 저장하지 않는다 → 사용자가 '새로 시작' 누르기 전까지 원본 snapshot 유지.
  const draft = useMemo(() => {
    const { step, ...values } = charterDraft(clearInvalidEndDate(state), manualKm, currentStep, stopsRemoved);
    return { step, values };
  }, [state, manualKm, currentStep, stopsRemoved]);
  // 이 화면이 이어받거나 쓴 저장본 — 다른 탭에서 나중에 고른 일정을 덮거나 지우지 않게.
  //   "수정"으로 돌아왔을 때 저장본 자리는 결제로 넘어가며 비웠거나 다른 탭의 것이다(raw: '') → 손님이 여정을 바꿔야 다시 쓴다.
  const [own] = useState(() => left?.own || ({ current: { ...ownSnapshot('charter', draft.values, !!resumable), ...(returning ? { raw: '' } : {}) } }));
  // 손님이 단계 안의 칸이나 단추를 마지막으로 손댄 때 — 저장 시각도 이것이다. 이어서 하기, 단계 이동, 결제 화면에서 돌아오기, 프로필·조회가 채운 값으로는
  //   늘어나지 않는다. 24시간이 지나면 열어 둔 화면도 처음으로 돌린다.
  const [touchedAt, setTouchedAt] = useState(() => (returning ? returning.ts : resumable ? resumable.ts : Date.now()));
  const touch = useTripExpiry(touchedAt, setTouchedAt, onExpire);
  useTripIdle(touchedAt, () => onLeave({ values: draft.values, step: Math.min(5, draft.step), ts: touchedAt }, own),
    !resumeOpen && (!!user || hasGuestDetails(state)));
  useWizardPersistence<CharterSnapshotValues>('charter', draft.values, draft.step, started && !resumeOpen, touchedAt, own);

  // Resume modal summary — origin → service → destination · pax 압축. snapshot 의 핵심만.
  // Not memoized: non-EN locales load after first render (useLanguage re-renders the page
  //   when they arrive) and a memo keyed on [snapshot, language] kept the EN service name.
  const resumeSummary = (() => {
    if (!initialSnap) return '';
    const s = initialSnap.state;
    const parts: string[] = [];
    // 2026-12-08: raw codes (SEL_METRO · day tour · seoul-city) leaked into this modal —
    //   same display names as the summary rows below.
    if (s.origin) parts.push(s.originName || s.originAddress || s.originCustom || originCodeLabel(s.origin, language));
    if (s.service) parts.push(serviceModeLabel(s.service, language) || s.service);
    if (s.destName || s.destAddress || s.destinationCustom || s.destinationKey) {
      parts.push(s.destName || s.destAddress || s.destinationCustom || resolveDestinationKeyLabel(s.destinationKey, language));
    }
    if (s.paxCount && s.paxCount > 0) {
      const paxUnit = language === 'ko' ? '명' : language === 'ja' ? '名' : language === 'zh' ? '人' : 'pax';
      parts.push(`${s.paxCount} ${paxUnit}`);
    }
    return parts.join(' · ');
  })();

  function handleResumeContinue() {
    // 누른 지금의 저장본을 다시 읽는다. 창을 띄워 둔 사이 만료됐거나 다른 탭에서 지웠으면 처음부터 시작한다.
    const snap = loadCharterSnapshot();
    if (!snap) { handleResumeRestart(); return; }
    const { state: saved, manualKm: savedKm, stopsRemoved: savedStops } = snap.values;
    setState(clearInvalidEndDate(saved));
    setManualKm(savedKm);
    setStopsRemoved(!!savedStops);
    // CRITICAL-2 fix (2026-06-29, SMS 인증 제거 2026-06-30): Step6(결제) 복원 금지 — 약관 동의는
    //   비저장이라 resume 시 false. Step6 직행하면 case6 게이트(약관)에 막히지만, 사용자가 Step5 로
    //   되돌아가 재동의해야 하는 혼란 방지 위해 복원을 Step5(약관 수집)로 클램프 — resume 시 항상
    //   약관 재동의 후 결제. (Math.min(5) 클램프 무수정 유지 — CRITICAL-2 보존.)
    const initialSnapStep = snap.step || 1;
    const step = Math.max(1, Math.min(5, initialSnapStep));
    setCurrentStep(step);
    setTouchedAt(snap.ts);
    own.current = ownSnapshot('charter', snap.values, true);
    setResumeOpen(false);
  }
  function handleResumeRestart() {
    clearOwnSnapshot('charter', own.current);
    touch();
    setResumeOpen(false);
  }

  const patch = useCallback((p: Partial<WizardState>) => {
    setState(prev => {
      const next = { ...prev, ...p };
      // 종료일 직접 입력 중에는 지우지 않는다 (입력 완료 시 blur 에서 처리)
      return 'startDate' in p || 'service' in p ? clearInvalidEndDate(next) : next;
    });
  }, []);

  // Bus 는 InquiryForm 진행 — wizard 내 결제 X. (staria/staria_9/sprinter 는 결제/견적 경로.)
  const isInquiryVehicle = state.vehicle === 'bus';

  const canAdvance = useCallback(() => {
    switch (currentStep) {
      case 1: {
        // 'CUSTOM' 출발지 — AddressAutocomplete 가 좌표 확정해야 advance 가능 (자유 입력 폐기).
        if (state.origin === 'CUSTOM') {
          return typeof state.originLat === 'number' && typeof state.originLng === 'number';
        }
        return !!state.origin;
      }
      case 2: return !!state.service;
      case 3: {
        // destinationKey (권역 카드) 또는 confirmed 좌표 — 자유 텍스트만 있는 경우는 차단 (자유 입력 폐기).
        if (state.destinationKey) return true;
        return typeof state.destLat === 'number' && typeof state.destLng === 'number';
      }
      case 4: return !!state.paxCount && state.paxCount >= 1 && !!state.vehicle;
      case 5: {
        if (!state.startDate) return false;
        // 핵심 코스가 쉬는 날(DMZ 월요일·평일 공휴일)은 서버도 거절한다 — 여기서 먼저 막는다.
        if (isClosedDay(resolveProductType(state).productType, state.startDate)) return false;
        // PR-W4 (이슈 35): 픽업 시각은 Step 3 select 입력. INITIAL_WIZARD_STATE 가 09:00 기본값.
        if (!state.pickupTime && !state.startTime) return false;
        // 2026-07-28: 마감(전세차량 1h / 투어 8h) 초과면 진행 차단.
        //   이전에는 amber 배너만 띄우고 결제까지 통과시켜, 서버가 400 으로 되받는 흐름이었다.
        if (isPastCutoff(
          resolveProductType(state).productType,
          state.startDate,
          state.pickupTime ?? state.startTime ?? '',
        )) return false;
        if (!charterHasGuestName(state)) return false;
        // 2026-06-07: 약한 ≥7자리 → 투어와 동일 형식검증(isValidInternationalPhone, 8~15자리).
        // 기사 배차 연락이 닿는 번호 보장 (오타·가짜번호 차단). 통합 예약정보 정책.
        if (!isValidInternationalPhone(state.customerPhone ?? '')) return false;
        // 2026-12-23: 화면에 필수(*)로 보이는 이메일·만나는 곳이 비어도 결제까지 갔다 → 같이 막는다.
        //   이메일 꼴은 서버와 같은 함수로 본다 — 서버가 버리는 주소(guest)면 확인 메일이 PayPal 주소로 간다.
        if (!cleanContactEmail(state.customerEmail) || !(state.meetingPlace || '').trim()) return false;
        // 2026-06-30 트립닷컴식 예약정보 (SMS 인증 제거 운영자): 결제 직전 약관 동의 필수.
        if (!termsAgreed) return false;
        if (state.service === 'airport_transfer') {
          if (state.origin === 'ICN' && !state.airport?.terminal) return false;
        }
        if (state.service === 'multi_day') {
          if (!state.endDate) return false;
          if (state.startDate && state.endDate < state.startDate) return false;
          if (!state.lodgingLocation) return false;
        }
        return true;
      }
      case 6: {
        if (isInquiryVehicle) return false; // InquiryForm 자체에 submit CTA — wizard nav 결제 비활성.
        // CRITICAL-2 fix (2026-06-29, SMS 인증 제거 2026-06-30): 약관 게이트가 case5 에만 있으면
        //   resume 로 Step6 직행 시 약관 미검증 결제 가능(termsAgreed 비저장→false 인데 case6 통과).
        //   case5 와 동일 약관 게이트를 결제 진입 case6 에도 적용 (이 줄 보존 — CRITICAL-2).
        if (!termsAgreed) return false;
        if (isClosedDay(resolveProductType(state).productType, state.startDate)) return false;
        if (!quote) return false;
        if (quote.needsCustomQuote) return true;
        return quote.subtotalKRW > 0;
      }
      default: return false;
    }
  }, [currentStep, state, quote, isInquiryVehicle, termsAgreed]);

  // 2026-12-08: a reader-driven step change brings the new step's top back on screen
  //   (phones tap the fixed Next after scrolling down to the cards). Resume never sets
  //   this, so restoring a saved charter does not move the page.
  const stepTopRef = useRef<HTMLElement>(null);
  const revealOnStepRef = useRef(false);
  // 공연 전용 밴 링크(/charter#concert-van)로 온 손님에게는 저장된 견적을 바로 묻지 않는다 — 견적 화면까지 올라왔을 때 묻는다.
  const [atConcert, setAtConcert] = useState(() => CONCERT_VAN_ON && (window.location.hash === '#concert-van' || isOldConcertLink(new URLSearchParams(window.location.search))));
  useEffect(() => {
    if (!atConcert) return;
    const reached = () => { if ((stepTopRef.current?.getBoundingClientRect().bottom || 0) > window.innerHeight / 2) setAtConcert(false); };
    window.addEventListener('scroll', reached, { passive: true });
    return () => window.removeEventListener('scroll', reached);
  }, [atConcert]);
  const moveToStep = (n: number) => {
    if (n !== currentStep) revealOnStepRef.current = true;
    setCurrentStep(n);
  };
  // Layout effect: the first visit to a lazy step hides the whole wizard behind the page's
  //   Suspense fallback; layout effects run again when it shows, and revealStepTop says
  //   false while it is still hidden, so the flag waits for the visible commit.
  useLayoutEffect(() => {
    if (revealOnStepRef.current && revealStepTop(stepTopRef.current)) revealOnStepRef.current = false;
  }, [currentStep]);

  const goNext = () => {
    // 2026-06-19 (운영자 B 결정): 하드 로그인 게이트 제거 — 비로그인도 견적(6단계) 본다.
    // 강제 리드캡처 대신 6단계 "가입하면 최대 10% 할인" 카드로 소프트 유도("가입유도 하되 게스트 가능").
    if (currentStep === 3) setStopsRemoved(false); // 안내를 보고 지나갔다
    moveToStep(Math.min(6, currentStep + 1));
  };
  const goPrev = () => moveToStep(Math.max(1, currentStep - 1));

  // 모바일(<768px) 전용 sticky 바 — 기존 useIsMobile 훅(=max-width:767px) 재사용(데스크탑 미렌더).
  const isMobile = useIsMobile();
  // 결제 진입 핸들러 — 인플로우 결제 버튼과 sticky 바가 동일 로직 공유(중복/게이트 복제 방지).
  //   clearWizardSnapshot + onComplete(state, consent) — canAdvance(case6)가 약관 동의 이미 보장.
  const handleProceedPayment = useCallback(() => {
    clearOwnSnapshot('charter', own.current);
    onComplete?.(state, { termsAgreed, marketingConsent, guardian }, manualKm, Date.now()); // 결제를 누른 것도 손댄 것이다
  }, [state, termsAgreed, marketingConsent, guardian, manualKm, onComplete, own]);
  // sticky 바 가격 — quote.subtotalKRW 파생값 재사용(재계산 X). 결제가능 견적일 때만 노출,
  //   custom/미산출이면 null → 가격 숨김(formatPrice SSOT 포맷터, P311 표시가=청구가).
  const stickyAmountKRW = quote && !quote.needsCustomQuote && quote.subtotalKRW > 0 ? quote.subtotalKRW : null;

  const i18n = getWizardI18n(language);
  const STEP_LABELS = [i18n.step1, i18n.step2, i18n.step3, i18n.step4, i18n.step5, i18n.step6];
  const stepHelp = STEP_HELP[language] || STEP_HELP.en;
  const summaryRows = [
    {
      label: language === 'ko' ? '출발' : language === 'ja' ? '出発' : language === 'zh' ? '出发' : 'Pickup',
      // 2026-10-24: 출발 코드(ICN·SEL_METRO 등)를 raw 로 보이지 않게 — Step1 카드와 같은 이름(originCodeLabel).
      value: compactValue(state.originName || state.originAddress || state.originCustom || originCodeLabel(state.origin, language), '-'),
    },
    {
      label: language === 'ko' ? '서비스' : language === 'ja' ? 'サービス' : language === 'zh' ? '服务' : 'Service',
      // 2026-10-24: airport_transfer 류 키 대신 Step2 카드 라벨(serviceModeLabel).
      value: compactValue(serviceModeLabel(state.service, language), '-'),
    },
    {
      label: language === 'ko' ? '도착' : language === 'ja' ? '目的地' : language === 'zh' ? '目的地' : 'Destination',
      // 🔴 2026-08-19: destinationKey 를 raw 로 보여주면(매트릭스 UPPER_SNAKE·공항픽업 kebab-case
      //   키) ko/en 포함 전 언어에서 코드가 그대로 샌다 — Step3(destinationDisplayLabels)와 같은
      //   사전으로 먼저 풀고, destName/destAddress/destinationCustom 이 있으면 그게 우선이다.
      value: compactValue(
        state.destName || state.destAddress || state.destinationCustom
          || resolveDestinationKeyLabel(state.destinationKey, language),
        '-',
      ),
    },
      {
        label: language === 'ko' ? '인원/차량' : language === 'ja' ? '人数/車両' : language === 'zh' ? '人数/车型' : 'Party / car',
      value: `${state.paxCount || '-'} ${language === 'ko' ? '명' : language === 'ja' ? '名' : language === 'zh' ? '人' : 'pax'} · ${vehicleSummaryLabel(state.vehicle, language)}`,
      },
    {
      label: language === 'ko' ? '일정' : language === 'ja' ? '日程' : language === 'zh' ? '日期' : 'Date',
      value: compactValue(`${state.startDate || ''}${state.pickupTime ? ` ${state.pickupTime}` : ''}${charterEndDateSuffix(state)}`, '-'),
    },
  ];
  // 🔧 2026-07-18 재점검: USD 표시는 실제 청구 공식(고정환율 1400 + 정수 반올림 = createPaypalOrder
  //   usesFixedUsdRate)과 동일하게. 이전 formatPrice 는 표시환율(1430)이라 같은 화면의 Step6
  //   영수증·실청구 $ 와 ~2.1% 어긋났다. ja/zh 참고 환산은 유지(실 결제는 USD).
  const stickyUsdFixed = stickyAmountKRW != null ? `$${charterUsdFromKrw(stickyAmountKRW).toLocaleString('en-US')}` : null;
  // 마감 칩 — 고른 상품의 실제 마감시간. 아직 상품이 안 정해졌으면 이 위저드의 기본군(전세차량)
  //   값을 쓴다. 당일투어 **패키지**를 고르면 투어(8h)로 바뀐다.
  const cutoffProductType = resolveProductType(state).productType;
  // 5단계부터는 본문(Step5DateOptions)·실제 판정과 같은 식 — 버스처럼 상품이 안 정해져도 8h 로 맞춘다(표시만).
  const cutoffHours = (cutoffProductType || currentStep >= 5) ? getCutoffHours(cutoffProductType) : CHARTER_VEHICLE_CUTOFF_HOURS;
  const cutoffChipLabel = language === 'ko' ? `${cutoffHours}시간 전 마감`
    : language === 'ja' ? `${cutoffHours}時間前締切`
    : language === 'zh' ? `提前${cutoffHours}小时截止`
    : `${cutoffHours}h cutoff`;
  const desktopAmount = stickyAmountKRW != null ? stickyUsdFixed : null;

  // 모바일은 하단 패딩 96px 확보(고정 sticky 바가 인플로우 nav/마지막 입력 가리지 않게). 데스크탑 무패딩.
  return (
    <div className="charter-funnel-wizard mx-auto w-full max-w-6xl px-0 py-2.5 sm:px-4 sm:py-6 lg:py-8" style={isMobile ? { paddingBottom: 88 } : undefined}>
      <div className="grid gap-2.5 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <section ref={stepTopRef} className="min-w-0 scroll-mt-20">
          <div className="charter-funnel-step-nav mb-2 overflow-hidden rounded-[10.8px] border border-white/[0.12] bg-white/[0.04] p-2 sm:mb-5 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="charter-funnel-step-badge coco-step-badge inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] sm:gap-2 sm:px-3 sm:py-1.5 sm:text-[11px]">
                <Sparkles className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                {i18n.stepOf} {currentStep} / {STEP_LABELS.length}
              </div>
              <div className="charter-funnel-trust-chips hidden items-center gap-3 text-[11px] font-semibold text-white/70 sm:flex">
                {!isInquiryVehicle && <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-[#00D28C]" /> PayPal</span>}
                <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3.5 w-3.5 text-[#C4956A]" /> {cutoffChipLabel}</span>
              </div>
            </div>

            {/* 가이드 p.6 점+체크 스테퍼 — 위자드와 동일 공용 CocoStepper (완료 스텝만 클릭 이동, 기존 게이트 동일) */}
            <div className="mt-2 sm:mt-4">
              <CocoStepper
                current={currentStep - 1}
                total={STEP_LABELS.length}
                labels={STEP_LABELS}
                onStepClick={(i) => moveToStep(i + 1)}
              />
            </div>
          </div>

          {/* relative z-10: backdrop-blur makes this panel a stacking context, so the address dropdown inside it
              cannot rise above later siblings by itself. The disabled Next button below (opacity < 1) painted over
              the dropdown rows. Colour, size and position stay the same. */}
          <div onChangeCapture={touch} onClickCapture={(e) => { if (isTripButton(e.target)) touch(); }}
            className="charter-funnel-step-panel relative z-10 rounded-[16px] border border-white/10 bg-[#0B1020]/85 p-2.5 shadow-[0_12px_34px_rgba(0,0,0,0.26)] backdrop-blur-xl sm:rounded-[30px] sm:p-7 sm:shadow-[0_24px_90px_rgba(0,0,0,0.34)] lg:p-8">
            <div className="mb-2.5 flex flex-col gap-1 sm:mb-7 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
              <div>
                <h2 className="charter-funnel-step-heading text-[18px] font-black leading-tight text-white sm:text-[28px]">
                  {STEP_LABELS[currentStep - 1]}
                </h2>
                <p className="charter-funnel-step-help mt-0.5 max-w-2xl text-[11px] leading-relaxed text-white/70 sm:mt-2 sm:text-sm">
                  {stepHelp[currentStep - 1]}
                </p>
              </div>
              {desktopAmount && (
                <div className="hidden rounded-2xl border border-[#B668FC]/25 bg-[#B668FC]/10 px-4 py-3 text-right sm:block">
                  <p className="charter-funnel-caption text-[10px] font-bold uppercase tracking-[0.16em] text-white/70">
                    {language === 'ko' ? '현재 견적' : language === 'ja' ? '現在の見積' : language === 'zh' ? '当前报价' : 'Live quote'}
                  </p>
                  <p className="mt-1 text-lg font-black text-white">{desktopAmount}</p>
                </div>
              )}
            </div>

            {(left || leftPayment) && currentStep === Math.min(5, (returning && returning.step) || 1) && <LeftNotice language={language} leftPayment={leftPayment} />}
            {currentStep === 1 && <Step1Origin      state={state} patch={patch} language={language} />}
            {currentStep === 2 && <Step2Service     state={state} patch={patch} language={language} />}
            {currentStep === 3 && <Step3Destination state={state} patch={patch} language={language} stopsRemoved={stopsRemoved} />}
            {currentStep === 4 && <Step4PaxVehicle  state={state} patch={patch} language={language} />}
            {currentStep === 5 && (
              /* 2026-06-29 (방법 A): Step 5 고객정보 UI 를 BookingInfoForm 으로 통합 (Step5DateOptions 내부).
                 약관은 termsAgreed SSOT 단일 — BookingInfoForm 의 "모두 동의" 와 동기 (externalAgreeAll).
                 #1012 항공편 자동조회(/api/flight-status)는 Step5DateOptions 가 보존(flightLookupSlot).
                 결제·가격 엔진·canAdvance 게이트(termsAgreed)는 무수정 그대로.
                 SMS 본인인증(BookingConsent)은 제거 (2026-06-30 운영자 결정) — footerSlot 미전달. */
              <Step5DateOptions
                state={state}
                patch={patch}
                language={language}
                quote={quote}
                termsAgreed={termsAgreed}
                onTermsChange={setTermsAgreed}
                onMarketingChange={setMarketingConsent}
                guardian={guardian}
                onGuardianChange={setGuardian}
              />
            )}
            {currentStep === 6 && (
              isInquiryVehicle ? (
                // Bus — 가격 카드 대신 상담 폼.
                <InquiryForm
                  vehicle="bus"
                  state={state}
                  language={language}
                />
              ) : (
                <div className="space-y-4">
                  {loading && (
                    <div className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white/70">
                      <Loader2 className="w-4 h-4 animate-spin" /> Geocoding...
                    </div>
                  )}
                  {distanceSource && !loading && (
                    <p className="charter-funnel-note rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/70">
                      {language === 'ko' ? '거리 출처' : language === 'ja' ? '距離ソース' : language === 'zh' ? '距离来源' : 'Distance source'}:{' '}
                      <span className="text-white/85">{distanceSourceLabel(distanceSource, language)}</span>
                    </p>
                  )}
                  <Step6Quote quote={quote} state={state} routeKm={routeKm} language={language} />
                  {/* 2026-06-19 (운영자 B): 비로그인 게스트에게 견적은 보여주되 가입 시 최대 10% 할인 소프트 유도. */}
                  {!user && (
                    <div className="rounded-2xl border border-[#B668FC]/40 bg-gradient-to-br from-[#B668FC]/15 to-[#FF6B9D]/10 p-4">
                      <p className="text-sm font-bold text-white mb-1">🎁 {CARROT_TITLE[language] || CARROT_TITLE.en}</p>
                      <p className="charter-funnel-body text-xs text-white/70 mb-3 leading-relaxed">{CARROT_BODY[language] || CARROT_BODY.en}</p>
                      <button
                        type="button"
                        onClick={() => void signInWithGoogle()}
                        className="charter-funnel-action w-full rounded-xl py-3 text-sm font-bold text-white transition-all active:scale-[0.99]"
                        style={{ background: 'var(--ec-button-primary-bg, #c9b8ff)', color: 'var(--ec-button-primary-fg, #0a0b14)' }}
                      >
                        {CARROT_CTA[language] || CARROT_CTA.en}
                      </button>
                    </div>
                  )}
                  {geocodingFailed && (
                    <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
                      <p className="text-sm text-amber-200/85 mb-2">⚠ {geocodingFailedLabel(language)}</p>
                      <label htmlFor="charter-manual-km" className="charter-funnel-field-label block text-xs text-white/60 mb-1">{manualKmLabel(language)}</label>
                      <input
                        id="charter-manual-km"
                        type="number"
                        min={1}
                        value={manualKm ?? ''}
                        onChange={e => {
                          const n = Number(e.target.value);
                          setManualKm(Number.isFinite(n) && n > 0 ? n : null);
                        }}
                        className="charter-funnel-control min-h-[44px] w-32 px-3 py-2 rounded-lg border border-white/15 bg-white/[0.04] text-white/85 text-sm outline-none focus:border-[#B668FC]/40"
                      />
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          <div className="mt-5 hidden gap-3 sm:flex">
            {currentStep > 1 && (
              <button
                type="button"
                onClick={goPrev}
                className="charter-funnel-action-secondary flex-1 rounded-2xl border border-white/15 py-4 text-sm font-bold text-white/70 transition-colors hover:bg-white/5 flex items-center justify-center gap-2"
              >
                <ChevronLeft className="w-4 h-4" /> {i18n.prev}
              </button>
            )}
            {currentStep < 6 && (
              <button
                type="button"
                onClick={goNext}
                disabled={!canAdvance()}
                className="charter-funnel-action flex-[1.35] rounded-2xl py-4 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-40 flex items-center justify-center gap-2 transition-all"
                style={{ background: 'var(--ec-button-primary-bg, #c9b8ff)', color: 'var(--ec-button-primary-fg, #0a0b14)' }}
              >
                {i18n.next} <ChevronRight className="w-4 h-4" />
              </button>
            )}
            {currentStep === 6 && onComplete && !isInquiryVehicle && (
              <button
                type="button"
                onClick={handleProceedPayment}
                disabled={!canAdvance()}
                className="charter-funnel-action flex-[1.35] rounded-2xl py-4 text-sm font-black text-white disabled:opacity-40 flex items-center justify-center gap-2"
                style={{ background: '#0070BA' }}
              >
                {i18n.payProceed}
              </button>
            )}
          </div>
        </section>

        <aside className="hidden lg:block">
          <div className="sticky top-24 space-y-4">
            <div className="charter-funnel-summary-panel overflow-hidden rounded-[28px] border border-white/10 bg-white/[0.045] shadow-[0_24px_80px_rgba(0,0,0,0.28)] backdrop-blur-xl">
              <div className="border-b border-white/10 bg-gradient-to-br from-[#7C5CFC]/18 to-[#EA537E]/10 p-5">
                <div className="charter-funnel-caption flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[#D8C0FF]">
                  <MapPin className="h-3.5 w-3.5" />
                  {language === 'ko' ? '예약 요약' : language === 'ja' ? '予約サマリー' : language === 'zh' ? '预订摘要' : 'Trip summary'}
                </div>
                <p className="mt-2 text-xl font-black leading-tight text-white">
                  {(desktopAmount ? `${desktopAmount} USD` : null) || (isInquiryVehicle ? BUS_SUMMARY_HEAD[language] : null) || (language === 'ko' ? '정보를 선택하면 견적이 나옵니다' : language === 'ja' ? '選択すると見積もりが表示されます' : language === 'zh' ? '选择后即显示报价' : 'Quote appears as you choose')}
                </p>
                {desktopAmount && stickyAmountKRW != null && (
                  <p className="charter-funnel-note mt-1 text-xs text-white/70">{`₩${stickyAmountKRW.toLocaleString('ko-KR')} KRW`}</p>
                )}
              </div>
              <div className="space-y-3 p-5">
                {summaryRows.map((row) => (
                  <div key={row.label} className="charter-funnel-summary-row rounded-2xl border border-white/[0.08] bg-black/10 px-4 py-3">
                    <p className="charter-funnel-caption text-[10px] font-bold uppercase tracking-[0.14em] text-white/70">{row.label}</p>
                    <p className="mt-1 truncate text-sm font-semibold text-white/80">{row.value}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[24px] border border-emerald-400/15 bg-emerald-400/[0.055] p-5">
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 flex-none text-[#00D28C]" />
                <div>
                  <p className="text-sm font-bold text-white">
                    {language === 'ko' ? '현지 운영자가 확인합니다' : language === 'ja' ? '現地運営チームが確認' : language === 'zh' ? '本地团队确认' : 'Checked by our local team'}
                  </p>
                  <p className="charter-funnel-body mt-1 text-xs leading-relaxed text-white/70">
                    {language === 'ko'
                      ? '차량, 기사, 항공편, 수하물 정보를 결제 전 한 번에 맞춥니다.'
                      : language === 'ja'
                      ? '車両、ドライバー、フライト、荷物の情報を決済前にまとめて確認します。'
                      : language === 'zh'
                      ? '车辆、司机、航班、行李信息在支付前一并核对。'
                      : 'Vehicle, driver, flight, and luggage details stay together before checkout.'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 charter-funnel-summary-note-card">
                <Clock3 className="h-4 w-4 text-[#C4956A]" />
                <p className="mt-2 text-xs font-bold text-white charter-funnel-summary-note-value">{cutoffHours}h</p>
                <p className="text-[11px] text-white/70 charter-funnel-summary-note-caption">{language === 'ko' ? '예약 마감' : language === 'ja' ? '予約締切' : language === 'zh' ? '预订截止' : 'booking cutoff'}</p>
              </div>
              {!isInquiryVehicle && (
                <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-4 charter-funnel-summary-note-card">
                  <CreditCard className="h-4 w-4 text-[#B9A4FF]" />
                  <p className="mt-2 text-xs font-bold text-white charter-funnel-summary-note-value">PayPal</p>
                  <p className="text-[11px] text-white/70 charter-funnel-summary-note-caption">{language === 'ko' ? '보안 결제' : language === 'ja' ? '安全な決済' : language === 'zh' ? '安全支付' : 'secure checkout'}</p>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* 모바일(<768px) 전용 sticky 가격+CTA 바 — 기존 핸들러/게이트/라벨 재사용(PayPal 직접 호출 없음).
          Step1~5: goNext(i18n.next). Step6 결제진입: handleProceedPayment(i18n.payProceed) = 인플로우 버튼과 동일.
          Bus/VIP(InquiryForm) Step6 은 자체 CTA → 바 미노출. disabled=!canAdvance()(기존 진행조건 그대로). */}
      {isMobile && onComplete && !(currentStep === 6 && isInquiryVehicle) && (() => {
        const isPayStep = currentStep === 6;
        const barDisabled = !canAdvance();
        const barLabel = isPayStep ? i18n.payProceed : i18n.next;
        const barOnClick = isPayStep ? handleProceedPayment : goNext;
        // 2026-10-07 customer night: 모바일 차터도 다크 셸이므로 바도 다크(#0a0b14 + 헤어라인 + 라벤더 CTA).
        // 가격 표기·핸들러·게이트는 무변경. 결제 진입 버튼은 PayPal 인지색(#0070BA) 유지.
        return (
          <div className="charter-mobile-bar" style={{ position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 1100, padding: '12px 16px calc(12px + env(safe-area-inset-bottom))', background: 'var(--charter-bar-bg, rgba(10,11,20,0.94))', backdropFilter: 'var(--charter-bar-blur, blur(20px))', borderTop: '1px solid var(--charter-bar-line, rgba(255,255,255,0.12))', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              {stickyAmountKRW != null ? (
                <>
                  <div style={{ fontSize: 18, fontWeight: 900, lineHeight: 1.1, color: 'var(--charter-bar-amount, #ffffff)' }}>{`${stickyUsdFixed} USD`}</div>
                  <div style={{ fontSize: 'var(--charter-bar-note-size, 11px)', color: 'var(--charter-bar-note, rgba(255,255,255,0.68))' }}>{`₩${stickyAmountKRW.toLocaleString('ko-KR')} KRW`}</div>
                </>
              ) : (
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--charter-bar-note, rgba(255,255,255,0.68))' }}>{`${currentStep} / 6`}</div>
              )}
            </div>
            <button
              type="button"
              disabled={barDisabled}
              onClick={barOnClick}
              className={barDisabled ? undefined : 'm-cta'}
              style={{ flex: '0 0 auto', minWidth: 150, padding: '14px 20px', border: 'none', borderRadius: 'var(--charter-bar-radius, 999px)', background: barDisabled ? 'var(--charter-bar-off-bg, rgba(201,184,255,0.12))' : (isPayStep ? '#0070BA' : 'var(--charter-bar-go-bg, #c9b8ff)'), color: barDisabled ? 'var(--charter-bar-off-fg, rgba(255,255,255,0.35))' : (isPayStep ? '#fff' : 'var(--charter-bar-go-fg, #0a0b14)'), fontSize: 15, fontWeight: 900, cursor: barDisabled ? 'not-allowed' : 'pointer' }}
            >
              {barLabel}
            </button>
          </div>
        );
      })()}

      <ResumeWizardModal
        open={resumeOpen && !atConcert}
        summary={resumeSummary}
        onContinue={handleResumeContinue}
        onRestart={handleResumeRestart}
      />
    </div>
  );
}

export default CharterWizard;
