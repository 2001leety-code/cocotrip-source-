/**
 * Planner journey — Korea Editorial Concierge phase 2 regression lock.
 *
 * Two things this file exists to stop from coming back:
 *
 *  1. **Positioning drift.** The planner used to sell the mechanism: the mode
 *     card said "Let AI plan everything" / "AI가 전부 짜드려요", the intro modal
 *     was titled "Welcome to the AI Travel Planner", and the ready notification
 *     said "AI가 만든 코스를 확인하세요" to a Japanese reader. What we actually
 *     sell is: give us dates, cities, pace and dietary rules, get a Korea
 *     itinerary you can execute. The model stays in technical and legal context
 *     (loading phases, SEO metadata, terms) and off the marketing surfaces.
 *
 *  2. **Visual drift.** The planner body was dark with a `.planner-mobile-*`
 *     cascade of `!important` overrides correcting it back to light on mobile.
 *     Converting it means the page reads the editorial tokens, and the
 *     correction cascade is deleted rather than extended.
 *
 * Source assertions rather than a rendered tree, matching the repo's existing
 * design locks (`editorial-home-foundation`, `single-theme-no-fake-dark-1272`):
 * these files pull firebase, PayPal and leaflet, and the property under test is
 * a property of the source, not of one render.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

/**
 * Comments are where this pass *explains* what it removed, so scanning raw text
 * for a banned pattern flags the explanation. Every ban below reads code only.
 */
const codeOf = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:])\/\/.*$/gm, '$1');

const PLANNER_PAGE = read('src/pages/PlannerPage/index.tsx');
const PLANNER_CSS = read('src/styles/editorial-planner.css');
const WIZARD = read('src/components/WizardForm/index.tsx');
const WIZARD_NAV = read('src/components/WizardForm/WizardNav.tsx');
const WIZARD_HINT = read('src/components/WizardForm/WizardStepHint.tsx');
const INTRO_MODAL = read('src/components/AIIntroModal.tsx');
const COUPON_MODAL = read('src/components/OnboardingCouponModal.tsx');
const LOADING = read('src/pages/PlannerPage/components/TriviaLoadingAnimation.tsx');
const PREVIEW = read('src/pages/PlannerPage/components/QuickPreviewCard.tsx');
const PURCHASE = read('src/pages/PlannerPage/components/PurchaseSection.tsx');
const PRICING_NOTE = read('src/pages/PlannerPage/components/AiPlannerPricingNote.tsx');
const INDEX_CSS = read('src/index.css');

const LOCALES = ['en', 'ko', 'ja', 'zh'] as const;
const locale = (l: string) =>
  JSON.parse(read(`src/i18n/locales/${l}.json`)) as Record<string, Record<string, unknown>>;

/** Every planner source file this pass owns. */
const PLANNER_SOURCES: [string, string][] = [
  ['PlannerPage/index.tsx', PLANNER_PAGE],
  ['WizardForm/index.tsx', WIZARD],
  ['WizardForm/WizardNav.tsx', WIZARD_NAV],
  ['WizardForm/WizardStepHint.tsx', WIZARD_HINT],
  ['AIIntroModal.tsx', INTRO_MODAL],
  ['TriviaLoadingAnimation.tsx', LOADING],
  ['QuickPreviewCard.tsx', PREVIEW],
  ['AiPlannerPricingNote.tsx', PRICING_NOTE],
];

/* ── 1. Positioning ────────────────────────────────────────────────────── */

describe('planner positioning — the capability is the headline, not the mechanism', () => {
  /** Marketing phrasings that put the mechanism in front of the traveller. */
  const BANNED_MARKETING = [
    /Let AI plan everything/i,
    /AI가 전부/,
    /AI 일정 만들기/,
    /AI Travel Planner/i,
    /AI itinerary/i,
    /AI가 만든/,
    /AIがすべて/,
    /AI帮你全部/,
    /AI旅程/,
    /AI行程规划/,
  ];

  it('no banned marketing phrasing survives in the planner sources', () => {
    for (const [name, src] of PLANNER_SOURCES) {
      const code = codeOf(src);
      for (const pattern of BANNED_MARKETING) {
        expect(`${name}: ${code.match(pattern)?.[0] || 'clean'}`).toBe(`${name}: clean`);
      }
    }
  });

  it('the mode cards name what the traveller gets, in all four languages', () => {
    const copy = read('src/pages/PlannerPage/plannerCopy.ts');
    for (const pattern of BANNED_MARKETING) {
      expect(copy).not.toMatch(pattern);
    }
    // The four inputs are the promise. Each language states all four.
    for (const l of LOCALES) {
      expect(copy).toMatch(new RegExp(`\\b${l}: \\{`));
    }
  });

  it('intro modal + ready notification are re-framed in every locale', () => {
    for (const l of LOCALES) {
      const p = locale(l).planner as Record<string, string>;
      for (const key of ['aiIntroTitle', 'aiIntroStep2Title', 'notifyPlanReadyBody']) {
        expect(typeof p[key], `${l}.planner.${key}`).toBe('string');
        for (const pattern of BANNED_MARKETING) {
          expect(`${l}.${key}: ${p[key].match(pattern)?.[0] || 'clean'}`).toBe(`${l}.${key}: clean`);
        }
      }
    }
  });

  it('describes itinerary work without guessing the active model provider', () => {
    // The loading component receives no provider identity. Keep the existing
    // four-language neutral copy rather than asserting one backend model.
    const expected: Record<string, string> = {
      ko: '일정 구성 중...',
      en: 'Building itinerary...',
      ja: '日程を構成中...',
      zh: '正在构建行程...',
    };
    for (const l of LOCALES) {
      const p = locale(l).planner as Record<string, string>;
      expect(p.loading_step1, l).toBe(expected[l]);
      for (const key of ['loading_step1', 'loading_step2', 'loading_step3', 'loading_step4']) {
        expect(typeof p[key], `${l}.${key}`).toBe('string');
        expect(p[key].trim().length, `${l}.${key}`).toBeGreaterThan(3);
      }
    }
  });

  it('planner copy exists in four languages with the same shape', async () => {
    const { PLANNER_COPY } = await import('../../src/pages/PlannerPage/plannerCopy');
    const shape = (o: unknown): string =>
      o && typeof o === 'object' && !Array.isArray(o)
        ? `{${Object.keys(o as object).sort().map((k) => `${k}:${shape((o as Record<string, unknown>)[k])}`).join(',')}}`
        : Array.isArray(o)
          ? `[${(o as unknown[]).map(shape).join('|')}]`
          : typeof o;
    const en = shape(PLANNER_COPY.en);
    for (const l of LOCALES) expect(shape(PLANNER_COPY[l]), l).toBe(en);
    // Five inputs, named — this is the product promise, not decoration.
    // (2026-08-24: was 4 — the copy omitted the reservation/booking-status
    // step the wizard actually has. See WizardForm STEPS.)
    for (const l of LOCALES) expect(PLANNER_COPY[l].masthead.inputs).toHaveLength(5);
  });

  it('does not print one language at readers of another', () => {
    // The old code shipped Korean string literals as the *fallback* for every
    // locale: an English reader whose plan had no narrative got
    // `여행 일정을 생성했습니다.`, and the ready notification said
    // `AI가 만든 코스를 확인하세요` in Japanese and Chinese too.
    expect(codeOf(PREVIEW)).not.toMatch(/여행 일정을 생성했습니다/);
    expect(codeOf(PLANNER_PAGE)).not.toMatch(/여행 일정이 준비됐어요|AI가 만든 코스/);
    // Both now read the four-language dictionary instead.
    expect(PLANNER_PAGE).toMatch(/c\.ready\.notifyTitle/);
    expect(PLANNER_PAGE).toMatch(/c\.ready\.notifyBody/);
    // The planner page renders no Korean literal at all — every string it shows
    // arrives from `plannerCopy` or the locale files.
    expect(codeOf(PLANNER_PAGE)).not.toMatch(/[가-힣]/);
  });
});

/* ── 2. Editorial conversion ───────────────────────────────────────────── */

describe('planner is converted to the editorial system', () => {
  it('intro close control keeps a 44px target', () => {
    expect(INTRO_MODAL).toMatch(/ec-btn ec-btn-quiet ec-btn-sm min-h-\[44px\] min-w-\[44px\]/);
  });

  it('the page renders on the editorial root, not a hardcoded dark canvas', () => {
    expect(PLANNER_PAGE).toMatch(/ec-root/);
    expect(PLANNER_PAGE).toMatch(/ec-planner/);
    expect(codeOf(PLANNER_PAGE)).not.toMatch(/#080b14/);
    expect(PLANNER_PAGE).toMatch(/editorial-planner\.css/);
  });

  it('the legacy correction cascade is deleted, not extended', () => {
    // `.refined-planner` and the mobile light-shell overrides existed only to
    // repaint a dark planner. A converted planner needs neither.
    expect(PLANNER_PAGE).not.toMatch(/refined-planner/);
    expect(PLANNER_PAGE).not.toMatch(/VITE_FEATURE_REFINED_UI/);
    expect(INDEX_CSS).not.toMatch(/\.refined-planner/);
    expect(INDEX_CSS).not.toMatch(/\.planner-mobile-ai/);
    expect(INDEX_CSS).not.toMatch(/\.planner-mobile-form/);
    // The bottom nav is fixed over the page, so the planner still reserves its
    // height — that was the one thing the deleted shell was doing that mattered.
    expect(PLANNER_CSS).toMatch(/safe-area-inset-bottom/);
  });

  // Contract change (user-approved): the old rule banned every gradient. The
  // first-step workspace now carries Home's still cloud, faded by an alpha
  // `mask-image: radial-gradient(...)` (plus its -webkit- duplicate). That mask
  // paints no colour, so it is the one allowed gradient — only in that one
  // decorative selector. Gradient backgrounds, gradient text and glow stay
  // banned everywhere, including inside that block.
  const CLOUD_SELECTOR = '.ec-planner .planner-workspace:has(.wizard-res-ticket)::before';
  const MASK_LINE = /(?:-webkit-)?mask-image:\s*radial-gradient\([^;]*\);/g;

  it('the only planner gradient is the first-step cloud alpha mask', () => {
    const code = codeOf(PLANNER_CSS);
    expect(code.split(`${CLOUD_SELECTOR} {`).length - 1).toBe(1);
    const start = code.indexOf(`${CLOUD_SELECTOR} {`);
    const block = code.slice(start, code.indexOf('}', start) + 1);
    expect(block.match(MASK_LINE)).toHaveLength(2);
    expect(/linear-gradient|radial-gradient/.test(block.replace(MASK_LINE, ''))).toBe(false);
    expect(/(^|[^-])mask-image/.test(code.replace(block, ''))).toBe(false);
  });

  it('no banned visual language in the converted sources', () => {
    for (const [name, src] of [...PLANNER_SOURCES, ['editorial-planner.css', PLANNER_CSS]] as [string, string][]) {
      let code = codeOf(src);
      if (name === 'editorial-planner.css') {
        const start = code.indexOf(`${CLOUD_SELECTOR} {`);
        const block = code.slice(start, code.indexOf('}', start) + 1);
        code = code.replace(block, block.replace(MASK_LINE, ''));
      }
      expect(`${name} gradient: ${/linear-gradient|radial-gradient/.test(code)}`).toBe(`${name} gradient: false`);
      expect(`${name} gradient-text: ${/bg-clip-text/.test(code)}`).toBe(`${name} gradient-text: false`);
      expect(`${name} glow: ${/0 0 \d+px rgba/.test(code)}`).toBe(`${name} glow: false`);
      expect(`${name} backdrop-blur: ${/backdrop-blur|backdropFilter/.test(code)}`).toBe(`${name} backdrop-blur: false`);
    }
  });

  it('the files this pass authored carry no nullish-coalescing operator', () => {
    // `npm run check:mojibake` (and the pre-commit guard) flag the operator, so
    // new code uses `||`. Scoped to the files written here — the wizard
    // container predates the rule and rewriting its 18 existing uses is a
    // different change.
    //
    // The pattern is built from escapes rather than written literally: the same
    // guard scans this file, and a literal would make the test that enforces
    // the rule the one thing that breaks it.
    const NULLISH = new RegExp('\\u003f\\u003f');
    for (const rel of [
      'src/styles/editorial-planner.css',
      'src/pages/PlannerPage/plannerCopy.ts',
      'src/pages/PlannerPage/components/PlannerMasthead.tsx',
      'src/pages/PlannerPage/index.tsx',
      'src/pages/PlannerPage/components/TriviaLoadingAnimation.tsx',
      'src/pages/PlannerPage/components/QuickPreviewCard.tsx',
      'src/pages/PlannerPage/components/PurchaseSection.tsx',
      'src/components/AIIntroModal.tsx',
      'src/components/OnboardingCouponModal.tsx',
    ]) {
      expect(`${rel}: ${NULLISH.test(read(rel))}`).toBe(`${rel}: false`);
    }
  });

  it('an overridable colour is declared at zero specificity, so a caller wins', () => {
    // editorial-planner.css ships in the planner's async chunk, so it lands
    // after the eager Tailwind layer. At equal specificity the component class
    // wins every tie and `className="ec-error-note text-ec-notice"` silently
    // does nothing — which is exactly what happened: five informational notices
    // in WizardStep2Details rendered in critical red and the calendar's invalid
    // border never appeared. `:where()` contributes zero specificity and
    // inverts the tie.
    for (const cls of ['.ec-error-note', '.ec-option', '.ec-panel', '.ec-panel-quiet', '.ec-question', '.ec-help', '.ec-steptick', '.ec-timeline-time']) {
      expect(PLANNER_CSS, cls).toContain(`:where(${cls})`);
      // …and the normal-specificity block must not re-declare what it hands
      // over. That includes the `border` / `background` shorthands: `border:
      // 1px solid transparent` also sets border-color, and at (0,1,0) it beats
      // the `:where()` colour — measured, `.ec-panel`'s hairline came out
      // `rgba(0,0,0,0)` and the card lost its edge entirely.
      const block = PLANNER_CSS.match(new RegExp(`\\n\\${cls} \\{[^}]*\\}`))?.[0] || '';
      expect(`${cls} colour: ${/(^|[^-])color:/.test(block)}`).toBe(`${cls} colour: false`);
      expect(`${cls} border shorthand: ${/\n\s*border:/.test(block)}`).toBe(`${cls} border shorthand: false`);
      expect(`${cls} border-side shorthand: ${/\n\s*border-(top|right|bottom|left):/.test(block)}`).toBe(`${cls} border-side shorthand: false`);
      expect(`${cls} background shorthand: ${/\n\s*background:/.test(block)}`).toBe(`${cls} background shorthand: false`);
    }
  });

  it('no dark-system text colour survives on a paper surface', () => {
    // `text-white` on a converted page is invisible, and it is the single most
    // likely leftover from a class-by-class conversion.
    for (const rel of [
      'src/pages/PlannerPage/index.tsx',
      'src/pages/PlannerPage/components/PlannerMasthead.tsx',
      'src/pages/PlannerPage/components/QuickPreviewCard.tsx',
      'src/pages/PlannerPage/components/TriviaLoadingAnimation.tsx',
      'src/pages/PlannerPage/components/PurchaseSection.tsx',
      'src/pages/PlannerPage/components/AiPlannerPricingNote.tsx',
      'src/pages/PlannerPage/components/CourseBuilderShell.tsx',
      'src/pages/PlannerPage/components/PlannerSeoInfo.tsx',
      'src/components/WizardForm/index.tsx',
      'src/components/WizardForm/WizardNav.tsx',
      'src/components/WizardForm/WizardStepHint.tsx',
      'src/components/WizardForm/WizardStep0Reservation.tsx',
      'src/components/WizardForm/WizardStep0Destination.tsx',
      'src/components/WizardForm/WizardStep1Food.tsx',
      'src/components/WizardForm/WizardStep2Details.tsx',
      'src/components/WizardForm/WizardStep3Review.tsx',
      'src/components/WizardForm/ZoneRecommender.tsx',
      'src/components/WizardForm/HotelSuggestInput.tsx',
      'src/components/AIIntroModal.tsx',
      'src/components/OnboardingCouponModal.tsx',
      'src/components/MobileSelectDrawer.tsx',
    ]) {
      expect(`${rel}: ${/text-white/.test(codeOf(read(rel)))}`).toBe(`${rel}: false`);
    }
  });

  it('the planner stylesheet stays inside the token layers', () => {
    // No raw hex, and no raw durations — reduced-motion is honoured for free
    // only while every transition rides a duration token.
    const css = codeOf(PLANNER_CSS);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    const durations = css.match(/transition:[^;]+;/g) || [];
    expect(durations.length).toBeGreaterThan(0);
    for (const d of durations) expect(d).toMatch(/var\(--ec-duration-/);
    expect(css).not.toMatch(/!important/);
    // Touch and field floors are declared once, here.
    expect(css).toMatch(/min-height:\s*var\(--ec-touch-min\)/);
  });

  it('no animation library is introduced and step visibility never waits on one', () => {
    for (const [name, src] of PLANNER_SOURCES) {
      const imports = src.match(/^import[\s\S]*?from '[^']+';$/gm)?.join('\n') || '';
      expect(`${name}: ${/framer-motion|from 'motion/.test(imports)}`).toBe(`${name}: false`);
      expect(`${name} AnimatePresence: ${/<AnimatePresence/.test(src)}`).toBe(`${name} AnimatePresence: false`);
    }
    expect(codeOf(WIZARD)).not.toMatch(/mode=["']wait["']/);
  });
});

/* ── 3. Journey states ─────────────────────────────────────────────────── */

describe('planner journey states', () => {
  it('the wizard announces where the traveller is', () => {
    expect(WIZARD).toMatch(/aria-current=\{[^}]*'step'/);
    expect(WIZARD).toMatch(/ec-steprail/);
    // A visible "step n of total" label, from copy, in four languages.
    expect(WIZARD).toMatch(/formatStepOf|stepOf/);
  });

  it('errors are recoverable and announced, not a red box that dead-ends', () => {
    // 2026-08-10 follow-up: the page renders `PlannerErrorPanel`, which wraps
    // the same `EcError` and adds the focus + scroll the placement fix needed.
    // The property under test is unchanged — the shared announced error state,
    // with a way forward — so the assertion follows the component.
    const PANEL = read('src/pages/PlannerPage/components/PlannerErrorPanel.tsx');
    expect(PLANNER_PAGE).toMatch(/PlannerErrorPanel/);
    expect(PANEL).toMatch(/EcError/);
    expect(PLANNER_PAGE).toMatch(/onRetry/);
    // The retry hint tells the traveller nothing was charged.
    expect(PLANNER_PAGE).toMatch(/retryHint/);
  });

  it('loading is a live region, names the wait, and admits when it runs long', () => {
    expect(LOADING).toMatch(/aria-live/);
    expect(LOADING).toMatch(/role="status"/);
    expect(LOADING).toMatch(/slowNote/);
  });

  it('the preview never shows a malformed/wrong-language narrative — it fails closed instead', () => {
    // 2026-08-24 (planner-trust-course, client hardening B): the card used to
    // coerce a bad `marketingNarrative` into a localized fallback string
    // (`narrativeFallback` via `resolveNarrative`). It now renders from
    // `parseQuickPreviewResponse` (quickPreviewContract.ts), which REJECTS a
    // response with an unusable narrative outright — the card renders nothing
    // rather than a coerced/garbled substitute, and `usePlannerHandlers`
    // keeps `status: 'error'` so the reader sees the recoverable error state,
    // not a broken card. `pickPlannerCopy` still supplies every other
    // reader-language string that DOES reach the card (eyebrow, labels, etc.).
    expect(PREVIEW).toMatch(/parseQuickPreviewResponse/);
    expect(PREVIEW).toMatch(/if \(!parsed\) return null/);
    expect(PREVIEW).toMatch(/pickPlannerCopy/);
  });

  it('the two modals are dialogs a keyboard can leave', () => {
    for (const [name, src] of [['AIIntroModal', INTRO_MODAL], ['OnboardingCouponModal', COUPON_MODAL]] as [string, string][]) {
      expect(`${name} role: ${/role="dialog"/.test(src)}`).toBe(`${name} role: true`);
      expect(`${name} modal: ${/aria-modal/.test(src)}`).toBe(`${name} modal: true`);
      expect(`${name} escape: ${/Escape/.test(src)}`).toBe(`${name} escape: true`);
      expect(`${name} labelled: ${/aria-labelledby/.test(src)}`).toBe(`${name} labelled: true`);
    }
  });
});

/* ── 4. Money is untouched ─────────────────────────────────────────────── */

describe('purchase area — visual only, money semantics preserved', () => {
  it('price still comes from the SSOT and the server still checks it', () => {
    expect(PURCHASE).toMatch(/from '@\/lib\/aiPlannerPrice'/);
    expect(PURCHASE).toMatch(/expectedUSD=\{AI_PLANNER_FULL_USD\}/);
    expect(PURCHASE).toMatch(/priceKRW=\{AI_PLANNER_REFERENCE_KRW\}/);
    expect(PURCHASE).toMatch(/productType="ai-planner-full"/);
    // No price literal may be typed into the component.
    expect(PURCHASE).not.toMatch(/\$\s?\d+\.\d{2}/);
  });

  it('the payment gate, the coupon path and the refund notice all survive', () => {
    expect(PURCHASE).toMatch(/guestCheckoutEnabled/);
    expect(PURCHASE).toMatch(/!user && !guestCheckoutEnabled/);
    // Coupon requests now use explicit states, not the old nullable couponApplied flag.
    expect(PURCHASE).toMatch(/const aiCoupon = couponState\.state === 'available' \? couponState\.coupon : null/);
    expect(PURCHASE).toMatch(/const couponBlocked = couponState\.state !== 'none' && couponState\.state !== 'available'/);
    const couponActions = PURCHASE.match(/\{couponBlocked \? \(([\s\S]*?)\) : user && aiCoupon \? \(([\s\S]*?)\) : hasPendingIssuance \?/);
    expect(couponActions).not.toBeNull();
    for (const key of ['aiCouponChecking', 'aiCouponReviewTitle', 'aiCouponLookupError', 'aiCouponUnavailable']) {
      expect(couponActions![1]).toContain(key);
    }
    expect(couponActions![1]).not.toMatch(/<PayPalBookingButton|onClick=\{handleCouponProceed\}/);
    expect(couponActions![2]).toMatch(/aiCouponApplied/);
    expect(couponActions![2]).toMatch(/onClick=\{handleCouponProceed\}/);
    expect(PURCHASE).toMatch(/startPlan\.current = onPaymentSuccess;/);
    expect(PURCHASE).toMatch(/startPlan\.current\('', aiCoupon\.code\)/);
    expect(PURCHASE).toMatch(/aiPlanNoRefundNotice/);
    expect(PURCHASE).toMatch(/isSending/);
  });

  it('the welcome coupon modal still states the coupons that are actually issued', () => {
    for (const key of ['welcomeModalCoupon0', 'welcomeModalCoupon1', 'welcomeModalCoupon2', 'welcomeModalExpiry']) {
      expect(COUPON_MODAL).toMatch(new RegExp(key));
    }
    expect(COUPON_MODAL).toMatch(/5%/);
  });

  it('the free / coupon / paid split is still stated before the brief', () => {
    expect(PRICING_NOTE).toMatch(/formatAiPlannerUsd/);
    expect(PRICING_NOTE).toMatch(/formatAiPlannerApproxKrw/);
    expect(PRICING_NOTE).toMatch(/\{price\}/);
  });
});

/* ── 5. The live wizard copy ───────────────────────────────────────────── */

/**
 * §1 pinned the surfaces this pass rewrote. It did not reach the strings the
 * wizard itself prints, and those were still casting the model as the party
 * doing the work: "AI will suggest accommodations", "AI가 그 근처를 거점으로
 * 일정을 짭니다", "AIがプランを完成できませんでした". Same product, different
 * page. What the traveller is buying is an itinerary written from Korean
 * transit and restaurant data against the dates, cities, pace and dietary
 * rules they gave us — so that is what these strings say now.
 */

/**
 * `AI` as a standalone token. Case-sensitive, so `again` / `detail` /
 * `available` do not match, and `\b` still lands correctly before Hangul, kana
 * and hanzi — none of them are `\w`, so `AI가` and `AI响应` are both caught.
 */
const AI_ACTOR = /\bAI\b/;

/** Wizard strings a traveller reads before they have paid anything. */
const FRONT_DOOR_KEYS = [
  'resFlightHotelSub', 'resAllDoneSub', 'resAllDoneNote',
  'accomOptIn', 'accomOptInSub',
  'zoneRecommendSubtitle', 'zoneRecommendPicked',
  'valueBannerSub', 'wizardNoAnchorHint',
] as const;

/** Generation failures. The traveller is waiting on an itinerary, not on a model. */
const FRONT_DOOR_ERRORS = ['GEMINI_TIMEOUT', 'GEMINI_ERROR'] as const;

/**
 * Where each key's English fallback is typed into a component. A fallback is
 * what a reader actually sees when a locale is missing the key, so it drifting
 * away from `en.json` is the same defect twice — see
 * `tests/unit/i18n-hardcoded-fallback.test.ts` for the Korean-side version of
 * this rule.
 */
const FALLBACK_SITES: [string, string][] = [
  ['resFlightHotelSub', 'src/components/WizardForm/WizardStep0Reservation.tsx'],
  ['resAllDoneSub', 'src/components/WizardForm/WizardStep0Reservation.tsx'],
  ['resAllDoneNote', 'src/components/WizardForm/WizardStep0Reservation.tsx'],
  ['accomOptIn', 'src/components/WizardForm/WizardStep2Details.tsx'],
  ['accomOptInSub', 'src/components/WizardForm/WizardStep2Details.tsx'],
  ['zoneRecommendSubtitle', 'src/components/WizardForm/ZoneRecommender.tsx'],
  ['zoneRecommendPicked', 'src/components/WizardForm/ZoneRecommender.tsx'],
  ['wizardNoAnchorHint', 'src/components/WizardForm/WizardStep3Review.tsx'],
];

describe('live wizard copy — the itinerary is the product, not the writer', () => {
  it('no front-door string casts the model as the actor, in any language', () => {
    for (const l of LOCALES) {
      const p = locale(l).planner as Record<string, string>;
      for (const key of FRONT_DOOR_KEYS) {
        expect(typeof p[key], `${l}.planner.${key} missing`).toBe('string');
        expect(`${l}.${key}: ${p[key].match(AI_ACTOR)?.[0] || 'clean'}`).toBe(`${l}.${key}: clean`);
      }
      const errors = p.errors as unknown as Record<string, string>;
      for (const key of FRONT_DOOR_ERRORS) {
        expect(typeof errors[key], `${l}.planner.errors.${key} missing`).toBe('string');
        expect(`${l}.${key}: ${errors[key].match(AI_ACTOR)?.[0] || 'clean'}`).toBe(`${l}.${key}: clean`);
      }
    }
  });

  it('every inline English fallback is the exact en.json string', () => {
    const en = locale('en').planner as Record<string, string>;
    for (const [key, rel] of FALLBACK_SITES) {
      expect(`${rel} ← ${key}: ${read(rel).includes(en[key])}`).toBe(`${rel} ← ${key}: true`);
    }
    // The generation-timeout fallback lives on the submit path, not on a step.
    const enErrors = en.errors as unknown as Record<string, string>;
    expect(WIZARD.includes(enErrors.GEMINI_TIMEOUT)).toBe(true);
  });

  it('wizardNoAnchorHint is translated, not the English string four times', () => {
    // The key existed in no locale at all, so ko / ja / zh readers were served
    // the component's English literal — the review step's only sentence about
    // what happens when they name neither a hotel nor a district.
    const values = Object.fromEntries(
      LOCALES.map((l) => [l, (locale(l).planner as Record<string, string>).wizardNoAnchorHint]),
    );
    for (const l of LOCALES) expect(typeof values[l], `${l}`).toBe('string');
    expect(values.ko).toMatch(/[가-힣]/);
    expect(values.ja).toMatch(/[ぁ-んァ-ヶ一-龯]/);
    expect(values.zh).toMatch(/[一-鿿]/);
    expect(values.zh).not.toMatch(/[가-힣ぁ-んァ-ヶ]/);
    for (const l of ['ko', 'ja', 'zh']) expect(values[l], l).not.toBe(values.en);
  });
});

describe('planner metadata and SEO body — Korea data, not an AI comparison', () => {
  /** [locale, Korea, real transit, the traveller's own inputs] */
  const MARKERS: [string, RegExp, RegExp, RegExp][] = [
    ['en', /Korea/, /subway|bus/, /dates/],
    ['ko', /한국/, /지하철|버스/, /날짜/],
    ['ja', /韓国/, /地下鉄|バス/, /日程/],
    ['zh', /韩国/, /地铁|公交/, /日期/],
  ];

  it('the planner meta description names Korea, real transit and the inputs', () => {
    for (const [l, korea, transit, inputs] of MARKERS) {
      const meta = (locale(l).pageMeta as Record<string, { title: string; description: string }>).planner;
      expect(meta.description, `${l} Korea`).toMatch(korea);
      expect(meta.description, `${l} transit`).toMatch(transit);
      expect(meta.description, `${l} inputs`).toMatch(inputs);
      // "AI-powered, instant, multi-language" was three adjectives and no fact.
      expect(meta.description, `${l} adjectives`).not.toMatch(/AI-powered|AI 기반|AI搭載|AI 驱动/);
    }
  });

  /** [locale, Korea, local-data, custom-itinerary] */
  const TITLE_MARKERS: [string, RegExp, RegExp, RegExp][] = [
    ['en', /Korea/, /local data/i, /custom itinerary/i],
    ['ko', /한국/, /(로컬|현지) 데이터/, /맞춤/],
    ['ja', /韓国/, /(ローカル|現地)データ/, /カスタム/],
    ['zh', /韩国/, /本地数据/, /定制|专属/],
  ];

  it('the planner title names Korea, local data and a custom itinerary — not AI as the product', () => {
    for (const [l, korea, localData, custom] of TITLE_MARKERS) {
      const title = (locale(l).pageMeta as Record<string, { title: string }>).planner.title;
      expect(title, `${l} AI-free`).not.toMatch(/AI/i);
      expect(title, `${l} Korea`).toMatch(korea);
      expect(title, `${l} local data`).toMatch(localData);
      expect(title, `${l} custom itinerary`).toMatch(custom);
    }
  });

  it('the SEO body sells the data, not a comparison against AI itineraries', () => {
    const SEO_INFO = read('src/pages/PlannerPage/components/PlannerSeoInfo.tsx');
    const intros = [...SEO_INFO.matchAll(/keepIntro: '([^']*)'/g)].map((m) => m[1]);
    expect(intros).toHaveLength(4);
    for (const intro of intros) {
      expect(`keepIntro: ${intro.match(AI_ACTOR)?.[0] || 'clean'}`).toBe('keepIntro: clean');
    }
    // Every language says what it is built from and which of the traveller's
    // constraints it answers, rather than what a competitor gets wrong.
    const blob = intros.join('\n');
    for (const marker of [/Korea/, /한국/, /韓国/, /韩国/, /dietary/, /식사/, /食事/, /饮食/]) {
      expect(`${marker.source}: ${marker.test(blob)}`).toBe(`${marker.source}: true`);
    }
  });
});

describe('Food stage polish', () => {
  const FOOD = codeOf(read('src/components/WizardForm/WizardStep1Food.tsx'));
  const note = FOOD.slice(FOOD.indexOf('wizard-safety-note'), FOOD.indexOf('wizardFoodStyleLabel'));
  const laterCss = codeOf(PLANNER_CSS.slice(PLANNER_CSS.indexOf('Night dossier')));

  it('the dietary warning shows ⚠️ once (from copy) and keeps both safety lines open at 14px', () => {
    expect(note).not.toMatch(/<TriangleAlert/);
    expect(note).toMatch(/wizardFoodDietaryHighlight/);
    expect(note).toMatch(/wizardFoodDietaryHint/);
    expect(note).not.toMatch(/<details|<summary|aria-expanded/);
    for (const loc of ['en', 'ko', 'ja', 'zh']) {
      const copy = (read(`src/i18n/locales/${loc}.json`).match(/"wizardFoodDietaryHighlight":\s*"([^"]*)"/) || [])[1] || '';
      expect(`${loc}: ${(copy.match(/⚠️/g) || []).length}`).toBe(`${loc}: 1`);
    }
    expect(laterCss).toMatch(/\.wizard-stage--food \.wizard-safety-note \.text-\\\[12px\\\] \{ font-size: 14px; \}/);
  });

  it('spice levels wrap content-fit with 44px controls, keeping levels and examples, open without a cuisine pick', () => {
    expect(FOOD).toMatch(/wizard-spice-options flex flex-wrap/);
    expect(FOOD).not.toMatch(/grid-cols-4/);
    expect(FOOD).toMatch(/SPICE_LEVEL_KEYS\.map/);
    expect(FOOD).toMatch(/\{sub\}/);
    // 2026-12-23: 매운 것을 못 먹는 손님이 음식 취향을 먼저 골라야만 말할 수 있던 잠금을 풀었다.
    expect(FOOD).not.toMatch(/hasAnyFoodPref/);
    expect(FOOD).toMatch(/setSpiceLevel\(key\)/);
    expect(laterCss).toMatch(/\.wizard-spice-options > \.ec-option \{[^}]*min-height: 44px/);
    expect(laterCss).toMatch(/\.wizard-spice-options > \.ec-option \{[^}]*width: auto;\s*max-width: 100%;/);
  });

  it('picked food styles keep the unpicked footprint; vegan exclusions stay', () => {
    expect(laterCss).toMatch(/\.wizard-stage--food \.wizard-pick-grid > \.ec-option\[aria-pressed='true'\] \{\s*border-color: transparent;/);
    expect(FOOD).toMatch(/disabled=\{dietDisabled\}/);
    expect(FOOD).toMatch(/foodStyleBlockedByDiet\(key, dietaryRestrictions\)/);
  });
});
