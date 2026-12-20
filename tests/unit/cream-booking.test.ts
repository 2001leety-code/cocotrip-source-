// @vitest-environment jsdom
/**
 * Booking and payment windows in cream (2026-12-20): the windows drawn on <body> carry the cream class only on
 * cream pages with the V3 look on, a new step starts at the top with focus on its title, and the token copy in
 * cream-booking.css cannot drift from customer-cream.css.
 */
import { createElement } from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const css = (name: string) => readFileSync(`src/styles/${name}.css`, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const src = (name: string) => readFileSync(`src/${name}`, 'utf-8').replace(/\r\n/g, '\n');
const FILES = [
  'components/tours/TourBookingDialog.tsx', 'components/tours/RefundPolicyModal.tsx',
  'components/PayPalBookingButton.tsx', 'components/CartButton.tsx',
];

afterEach(() => { cleanup(); vi.resetModules(); window.history.replaceState(null, '', '/'); });

describe('cream-booking.css', () => {
  it('repeats the cream token values, not its own', () => {
    const read = (text: string) => new Map([...text.matchAll(/(--ec-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].replace(/\s+/g, ' ').trim()]));
    const plain = (value = '') => value
      .replace(/color-mix\(in srgb, var\(--ecp-charcoal\) (\d+)%, transparent\)/g, (_, n) => `rgba(59, 58, 56, ${Number(n) / 100})`)
      .replace(/color-mix\(in srgb, var\(--ecp-charcoal-deep\) (\d+)%, transparent\)/g, (_, n) => `rgba(43, 42, 40, ${Number(n) / 100})`)
      .replace(/color-mix\(in srgb, var\(--ecp-sage\) (\d+)%, transparent\)/g, (_, n) => `rgba(111, 143, 134, ${Number(n) / 100})`);
    const base = read(css('customer-cream').split('}').find((block) => block.includes('--ec-surface-page:')) || '');
    const copy = read(css('cream-booking').split('}')[0]);
    // Headings of these windows use the night serif; cream has one typeface.
    expect(copy.get('--ec-night-serif')).toBe('var(--ecp-font-sans)');
    copy.delete('--ec-night-serif');
    expect(copy.size).toBeGreaterThan(30);
    for (const [name, value] of copy) expect(`${name}: ${plain(value)}`).toBe(`${name}: ${plain(base.get(name))}`);
  });

  it('finds the two slot price colours the picker writes inline', () => {
    const picker = src('components/tours/SlotPicker.tsx');
    expect(picker).toContain("modifier > 0 ? '#FFD250' : '#7EE29C'"); // = rgb(255, 210, 80), rgb(126, 226, 156)
    expect(css('cream-booking')).toContain("span[style*='rgb(255, 210, 80)']");
    expect(css('cream-booking')).toContain("span[style*='rgb(126, 226, 156)']");
  });

  it('does not push the icons and tick boxes of the booking dialog down on phones', () => {
    // They carry aria-hidden too; the 8px belongs to the step bar in the header only. Switch off: as it was, on all of them.
    const sheet = readFileSync('src/index.css', 'utf-8');
    expect(sheet).toMatch(/\.cocotrip-mobile-booking-dialog:where\(:not\(\.ec-cream\)\) \[aria-hidden="true"\],\s*\.ec-cream\.cocotrip-mobile-booking-dialog \[data-slot="dialog-header"\] > \[aria-hidden="true"\] \{\s*margin-top: 8px !important;/);
  });

  it('leaves the wishlist of today alone: no rule without the cream class', () => {
    const rules = [...css('cream-wishlist').replace(/@media[^{]+\{/g, '').matchAll(/([^{}]+)\{[^}]*\}/g)];
    expect(rules.length).toBeGreaterThan(5);
    for (const [, list] of rules) for (const one of list.split(/,(?![^(]*\))/)) expect(one).toContain('.ec-cream');
  });

  it('shows the QR button under a PayPal error as not ready while it is off', () => {
    const sheet = css('cream-booking');
    expect(sheet).toMatch(/\.customer-paypal-error > button:disabled,[^{}]*\{[^}]*background: var\(--ec-surface-sunken\)/);
    expect(sheet).not.toMatch(/\.customer-paypal-error > button:hover/);
  });

  it('puts the reader back after the menu only behind the switch', () => {
    expect(src('sections/Header.tsx')).toMatch(/if \(HOME_V3 && here\(\) === openedOn\) window\.scrollTo/);
  });

  it('never uses the ring token, a shadow, as a colour', () => {
    for (const file of readdirSync('src/styles').filter((name) => name.endsWith('.css'))) {
      expect(css(file.slice(0, -4)), file).not.toMatch(/(?:outline|outline-color|border|color)\s*:[^;{}]*var\(--ec-focus-ring\)/);
    }
  });

  it('starts every selector with the cream class', () => {
    const body = css('cream-booking').replace(/@media[^{]+\{/g, '');
    for (const m of body.matchAll(/([^{}]+)\{[^}]*\}/g)) {
      const list = m[1].trim(); let depth = 0; let part = '';
      for (const ch of `${list},`) {
        if (ch === '(' || ch === '[') depth += 1;
        if (ch === ')' || ch === ']') depth -= 1;
        if (ch === ',' && depth === 0) { expect(part.trim().startsWith('.ec-cream'), part).toBe(true); part = ''; } else part += ch;
      }
    }
  });
});

describe('the cream class on windows outside the page', () => {
  it('is the same small rule in every file and is never the night class', () => {
    for (const file of FILES) expect(src(file)).toContain("const creamScope = () => (customerThemeClass(window.location.pathname) === 'ec-cream' ? ' ec-cream' : '');");
  });

  it('keeps the sheet out of the first paint of the live look', () => {
    const cart = src('components/CartButton.tsx');
    expect(cart).toContain("if (HOME_V3) void import('@/styles/cream-booking.css');");
    expect(cart).not.toMatch(/^import ['"]@\/styles/m);
  });

  const refund = async (url: string) => {
    vi.resetModules();
    window.history.replaceState(null, '', url);
    const { RefundPolicyModal } = await import('../../src/components/tours/RefundPolicyModal');
    render(createElement(RefundPolicyModal, { language: 'en', trigger: createElement('button', { type: 'button' }, 'policy') }));
    act(() => { screen.getByText('policy').click(); });
    return screen.getByRole('dialog').className;
  };
  it('is on the refund dialog on a cream page with the look on', async () => {
    expect(await refund('/tours/seoul-city-full-day?homeV3=1')).toMatch(/(^| )ec-cream( |$)/);
  });
  it('is absent with the look off', async () => {
    expect(await refund('/tours/seoul-city-full-day')).not.toMatch(/ec-cream|ec-night/);
  });
  it('is absent on a page that is not cream yet', async () => {
    expect(await refund('/ops/charter?homeV3=1')).not.toMatch(/ec-cream|ec-night/);
  });
});

describe('a new step starts at its title', () => {
  beforeEach(() => { Element.prototype.scrollTo = vi.fn() as never; });
  const cart = async (url: string) => {
    vi.resetModules();
    window.history.replaceState(null, '', url);
    vi.doMock('../../src/components/CartCheckout', () => ({ CartCheckout: () => createElement('div', null, 'checkout step') }));
    vi.doMock('../../src/lib/cart-types', async (load) => ({ ...(await load() as object), isCartEnabled: () => true }));
    const item = { id: 'a', displayName: 'Seoul', priceKRW: 100000, priceUSD: 74, addedAt: 1, booking: { productType: 'charter_seoul_city', passengers: 2 } };
    vi.doMock('../../src/hooks/useCart', () => ({ useCart: () => ({ items: [item], count: 1, loading: false, add: vi.fn(), remove: vi.fn(), clear: vi.fn(), isInCart: () => false }) }));
    vi.doMock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
    const { CartPanel } = await import('../../src/components/CartButton');
    const { container } = render(createElement(CartPanel));
    act(() => { container.querySelector('button')?.click(); });
    vi.mocked(Element.prototype.scrollTo).mockClear();
    await act(async () => { (document.querySelector('.customer-cart-checkout') as HTMLButtonElement).click(); });
    await screen.findByText('checkout step');
    return document.querySelector('.customer-cart-title') as HTMLElement;
  };
  it('cart to checkout, cream: top of the panel, focus on the title', async () => {
    const title = await cart('/tours?homeV3=1');
    expect(Element.prototype.scrollTo).toHaveBeenCalledWith({ top: 0 });
    expect(document.activeElement).toBe(title);
  });
  it('cart to checkout, look off: nothing moves, as today', async () => {
    const title = await cart('/tours');
    expect(Element.prototype.scrollTo).not.toHaveBeenCalled();
    expect(title.hasAttribute('tabindex')).toBe(false);
    expect(document.activeElement).not.toBe(title);
  });
});
