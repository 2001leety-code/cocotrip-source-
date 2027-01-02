// @vitest-environment jsdom
/**
 * 2026-10-24 (유입·전환 점검) — 장바구니 결제 성공 화면의 게스트 → 회원 전환 넛지.
 *   실제 GuestSignupNudge로 비회원 장바구니 안내와 회원 미표시를 확인한다. 결제 상태 흐름은 그대로(완전 오프라인 모킹).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({ language: 'en', productType: 'tour_test', authFetch: vi.fn(), clear: vi.fn(async () => {}), user: null as null | { uid: string; email: string }, signIn: vi.fn(async () => {}) }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user }) }));
vi.mock('@/hooks/useCart', () => ({ useCart: () => ({ items: [{ id: 'item-1', addedAt: 7, displayName: 'Airport pickup', priceUSD: '100', priceKRW: 135000, booking: { dateStart: '2026-12-01', passengers: 2, productType: mocks.productType, pickupLocation: 'Sample Park', memo: 'Tour: X | 2 pax | EN driver | Slot: AB @ 8:30' } }], clear: mocks.clear }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: mocks.language }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: mocks.signIn, auth: { get currentUser() { return mocks.user; } } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/tourSlotBooking', () => ({ SLOT_REJECT_LABELS: { en: { SLOT_FULL: 'full', DATE_UNAVAILABLE: 'unavailable' } } }));
import { CartCheckout } from '../../src/components/CartCheckout';
import { readPaymentRecovery } from '../../src/lib/paymentRecovery';
import { readCartPaid } from '../../src/lib/cart-storage';

const PAID_LINE = '7'; // a line from before keys existed goes by when it was added

type ButtonsConfig = { onApprove: (data: { orderID: string }) => Promise<void> };
const buttons: ButtonsConfig[] = [];
const cartCreate = { ok: true, data: { orderID: 'CART-1', usdAmount: '100.00', totalKRW: 135000 } };
const cartFinal = { ok: true, finalized: true, data: { orderID: 'CART-1', lineCount: 1, amount: '100.00', currency: 'USD', payerEmail: 'payer@example.invalid' } };

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  buttons.length = 0;
  mocks.user = null;
  mocks.language = 'en'; mocks.productType = 'tour_test';
  vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
  (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { buttons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
  mocks.authFetch.mockImplementation(async (url: string) => {
    const body = url === '/api/createCartOrder' ? cartCreate : url === '/api/captureCartOrder' ? cartFinal : null;
    if (!body) throw new Error(`OFFLINE: unexpected ${url}`);
    return { ok: true, status: 200, json: async () => body };
  });
});

async function payCart(confirm = 'Confirm & pay') {
  render(<CartCheckout onClose={() => {}} />);
  fireEvent.click(screen.getByText(confirm));
  await waitFor(() => expect(buttons).toHaveLength(1));
  await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
  expect(await screen.findByText('Booking confirmed!')).toBeInTheDocument();
}

describe('CartCheckout success — guest signup nudge', () => {
  it('success UI shows the tour slot time as 08:30 KST and the pickup location', async () => {
    await payCart();
    expect(screen.getByText(/08:30 KST/)).toBeInTheDocument();
    expect(screen.getByText(/Sample Park/)).toBeInTheDocument();
  });
  it.each([
    ['ko', '내용 확인 — 결제 진행', '상품별 예약 확인 메일', '자동으로 추가되지 않습니다', '가입하고 이 예약을 마이페이지에서 확인하세요'],
    ['en', 'Confirm & pay', 'confirmation email for each item', 'won’t automatically add this booking', 'Sign up to see this booking in My Page'],
    ['ja', '確認して支払う', '商品ごとの予約確認メール', '自動的に追加されません', '会員登録してこの予約をマイページで確認'],
    ['zh', '确认并付款', '每个项目的预订确认邮件', '不会自动添加', '注册后即可在"我的"页面查看此预订'],
  ])('guest %s: directs the customer to each confirmation email, without promising an account link', async (lang, confirm, lookup, limit, obsolete) => {
    mocks.language = lang;
    await payCart(confirm);
    const notice = screen.getByText(/payer@example\.invalid/);
    expect(notice).toHaveTextContent('PayPal');
    expect(notice).toHaveTextContent(lookup);
    expect(notice).toHaveTextContent(limit);
    expect(screen.queryByText(obsolete)).toBeNull();
    expect(screen.queryByText('Confirmation emails are on the way.')).toBeNull();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('only the lines the server names leave, for an order under review and when it is booked', async () => {
    const review = { ok: false, code: 'PAYMENT_RECOVERY_PENDING', orderID: 'CART-1', flow: 'cart', paymentStatus: 'CAPTURED', bookingStatus: 'PAYMENT_REVIEW', paymentCaptured: true, finalized: false, lines: [PAID_LINE] };
    let answer: unknown = review;
    mocks.authFetch.mockImplementation(async (url: string) => ({ ok: true, status: 200, json: async () => (url === '/api/createCartOrder' ? cartCreate : answer) }));
    const screenOf = () => render(<CartCheckout onClose={() => {}} />);
    screenOf();
    fireEvent.click(screen.getByText('Confirm & pay'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    await waitFor(() => expect(readPaymentRecovery('cart')).toMatchObject({ orderID: 'CART-1', review: true }));
    expect(readCartPaid()).toEqual([PAID_LINE]); // only the line of this order is taken out
    for (const next of [review, { ...cartFinal, lines: [PAID_LINE] }]) {
      answer = next;
      cleanup(); screenOf();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check this order' })); });
    }
    await waitFor(() => expect(readPaymentRecovery('cart')).toBeNull());
    expect(readCartPaid()).toEqual([PAID_LINE, 'order:CART-1']);
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it('guest: the optional Google button still runs the shared sign-in', async () => {
    await payCart();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mocks.signIn).toHaveBeenCalledTimes(1));
  });

  // 2026-12-23: 차터에 딸린 무료 이용권 안내는 이 결제를 한 계정에게만 보인다.
  it('charter: the free-plan note goes when the account changes and does not come back after a sign-out', async () => {
    mocks.productType = 'charter_dmz';
    const cart = () => <MemoryRouter><CartCheckout onClose={() => {}} /></MemoryRouter>;
    const view = render(cart());
    fireEvent.click(screen.getByText('Confirm & pay'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    expect(await screen.findByTestId('charter-plan-perk-done')).toBeInTheDocument();
    mocks.user = { uid: 'B', email: 'b@example.invalid' }; view.rerender(cart());
    expect(screen.queryByTestId('charter-plan-perk-done')).toBeNull();
    mocks.user = null; view.rerender(cart());
    expect(screen.queryByTestId('charter-plan-perk-done')).toBeNull();
  });

  // review 4, #8
  it('the guest’s pickup and e-mail leave the screen when somebody signs in, and do not come back after the sign-out', async () => {
    const cart = () => <CartCheckout onClose={() => {}} />;
    const view = render(cart());
    fireEvent.click(screen.getByText('Confirm & pay'));
    await waitFor(() => expect(buttons).toHaveLength(1));
    await act(async () => { await buttons[0].onApprove({ orderID: 'CART-1' }); });
    expect(await screen.findByText(/payer@example\.invalid/)).toBeInTheDocument();
    mocks.user = { uid: 'B', email: 'b@example.invalid' }; view.rerender(cart());
    // the guest may have signed up from this very screen: only the bare confirmation stays
    expect(screen.getByText('Booking confirmed!')).toBeInTheDocument();
    for (const text of [/payer@example\.invalid/, /08:30 KST/, /Sample Park/]) expect(screen.queryByText(text)).toBeNull();
    mocks.user = null; view.rerender(cart());
    for (const text of ['Booking confirmed!', /payer@example\.invalid/]) expect(screen.queryByText(text)).toBeNull();
  });

  it('signed-in user: retains confirmation status without a guest invitation', async () => {
    mocks.user = { uid: 'u1', email: 'member@example.invalid' };
    await payCart();
    expect(screen.getByText('Confirmation emails are on the way.')).toBeInTheDocument();
    expect(screen.queryByText(/payer@example\.invalid/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
  });
});
