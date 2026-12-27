// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ raw: [] as string[], fail: false }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));
vi.mock('@/lib/pdfFonts', () => ({ preparePdfFonts: vi.fn(async () => true) }));
vi.mock('@/lib/pdfHtml', async (load) => {
  const actual = await load<typeof import('../../src/lib/pdfHtml')>();
  return { ...actual, cleanPdfHtml: (html: string) => { seen.raw.push(html); if (seen.fail) throw new Error('no cleaner'); return actual.cleanPdfHtml(html); } };
});

import { toast } from 'sonner';
import { generatePDF } from '../../src/pages/PlanDetailPage/pdfGenerator';
import { cleanPdfHtml, plainTextForPdf } from '../../src/lib/pdfHtml';
import { sanitizeGuideHtml } from '../../src/lib/sanitizeGuideHtml';

const at = (lat: number) => ({ lat, lng: 126.98 });
const plan = (name = 'Gyeongbokgung', title = 'Seoul & Busan') => ({
  id: 'plan-1',
  input: { language: 'en', startDate: '2027-03-02', adults: 2 },
  itinerary: {
    tour_title: title, t_money_recommended_load: 30000,
    days: [1, 2].map((day) => ({ day, city: 'seoul', theme: `Day ${day}`, stops: [
      { category: 'attraction', name, start_time: '09:00', duration_min: 90, description: 'Palace', naverMapUrl: 'https://map.naver.com/p/search/a?b=1&c=2', admission_fee: 3000, ...at(37.57) },
      { category: 'food', name: 'Lunch', start_time: '12:00', menu: 'Bibimbap', price: 12000, ...at(37.58) },
    ] })),
    recommended_restaurants: { halal: [{ name: 'Eid', googleMapsUrl: 'https://maps.google.com/?q=Eid' }] },
  },
});

async function build(p: unknown) {
  seen.raw.length = 0;
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
  const added: HTMLElement[] = [];
  const orig = document.body.appendChild.bind(document.body);
  const spy = vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(n: T): T => { if (n instanceof HTMLElement) added.push(n); return orig(n); });
  try { await generatePDF(p as never, {}, {}, 'en'); } finally { spy.mockRestore(); }
  const page = added.find((n) => n.innerHTML.includes('pdf-day-wrapper')) as HTMLElement;
  return { page, raw: seen.raw[0] };
}

describe('PDF page markup', () => {
  it('keeps an ordinary plan exactly as the template wrote it, also after a guide page was opened', async () => {
    sanitizeGuideHtml('<p class="post-summary">x</p>');
    const { page, raw } = await build(plan());
    const expected = document.createElement('div');
    expected.innerHTML = raw;
    const got = document.createElement('div');
    got.innerHTML = page.innerHTML;
    const style = got.querySelector('style');
    expect(style?.textContent).toContain('.pdf-day-break');
    style?.remove();
    expect(got.innerHTML).toBe(expected.innerHTML);
    expect(got.querySelectorAll('.pdf-day-break')).toHaveLength(1);
    expect(got.querySelectorAll('.pdf-stop-card').length).toBeGreaterThan(0);
    expect(got.querySelectorAll('.pdf-end-sentinel')).toHaveLength(1);
    expect(got.querySelectorAll('a[href^="https://"]').length).toBeGreaterThan(0);
  });

  const ODD = 'Cafe <img src=x onerror="window.__hit=1"><script>window.__hit=1</script><svg onload="window.__hit=1"></svg>'
    + '<iframe src="https://example.com"></iframe><form action="https://example.com"><input></form><a href="java&#x73;cript:window.__hit=1">menu</a><style>body{display:none}</style>';

  it('shows unusual names and titles as plain letters', async () => {
    const ordinary = (await build(plan('Cafe'))).page;
    const { page } = await build(plan(ODD, ODD));
    expect((window as unknown as { __hit?: number }).__hit).toBeUndefined();
    expect(page.textContent).toContain('Cafe \uff1cimg');
    const count = (root: Element) => ['script', 'svg', 'iframe', 'form', 'input', 'img', 'style'].map((t) => root.querySelectorAll(t).length);
    expect(count(page)).toEqual(count(ordinary));
  });

  it('takes the waiting screen away when the page cannot be made', async () => {
    seen.fail = true;
    const before = document.body.childElementCount;
    try { await build(plan()); } finally { seen.fail = false; }
    expect(document.body.childElementCount).toBe(before);
    expect(vi.mocked(toast.error)).toHaveBeenCalled();
  });

  it('leaves only template parts in the page markup', () => {
    const box = document.createElement('div');
    box.innerHTML = cleanPdfHtml(ODD + '<p class="pdf-stop-card" style="color:red">ok</p>');
    expect(box.querySelectorAll('script,svg,iframe,form,input,style')).toHaveLength(0);
    expect(box.querySelector('img')?.attributes).toHaveLength(0);
    expect(box.querySelector('a')?.attributes).toHaveLength(0);
    expect(box.querySelector('.pdf-stop-card')?.getAttribute('style')).toBe('color:red');
  });

  it.each([
    'background:url(https://example.com/a)', "background-image:image-set('https://example.com/a' 1x)", 'position:fixed;top:0',
    'position:/**/fixed', 'position:f\\69xed', 'position:attr(alt type(<custom-ident>))', 'POSITION : STICKY',
  ])('drops the style "%s"', (style) => {
    const box = document.createElement('div');
    const p = document.createElement('p');
    p.setAttribute('style', style); p.textContent = 'x';
    box.innerHTML = cleanPdfHtml(p.outerHTML);
    expect(box.querySelector('p')?.hasAttribute('style')).toBe(false);
  });

  it('changes only angle brackets and double quotes, in a copy', () => {
    const when = new Date(0);
    const from = { a: 'x < "y" > z & it\'s', n: 3, when, list: ['<'], none: null, '<b>k': { plain_key: 1 } };
    const to = plainTextForPdf(from);
    expect(to).toEqual({ a: 'x \uff1c \u201cy\u201d \uff1e z & it\'s', n: 3, when, list: ['\uff1c'], none: null, '\uff1cb\uff1ek': { plain_key: 1 } });
    expect(to.when).toBe(when);
    expect(from.a).toContain('<');
  });
});
