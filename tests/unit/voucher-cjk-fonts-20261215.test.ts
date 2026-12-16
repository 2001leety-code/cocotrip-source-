// 2026-12-15: 바우처·일정표 PDF 한·중·일 글꼴. 서버 Chromium 에는 Open Sans 만 있어 글꼴 파일을 함수에 같이 실어야 글자가 네모(□)로 안 나온다.
//  잠그는 것: PDF 를 만드는 끝점 전부에 fonts · 글꼴 파일이 진짜이고 글자가 다 있음 · 손님 언어의 글꼴이 맨 앞 · 이상한 언어 값 = 영어.
//  실제로 PDF 에 글꼴이 박히는지는 미리보기 배포에서 본다(윈도우에서는 서버 Chromium 이 안 돈다).
import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

let html = '';
vi.mock('puppeteer-core', () => ({
  default: { launch: vi.fn(async () => ({
    newPage: async () => ({ setContent: async (h: string) => { html = h; }, pdf: async () => Buffer.from('%PDF'), evaluateHandle: async () => null }),
    close: async () => {},
  })) },
}));
vi.mock('@sparticuz/chromium', () => ({ default: { args: [], executablePath: async () => '/x', headless: true } }));

const { generateVoucherPDF } = await import('../../api/_generate-voucher.js');
const { buildPlanHtml } = await import('../../api/pdf/generate.js');
const { pdfFontFamily } = await import('../../api/_shared/pdf-fonts.js');
const { PDF_LABELS } = await import('../../api/_shared/pdf-sections.js');
const { describeDietaryEvidence } = await import('../../api/_shared/dietary-trust.js');
const { RECONCILIATION_NOTICE } = await import('../../api/_shared/estimate-consent.js');
// fontkit = pdfkit(운영 의존성)이 쓰는 글꼴 읽기 도구. 타입 선언이 없다.
const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(p: string): { familyName: string; characterSet: number[] } };

const ROOT = process.cwd();
const vercel = JSON.parse(readFileSync(resolve(ROOT, 'vercel.json'), 'utf8'));
const FONT_FILES = readdirSync(resolve(ROOT, 'fonts')).filter((f) => f.endsWith('.otf')).sort();

/** _shared/pdf-fonts.js 에 닿는(정적·동적 import) api 끝점. `_` 로 시작하는 파일·폴더는 끝점이 아니다. */
function pdfEndpoints(): string[] {
  const api = resolve(ROOT, 'api');
  const files = (readdirSync(api, { recursive: true }) as string[]).filter((f) => f.endsWith('.js')).map((f) => resolve(api, f));
  const users = new Map<string, string[]>();
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(f), m[1]);
      users.set(target, [...(users.get(target) || []), f]);
    }
  }
  const seen = new Set([resolve(api, '_shared/pdf-fonts.js')]);
  for (const f of seen) for (const u of users.get(f) || []) seen.add(u);
  return [...seen].map((f) => relative(ROOT, f).replace(/\\/g, '/')).filter((f) => !f.includes('/_')).sort();
}

describe('vercel.json — PDF 를 만드는 함수마다 글꼴을 싣는다', () => {
  const keys = Object.keys(vercel.functions);

  it('끝점 전부 includeFiles = fonts/**, "api/*.js" 보다 위', () => {
    const endpoints = pdfEndpoints();
    expect(endpoints).toEqual(expect.arrayContaining(['api/booking-processor.js', 'api/modifyBooking.js', 'api/pdf/generate.js', 'api/voucher.js']));
    for (const ep of endpoints) {
      expect(vercel.functions[ep]?.includeFiles, ep).toBe('fonts/**');
      expect(keys.indexOf(ep), ep).toBeLessThan(keys.indexOf('api/*.js'));
    }
  });

  it('api/voucher.js 의 시간 제한은 파일 안 config 와 같다', () => {
    const inFile = readFileSync(resolve(ROOT, 'api/voucher.js'), 'utf8').match(/maxDuration\s*:\s*(\d+)/);
    expect(vercel.functions['api/voucher.js'].maxDuration).toBe(Number(inFile?.[1]));
  });
});

describe('글꼴 파일', () => {
  const readme = readFileSync(resolve(ROOT, 'fonts/README.md'), 'utf8');
  const open = (f: string) => fontkit.openSync(resolve(ROOT, 'fonts', f));

  it('KR·JP·SC 보통·굵게 6개, README 의 크기·SHA-256 과 같고 글꼴 이름이 CSS 이름과 같다', () => {
    expect(FONT_FILES).toEqual(['JP', 'KR', 'SC'].flatMap((r) => [`NotoSans${r}-Bold.otf`, `NotoSans${r}-Regular.otf`]));
    for (const f of FONT_FILES) {
      const bytes = readFileSync(resolve(ROOT, 'fonts', f));
      expect(readme).toContain(`| \`${f}\` | ${bytes.length} | \`${createHash('sha256').update(bytes).digest('hex')}\` |`);
      expect(open(f).familyName).toBe(`Noto Sans ${f.slice(8, 10)}`);
    }
  });

  it.each([['ko', 'KR'], ['ja', 'JP'], ['zh', 'SC'], ['en', 'KR']] as const)('%s 정산 안내·일정표 이름표 글자가 %s 글꼴에 다 있다', (lang, region) => {
    const text = [...new Set(RECONCILIATION_NOTICE[lang].title + RECONCILIATION_NOTICE[lang].body + Object.values(PDF_LABELS[lang]).join(''))].filter((c) => c.trim());
    for (const weight of ['Regular', 'Bold']) {
      const has = new Set(open(`NotoSans${region}-${weight}.otf`).characterSet);
      expect(text.filter((c) => !has.has(c.codePointAt(0)!)), weight).toEqual([]);
    }
  });

  it('한글·가나·통합 한자(이름·주소)가 셋을 합치면 하나도 안 빠진다', () => {
    const has = new Set(['KR', 'JP', 'SC'].flatMap((r) => open(`NotoSans${r}-Regular.otf`).characterSet));
    for (const [from, to] of [[0xac00, 0xd7a3], [0x3041, 0x3096], [0x30a1, 0x30fa], [0x4e00, 0x9fa5]]) {
      let missing = 0;
      for (let c = from; c <= to; c++) if (!has.has(c)) missing++;
      expect(missing, from.toString(16)).toBe(0);
    }
  });
});

describe('바우처 HTML — 손님 언어', () => {
  const BOOKING = { bookingRef: 'CT-1', customerName: '홍길동', tourDate: '2099-01-01', productType: 'charter_custom_estimate', amountUSD: '10.00', amountKRW: 13800 };
  const render = async (language: unknown) => { html = ''; await generateVoucherPDF({ ...BOOKING, language }); return html; };
  const fonts = (h: string) => h.match(/font-family: ([^;]+);/)?.[1];

  it.each([
    ['ko', "'Noto Sans KR', 'Noto Sans JP', 'Noto Sans SC', sans-serif"],
    ['ja', "'Noto Sans JP', 'Noto Sans KR', 'Noto Sans SC', sans-serif"],
    ['zh', "'Noto Sans SC', 'Noto Sans KR', 'Noto Sans JP', sans-serif"],
    ['en', "'Noto Sans KR', 'Noto Sans JP', 'Noto Sans SC', sans-serif"],
  ])('%s: 그 나라 글꼴이 맨 앞', async (lang, want) => {
    const h = await render(lang);
    expect(fonts(h)).toBe(want);
    expect(h).toContain(`<div class="reconciliation" lang="${lang}">`);
  });

  it('없는·이상한 언어 값 = 영어와 글자까지 같다', async () => {
    const en = await render('en');
    for (const bad of [undefined, null, '', 'fr', 'KO', 'constructor', '__proto__', 1, ['ko'], '"><b>']) expect(await render(bad), String(bad)).toBe(en);
    expect(en).not.toContain('undefined');
    expect(en).not.toMatch(/@font-face|file:\/\//); // setContent 화면은 file:// 을 못 연다 — 글꼴은 시스템 글꼴 길만
  });
});

describe('일정표 HTML — 바우처와 같은 글꼴 순서', () => {
  const plan = (language: unknown, root?: unknown) => buildPlanHtml({ language: root, input: { language }, itinerary: { days: [{ day: 1, stops: [{ name: '景福宫（경복궁）' }] }] } });
  const body = (h: string) => h.match(/body \{ font-family: ([^;]+);/)?.[1];

  it.each(['ko', 'ja', 'zh', 'en'])('%s: 손님 언어 글꼴이 맨 앞', (lang) => {
    expect(body(plan(lang))).toBe(pdfFontFamily(lang));
    expect(body(plan(undefined, lang))).toBe(pdfFontFamily(lang));
  });

  it('이상한 언어 값 = 영어와 글자까지 같다(이름표 포함) · 글꼴은 시스템 글꼴 길만', () => {
    for (const bad of [undefined, '', 'fr', 'constructor', ['zh'], '"><b>']) expect(plan(bad), String(bad)).toBe(plan('en'));
    expect(plan('zh')).not.toMatch(/@font-face|file:\/\//);
  });
});

// 식이(할랄·비건) 안내에서 글자가 빠지면 건강 사고다 — 우리가 쓰는 글은 전부 함수에 같이 싣는 글꼴 안에 있어야 한다.
describe('일정표 — 이름표·식이 안내의 모든 글자가 같이 싣는 글꼴에 있다', () => {
  const glob = (vercel.functions['api/pdf/generate.js'].includeFiles as string).replace(/\./g, '\\.').replace(/\*+/g, (m) => (m === '**' ? '.*' : '[^/]*'));
  const shipped = FONT_FILES.filter((f) => new RegExp(`^${glob}$`).test(`fonts/${f}`));
  const GRADES = ['halal_certified', 'muslim_friendly', 'vegan_restaurant', 'vegan_options'];
  // "확인되지 않았다"는 두 등급(무슬림 친화·비건 메뉴)과 "맞는 식당이 없다"는 안내 — "매장에 확인하세요"까지 글자 그대로 잠근다.
  const NOT_VERIFIED = {
    ko: ['무슬림 친화 등록 정보 — 할랄 인증은 확인되지 않았습니다. 방문 전 매장에 할랄 여부와 영업시간을 확인하세요.', '비건 메뉴가 있다고 등록된 곳 — 비건 전문점으로 확인된 것은 아닙니다. 방문 전 매장에 재료와 영업시간을 확인하세요.'],
    en: ['Muslim-friendly listing — halal certification NOT verified. Please confirm halal status and opening hours with the restaurant.', 'Listed as having vegan options — NOT verified as a fully vegan restaurant. Please confirm ingredients and opening hours with the restaurant.'],
    ja: ['ムスリムフレンドリーの登録情報 — ハラール認証は未確認です。訪問前に店舗へハラール対応と営業時間をご確認ください。', 'ヴィーガン対応ありと登録された店 — ヴィーガン専門店として確認されたものではありません。訪問前に材料と営業時間をご確認ください。'],
    zh: ['穆斯林友好登记信息 — 清真认证未经核实。前往前请向餐厅确认清真状况与营业时间。', '登记为提供纯素选项 — 并非已核实的纯素专门餐厅。前往前请向餐厅确认食材与营业时间。'],
  };
  const NONE_FOR_DIET = {
    ko: '이 지역 DB 에 해당 식이제한 검증 식당이 아직 없습니다.',
    en: 'No verified restaurants for this dietary requirement in our DB for this area yet.',
    ja: 'この地域のDBには、この食事制限に対応した検証済みレストランがまだありません。',
    zh: '该地区数据库中目前还没有符合此饮食要求的认证餐厅。',
  };

  it.each(['ko', 'ja', 'zh', 'en'] as const)('%s', (lang) => {
    const notices = GRADES.map((g) => describeDietaryEvidence(g, lang));
    expect(notices.every(Boolean)).toBe(true);
    expect([notices[1], notices[3]]).toEqual(NOT_VERIFIED[lang]); // 등급과 문구가 서로 바뀌어도 실패
    // 할랄·비건 목록을 비워 "맞는 식당이 없다" 안내까지 그린다.
    const html = buildPlanHtml({
      input: { language: lang },
      itinerary: {
        tour_title: 'x', days: [{ day: 1, stops: notices.map((n, i) => ({ name: 'x', [i % 2 ? 'tip_en' : 'tip']: n })) }], // dbMatcher 는 팁이 비면 안내를 tip_en 에 넣는다
        daily_budget_summary: [{ day: 1, total_krw: 1 }],
        recommended_restaurants: { halal: [], vegan: [], general: [{ name: 'x', rating: 4.5, reviewCount: 1, nearestStopKm: 1, googleMapsUrl: 'https://maps.google.com' }] },
        arrival_guide: { airport: 'ICN', steps: [{ step: 1, title: 'x', est_min: 1 }] },
        departure_guide: { airport: 'ICN', luggage_storage: { available: true }, tax_refund: {}, last_minute_shopping: 'x' },
      },
    });
    expect(html.split(`>${NONE_FOR_DIET[lang]}<`)).toHaveLength(3); // 할랄·비건 두 번
    const text = html.replace(/<style>[^]*?<\/style>|<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))) + Object.values(PDF_LABELS[lang]).join('');
    for (const n of notices) expect(text).toContain(n);
    for (const weight of ['Regular', 'Bold']) {
      const has = new Set(shipped.filter((f) => f.includes(weight)).flatMap((f) => fontkit.openSync(resolve(ROOT, 'fonts', f)).characterSet));
      expect([...new Set(text)].filter((c) => c.trim() && !has.has(c.codePointAt(0)!)), weight).toEqual([]);
    }
  });
});
