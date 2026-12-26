/**
 * Staria 8-hour base price lock (operator decision 2026-12-07: ₩350,000 / 8h).
 *
 * The customer-facing Staria base lives in one SSOT value (pricing_spec
 * daily_tour_prices['seoul-city'].priceKRW). The AI planner, the AI QA agent
 * and the chat quote the same number; this test ties them together.
 * Sprinter: operator 2026-12-07 — Seoul city 8h Sprinter vehicle = ₩600,000 (spec
 * daily_tour_prices['seoul-city'].vehiclePriceKRW.sprinter). The guide ₩300,000/day is optional.
 * Every other Sprinter price stays Staria × 2.0. The AI planner and its prompt
 * read the 8h number from the spec since 2026-12-26, and so does the bus.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pricingSpec from '../../src/data/pricing_spec.json';
import { buildChatInstruction, loadChatEntries } from '../../api/_shared/support-chat.js';
import { loadDraftEntries } from '../../api/_shared/support-manual-draft.js';
import serverPricingSpec from '../../api/_pricing_spec.json';
import { calcPrice } from '../../api/_ai_core/vehicleAndPrice.js';
import { buildSystemPrompt } from '../../api/_ai_core/buildPrompt.js';
import { QAAgent } from '../../api/_ai_core/agents/QAAgent.js';

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8');
const BASE = pricingSpec.daily_tour_prices['seoul-city'].priceKRW;

describe('Staria 8h base price — every hard-coded copy follows the spec', () => {
  it('browser and server price books are identical', () => {
    expect(serverPricingSpec).toEqual(pricingSpec);
  });

  it('spec Seoul city base is ₩350,000 / $259 and the Staria h8 tariffs match it', () => {
    expect(BASE).toBe(350_000);
    expect(pricingSpec.daily_tour_prices['seoul-city'].priceUSD).toBe(Math.round(BASE / 1350));
    expect(pricingSpec.vehicles.staria.metro_charter.h8).toBe(BASE);
    expect(pricingSpec.vehicles.staria_9.metro_charter.h8).toBe(BASE);
  });

  it('AI planner vehicle cost uses the same base', () => {
    expect(calcPrice('staria_8', 1)).toBe(BASE);
  });

  it('AI planner prompt quotes the same base', () => {
    const prompt = buildSystemPrompt('en');
    expect(prompt).toContain(`"base_price_krw": ${BASE},`);
    expect(prompt).toContain(`- staria_8 (1-7 pax): ₩${BASE.toLocaleString('en-US')}/8hrs`);
  });

  it('AI QA agent daily cost uses the same base, and the price book overtime past 8 hours', async () => {
    const cost = async (stayDuration: string) => {
      const answer = await new QAAgent('test').call(JSON.stringify({ itinerary: [{ day: 1, places: [{ name: 'x', stayDuration, lat: 1, naverMapUrl: 'x' }] }] }));
      return JSON.parse(answer.rawOutput).meta.estimatedBudget.transportation;
    };
    expect(await cost('60')).toBe(BASE);
    expect(await cost('420')).toBe(BASE + pricingSpec.extra_charges.overtime_per_hour);
  });

  it('the drafts and the website chat quote the same base', () => {
    // 2026-12-23: both read the answer manual, whose prices come from the spec. 2026-12-25: the chat says the price of the bookable day tours too.
    const price = `Seoul City Full-Day Tour: ₩${BASE.toLocaleString('en-US')} `;
    expect(loadDraftEntries().some((item) => item.en.startsWith(price))).toBe(true);
    expect(buildChatInstruction(loadChatEntries())).toContain(price);
  });

  // Operator 2026-12-15: the bot keeps no fares of its own. Values are checked in quick-book-form-20261215.test.ts.
  it('admin Telegram quick quote has no hard-coded fare', () => {
    for (const src of [read('api', 'telegram-webhook-admin.js'), read('api', '_shared', 'quick-book-form.js')]) {
      expect(src).not.toMatch(/\b\d{2,3}_000\b/);
      expect(src).not.toContain(String(BASE));
    }
    expect(read('api', 'telegram-webhook-admin.js')).toContain('estimate: data.fareKRW');
  });
});

const SPRINTER_8H = (pricingSpec.daily_tour_prices['seoul-city'] as { vehiclePriceKRW?: { sprinter?: number } })
  .vehiclePriceKRW?.sprinter;

describe('Sprinter Seoul 8h vehicle price — every hard-coded copy follows the spec', () => {
  it('spec Seoul city Sprinter vehicle price is ₩600,000 and the guide stays ₩300,000', () => {
    expect(SPRINTER_8H).toBe(600_000);
    expect(pricingSpec.vehicles.sprinter.guide_daily_fee).toBe(300_000);
  });

  it('AI planner vehicle cost and prompt quote the same Sprinter number', () => {
    expect(calcPrice('sprinter', 1)).toBe(SPRINTER_8H);
    const prompt = buildSystemPrompt('en');
    expect(prompt).toContain(`- sprinter (8-15 pax): ₩${SPRINTER_8H!.toLocaleString('en-US')}/8hrs (licensed guide optional, +₩300,000)`);
    expect(prompt).not.toContain('required by law'); // guide is optional since 2026-12-07
  });
});

// 2026-12-26: the planner typed ₩650,000 while the price book said ₩759,000.
describe('Large bus 8h price: the planner follows the spec', () => {
  const BUS_8H = pricingSpec.vehicles.bus.metro_charter.h8;

  it('AI planner vehicle cost and prompt quote the price book number', () => {
    expect(BUS_8H).toBe(759_000);
    expect(calcPrice('large_bus', 1)).toBe(BUS_8H);
    expect(calcPrice('large_bus', 3)).toBe(BUS_8H * 3);
    expect(buildSystemPrompt('en')).toContain(`- large_bus (16+): ₩${BUS_8H.toLocaleString('en-US')}/8hrs`);
  });

  it('no planner file types a vehicle day price', () => {
    for (const file of ['vehicleAndPrice.js', 'buildPrompt.js', 'agents/QAAgent.js']) {
      const code = read('api', '_ai_core', ...file.split('/')).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
      expect(code, file).not.toMatch(/₩\s?\d{3},000\/8hrs|base_price_krw":\s*\d|dailyCost\s*=\s*\d|(?:staria_8|sprinter|large_bus):\s*\d/);
    }
  });
});
