// 2026-12-15: 바우처 PDF 한·중·일 글꼴. 서버 Chromium 에는 Open Sans 만 있어 글꼴 파일을 함수에 같이 실어야 글자가 네모(□)로 안 나온다.
//  잠그는 것: 바우처를 만드는 끝점 전부에 fonts · 글꼴 파일이 진짜이고 글자가 다 있음 · 손님 언어의 글꼴이 맨 앞 · 이상한 언어 값 = 영어.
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
const { RECONCILIATION_NOTICE } = await import('../../api/_shared/estimate-consent.js');
// fontkit = pdfkit(운영 의존성)이 쓰는 글꼴 읽기 도구. 타입 선언이 없다.
const fontkit = createRequire(import.meta.url)('fontkit') as { openSync(p: string): { familyName: string; characterSet: number[] } };

const ROOT = process.cwd();
const vercel = JSON.parse(readFileSync(resolve(ROOT, 'vercel.json'), 'utf8'));
const FONT_FILES = readdirSync(resolve(ROOT, 'fonts')).filter((f) => f.endsWith('.otf')).sort();

/** _generate-voucher.js 에 닿는(정적·동적 import) api 끝점. `_` 로 시작하는 파일·폴더는 끝점이 아니다. */
function voucherEndpoints(): string[] {
  const api = resolve(ROOT, 'api');
  const files = (readdirSync(api, { recursive: true }) as string[]).filter((f) => f.endsWith('.js')).map((f) => resolve(api, f));
  const users = new Map<string, string[]>();
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = resolve(dirname(f), m[1]);
      users.set(target, [...(users.get(target) || []), f]);
    }
  }
  const seen = new Set([resolve(api, '_generate-voucher.js')]);
  for (const f of seen) for (const u of users.get(f) || []) seen.add(u);
  return [...seen].map((f) => relative(ROOT, f).replace(/\\/g, '/')).filter((f) => !f.includes('/_')).sort();
}

describe('vercel.json — 바우처를 만드는 함수마다 글꼴을 싣는다', () => {
  const keys = Object.keys(vercel.functions);

  it('끝점 전부 includeFiles = fonts/**, "api/*.js" 보다 위', () => {
    const endpoints = voucherEndpoints();
    expect(endpoints).toEqual(expect.arrayContaining(['api/booking-processor.js', 'api/modifyBooking.js', 'api/voucher.js']));
    for (const ep of endpoints) {
      expect(vercel.functions[ep]?.includeFiles, ep).toBe('fonts/**');
      expect(keys.indexOf(ep), ep).toBeLessThan(keys.indexOf('api/*.js'));
    }
  });

  it('api/voucher.js 의 시간 제한은 파일 안 config 와 같다', () => {
    const inFile = readFileSync(resolve(ROOT, 'api/voucher.js'), 'utf8').match(/maxDuration\s*:\s*(\d+)/);
    expect(vercel.functions['api/voucher.js'].maxDuration).toBe(Number(inFile?.[1]));
  });

  it('일정표 PDF 는 한국어 글꼴 2개만 — 무늬가 실제 파일에 맞는다', () => {
    const pattern = vercel.functions['api/pdf/generate.js'].includeFiles as string;
    const re = new RegExp(`^${pattern.replace(/\./g, '\\.').replace(/\*/g, '[^/]*')}$`);
    expect(FONT_FILES.filter((f) => re.test(`fonts/${f}`))).toEqual(['NotoSansKR-Bold.otf', 'NotoSansKR-Regular.otf']);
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

  it.each([['ko', 'KR'], ['ja', 'JP'], ['zh', 'SC'], ['en', 'KR']] as const)('%s 정산 안내 글자가 %s 글꼴에 다 있다', (lang, region) => {
    const text = [...new Set(RECONCILIATION_NOTICE[lang].title + RECONCILIATION_NOTICE[lang].body)].filter((c) => c.trim());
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
