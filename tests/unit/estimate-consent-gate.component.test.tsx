// @vitest-environment jsdom
/**
 * 추정가(charter_custom_estimate) 결제 전 동의 (2026-07-30, P0-2).
 *
 * 🔴 고친 문제
 *   - `/charter` 공개 본문 4개 언어가 "결제 후 추가 청구는 하지 않습니다" 라고 단정했다.
 *   - 그런데 이 상품은 실제 거리·시간이 추정과 ±10% 넘게 다르면 추가 청구 또는 부분 환불을 한다.
 *   - `estimatePayDisclaimer` · `estimatePayAgreeLabel` 번역은 4개 언어 다 있는데 **호출처가 0건**이었다.
 *   - 고지는 결제 **후** 메일·바우처·월렛패스에만 있었다. 결제 후 고지는 결제 전 동의를 대신 못 한다.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ESTIMATE_POLICY_VERSION as FRONT_VERSION,
  ESTIMATE_RECONCILE_TOLERANCE_PCT as FRONT_PCT,
} from '../../src/lib/estimateConsent';
import {
  ESTIMATE_POLICY_VERSION as SERVER_VERSION,
  ESTIMATE_RECONCILE_TOLERANCE_PCT as SERVER_PCT,
  buildEstimateConsentRecord,
} from '../../api/_shared/estimate-consent.js';
import { EstimateConsentBox } from '../../src/components/charter/EstimateConsentBox';
import { PayPalBookingButton } from '../../src/components/PayPalBookingButton';
import { saveWizardSnapshot, loadWizardSnapshot, clearWizardSnapshot } from '../../src/hooks/useWizardPersistence';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));

// ── 재동의 고리 시험용(PayPalBookingButton 을 실제로 그린다, 망 없음 — payment-dialog-visible 과 같은 mock) ──
const mocks = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: mocks.authFetch }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ trackPaidConversion: vi.fn(), trackBeginCheckout: vi.fn(), getAttributionSnapshot: () => null }));
vi.mock('@/hooks/useLoyalty', () => ({ useLoyalty: () => ({ activeCoupons: [] }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'ko' }) }));
vi.mock('@/lib/firebase-auth', () => ({ signInWithGoogle: vi.fn(), auth: { currentUser: null } }));
vi.mock('@/lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('@/lib/haptic', () => ({ haptic: vi.fn() }));
vi.mock('@/lib/exchange-rate', () => ({ formatPrice: (n: number) => String(n) }));
vi.mock('@/lib/discountFlags', () => ({ discountV2Enabled: () => false }));
vi.mock('@/lib/charterExtras', () => ({ charterOptionsBody: (o: unknown) => o }));
vi.mock('@/lib/tourSlotBooking', () => ({ tourSlotBody: () => ({}), SLOT_REJECT_LABELS: { en: { SLOT_FULL: 'full', DATE_UNAVAILABLE: 'unavailable' } } }));
vi.mock('@/lib/aiPlannerPrice', () => ({ fillPrice: (s: string) => s }));
vi.mock('@/lib/charterUsd', () => ({ charterCheckoutExpectedUsd: () => undefined, charterUsdFromKrw: () => 185 }));
vi.mock('@/components/GuestSignupNudge', () => ({ GuestSignupNudge: () => null }));
vi.mock('../../src/components/PayPalQrPanel', async () => {
  const R = await import('react');
  return { PayPalQrPanel: () => R.createElement('div', null, 'QR PANEL') };
});
vi.mock('react-router-dom', async () => {
  const R = await import('react');
  return { Link: ({ children, to }: { children: React.ReactNode; to: string }) => R.createElement('a', { href: to }, children) };
});

function src(rel: string): string {
  return readFileSync(join(process.cwd(), rel), 'utf8');
}

describe('정책 상수 — 프론트 미러와 서버 정본이 동기', () => {
  it('정책 버전이 같다 (다르면 옛 번들의 동의가 서버에서 거부된다)', () => {
    expect(FRONT_VERSION).toBe(SERVER_VERSION);
    expect(FRONT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\./);
  });

  it('허용 오차가 같고 현재 정책은 ±10%', () => {
    expect(FRONT_PCT).toBe(SERVER_PCT);
    expect(FRONT_PCT).toBe(10);
  });

  it('4개 언어 안내 문구가 실제로 10% 를 말한다 (상수와 문구가 어긋나면 실패)', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      const json = JSON.parse(src(`src/i18n/locales/${lang}.json`));
      const disclaimer = json.charterWizard.estimatePayDisclaimer;
      expect(disclaimer, `${lang} estimatePayDisclaimer 없음`).toBeTruthy();
      expect(disclaimer, `${lang} 문구가 ±${FRONT_PCT}% 를 말하지 않는다`).toContain(`${FRONT_PCT}%`);
      expect(json.charterWizard.estimatePayAgreeLabel, `${lang} 동의 라벨 없음`).toBeTruthy();
    }
  });
});

describe('서버 fail-closed — buildEstimateConsentRecord', () => {
  it('동의 없음 → 거부 (ESTIMATE_CONSENT_REQUIRED)', () => {
    expect(buildEstimateConsentRecord(undefined).ok).toBe(false);
    expect(buildEstimateConsentRecord(null).code).toBe('ESTIMATE_CONSENT_REQUIRED');
    expect(buildEstimateConsentRecord({}).code).toBe('ESTIMATE_CONSENT_REQUIRED');
    expect(buildEstimateConsentRecord({ agreed: false, policyVersion: SERVER_VERSION }).code)
      .toBe('ESTIMATE_CONSENT_REQUIRED');
  });

  it("문자열 'true' 같은 느슨한 값도 거부 — 정확히 boolean true 만", () => {
    expect(buildEstimateConsentRecord({ agreed: 'true', policyVersion: SERVER_VERSION }).ok).toBe(false);
    expect(buildEstimateConsentRecord({ agreed: 1, policyVersion: SERVER_VERSION }).ok).toBe(false);
  });

  it('정책 버전 불일치 → 거부 (ESTIMATE_CONSENT_STALE)', () => {
    const r = buildEstimateConsentRecord({ agreed: true, policyVersion: '2020-01-01.old' });
    expect(r.ok).toBe(false);
    expect(r.code).toBe('ESTIMATE_CONSENT_STALE');
  });

  it('유효 동의 → 정책 버전 + 허용 오차 + **서버 시각** 기록', () => {
    const now = new Date('2026-07-30T12:34:56.000Z');
    const r = buildEstimateConsentRecord({ agreed: true, policyVersion: SERVER_VERSION }, now);
    expect(r.ok).toBe(true);
    expect(r.record).toEqual({
      agreed: true,
      policyVersion: SERVER_VERSION,
      tolerancePct: 10,
      agreedAtServer: '2026-07-30T12:34:56.000Z',
    });
  });

  it('🔴 클라이언트가 보낸 시각은 기록에 들어가지 않는다 (위조·시계 오차 무력화)', () => {
    const now = new Date('2026-07-30T12:00:00.000Z');
    const r = buildEstimateConsentRecord(
      { agreed: true, policyVersion: SERVER_VERSION, agreedAt: '1999-01-01T00:00:00.000Z' },
      now,
    );
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.record)).not.toContain('1999');
    expect(r.record.agreedAtServer).toBe('2026-07-30T12:00:00.000Z');
  });
});

describe('주문 생성 API 배선 (소스 잠금)', () => {
  const server = src('api/createPaypalOrder.js');

  it('custom estimate 분기에서 금액 계산보다 **먼저** 동의를 검사한다', () => {
    const branchIdx = server.indexOf('isCustomEstimateProduct(productType)');
    const consentIdx = server.indexOf('buildEstimateConsentRecord(body.estimateConsent, new Date(), language)');
    const amountIdx = server.indexOf('Number(body.customAmountKRW)');
    expect(branchIdx).toBeGreaterThan(-1);
    expect(consentIdx).toBeGreaterThan(branchIdx);
    expect(consentIdx, '동의 검사가 금액 해석보다 뒤에 있으면 fail-closed 가 아니다')
      .toBeLessThan(amountIdx);
  });

  it('거부 시 400 으로 끝낸다 (주문 미생성)', () => {
    expect(server).toMatch(/if \(!_consent\.ok\) \{[\s\S]{0,220}res\.writeHead\(400, JSON_CORS\)/);
  });

  it('주문 스냅샷에 동의 기록을 남긴다', () => {
    expect(server).toMatch(/estimateConsent: estimateConsentRecord/);
  });

  it('capture 는 body 가 아니라 **스냅샷**의 동의만 예약 문서에 쓴다', () => {
    const capture = src('api/capturePaypalOrder.js');
    expect(capture).toMatch(/_snapEstimateConsent = _s\.estimateConsent/);
    expect(capture).toMatch(/estimateConsent: _snapEstimateConsent \|\| null/);
  });
});

describe('화면 게이트 — 동의 전에는 결제 불가', () => {
  it('EstimateConsentBox 가 고지문과 필수 체크박스를 렌더한다', () => {
    const onChange = vi.fn();
    render(<EstimateConsentBox language="ko" agreed={false} onChange={onChange} />);
    const box = screen.getByTestId('estimate-consent-box');
    expect(box.textContent).toContain('10%');
    // 이 하네스는 EN 번들만 eager 라 언어별 문자열 대신 정책 수치로 확인한다(문구는 아래 4언어 케이스).
    expect(box.textContent).toMatch(/estimate/i);

    const cb = screen.getByTestId('estimate-consent-checkbox') as HTMLInputElement;
    expect(cb.checked).toBe(false);
    fireEvent.click(cb);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('4개 언어 모두 고지문이 나온다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh'] as const) {
      const { getByTestId, unmount } = render(
        <EstimateConsentBox language={lang} agreed={false} onChange={() => {}} />,
      );
      expect(getByTestId('estimate-consent-box').textContent!.length).toBeGreaterThan(20);
      expect(getByTestId('estimate-consent-box').textContent).toContain('10%');
      unmount();
    }
  });

  it('CharterNewPage 가 미동의 시 PayPal 버튼을 비활성화하고 동의를 함께 보낸다', () => {
    const page = src('src/pages/CharterNewPage.tsx');
    expect(page).toMatch(/<EstimateConsentBox\s+language=\{language\}\s+agreed=\{estimateAgreed\}/);
    expect(page).toMatch(/disabled=\{!estimateAgreed\}/);
    expect(page).toMatch(/estimateConsent=\{\{ agreed: estimateAgreed, policyVersion: ESTIMATE_POLICY_VERSION \}\}/);
  });

  it('PayPalBookingButton 은 disabled 면 주문 생성 요청 자체를 만들지 않는다', () => {
    const btn = src('src/components/PayPalBookingButton.tsx');
    // 화면 속성만 잠그면 프로그램적 호출로 뚫린다 → 핸들러 첫 줄에서 막아야 한다.
    // 2026-10-10 recovery rewrite: guard `disabled || orderRequestInFlight.current` → same guard + `|| recovery` (unresolved payment also blocks a new order); consent gate still first statement.
    expect(btn).toMatch(/async function handleBookClick\(\) \{[\s\S]{0,400}if \(disabled \|\| orderRequestInFlight\.current \|\| recovery\) return;/);
    // the consent gate comes before any order-creation side effect in the handler
    const h = btn.indexOf('async function handleBookClick()');
    const gate = btn.indexOf('if (disabled || orderRequestInFlight.current || recovery) return;', h);
    expect(gate).toBeGreaterThan(h);
    expect(btn.slice(h, gate)).not.toMatch(/setLoading\(|authFetch\(|orderRequestInFlight\.current = true/);
    expect(btn).toMatch(/disabled=\{loading \|\| disabled\}/);
  });
});

describe('확정 가격 상품과 문구가 분리돼 있다', () => {
  it('SEO 본문이 "추가 청구 없음" 을 확정가 상품에만 쓴다', () => {
    const seo = src('src/components/charter/CharterSeoInfo.tsx');
    // 무조건적인 "결제 후 추가 청구는 하지 않습니다" 단정이 사라졌는지.
    expect(seo).not.toMatch(/가격은 결제 전 화면에 전액 표시됩니다\. 결제 후 추가 청구는 하지 않습니다\./);
    expect(seo).not.toMatch(/The full price is shown before payment\. We do not add charges afterwards\./);
    // 확정가/추정가를 나눠 말한다.
    expect(seo).toMatch(/확정 가격 상품은 결제 전 화면에 전액이 표시되고/);
    expect(seo).toMatch(/fixed-price products/);
    expect(seo).toMatch(/tolerancePct/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-14 운영자 결정: 규칙 하나, 4개 언어. 거리·운행 시간 둘 다 10% 이내 → 결제 금액 그대로(딱 10% 도 그대로).
//   어느 하나라도 10% **넘게** → 운행 **뒤** 1영업일 안 정산, 내역서 먼저. ko·ja 는 "이상/以上"·"결제 후/決済後" 였다.
// ─────────────────────────────────────────────────────────────────────────────
const LOCALE = (lang: string) => JSON.parse(src(`src/i18n/locales/${lang}.json`)).charterWizard.estimatePayDisclaimer as string;
const RULE: Record<string, { within: string; over: string; after: string }> = {
  ko: { within: '10% 이내면 결제하신 금액 그대로', over: '10% 넘게', after: '운행이 끝난 뒤 1영업일 안에' },
  en: { within: 'within 10% of the estimate, your price stays as paid', over: 'more than 10%', after: 'within 1 business day after the trip' },
  ja: { within: '10%以内であれば、お支払い金額のまま', over: '10%を超えて', after: '運行終了後1営業日以内' },
  zh: { within: '10%以内，则按已付金额不变', over: '超过10%', after: '行程结束后1个工作日内' },
};

describe('2026-12-14 동의 글 — 4개 언어가 같은 규칙(딱 10% = 정산 없음)', () => {
  it.each(['ko', 'en', 'ja', 'zh'])('%s: "둘 다 10% 이내면 그대로" 를 먼저, "넘게" 만 정산, 운행 뒤 1영업일, 내역서 먼저', (lang) => {
    const text = LOCALE(lang);
    const r = RULE[lang];
    expect(text).toContain(r.within);
    expect(text).toContain(r.over);
    expect(text).toContain(r.after);
    expect(text.indexOf(r.within), '그대로(이내) 가 정산 조건보다 먼저').toBeLessThan(text.indexOf(r.over));
    expect(text).toMatch(/내역서|itemized statement|明細|明细/);
  });

  it('딱 10% 를 정산처럼 읽히는 말·지킬 수 없는 "결제 후" 가 4개 언어 어디에도 없다', () => {
    for (const lang of ['ko', 'en', 'ja', 'zh']) {
      expect(LOCALE(lang), lang).not.toMatch(/이상|以上|결제 후|決済後|付款后|after payment|or more/i);
    }
  });

  it('공개 본문(CharterSeoInfo) 일본어도 "以上" 이 아니라 "を超えて"', () => {
    const seo = src('src/components/charter/CharterSeoInfo.tsx');
    expect(seo).not.toMatch(/tolerancePct\}%以上/);
    expect(seo).toMatch(/tolerancePct\}%を超えて異なる場合/);
  });

  it('동의 판을 올렸다 — 옛 글(12-07 판)에 한 동의는 거절', () => {
    expect(SERVER_VERSION).toBe('2026-12-14.reconcile-over-10pct');
    expect(FRONT_VERSION).toBe(SERVER_VERSION);
    expect(buildEstimateConsentRecord({ agreed: true, policyVersion: '2026-12-07.reconcile-10pct' }).code).toBe('ESTIMATE_CONSENT_STALE');
    // 새 예약은 서버가 만든 기록(새 판)만 저장한다 — capture 는 그 스냅샷을 옮긴다(위 '소스 잠금').
    expect(buildEstimateConsentRecord({ agreed: true, policyVersion: SERVER_VERSION }).record?.policyVersion).toBe('2026-12-14.reconcile-over-10pct');
  });
});

describe('서버 거절 글 — 손님 언어 4개 (옛 화면은 이 글을 그대로 띄운다)', () => {
  const MARK: Record<string, RegExp> = { ko: /결제는 되지 않았습니다/, en: /You have not been charged/, ja: /決済はされていません/, zh: /尚未被扣款/ };
  const RELOAD: Record<string, RegExp> = { ko: /새로 불러/, en: /reload the page/, ja: /再読み込み/, zh: /重新加载页面/ };
  it.each(['ko', 'en', 'ja', 'zh'])('%s: REQUIRED·STALE 글이 있고 "결제 안 됨" 을 말한다, STALE 은 새로 불러 다시 동의', (lang) => {
    const req = buildEstimateConsentRecord(undefined, new Date(), lang);
    const stale = buildEstimateConsentRecord({ agreed: true, policyVersion: 'old' }, new Date(), lang);
    expect(req.ok).toBe(false);
    expect(stale.ok).toBe(false);
    if (req.ok || stale.ok) return;
    expect(req.error).toMatch(MARK[lang]);
    expect(stale.error).toMatch(MARK[lang]);
    expect(stale.error).toMatch(RELOAD[lang]);
  });
  it('모르는 언어·이상한 값 → 영어 (__proto__ 같은 키로 빈 글이 되지 않는다)', () => {
    for (const lang of [undefined, 'fr', '__proto__', 'constructor', 'toString']) {
      const r = buildEstimateConsentRecord({ agreed: true, policyVersion: 'old' }, new Date(), lang as string);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/You have not been charged/);
    }
  });
  it('주문 API 가 손님 화면 언어(body.language)를 넘긴다', () => {
    expect(src('api/createPaypalOrder.js')).toMatch(/buildEstimateConsentRecord\(body\.estimateConsent, new Date\(\), language\)/);
  });
});

// ── 재동의 고리: 옛 판으로 결제 → 거절 → "다시 시도" = 새로 고침(SDK 만 다시 받기 아님) → 새 판으로 다시 동의 → 주문 생성 ──
type ButtonsConfig = { createOrder: () => string };
const ppButtons: ButtonsConfig[] = [];
const OLD = '2026-12-07.reconcile-10pct';
const STALE_KO = /정산 안내 글이 바뀌었습니다/;

function Harness({ version }: { version: string }) {
  const [agreed, setAgreed] = React.useState(false);
  return (
    <>
      <EstimateConsentBox language="ko" agreed={agreed} onChange={setAgreed} />
      <PayPalBookingButton
        productType="charter_custom_estimate" passengers={2} priceKRW={249500} customAmountKRW={249500} lang="ko"
        p={{ paypalBookBtn: 'Book now', paypalRetry: 'Retry' }}
        disabled={!agreed}
        estimateConsent={{ agreed, policyVersion: version }}
        onEstimateConsentStale={() => setAgreed(false)}
      />
    </>
  );
}

describe('재동의 고리 — 옛 판 거절 뒤 같은 판을 다시 보내지 않는다', () => {
  const realLocation = window.location;
  const reload = vi.fn();
  beforeEach(() => {
    cleanup();
    mocks.authFetch.mockReset();
    reload.mockReset();
    ppButtons.length = 0;
    vi.stubEnv('VITE_PAYPAL_CLIENT_ID', 'offline-client');
    (window as unknown as { paypal: unknown }).paypal = { Buttons: (cfg: ButtonsConfig) => { ppButtons.push(cfg); return { render: () => {}, isEligible: () => true }; }, FUNDING: {} };
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, reload } });
    // 서버 = 실제 정본 함수(판 검사 + 손님 언어 글). 통과하면 주문 생성.
    mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url !== '/api/createPaypalOrder') throw new Error(`OFFLINE: unexpected ${url}`);
      const body = JSON.parse(String(init?.body || '{}'));
      const r = buildEstimateConsentRecord(body.estimateConsent, new Date(), body.language);
      const reply = r.ok
        ? { ok: true, data: { orderID: 'ORD-1', usdAmount: '185.00', krwAmount: 249500, currentRate: 1350, displayKRW: '249,500원', displayUSD: '$185.00 USD' } }
        : { ok: false, code: r.code, error: r.error };
      return { ok: r.ok, status: r.ok ? 200 : 400, json: async () => reply };
    });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
    vi.unstubAllEnvs();
  });

  it('옛 판 → 손님 말 거절 글 · 체크 풀림 · 결제 잠김 · QR 숨김 → 다시 시도 = 새로 고침 → 새 판 재동의 → 주문 생성', async () => {
    const first = render(<Harness version={OLD} />);
    fireEvent.click(screen.getByTestId('estimate-consent-checkbox'));
    fireEvent.click(screen.getByText('Book now'));
    await screen.findByText(STALE_KO);
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(mocks.authFetch.mock.calls[0][1].body)).estimateConsent).toEqual({ agreed: true, policyVersion: OLD });

    // 옛 글에 다시 동의한 채로 또 보내지 못한다.
    expect((screen.getByTestId('estimate-consent-checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText('Book now').closest('button')).toBeDisabled();
    expect(screen.queryByText(/QR 로 결제/)).toBeNull();

    // 다시 시도 = 페이지 새로 고침 (예전: SDK 만 다시 받아 같은 판을 또 보냄 → 무한 거절)
    fireEvent.click(screen.getByText('Retry'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    expect(ppButtons).toHaveLength(0);

    // 새로 고침 = 새 번들(새 판) — 새 글에 다시 동의 → 주문이 만들어지고 PayPal 버튼이 그려진다.
    first.unmount();
    render(<Harness version={FRONT_VERSION} />);
    expect(screen.queryByText(STALE_KO)).toBeNull();
    fireEvent.click(screen.getByTestId('estimate-consent-checkbox'));
    fireEvent.click(screen.getByText('Book now'));
    await waitFor(() => expect(ppButtons).toHaveLength(1));
    expect(mocks.authFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(mocks.authFetch.mock.calls[1][1].body)).estimateConsent).toEqual({ agreed: true, policyVersion: SERVER_VERSION });
    expect(ppButtons[0].createOrder()).toBe('ORD-1');
  });

  it('다른 오류의 "다시 시도" 는 그대로 SDK 다시 받기(새로 고침 아님)', async () => {
    mocks.authFetch.mockImplementation(async () => ({ ok: false, status: 400, json: async () => ({ ok: false, code: 'SOMETHING', error: 'boom' }) }));
    render(<Harness version={FRONT_VERSION} />);
    fireEvent.click(screen.getByTestId('estimate-consent-checkbox'));
    fireEvent.click(screen.getByText('Book now'));
    await screen.findByText('boom');
    fireEvent.click(screen.getByText('Retry'));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByText('boom')).toBeNull();
  });

  it('결제 화면은 거절 때 체크를 풀고 위자드 입력을 5단계로 다시 저장한다(새로 고침 뒤 이어서 하기)', () => {
    const page = src('src/pages/CharterNewPage.tsx');
    expect(page).toMatch(/onEstimateConsentStale=\{\(\) => \{\s*setEstimateAgreed\(false\);\s*saveWizardSnapshot\('charter', \{ state, manualKm: null \}, 5\);/);
    clearWizardSnapshot('charter');
    saveWizardSnapshot('charter', { state: { service: 'airport_transfer' }, manualKm: null }, 5);
    const snap = loadWizardSnapshot<{ state: { service: string }; manualKm: null }>('charter');
    expect(snap?.step).toBe(5);
    expect(snap?.values.state.service).toBe('airport_transfer');
    clearWizardSnapshot('charter');
  });
});
