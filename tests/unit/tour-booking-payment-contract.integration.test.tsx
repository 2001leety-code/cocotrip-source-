// @vitest-environment jsdom
// Integration regression: real TourBookingDialog, availability helper, and createPaypalOrder;
// external Firebase/PayPal/HTTP edges are sealed.
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { isClosedDay } from '../../api/_shared/closed-days.js';

const { firestore, authUser, serverState, couponFixture } = vi.hoisted(() => ({
  serverState: {
    snapshotWrites: [] as Array<{ path: string; data: Record<string, unknown> }>,
    paypalOrderBodies: [] as Array<Record<string, unknown>>,
    applyPromoBodies: [] as Array<Record<string, unknown>>,
    clientBodies: [] as Array<Record<string, unknown>>,
    mismatchNextExpectedUsd: false,
    orderCounter: 0,
    openNearDates: null as string[] | null, // null = the near-date check fails
  },
  couponFixture: { current: null as Record<string, unknown> | null },
  firestore: {
    doc: vi.fn((...args: unknown[]) => args),
    getDoc: vi.fn(async () => ({ exists: () => false, data: () => ({}) })),
    setDoc: vi.fn(async () => undefined),
    onSnapshot: vi.fn((target: unknown, callback: (snapshot: { docs?: Array<{ id: string; data: () => unknown }>; data?: () => undefined }) => void) => {
      const candidate = target as { path?: unknown[]; ref?: { path?: unknown[] } };
      const targetPath = candidate?.path || candidate?.ref?.path || [];
      queueMicrotask(() => callback(targetPath.includes('coupons') && couponFixture.current
        ? { docs: [{ id: 'SYNTHETIC-COUPON', data: () => couponFixture.current }] }
        : { docs: [], data: () => undefined }));
      return vi.fn();
    }),
    collection: vi.fn((...args: unknown[]) => ({ path: args })),
    query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ref, constraints })),
    orderBy: vi.fn(),
    limit: vi.fn(),
    where: vi.fn((field: string, op: string, value: string) => ({ field, op, value })),
    getDocs: vi.fn(async () => ({
      docs: [{ data: () => ({ tourId: 'tour-seoul-night', date: '2030-01-04', status: 'blackout' }) }],
      forEach: (callback: (doc: { data: () => unknown }) => void) => callback({ data: () => ({ tourId: 'tour-seoul-night', date: '2030-01-04', status: 'blackout' }) }),
    })),
  },
  authUser: { current: { uid: 'synthetic-tour-guest', email: 'guest@example.test', getIdToken: async () => 'synthetic-token' } },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: (u: unknown) => void) => {
    queueMicrotask(() => callback(authUser.current));
    return vi.fn();
  },
}));
vi.mock('firebase/firestore', () => firestore);
vi.mock('@/lib/firebase', () => ({ db: {}, auth: { get currentUser() { return authUser.current; } }, signInWithGoogle: vi.fn() }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { get currentUser() { return authUser.current; } }, signInWithGoogle: vi.fn() }));
vi.mock('@/lib/analytics', () => ({
  trackDateSelect: vi.fn(), trackTourBookingStart: vi.fn(), trackTourStep: vi.fn(),
  trackPaidConversion: vi.fn(), trackBeginCheckout: vi.fn(), getAttributionSnapshot: vi.fn(() => null),
}));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
// 운영 달력 마감일 조회는 결제 요청이 아니다 — 여기서는 막은 날이 없는 달력으로 둔다(day-blocks-20261223 이 따로 잠근다).
vi.mock('@/lib/dayBlocks', async (original) => ({ ...(await original<typeof import('@/lib/dayBlocks')>()), useBlockedDays: () => new Set() }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({ collection: (name: string) => ({ doc: (id: string) => ({
    set: async (data: Record<string, unknown>) => { serverState.snapshotWrites.push({ path: `${name}/${id}`, data }); },
    get: async () => ({ exists: false, data: () => ({}) }),
    collection: (nested: string) => ({ doc: (nestedId: string) => ({
      get: async () => ({
        exists: name === 'users' && nested === 'coupons' && nestedId === 'SYNTHETIC-COUPON' && !!couponFixture.current,
        data: () => couponFixture.current || {},
      }),
    }) }),
  }) }) }),
}));
vi.mock('../../api/_shared/paypal.js', () => ({
  getPaypalAccessToken: async () => ({ accessToken: 'synthetic-token', baseUrl: 'https://api.sandbox.paypal.com' }),
  resolveIsSandbox: () => true,
}));
vi.mock('../../api/_exchange-rate.js', () => ({ getUsdToKrwRaw: async () => 1400 }));
// The bearer token names the signed-in member: a coupon lowers the charge only for its signed-in owner (2026-12-20).
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: async () => ({ uid: 'synthetic-tour-guest' }) }) }));
vi.mock('firebase-admin/app', () => ({ getApps: () => [{}] }));

import { TOURS } from '../../src/data/tours';
import { getTourPriceKRW, getTourProductType } from '../../src/data/tours';
import { charterUsdFromKrw } from '../../src/lib/charterUsd';
import { LanguageProvider } from '../../src/hooks/useLanguage';

const { TourBookingDialog } = await vi.importActual<{
  TourBookingDialog: React.ComponentType<{ tour: (typeof TOURS)[number]; language: 'en'; trigger: React.ReactNode }>;
}>('../../src/components/tours/TourBookingDialog');
const { PayPalBookingButton } = await vi.importActual<{
  PayPalBookingButton: React.ComponentType<{ productType: string; passengers: number; priceKRW: number; expectedUSD: number; lang: string }>;
}>('../../src/components/PayPalBookingButton');

const tour = TOURS.find((item) => item.id === 'tour-seoul-night')!;
const { default: createPaypalOrder } = await import('../../api/createPaypalOrder.js');
let requestHandler: (url: string, init?: RequestInit) => Promise<Response>;
let paypalButtons: ReturnType<typeof vi.fn>;

function mockRes() {
  const out = { statusCode: 0, body: '' };
  return {
    out,
    writeHead(code: number) { out.statusCode = code; },
    end(body?: string) { out.body = body || ''; },
  };
}

async function callServerWithUiBody(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = mockRes();
  await createPaypalOrder({ method: 'POST', headers, body }, res);
  return res.out;
}

async function runActualCreateHandlerWithBody(body: Record<string, unknown>, uiHeaders?: HeadersInit) {
  const actualBody = { ...body };
  serverState.clientBodies.push(actualBody);
  if (serverState.mismatchNextExpectedUsd) {
    serverState.mismatchNextExpectedUsd = false;
    actualBody.expectedUSD = Number(actualBody.expectedUSD) + 1;
  }
  const out = await callServerWithUiBody(actualBody, Object.fromEntries(new Headers(uiHeaders).entries()));
  return new Response(out.body, { status: out.statusCode });
}

function renderDialog(tourToRender = tour) {
  return render(
    <MemoryRouter initialEntries={[`/tours/${tourToRender.slug}`]}>
      <LanguageProvider scope="customer">
        <TourBookingDialog tour={tourToRender} language="en" trigger={<button type="button">Open booking</button>} />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

/** Every outbound call except the read-only near-date check. */
const paymentCalls = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url) !== '/api/shared-tour-dates');

function openDialog(tourToRender = tour) {
  const view = renderDialog(tourToRender);
  fireEvent.click(view.getByRole('button', { name: 'Open booking' }));
  return view;
}

async function getOrderButton() {
  return await waitFor(() => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.cocotrip-mobile-paypal button'))
      .find((candidate) => (candidate.textContent || '').includes('USD')) || null;
    expect(button).not.toBeNull();
    return button!;
  });
}

function fillActualRequiredFields(view: ReturnType<typeof render>, includeTerms = true) {
  fireEvent.change(view.getByPlaceholderText('HONG'), { target: { value: 'GUESTLAST' } });
  fireEvent.change(view.getByPlaceholderText('GILDONG'), { target: { value: 'GUESTFIRST' } });
  fireEvent.change(view.getByPlaceholderText('you@email.com'), { target: { value: 'guest@example.test' } });
  fireEvent.change(document.querySelector('input[inputmode="tel"]')!, { target: { value: '1012345678' } });
  fireEvent.change(view.getByPlaceholderText('e.g. L7 Myeongdong by Lotte (137 Toegye-ro)'), { target: { value: 'L7 Myeongdong' } });
  fireEvent.change(view.getByPlaceholderText('Messenger ID or number'), { target: { value: 'synthetic-wa-id' } });
  fireEvent.change(view.getByPlaceholderText('e.g. child seat needed, Korean-speaking driver, specific pickup time…'), { target: { value: 'synthetic request' } });
  if (includeTerms) fireEvent.click(view.getByLabelText('I agree to all items below'));
}

function chooseCalendarDate(view: ReturnType<typeof render>, verifyBlackout = true) {
  // 2026-10-19 a11y: the date button is labelled by "Tour date" + its value, so match the value as a substring.
  fireEvent.click(view.getByRole('button', { name: /Select date/ }));
  const dayButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="calendar"] button[data-day]'));
  if (verifyBlackout) {
    const blackoutDate = dayButtons.find((button) => {
      const date = new Date(button.dataset.day || '');
      return date.getFullYear() === 2030 && date.getMonth() === 0 && date.getDate() === 4;
    });
    expect(blackoutDate, 'January 4, 2030 calendar day').toBeTruthy();
    expect(blackoutDate!.disabled).toBe(true);
  }
  const target = dayButtons.find((button) => {
    const date = new Date(button.dataset.day || '');
    return !button.disabled && date.getFullYear() === 2030 && date.getMonth() === 0 && date.getDate() === 5;
  });
  expect(target, 'January 5, 2030 calendar day').toBeTruthy();
  fireEvent.click(target!);
}

beforeEach(() => {
  vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'false');
  vi.stubEnv('FEATURE_DISCOUNT_V2', 'false');
  vi.setSystemTime(new Date('2030-01-01T12:00:00Z'));
  paypalButtons = vi.fn(() => ({ render: vi.fn(), isEligible: () => true }));
  Object.defineProperty(window, 'paypal', { configurable: true, value: { Buttons: paypalButtons, FUNDING: {} } });
  serverState.snapshotWrites.length = 0;
  serverState.paypalOrderBodies.length = 0;
  serverState.applyPromoBodies.length = 0;
  serverState.clientBodies.length = 0;
  serverState.mismatchNextExpectedUsd = false;
  serverState.orderCounter = 0;
  serverState.openNearDates = [];
  couponFixture.current = null;
  requestHandler = async (url, init) => {
    if (url !== '/api/createPaypalOrder') throw new Error(`Blocked unexpected browser URL: ${url}`);
    const body = JSON.parse(String(init?.body));
    return await runActualCreateHandlerWithBody(body, init?.headers); // the UI's own headers (sign-in included)
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/shared-tour-dates') {
      return serverState.openNearDates
        ? new Response(JSON.stringify({ ok: true, data: { open: serverState.openNearDates } }), { status: 200 })
        : new Response(JSON.stringify({ ok: false, code: 'SHARED_TOUR_CHECK_UNAVAILABLE' }), { status: 503 });
    }
    if (url === '/api/applyPromoCode') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      serverState.applyPromoBodies.push(body);
      const originalPrice = Number(body.originalPrice);
      const discountedPrice = Math.round(originalPrice * 0.95);
      return new Response(JSON.stringify({ ok: true, data: {
        valid: true, discountedPrice, savedAmount: originalPrice - discountedPrice,
        discountRate: 0.05, couponDocId: 'SYNTHETIC-COUPON', userId: 'synthetic-tour-guest',
      } }), { status: 200 });
    }
    if (url === '/api/createPaypalOrder') return await requestHandler(url, init);
    if (url === 'https://api.sandbox.paypal.com/v2/checkout/orders') {
      serverState.paypalOrderBodies.push(JSON.parse(String(init?.body)));
      const id = `SYNTHETIC-PRICE-${serverState.orderCounter++}`;
      return new Response(JSON.stringify({ id, status: 'CREATED' }), { status: 201 });
    }
    throw new Error(`Blocked unexpected outbound URL: ${url}`);
  }));
});

afterEach(async () => {
  cleanup();
  // The window's own history.go may still be on its way: let it land here, not in the next test, then leave no mark behind.
  await new Promise((done) => { setTimeout(done, 50); });
  window.history.replaceState(null, '');
  localStorage.clear();
  vi.unstubAllGlobals();
  delete (window as Window & { paypal?: unknown }).paypal;
  firestore.getDoc.mockClear();
  firestore.setDoc.mockClear();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('tour booking UI → actual createPaypalOrder pricing', () => {
  it('keeps checkout unavailable until the real contact and terms/privacy inputs are complete', async () => {
    const view = openDialog();
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view, false);
    expect(view.getByRole('button', { name: 'Please fill in all required fields' }).hasAttribute('disabled')).toBe(true);
    // The guest is told which field still blocks payment, not only that one does.
    expect(view.getByTestId('tour-step2-missing').textContent).toBe('Still needed before you continue: Required agreements');
    expect(document.querySelector('.cocotrip-mobile-paypal button')).toBeNull();
    expect(paymentCalls()).toEqual([]);
  });

  it('hides the coupon picker on AI planner checkout even when discount v2 and a charter coupon are available', async () => {
    vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'true');
    couponFixture.current = {
      code: 'SYNTHETIC5', type: 'percent', value: 5, currency: 'USD',
      label: 'Synthetic tour discount', productScope: 'charter', isUsed: false,
      expiresAt: 2_000_000_000_000, minOrderUSD: 0,
    };
    const view = render(
      <MemoryRouter>
        <PayPalBookingButton productType="ai-planner-full" passengers={1} priceKRW={13_500} expectedUSD={10} lang="en" />
      </MemoryRouter>,
    );
    expect(view.queryByRole('button', { name: /use a coupon/i })).toBeNull();
  });

  it('compares the actual two-person displayed total with the handler-generated PayPal order', async () => {
    firestore.getDocs.mockClear();
    const view = openDialog();
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    expect(firestore.query).toHaveBeenCalledWith(
      { path: [{}, 'tour_availability', 'tour-seoul-night', 'dates'] },
      { field: 'date', op: '>=', value: '2030-01-01' },
      { field: 'date', op: '<=', value: '2030-01-31' },
    );
    chooseCalendarDate(view);
    expect(view.getByText('2030-01-05')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    act(() => { orderButton.click(); orderButton.click(); });
    await waitFor(() => expect(paymentCalls().length).toBeGreaterThan(0));
    const [url, init] = paymentCalls()[0];
    expect(url).toBe('/api/createPaypalOrder');
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      productType: 'tour_seoul_night', passengers: 2,
      dateStart: '2030-01-05', dateEnd: '2030-01-05',
      language: 'en', userEmail: 'guest@example.test', pickupTime: '18:00', termsAgreed: true,
    });
    await waitFor(() => expect(document.querySelector('[id^="paypal-btn-"]')).not.toBeNull());
    expect(view.queryAllByText(/₩159,300/).length).toBeGreaterThan(0);
    expect(view.queryAllByText('$118 USD').length).toBeGreaterThan(0);
    expect((body as Record<string, unknown>).expectedUSD).toBe(118);
    expect((body as Record<string, unknown>).options).toBeUndefined();
    expect((body as Record<string, unknown>).promoCode).toBeUndefined();
    expect(process.env.FEATURE_DISCOUNT_V2).toBe('false');
    const snapshot = serverState.snapshotWrites.find((entry) => entry.path === 'paypal_order_snapshots/SYNTHETIC-PRICE-0');
    expect(snapshot).toBeTruthy();
    expect(snapshot!.data.expectedKRW).toBe(159300);
    expect(snapshot!.data.expectedUSD).toBe('118.00');
    expect(snapshot!.data.productType).toBe('tour_seoul_night');
    expect(serverState.paypalOrderBodies).toHaveLength(1);
    expect(serverState.paypalOrderBodies[0]).toMatchObject({
      intent: 'CAPTURE', purchase_units: [{ amount: { currency_code: 'USD', value: '118.00' } }],
    });
    expect(paymentCalls().map(([calledUrl]) => String(calledUrl))).toEqual([
      '/api/createPaypalOrder', 'https://api.sandbox.paypal.com/v2/checkout/orders',
    ]);
    expect(paypalButtons).toHaveBeenCalledTimes(1); // SDK is mocked; no checkout/capture callback is run.
    expect(serverState.clientBodies).toHaveLength(1); // two native clicks in one event loop make one request.
  });

  it('runs the private group tour through the actual booking UI and actual create-order handler', async () => {
    const privateTour = TOURS.find((item) => item.id === 'tour-seoul-city')!;
    const view = openDialog(privateTour);
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view, false);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    expect(view.queryAllByText(/₩350,000/).length).toBeGreaterThan(0);
    expect(view.queryAllByText('$259 USD').length).toBeGreaterThan(0);
    fireEvent.click(orderButton);
    await waitFor(() => expect(document.querySelector('[id^="paypal-btn-"]')).not.toBeNull());

    const uiCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/createPaypalOrder');
    expect(uiCall).toBeTruthy();
    const body = JSON.parse(String(uiCall![1]?.body));
    expect(body).toMatchObject({ productType: 'charter_seoul_city', passengers: 2, pickupTime: '09:00', tourPage: 'tour-seoul-city' });
    expect(body.expectedUSD).toBe(259);
    expect(serverState.snapshotWrites).toHaveLength(1);
    expect(serverState.snapshotWrites[0].data).toMatchObject({ expectedKRW: 350000, expectedUSD: '259.00' });
    expect(serverState.paypalOrderBodies[0].purchase_units).toEqual([
      expect.objectContaining({ amount: { currency_code: 'USD', value: '259.00' } }),
    ]);
  });

  // 2026-11-22: "아이와 함께 가요"·보호자 동의가 이전→다음 왕복에서 사라지던 문제(약관만 돌아오고 보호자 줄은 풀림).
  //   이제 둘 다 돌아오고, 예약 메모에 동의 여부·시각·문구 판만 남는다(새 개인정보 없음).
  it('keeps the under-14 toggle and guardian consent across Back/Continue and records them in the booking memo', async () => {
    const privateTour = TOURS.find((item) => item.id === 'tour-seoul-city')!;
    const view = openDialog(privateTour);
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view, false);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    fireEvent.click(view.getByRole('checkbox', { name: /traveling with a child under 14/ }));
    const guardian = () => view.getByRole('checkbox', { name: /As the parent or guardian/ });
    fireEvent.click(guardian());

    fireEvent.click(view.getByRole('button', { name: 'Back' }));
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    expect(view.getByRole('checkbox', { name: /traveling with a child under 14/ })).toBeChecked();
    expect(guardian()).toBeChecked();

    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    fireEvent.click(orderButton);
    await waitFor(() => expect(document.querySelector('[id^="paypal-btn-"]')).not.toBeNull());
    // 메모는 승인(capture) 요청에 실린다 — SDK 는 가짜, capture 주소는 막혀 있어 실제 결제·저장 없음.
    await waitFor(() => expect(paypalButtons).toHaveBeenCalled());
    const sdkConfig = paypalButtons.mock.calls[0][0] as { onApprove: (d: { orderID: string }) => Promise<unknown> };
    await act(async () => { await sdkConfig.onApprove({ orderID: 'SYNTHETIC-PRICE-0' }).catch(() => undefined); });
    const captureCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/capturePaypalOrder');
    expect(captureCall).toBeTruthy();
    const body = JSON.parse(String(captureCall![1]?.body));
    expect(body.memo).toMatch(/Child under 14: yes \| Guardian consent: yes @ \d{4}-\d{2}-\d{2}T[^ ]+ \(v2026-11-21\)/);
  });

  // 2026-12-11 ①: 예약자 여권 영문 성·이름과 폼 이메일은 승인(capture) 요청에만 실린다.
  //   주문 만들기 요청·주문 스냅샷(결제 지문 쪽)에는 연락처가 들어가지 않는다.
  it('sends the booker passport name and email only on the capture request, never on create or the order snapshot', async () => {
    const privateTour = TOURS.find((item) => item.id === 'tour-seoul-city')!;
    const view = openDialog(privateTour);
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view, false);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    fireEvent.change(view.getByPlaceholderText('HONG'), { target: { value: 'SYNTHLAST' } });
    fireEvent.change(view.getByPlaceholderText('GILDONG'), { target: { value: 'SYNTHFIRST' } });
    fireEvent.change(view.getByPlaceholderText('you@email.com'), { target: { value: 'booker-synthetic@example.invalid' } });

    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    fireEvent.click(orderButton);
    await waitFor(() => expect(paypalButtons).toHaveBeenCalled());
    expect(JSON.stringify(serverState.clientBodies[0])).not.toMatch(/booker|SYNTHLAST|SYNTHFIRST/);
    expect(JSON.stringify(serverState.snapshotWrites[0].data)).not.toMatch(/booker|SYNTHLAST|SYNTHFIRST/);

    const sdkConfig = paypalButtons.mock.calls[0][0] as { onApprove: (d: { orderID: string }) => Promise<unknown> };
    await act(async () => { await sdkConfig.onApprove({ orderID: 'SYNTHETIC-PRICE-0' }).catch(() => undefined); });
    const captureCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/capturePaypalOrder');
    expect(captureCall).toBeTruthy();
    expect(JSON.parse(String(captureCall![1]?.body))).toMatchObject({
      bookerLastName: 'SYNTHLAST', bookerFirstName: 'SYNTHFIRST', bookerEmail: 'booker-synthetic@example.invalid',
    });
  });

  it('applies an eligible night-tour coupon in the actual UI and sends the discounted expected USD to the real handler', async () => {
    vi.stubEnv('VITE_FEATURE_DISCOUNT_V2', 'true');
    vi.stubEnv('FEATURE_DISCOUNT_V2', 'true');
    couponFixture.current = {
      code: 'SYNTHETIC5', type: 'percent', value: 5, currency: 'USD',
      label: 'Synthetic tour discount', productScope: 'charter', isUsed: false,
      expiresAt: 2_000_000_000_000, minOrderUSD: 0,
    };

    const view = openDialog();
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    fireEvent.click(view.getByRole('button', { name: /use a coupon/i }));
    fireEvent.click(await view.findByRole('button', { name: /synthetic tour discount/i }));
    await waitFor(() => expect(serverState.applyPromoBodies).toHaveLength(1));
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    expect(view.getByText('$112 USD')).toBeTruthy();
    fireEvent.click(orderButton);
    await waitFor(() => expect(document.querySelector('[id^="paypal-btn-"]')).not.toBeNull());

    expect(serverState.applyPromoBodies[0]).toMatchObject({
      code: 'SYNTHETIC5', productType: 'tour_seoul_night', originalPrice: 159_300,
    });
    const createCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/createPaypalOrder');
    expect(createCall).toBeTruthy();
    const body = JSON.parse(String(createCall![1]?.body));
    expect(body).toMatchObject({
      productType: 'tour_seoul_night', passengers: 2, expectedUSD: 112,
      promoCode: 'SYNTHETIC5', discountedPrice: 151_335,
      couponDocId: 'SYNTHETIC-COUPON', couponUserId: 'synthetic-tour-guest',
    });
    expect(serverState.snapshotWrites[0].data).toMatchObject({ expectedKRW: 151_335, expectedUSD: '112.00' });
    expect(serverState.paypalOrderBodies[0].purchase_units).toEqual([
      expect.objectContaining({ amount: { currency_code: 'USD', value: '112.00' } }),
    ]);
  });

  it('releases the synchronous click lock after an actual 409 amount mismatch so a corrected retry succeeds', async () => {
    const view = openDialog();
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));

    serverState.mismatchNextExpectedUsd = true;
    fireEvent.click(orderButton);
    await waitFor(() => expect(view.getByText(/The price and details of this tour have changed. You have not been charged./)).toBeTruthy());
    expect(serverState.clientBodies).toHaveLength(1);
    expect(serverState.snapshotWrites).toHaveLength(0);
    expect(serverState.paypalOrderBodies).toHaveLength(0);

    const retryButton = await getOrderButton();
    await waitFor(() => expect(retryButton.disabled).toBe(false));
    fireEvent.click(retryButton);
    await waitFor(() => expect(document.querySelector('[id^="paypal-btn-"]')).not.toBeNull());
    expect(serverState.clientBodies).toHaveLength(2);
    expect(serverState.snapshotWrites).toHaveLength(1);
    expect(serverState.paypalOrderBodies).toHaveLength(1);
  });

  it('matches server snapshots and PayPal amounts for every mapped catalog SKU at pax 1/2/4', async () => {
    const paxValues = [1, 2, 4];
    let mappedCases = 0;
    // DMZ 는 월요일·공휴일과 공휴일표 밖의 해를 열지 않는다(closed-days.js). 이 파일의 시계는 2030년이라
    // 이 시험만 공휴일표 안의 화요일로 옮긴다.
    vi.setSystemTime(new Date('2027-01-05T00:00:00+09:00'));
    const openDate = '2027-01-12';
    expect(isClosedDay('charter_dmz', openDate)).toBe(false);
    for (const item of TOURS) {
      const productType = getTourProductType(item.id);
      const priceUnit = item.priceUnit || 'group';
      const clientUnitKRW = getTourPriceKRW(item.id, item.priceFrom, item.priceUnit);
      for (const passengers of paxValues) {
        const uiKRW = priceUnit === 'per_person' ? clientUnitKRW * passengers : clientUnitKRW;
        const uiUSD = charterUsdFromKrw(uiKRW);
        expect(productType, item.id).toBeTruthy();
        // 겨울 코스는 마지막 날(가격표 last_date) 뒤면 거절되고 PayPal 주문도 안 생긴다.
        if (productType === 'charter_winter_snow') {
          const closed = mockRes();
          const ordersBefore = serverState.paypalOrderBodies.length;
          await createPaypalOrder({
            method: 'POST', headers: {}, body: {
              productType, passengers, dateStart: '2027-02-15', dateEnd: '2027-02-15',
              pickupTime: '10:00', language: 'en', userEmail: 'guest@example.test', expectedUSD: uiUSD,
            },
          }, closed);
          expect(closed.out.statusCode).toBe(410);
          expect(serverState.paypalOrderBodies).toHaveLength(ordersBefore);
        }
        const response = mockRes();
        await createPaypalOrder({
          method: 'POST', headers: {}, body: {
            productType, passengers, dateStart: openDate, dateEnd: openDate,
            pickupTime: '09:00', durationDays: item.durationDays, tourPage: item.id, tourCards: 2, language: 'en',
            userEmail: 'guest@example.test', expectedUSD: uiUSD,
          },
        }, response);
        expect(response.out.statusCode, `${item.id} pax ${passengers}: ${response.out.body}`).toBe(200);
        const snapshot = serverState.snapshotWrites.at(-1);
        expect(snapshot).toBeTruthy();
        const serverKRW = Number(snapshot!.data.expectedKRW);
        const serverUSD = String(snapshot!.data.expectedUSD);
        const paypalBody = serverState.paypalOrderBodies.at(-1) as {
          purchase_units?: Array<{ amount?: { value?: string } }>;
        };
        const orderUSD = String(paypalBody?.purchase_units?.[0]?.amount?.value);
        expect(serverKRW, `${item.id} pax ${passengers} KRW`).toBe(uiKRW);
        expect(serverUSD, `${item.id} pax ${passengers} server USD`).toBe(uiUSD.toFixed(2));
        expect(orderUSD, `${item.id} pax ${passengers} PayPal USD`).toBe(uiUSD.toFixed(2));
        mappedCases += 1;
      }
    }
    expect(TOURS).toHaveLength(13);
    expect(mappedCases).toBe(39);
    expect(serverState.paypalOrderBodies).toHaveLength(39);
  });
});

// 2026-12-14 (PR 3, 운영자 문구 승인): 서울 나이트투어 2단계 = 집합 장소 한 줄 + 칸 이름 "Your hotel / address".
//   보이는 글자만 바뀐다 — 손님이 적은 호텔은 지금처럼 capture 요청의 pickupLocation·memo "Pickup:" 으로 간다.
describe('night tour step 2 meeting point (2026-12-14)', () => {
  const MEET_LINE = 'Meeting point: 6 PM at the small park beside Myeongdong Station Exit 3 (Namsan side, not the Myeongdong Cathedral side)';

  it('shows the meeting-point line and the hotel field label, and still sends the typed hotel on capture', async () => {
    const view = openDialog();
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view);
    expect(view.queryByText(MEET_LINE)).toBeNull(); // 1단계에는 없다
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    expect(view.getByText(MEET_LINE)).toBeTruthy();
    expect(view.getByText('Your hotel / address')).toBeTruthy();
    expect(view.queryByText('Pickup hotel / address')).toBeNull();
    fillActualRequiredFields(view);

    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    fireEvent.click(orderButton);
    await waitFor(() => expect(paypalButtons).toHaveBeenCalled());
    const sdkConfig = paypalButtons.mock.calls[0][0] as { onApprove: (d: { orderID: string }) => Promise<unknown> };
    await act(async () => { await sdkConfig.onApprove({ orderID: 'SYNTHETIC-PRICE-0' }).catch(() => undefined); });
    const captureCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/capturePaypalOrder');
    expect(captureCall).toBeTruthy();
    const body = JSON.parse(String(captureCall![1]?.body));
    expect(body).toMatchObject({ product: 'tour_seoul_night', pickupLocation: 'L7 Myeongdong' });
    expect(body.memo).toContain('Pickup: L7 Myeongdong');
    expect(JSON.stringify(body)).not.toContain('Meeting point');
  });

  it('other tours keep the pickup label and no meeting-point line', async () => {
    const view = openDialog(TOURS.find((item) => item.id === 'tour-seoul-city')!);
    await waitFor(() => expect(firestore.getDocs).toHaveBeenCalled());
    chooseCalendarDate(view, false);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    expect(view.getByText('Pickup hotel / address')).toBeTruthy();
    expect(view.queryByText('Your hotel / address')).toBeNull();
    expect(view.queryByText(MEET_LINE)).toBeNull();
  });
});

// 2026-12-23 (운영자 결정): 같이 타는 투어는 이틀이 안 남은 날이면 이미 3명이 모인 날이거나 한 팀이 3명 이상일 때만 예약을 받는다.
//   지금 = 2030-01-01T12:00Z(21:00 KST) → 1/2·1/3 은 집합 18:00 까지 48시간 미만, 1/5 는 아니다.
describe('night tour dates less than two days away (2026-12-23)', () => {
  const RULE = 'Less than two days (48 hours) before the tour, you can book only for a party of 3 or more, or on dates that already have 3 or more guests. Please choose a later date or message us.';
  const dayButton = (day: number) => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="calendar"] button[data-day]'))
    .find((button) => { const d = new Date(button.dataset.day || ''); return d.getMonth() === 0 && d.getDate() === day; })!;
  const openCalendar = (view: ReturnType<typeof render>) => fireEvent.click(view.getByRole('button', { name: /Select date/ }));
  const nearDatesAsked = () => waitFor(() => expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toContain('/api/shared-tour-dates'));

  it('greys the near dates out and says why right under the calendar', async () => {
    const view = openDialog();
    await nearDatesAsked();
    openCalendar(view);
    expect([dayButton(2).disabled, dayButton(3).disabled, dayButton(5).disabled]).toEqual([true, true, false]);
    expect(view.getByTestId('tour-shared-near-dates').textContent).toBe(RULE);
  });

  it('a party of 3 may take a near date on its own; going back to 2 closes it again with the reason', async () => {
    const view = openDialog(); // starts with 2 guests
    await nearDatesAsked();
    fireEvent.click(view.getAllByRole('button', { name: 'Increase passengers' })[0]);
    openCalendar(view);
    expect([dayButton(2).disabled, dayButton(3).disabled]).toEqual([false, false]);
    fireEvent.click(dayButton(3));
    const next = () => view.getByRole('button', { name: 'Continue to payment' }) as HTMLButtonElement;
    expect(next().disabled).toBe(false);
    fireEvent.click(view.getAllByRole('button', { name: 'Decrease passengers' })[0]);
    expect(view.getByRole('alert').textContent).toBe(RULE);
    expect(next().disabled).toBe(true);
  });

  it('opens only the near date the server names, and keeps all closed when the check fails', async () => {
    serverState.openNearDates = ['2030-01-03'];
    const view = openDialog();
    openCalendar(view);
    await waitFor(() => expect(dayButton(3).disabled).toBe(false));
    expect(dayButton(2).disabled).toBe(true);
    cleanup();
    serverState.openNearDates = null;
    const failed = openDialog();
    await nearDatesAsked();
    openCalendar(failed);
    expect([dayButton(2).disabled, dayButton(3).disabled]).toEqual([true, true]);
  });

  it('the server refuses even a date the calendar opened: guest text, no PayPal order, no QR transfer', async () => {
    serverState.openNearDates = ['2030-01-03']; // the sealed server database cannot count guests, so the real handler answers 503
    const view = openDialog();
    openCalendar(view);
    await waitFor(() => expect(dayButton(3).disabled).toBe(false));
    fireEvent.click(dayButton(3));
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    fireEvent.click(orderButton);
    await waitFor(() => expect(view.getByText(/We can't check how many guests have booked that date right now/)).toBeTruthy());
    expect(serverState.paypalOrderBodies).toHaveLength(0);
    expect(view.queryByRole('button', { name: /QR/ })).toBeNull();
  });

  it('asks again each time the calendar opens, so a date filled meanwhile becomes bookable', async () => {
    const view = openDialog();
    await nearDatesAsked();
    openCalendar(view);
    expect(dayButton(3).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
    await waitFor(() => expect(view.queryByTestId('tour-shared-near-dates')).toBeNull());
    serverState.openNearDates = ['2030-01-03'];
    openCalendar(view);
    await waitFor(() => expect(dayButton(3).disabled).toBe(false));
  });

  it('a date past its deadline offers no QR transfer either', async () => {
    const view = openDialog();
    chooseCalendarDate(view, false);
    fireEvent.click(view.getByRole('button', { name: 'Continue to payment' }));
    fillActualRequiredFields(view);
    const orderButton = await getOrderButton();
    await waitFor(() => expect(orderButton.disabled).toBe(false));
    vi.setSystemTime(new Date('2030-01-05T02:00:00Z')); // 11:00 KST that day, one hour after the 10:00 deadline
    fireEvent.click(orderButton);
    await waitFor(() => expect(view.getByText(/Booking is closed/)).toBeTruthy());
    expect(serverState.paypalOrderBodies).toHaveLength(0);
    expect(view.queryByRole('button', { name: /QR/ })).toBeNull();
  });

  it('other tours ask nothing and show no such rule', async () => {
    const view = openDialog(TOURS.find((item) => item.id === 'tour-seoul-city')!);
    openCalendar(view);
    expect(view.queryByTestId('tour-shared-near-dates')).toBeNull();
    expect(dayButton(3).disabled).toBe(false);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});
