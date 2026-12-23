// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestedAiCouponResult } from '../../src/lib/aiCouponPresentation';
import type { PlannerFormValues } from '../../src/components/PlannerForm';

type PaymentProps = { canStartAiCheckout: () => boolean; onPaymentSuccess: (order: string) => void; onVerifiedPayPalFinal: (scope: null, order: string) => boolean; [key: string]: unknown };
const fake = vi.hoisted(() => ({
  user: { uid: 'owner-a', email: 'owner-a@example.invalid' } as { uid: string; email?: string } | null, currentUid: 'owner-a' as string | null,
  loading: false, pending: false, lookup: vi.fn(), paymentProps: [] as PaymentProps[], mounts: 0,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: fake.user, loading: fake.loading }) }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { get currentUser() { return fake.currentUid ? { uid: fake.currentUid } : null; } } }));
vi.mock('@/lib/firebase', () => ({ getRequestedAiCoupon: fake.lookup, signInWithGoogle: vi.fn() }));
vi.mock('@/hooks/useAiPlanNotices', () => ({ useAiPlanNotices: () => ({ notices: fake.pending ? [{}] : [], tabHold: false }) }));
vi.mock('@/lib/aiPlanIssuanceNotice', () => ({ isAiCheckoutHeldInThisTab: () => false, readAiPlanNotices: () => ({ notices: fake.pending ? [{}] : [] }) }));
vi.mock('@/lib/guestReader', () => ({ isGuestAnonEnabled: () => false }));
vi.mock('@/hooks/useFoodMap', () => ({ useFoodMap: () => ({ answer: null, confirmed: false }) })); // 이 파일의 가짜 fetch 는 이용권 창구의 답만 흉내 낸다
vi.mock('@/components/PayPalBookingButton', () => ({ PayPalBookingButton: (props: PaymentProps) => {
  fake.paymentProps.push(props);
  React.useEffect(() => { fake.mounts += 1; }, []);
  return <div data-testid="paypal-provider">PayPal and QR stub</div>;
} }));
import { PurchaseSection } from '../../src/pages/PlannerPage/components/PurchaseSection';
import { translations } from '../../src/i18n';
import { charterPlanPerkCopy } from '../../api/_shared/charter-plan-perk-policy.js';

const available = (code = 'NORMAL'): RequestedAiCouponResult => ({ state: 'available', coupon: { code, maxDays: 3, expiresAt: Date.UTC(2099, 0, 1) } });
let go: ReturnType<typeof useNavigate>;
function Navigation() { const navigate = useNavigate(); React.useLayoutEffect(() => { go = navigate; }, [navigate]); return null; }
function setup(path = '/planner?coupon=NORMAL', language: keyof typeof translations = 'en') {
  const props = {
    p: translations[language].planner, language, userEmail: 'test@example.invalid', setUserEmail: vi.fn(),
    isGeneratingPlan: false, planError: null, resultQuick: {},
    lastValues: { current: { durationDays: 3, regions: ['Seoul'] } as unknown as PlannerFormValues },
    revisionMode: false, revisionPlanId: null as string | null, revisionToken: null,
    onPaymentSuccess: vi.fn(), onVerifiedPayPalFinal: vi.fn(() => true), onRevisionRegenerate: vi.fn(),
  };
  const view = render(<MemoryRouter initialEntries={[path]}><Navigation /><PurchaseSection {...props} /></MemoryRouter>);
  const rerender = () => view.rerender(<MemoryRouter initialEntries={[path]}><Navigation /><PurchaseSection {...props} /></MemoryRouter>);
  return { ...view, props, rerender };
}
/** 무료 이용권 확인이 끝날 때까지 새 결제는 막힌다. 이 파일의 기본 답은 '이용권 없음'이라 쿠폰함 안내 링크가 뜨면 끝난 것이다. */
const passChecked = () => screen.findByRole('link', { name: charterPlanPerkCopy('en').planner });
function expectBlocked() {
  expect(screen.queryByTestId('paypal-provider')).toBeNull();
  for (const language of ['en', 'ko', 'ja', 'zh'] as const) {
    expect(screen.queryByText(translations[language].planner.aiCouponApplied)).toBeNull();
    expect(screen.queryByRole('button', { name: translations[language].planner.aiCouponProceed })).toBeNull();
  }
}
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  fake.user = { uid: 'owner-a', email: 'owner-a@example.invalid' }; fake.currentUid = 'owner-a'; fake.loading = false; fake.pending = false;
  fake.paymentProps = []; fake.mounts = 0;
  fake.lookup.mockReset(); fake.lookup.mockResolvedValue(available());
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/charter-plan-perk') return new Response(JSON.stringify({ ok: true, uid: fake.currentUid, passes: [], used: [] }), { status: 200 });
    throw new Error('No network allowed');
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// 2026-12-23: 차터 예약 이용권이 있는 회원은 결제 버튼보다 먼저 무료 길을 본다. 쿠폰이 확인되면 유료 가격·할인 문구가 사라진다.
describe('charter booking pass on the purchase screen', () => {
  const copy = charterPlanPerkCopy('en');
  const perkAnswer = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
  const pass = { code: 'CHARTER-AIPLAN-A', maxDays: 5, expiresAt: Date.UTC(2099, 0, 1) };
  it('offers the pass before paying, then shows $0 instead of the paid price and discount', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue({ state: 'available', coupon: pass });
    const { props } = setup('/planner');
    expect(screen.getByText(/50% OFF/)).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: copy.passUse }));
    expect(await screen.findByText(translations.en.planner.aiCouponApplied)).toBeVisible();
    expect(fake.lookup).toHaveBeenCalledWith('owner-a', 'CHARTER-AIPLAN-A', 3);
    expect(screen.getByTestId('purchase-free')).toHaveTextContent('$0.00');
    expect(screen.queryByText(/50% OFF/)).toBeNull();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: translations.en.planner.aiCouponProceed }));
    await waitFor(() => expect(props.onPaymentSuccess).toHaveBeenCalledExactlyOnceWith('', 'CHARTER-AIPLAN-A'));
  });
  it('a refund started elsewhere: choosing the pass asks the server again before showing $0', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue({ state: 'available', coupon: pass });
    setup('/planner');
    const use = await screen.findByRole('button', { name: copy.passUse });
    perkAnswer({ ok: true, uid: 'owner-a', passes: [] });
    fireEvent.click(use);
    expect(screen.queryByTestId('purchase-free')).toBeNull();
    expect(await screen.findByText(translations.en.planner.aiCouponUnavailable)).toBeVisible();
    expect(screen.queryByTestId('purchase-free')).toBeNull();
  });
  it('a trip longer than the pass covers: says so and lets the guest pay instead', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue({ state: 'unavailable' });
    const { props, rerender } = setup('/planner?coupon=CHARTER-AIPLAN-A');
    props.lastValues = { current: { durationDays: 7, regions: ['Seoul'] } as unknown as PlannerFormValues };
    props.resultQuick = {};
    rerender();
    expect(await screen.findByText(copy.tooLong)).toBeVisible();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.payInstead }));
    expect(await screen.findByTestId('paypal-provider')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull(); // 5일짜리라 이 일정에는 권하지 않는다
  });
  it.each([
    ['the server says the pass was used', { ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] }, copy.alreadyUsed, copy.payAnother],
    ['the check fails too', { ok: false }, `${copy.failed} ${copy.unsure}`, null],
  ])('connection lost while the free plan is being made, %s: no pay button by itself, and an earlier choice to pay is gone', async (_name, after, text, choose) => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    fake.lookup.mockResolvedValue(available('CHARTER-AIPLAN-A'));
    const { props, rerender } = setup('/planner');
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother })); // 결제를 골랐다가
    expect(await screen.findByTestId('paypal-provider')).toBeInTheDocument();
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass], used: [] });
    act(() => { go('/planner?coupon=CHARTER-AIPLAN-A'); }); // 이용권을 찾아 쓴다
    fireEvent.click(await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed }));
    await waitFor(() => expect(props.onPaymentSuccess).toHaveBeenCalledTimes(1));
    props.isGeneratingPlan = true; rerender();
    perkAnswer(after);
    props.isGeneratingPlan = false; rerender();
    if (choose) expect(await screen.findByRole('button', { name: choose })).toBeVisible(); // 쿠폰 화면에서도 '이번 플랜'이라고 하지 않는다
    act(() => { go('/planner'); });
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^Pay for/ }).map((b) => b.textContent)).toEqual(choose ? [choose] : []); // 확인을 못 했으면 결제를 고를 수도 없다
    // 요청이 닿지 않았거나 만들기가 실패했으면 이용권이 그대로 있다 → 다시 확인하면 쓸 수 있다.
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass], used: [] });
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    expect(await screen.findByRole('button', { name: copy.passUse })).toBeEnabled();
    expect(screen.queryByText(text)).toBeNull();
  });
  it('comes back later or reloads after using the pass: told first, and pays only after choosing another plan', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    setup('/planner');
    expect(await screen.findByText(copy.alreadyUsed)).toBeVisible();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.payAnother }));
    expect(await screen.findByTestId('paypal-provider')).toBeInTheDocument();
    expect(screen.getByText(copy.alreadyUsed)).toBeVisible();
  });
  it('two bookings, one pass used: still told first, with the other pass offered and no pay button until chosen', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass], used: ['CHARTER-AIPLAN-OLD'] });
    setup('/planner');
    expect(await screen.findByText(copy.alreadyUsed)).toBeVisible();
    expect(screen.getByRole('button', { name: copy.passUse })).toBeEnabled();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    expect(screen.getByRole('button', { name: copy.payAnother })).toBeEnabled();
  });
  it('a failed check never lets a payment start, even after choosing another plan; the next good answer does', async () => {
    const used = { ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] };
    perkAnswer(used);
    setup('/planner');
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    await screen.findByTestId('paypal-provider');
    const confirmStart = () => (fake.paymentProps.at(-1)!.confirmStart as () => Promise<boolean>)();
    perkAnswer({ ok: false });
    let started = true;
    await act(async () => { started = await confirmStart(); }); // 새 이용권을 이미 썼는지 알 수 없다
    expect(started).toBe(false);
    expect(await screen.findByText(`${copy.failed} ${copy.unsure}`)).toBeVisible();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Pay for/ })).toBeNull();
    perkAnswer(used);
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    await screen.findByTestId('paypal-provider');
    expect(await confirmStart()).toBe(true);
  });
  it.each([
    ['PayPal', (props: PaymentProps) => (props.onAiCheckoutStarted as (a: string, u: string) => void)('attempt-1', 'owner-a')],
    ['QR transfer', (props: PaymentProps) => (props.onQrOpened as () => void)()],
  ])('a %s payment that has started keeps its screen whatever a later check says', async (_name, start) => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: [] });
    setup('/planner');
    await passChecked();
    act(() => { start(fake.paymentProps.at(-1)!); });
    perkAnswer({ ok: false });
    vi.setSystemTime(Date.now() + 60_000);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    vi.useRealTimers();
    expect(await screen.findByText(`${copy.failed} ${copy.unsure}`)).toBeVisible();
    expect(screen.getByTestId('paypal-provider')).toBeInTheDocument();
    // 화면(예약 번호·신고 칸)은 남지만, 다시 확인될 때까지 QR·링크·새 주문은 막는다.
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBe(copy.unsure);
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(false);
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    const another = await screen.findByRole('button', { name: copy.payAnother });
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBe(copy.alreadyUsed);
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(false);
    fireEvent.click(another);
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBeUndefined();
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(true);
    expect(fake.mounts).toBe(1);
  });
  it.each([
    ['the pass was used on another device', { ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] }, copy.alreadyUsed],
    ['a pass has just arrived', { ok: true, uid: 'owner-a', passes: [pass], used: [] }, copy.passReady],
    ['the check fails', { ok: false }, `${copy.failed} ${copy.unsure}`],
  ])('the moment a payment starts the server is asked again: %s → it does not start and the screen says why', async (_name, now, text) => {
    setup('/planner');
    await passChecked();
    const confirmStart = () => (fake.paymentProps.at(-1)!.confirmStart as () => Promise<boolean>)();
    expect(await confirmStart()).toBe(true);
    perkAnswer(now);
    let go = true;
    await act(async () => { go = await confirmStart(); });
    expect(go).toBe(false);
    expect(await screen.findByText(text)).toBeVisible();
    // 확인을 못 했으면 다시 확인될 때까지 시작하지 않는다. 그 밖에는 알린 뒤 손님이 고르면 시작된다.
    if (!now.ok) {
      expect(screen.queryByTestId('paypal-provider')).toBeNull();
      perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: [] });
      fireEvent.click(screen.getByRole('button', { name: copy.retry }));
    }
    const choose = screen.queryByRole('button', { name: copy.payAnother });
    if (choose) fireEvent.click(choose);
    await screen.findByTestId('paypal-provider');
    expect(await confirmStart()).toBe(true);
  });
  it('told once and chose to pay: a PayPal try that fails does not ask again before the QR transfer', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    setup('/planner');
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    await screen.findByTestId('paypal-provider');
    const props = () => fake.paymentProps.at(-1)!; const mounted = fake.mounts;
    expect(await (props().confirmStart as () => Promise<boolean>)()).toBe(true);
    act(() => { (props().onAiCheckoutStarted as (a: string, u: string) => void)('attempt-1', 'owner-a'); });
    expect(await (props().confirmStart as () => Promise<boolean>)()).toBe(true);
    act(() => { (props().onQrOpened as () => void)(); });
    expect(await (props().confirmStart as () => Promise<boolean>)()).toBe(true);
    expect(fake.mounts).toBe(mounted);
  });
  it('an opened QR screen stays when a later start is refused, and the guest can still choose to pay', async () => {
    setup('/planner');
    await passChecked();
    const props = () => fake.paymentProps.at(-1)!;
    act(() => { (props().onQrOpened as () => void)(); });
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    let started = true;
    await act(async () => { started = await (props().confirmStart as () => Promise<boolean>)(); });
    expect(started).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    expect(await (props().confirmStart as () => Promise<boolean>)()).toBe(true);
    expect(fake.mounts).toBe(1);
  });
  it('after the QR transfer opened, the free offer does not take its place', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass], used: [] });
    setup('/planner');
    await screen.findByRole('button', { name: copy.passUse });
    act(() => { (fake.paymentProps.at(-1)!.onQrOpened as () => void)(); });
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
    expect(screen.getByText(`${copy.passReady} ${copy.passAfterQr}`)).toBeVisible();
    expect(screen.getByTestId('paypal-provider')).toBeInTheDocument();
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBe(`${copy.passReady} ${copy.passAfterQr}`); // QR과 송금 링크를 가린다
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(false);
  });
  it('having chosen to pay after one used pass does not cover a pass used later', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-OLD'] });
    setup('/planner');
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    await screen.findByTestId('paypal-provider');
    const confirmStart = () => (fake.paymentProps.at(-1)!.confirmStart as () => Promise<boolean>)();
    expect(await confirmStart()).toBe(true);
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-OLD', 'CHARTER-AIPLAN-NEW'] });
    let started = true;
    await act(async () => { started = await confirmStart(); });
    expect(started).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: copy.payAnother }));
    await screen.findByTestId('paypal-provider');
    expect(await confirmStart()).toBe(true);
  });
  it('a late answer from an earlier press does not cover a newer one', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass], used: [] });
    fake.lookup.mockResolvedValue(available('CHARTER-AIPLAN-A'));
    const { props } = setup('/planner?coupon=CHARTER-AIPLAN-A');
    const press = await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed });
    let late!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { late = resolve; })));
    fireEvent.click(press);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const answerLate = late;
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: ['CHARTER-AIPLAN-A'] });
    act(() => { go('/planner'); });
    expect(await screen.findByText(copy.alreadyUsed)).toBeVisible();
    await act(async () => { answerLate(new Response(JSON.stringify({ ok: true, uid: 'owner-a', passes: [pass], used: [] }))); });
    expect(screen.getByText(copy.alreadyUsed)).toBeVisible();
    expect(screen.queryByTestId('paypal-provider')).toBeNull();
    expect(props.onPaymentSuccess).not.toHaveBeenCalled();
  });
  it('an order still to be checked keeps its panel, but no new payment starts', async () => {
    localStorage.setItem('cocotrip:payment-recovery:single', JSON.stringify({ orderID: 'OLD-ORDER', flow: 'single', paymentStatus: 'CAPTURE_UNKNOWN', updatedAt: Date.now() }));
    perkAnswer({ ok: false });
    setup('/planner');
    expect(await screen.findByText(`${copy.failed} ${copy.unsure}`)).toBeVisible();
    expect(screen.getByTestId('paypal-provider')).toBeInTheDocument();
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(false);
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBe(copy.unsure);
    localStorage.clear();
  });
  it('the booking was cancelled after a lost request: says the pass cannot be used, not that a plan is coming, and lets the guest pay', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue(available('CHARTER-AIPLAN-A'));
    const { props, rerender } = setup('/planner?coupon=CHARTER-AIPLAN-A');
    fireEvent.click(await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed }));
    await waitFor(() => expect(props.onPaymentSuccess).toHaveBeenCalledTimes(1));
    props.isGeneratingPlan = true; rerender();
    perkAnswer({ ok: true, uid: 'owner-a', passes: [], used: [] });
    props.isGeneratingPlan = false; rerender();
    expect(await screen.findByText(translations.en.planner.aiCouponUnavailable)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: copy.payInstead }));
    expect(await screen.findByTestId('paypal-provider')).toBeInTheDocument();
  });
  it.each([['cancelled', []], ['check failed', null]])('a long trip with a pass that is %s: no promise of a free plan later', async (_name, passes) => {
    perkAnswer(passes ? { ok: true, uid: 'owner-a', passes } : { ok: false });
    fake.lookup.mockResolvedValue({ state: 'unavailable' });
    const { props, rerender } = setup('/planner?coupon=CHARTER-AIPLAN-A');
    props.lastValues = { current: { durationDays: 7, regions: ['Seoul'] } as unknown as PlannerFormValues };
    props.resultQuick = {};
    rerender();
    expect(await screen.findByText(passes ? translations.en.planner.aiCouponUnavailable : translations.en.planner.aiCouponLookupError)).toBeVisible();
    expect(screen.queryByText(copy.tooLong)).toBeNull();
    expect(screen.getByRole('button', { name: copy.payInstead })).toBeEnabled();
  });
  it('the tips consent a guest ticked does not pass to the member who signs in', () => {
    fake.user = null as never; fake.currentUid = null as never;
    const { rerender } = setup('/planner');
    const box = screen.getAllByRole('checkbox')[0];
    fireEvent.click(box);
    expect(box).toBeChecked();
    fake.user = { uid: 'owner-b', email: 'owner-b@example.invalid' }; fake.currentUid = 'owner-b';
    rerender();
    expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked();
  });
  it('going back and forward to the coupon screen asks the server again before showing $0', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue({ state: 'available', coupon: pass });
    setup('/planner');
    fireEvent.click(await screen.findByRole('button', { name: copy.passUse }));
    expect(await screen.findByTestId('purchase-free')).toBeVisible();
    act(() => go(-1));
    await screen.findByRole('button', { name: copy.passUse });
    perkAnswer({ ok: true, uid: 'owner-a', passes: [] });
    act(() => go(1));
    expect(screen.queryByTestId('purchase-free')).toBeNull();
    expect(await screen.findByText(translations.en.planner.aiCouponUnavailable)).toBeVisible();
    expect(screen.queryByTestId('purchase-free')).toBeNull();
  });
  it('a refund started while $0 is on screen: the plan does not start and the screen says why', async () => {
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fake.lookup.mockResolvedValue({ state: 'available', coupon: pass });
    const { props } = setup('/planner?coupon=CHARTER-AIPLAN-A');
    const proceed = await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed });
    perkAnswer({ ok: true, uid: 'owner-a', passes: [] });
    fireEvent.click(proceed);
    expect(await screen.findByText(translations.en.planner.aiCouponUnavailable)).toBeVisible();
    expect(screen.queryByTestId('purchase-free')).toBeNull();
    expect(props.onPaymentSuccess).not.toHaveBeenCalled();
  });
  it.each([
    ['a trip longer than the pass', { ok: true, uid: 'owner-a', passes: [{ ...pass, maxDays: 2 }] }],
  ])('keeps the paid path and the My Page hint for %s', async (_name, body) => {
    perkAnswer(body);
    setup('/planner');
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('link', { name: copy.planner })).toHaveAttribute('href', '/mypage?tab=coupons');
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
    expect(screen.getByTestId('paypal-provider')).toBeVisible();
  });
  it.each([
    ['a refused check', { ok: false }],
    ['an answer for another member', { ok: true, uid: 'someone-else', passes: [pass] }],
  ])('says %s failed, offers no pass, and a retry finds it', async (_name, body) => {
    perkAnswer(body);
    setup('/planner');
    const retry = await screen.findByRole('button', { name: copy.retry });
    expect(screen.getByText(copy.failed, { exact: false })).toBeVisible();
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: copy.passUse })).toBeVisible();
  });
  it('blocks a new payment while the check runs, and allows it when there is no pass', async () => {
    let reply!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { reply = resolve; })));
    setup('/planner');
    expect(screen.getByText(copy.checking)).toBeVisible();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(false);
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBe(copy.wait);
    await act(async () => { reply(new Response(JSON.stringify({ ok: true, uid: 'owner-a', passes: [] }), { status: 200 })); });
    await screen.findByRole('link', { name: copy.planner });
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(true);
    expect(fake.paymentProps.at(-1)!.checkoutWaitMessage).toBeUndefined();
    expect(fake.mounts).toBe(1); // 확인이 결제 칸을 다시 만들지 않는다(진행 중인 결제 보호)
  });
  it('coming back to a failed re-check withdraws the free offer', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    setup('/planner');
    await screen.findByRole('button', { name: copy.passUse });
    perkAnswer({ ok: false });
    clock.mockReturnValue(start + 11_000);
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
    expect(await screen.findByRole('button', { name: copy.retry })).toBeVisible();
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
    clock.mockRestore();
  });
  it.each([
    ['a failed check', { ok: false }, translations.en.planner.aiCouponLookupError],
    ['a booking that is no longer active', { ok: true, uid: 'owner-a', passes: [] }, translations.en.planner.aiCouponUnavailable],
  ])('a charter coupon link shows no $0 for %s', async (_name, body, message) => {
    perkAnswer(body);
    fake.lookup.mockResolvedValue({ state: 'available', coupon: pass });
    setup('/planner?coupon=CHARTER-AIPLAN-A');
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByTestId('purchase-free')).toBeNull();
    expectBlocked();
  });
  it('does not offer the pass while a paid plan is still being issued', async () => {
    fake.pending = true;
    perkAnswer({ ok: true, uid: 'owner-a', passes: [pass] });
    setup('/planner');
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: copy.passUse })).toBeNull();
  });
});

describe('explicit requested-coupon UI boundary', () => {
  it.each(['ko', 'en', 'ja', 'zh'] as const)('renders review/support/recheck in %s without any checkout provider', async language => {
    fake.lookup.mockResolvedValue({ state: 'review' });
    const { props } = setup('/planner?coupon=LEGACY', language);
    expectBlocked();
    const p = translations[language].planner;
    expect(await screen.findByText(p.aiCouponReviewBody)).toBeVisible();
    expect(screen.getByRole('link', { name: p.aiCouponSupport })).toHaveAttribute('href', 'https://wa.me/821087140611');
    const retry = screen.getByRole('button', { name: p.aiCouponRecheck });
    expect(retry.className).toContain('min-h-[44px]');
    expect(retry.className).toContain('focus-visible');
    fireEvent.click(retry);
    await waitFor(() => expect(fake.lookup).toHaveBeenCalledTimes(2));
    expectBlocked(); expect(fake.mounts).toBe(0); expect(props.onPaymentSuccess).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(['unavailable', 'error'] as const)('withholds free and paid starts for %s, including retry', async state => {
    fake.lookup.mockResolvedValue({ state });
    const { props } = setup();
    await screen.findByText(state === 'error' ? translations.en.planner.aiCouponLookupError : translations.en.planner.aiCouponUnavailable);
    expectBlocked();
    fireEvent.click(screen.getByRole('button', { name: translations.en.planner.aiCouponRecheck }));
    await waitFor(() => expect(fake.lookup).toHaveBeenCalledTimes(2));
    expect(fake.mounts).toBe(0); expect(props.onPaymentSuccess).not.toHaveBeenCalled();
  });
  it.each(['', '%20'])('does not treat explicit empty/blank coupon %s as no parameter', async code => {
    fake.lookup.mockResolvedValue({ state: 'unavailable' });
    setup('/planner?coupon=' + code);
    await screen.findByText(translations.en.planner.aiCouponUnavailable);
    expectBlocked(); expect(fake.mounts).toBe(0);
  });
  it('holds loading and rejected requests without mounting PayPal/QR or free callbacks', async () => {
    let reject!: (reason: Error) => void;
    fake.lookup.mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; }));
    const { props } = setup();
    expect(screen.getByText(translations.en.planner.aiCouponChecking)).toBeVisible(); expectBlocked();
    await act(async () => { reject(new Error('offline')); });
    expect(screen.getByRole('alert')).toHaveTextContent(translations.en.planner.aiCouponLookupError);
    expectBlocked(); expect(fake.mounts).toBe(0); expect(props.onPaymentSuccess).not.toHaveBeenCalled();
  });
  it.each([null, {}, { state: 'available' }, { state: 'available', coupon: { code: 'OTHER', maxDays: 3, expiresAt: null } }])('rejects malformed/mismatched adapter result %j', async result => {
    fake.lookup.mockResolvedValue(result); setup();
    await screen.findByText(translations.en.planner.aiCouponUnavailable); expectBlocked();
  });
  it('keeps normal free-coupon callback and double-click guard', async () => {
    const { props } = setup();
    const button = await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed });
    fireEvent.click(button); fireEvent.click(button);
    expect(props.onPaymentSuccess).toHaveBeenCalledExactlyOnceWith('', 'NORMAL'); expect(fake.mounts).toBe(0);
  });
  it('preserves normal no-coupon pricing/payload and existing pending-issuance hold', async () => {
    const view = setup('/planner');
    expect(fake.mounts).toBe(1); expect(fake.lookup).not.toHaveBeenCalled(); await passChecked();
    const payment = fake.paymentProps.at(-1)!;
    expect(payment).toMatchObject({ productType: 'ai-planner-full', passengers: 1, dateStart: '', dateEnd: '', priceKRW: 13365, expectedUSD: 9.9 });
    expect(payment.onPaymentSuccess).toBe(view.props.onPaymentSuccess);
    expect(payment.onVerifiedPayPalFinal).toBe(view.props.onVerifiedPayPalFinal);
    expect(payment.canStartAiCheckout()).toBe(true);
    fake.pending = true; view.rerender();
    expect(screen.queryByTestId('paypal-provider')).toBeNull(); expect(payment.canStartAiCheckout()).toBe(false);
  });
  it('invalidates loaded A data before B lookup, rejects A late results, logout and auth restoration', async () => {
    const resolves: ((value: RequestedAiCouponResult) => void)[] = [];
    fake.lookup.mockImplementation(() => new Promise(resolve => { resolves.push(resolve); }));
    const view = setup();
    fake.user = { uid: 'owner-b', email: 'owner-b@example.invalid' }; fake.currentUid = 'owner-b'; view.rerender(); expectBlocked();
    await act(async () => { resolves[1](available()); });
    expect(screen.getByText(translations.en.planner.aiCouponApplied)).toBeVisible();
    await act(async () => { resolves[0]({ state: 'review' }); });
    expect(screen.getByText(translations.en.planner.aiCouponApplied)).toBeVisible();
    fake.user = null; fake.currentUid = null; view.rerender(); expectBlocked();
    fake.loading = true; view.rerender(); expectBlocked();
    fake.user = { uid: 'owner-b', email: 'owner-b@example.invalid' }; fake.currentUid = 'owner-b'; fake.loading = false; view.rerender();
    // A restored auth session must be freshly checked, not reuse B's pre-logout lookup.
    expectBlocked();
  });
  it('rejects code, days, preview and submitted-context changes including a ref-only mutation at click time', async () => {
    const view = setup();
    let button = await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed });
    view.props.lastValues.current = { ...view.props.lastValues.current, regions: ['Busan'] };
    fireEvent.click(button); expect(view.props.onPaymentSuccess).not.toHaveBeenCalled();
    fake.lookup.mockImplementation(() => new Promise(() => {}));
    view.rerender(); expectBlocked();
    view.props.lastValues.current = { ...view.props.lastValues.current, durationDays: 4 };
    view.rerender(); expectBlocked(); expect(fake.lookup).toHaveBeenLastCalledWith('owner-a', 'NORMAL', 4);
    view.props.lastValues.current = { ...view.props.lastValues.current, durationDays: 3 };
    fake.lookup.mockResolvedValue(available()); view.rerender();
    button = await screen.findByRole('button', { name: translations.en.planner.aiCouponProceed });
    expect(button).toBeVisible();
    fake.lookup.mockImplementation(() => new Promise(() => {}));
    view.props.resultQuick = {}; view.rerender(); expectBlocked();
    await act(async () => { go('/planner?coupon=LEGACY'); }); expectBlocked();
    expect(fake.lookup).toHaveBeenLastCalledWith('owner-a', 'LEGACY', 3);
  });
  it('blocks old SDK NEW starts on a coupon transition but preserves verified payment completion', async () => {
    const view = setup('/planner'); await passChecked();
    const payment = fake.paymentProps.at(-1)!;
    expect(payment.canStartAiCheckout()).toBe(true);
    fake.lookup.mockResolvedValue({ state: 'review' });
    await act(async () => { go('/planner?coupon=LEGACY'); });
    expectBlocked(); expect(payment.canStartAiCheckout()).toBe(false);
    expect(payment.onVerifiedPayPalFinal(null, 'VERIFIED-OLD')).toBe(true);
    payment.onPaymentSuccess('VERIFIED-OLD');
    expect(view.props.onPaymentSuccess).toHaveBeenCalledWith('VERIFIED-OLD');
    expect(view.props.onVerifiedPayPalFinal).toHaveBeenCalledWith(null, 'VERIFIED-OLD');
    view.unmount(); expect(payment.canStartAiCheckout()).toBe(false);
  });
  it('keeps fresh remount/refresh pending until its own coupon read finishes', async () => {
    const view = setup(); await screen.findByText(translations.en.planner.aiCouponApplied); view.unmount();
    fake.lookup.mockImplementation(() => new Promise(() => {})); setup(); expectBlocked(); expect(fake.mounts).toBe(0);
  });
  it.each(['query', 'account'] as const)('never revives a departed SDK start after an ABA %s transition', async kind => {
    const view = setup('/planner'); await passChecked();
    const oldPayment = fake.paymentProps.at(-1)!;
    expect(oldPayment.canStartAiCheckout()).toBe(true);
    if (kind === 'query') {
      fake.lookup.mockResolvedValue({ state: 'review' });
      await act(async () => { go('/planner?coupon=LEGACY'); });
      expect(oldPayment.canStartAiCheckout()).toBe(false);
      await act(async () => { go('/planner'); });
    } else {
      fake.user = { uid: 'owner-b', email: 'owner-b@example.invalid' }; fake.currentUid = 'owner-b'; view.rerender();
      expect(oldPayment.canStartAiCheckout()).toBe(false);
      fake.user = { uid: 'owner-a', email: 'owner-a@example.invalid' }; fake.currentUid = 'owner-a'; view.rerender();
    }
    expect(oldPayment.canStartAiCheckout()).toBe(false); await passChecked();
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(true);
    expect(oldPayment.onVerifiedPayPalFinal(null, 'VERIFIED-ABA')).toBe(true);
    oldPayment.onPaymentSuccess('VERIFIED-ABA');
    expect(view.props.onPaymentSuccess).toHaveBeenCalledWith('VERIFIED-ABA');
  });
  it('ignores a late old-code response after the new requested code has finished', async () => {
    const resolves: ((value: RequestedAiCouponResult) => void)[] = [];
    fake.lookup.mockImplementation(() => new Promise(resolve => { resolves.push(resolve); }));
    const view = setup();
    await act(async () => { go('/planner?coupon=LEGACY'); }); expectBlocked();
    await act(async () => { resolves[1]({ state: 'review' }); });
    await act(async () => { resolves[0](available()); });
    expect(screen.getByText(translations.en.planner.aiCouponReviewBody)).toBeVisible();
    expectBlocked(); expect(fake.mounts).toBe(0); expect(view.props.onPaymentSuccess).not.toHaveBeenCalled();
  });
  it('blocks an old SDK start when submitted inputs change without a render and after changing back', async () => {
    const view = setup('/planner'); await passChecked();
    const oldPayment = fake.paymentProps.at(-1)!;
    const original = view.props.lastValues.current;
    view.props.lastValues.current = { ...original, regions: ['Busan'] };
    expect(oldPayment.canStartAiCheckout()).toBe(false);
    view.rerender();
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(true);
    view.props.lastValues.current = original; view.rerender();
    expect(oldPayment.canStartAiCheckout()).toBe(false);
    expect(fake.paymentProps.at(-1)!.canStartAiCheckout()).toBe(true);
  });
  it('rechecks a review coupon after returning from revision mode instead of remaining loading', async () => {
    fake.lookup.mockResolvedValue({ state: 'review' });
    const view = setup('/planner?coupon=LEGACY');
    await screen.findByText(translations.en.planner.aiCouponReviewBody);
    view.props.revisionMode = true; view.props.revisionPlanId = 'existing-plan';
    await act(async () => { view.rerender(); });
    expect(screen.getByRole('button', { name: /Free Regeneration.*Create New Plan/ })).toBeVisible();
    view.props.revisionMode = false; view.props.revisionPlanId = null;
    await act(async () => { view.rerender(); });
    expect(await screen.findByText(translations.en.planner.aiCouponReviewBody)).toBeVisible();
    expect(screen.queryByText(translations.en.planner.aiCouponChecking)).toBeNull();
    expect(fake.lookup).toHaveBeenCalledTimes(3);
    expectBlocked(); expect(fake.mounts).toBe(0);
    expect(view.props.onPaymentSuccess).not.toHaveBeenCalled();
    expect(view.props.onRevisionRegenerate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('ignores pending coupon reads from both departed revision scopes', async () => {
    const resolves: ((value: RequestedAiCouponResult) => void)[] = [];
    fake.lookup.mockImplementation(() => new Promise(resolve => { resolves.push(resolve); }));
    const view = setup();
    view.props.revisionMode = true; view.props.revisionPlanId = 'existing-plan'; view.rerender();
    view.props.revisionMode = false; view.props.revisionPlanId = null; view.rerender();
    expect(fake.lookup).toHaveBeenCalledTimes(3);
    await act(async () => { resolves[0](available()); resolves[1](available()); });
    expect(screen.getByText(translations.en.planner.aiCouponChecking)).toBeVisible(); expectBlocked();
    await act(async () => { resolves[2]({ state: 'review' }); });
    expect(screen.getByText(translations.en.planner.aiCouponReviewBody)).toBeVisible();
    expectBlocked(); expect(fake.mounts).toBe(0);
    expect(view.props.onPaymentSuccess).not.toHaveBeenCalled();
    expect(view.props.onRevisionRegenerate).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects a departed revision response delivered between layout commit and effect cleanup', () => {
    let accept!: (result: RequestedAiCouponResult) => void;
    // A controllable thenable lets the old read callback run exactly in the cleanup gap.
    fake.lookup.mockImplementation(() => ({ then: (onResult: typeof accept) => { accept = onResult; } }));
    function CommitReply({ revisionMode }: { revisionMode: boolean }) {
      React.useLayoutEffect(() => { if (!revisionMode) accept(available()); }, [revisionMode]);
      return null;
    }
    const props = {
      p: translations.en.planner, language: 'en', userEmail: 'test@example.invalid', setUserEmail: vi.fn(),
      isGeneratingPlan: false, planError: null, resultQuick: {},
      lastValues: { current: { durationDays: 3 } as unknown as PlannerFormValues },
      revisionMode: true, revisionPlanId: 'existing-plan' as string | null, revisionToken: null,
      onPaymentSuccess: vi.fn(), onRevisionRegenerate: vi.fn(),
    };
    const tree = () => <MemoryRouter initialEntries={['/planner?coupon=NORMAL']}>
      <PurchaseSection {...props} /><CommitReply revisionMode={props.revisionMode} />
    </MemoryRouter>;
    const view = render(tree());
    props.revisionMode = false; props.revisionPlanId = null;
    view.rerender(tree());
    expect(screen.getByText(translations.en.planner.aiCouponChecking)).toBeVisible();
    expectBlocked(); expect(fake.mounts).toBe(0);
    expect(props.onPaymentSuccess).not.toHaveBeenCalled();
  });
});
