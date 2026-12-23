// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://cocotripkr.com/"}
/**
 * 쿠키 없는 방문 수 세기(src/lib/visitCount.ts) — 누구를·언제·무엇을 보내는가.
 * 처리방침에 적는 약속(시작일 전 0건 · 닫기/철회 0건 · 유럽은 동의 뒤에만 · 주소의 토큰·번호는 안 보냄)을 잠근다.
 */
import { readFileSync } from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INDEXABLE_ROUTES } from '../../src/lib/seoRoutes';
import { isAnalyticsUrl } from '../e2e/fixtures/analytics-network-guard';

const posthogTrack = vi.fn();
vi.mock('../../src/lib/posthog', () => ({
  track: (...args: unknown[]) => { posthogTrack(...args); return Promise.resolve(); },
}));

const CONSENT_KEY = 'cocotrip_cookie_consent';
const BEFORE = '2026-12-26T14:59:59Z';
const START = '2026-12-26T15:00:00Z';

type Sent = [string, Record<string, unknown>];
type BeforeSend = (event: { type: string; url: string }) => { url: string } | null;

// 모듈을 새로 받아도 옛 인스턴스가 window·document 에 건 듣기는 남는다 → 시험마다 떼어 낸다.
const cleanups: Array<() => void> = [];
function trackListeners(target: Window | Document) {
  const real = target.addEventListener.bind(target);
  target.addEventListener = ((type: string, fn: EventListener, opts?: AddEventListenerOptions) => {
    cleanups.push(() => target.removeEventListener(type, fn, opts));
    real(type, fn, opts);
  }) as typeof target.addEventListener;
  cleanups.push(() => { target.addEventListener = real as typeof target.addEventListener; });
}
const undoListeners = () => cleanups.splice(0).reverse().forEach((undo) => undo());

// 판정·이름 시험이 쓰는 사본 — 이 사본의 동의 듣기는 바로 떼어 아래 전송 시험에 끼지 않게 한다.
trackListeners(window);
const { VISIT_COUNT_START, canCountVisit, loadPublished, visitPageName } = await import('../../src/lib/visitCount');
undoListeners();

function setTimeZone(timeZone: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
}
const goTo = (address: string) => window.history.replaceState({}, '', address);
const scriptTags = () => document.querySelectorAll('script[src*="_vercel/insights"]').length;
/** 업체 스크립트가 받을 줄(처음의 beforeSend 등록은 뺀다). */
const sent = (): Sent[] =>
  (window.vaq || []).map((a) => Array.from(a as ArrayLike<unknown>) as Sent).filter(([type]) => type !== 'beforeSend');
const beforeSend = () => Array.from(window.vaq![0] as ArrayLike<unknown>)[1] as BeforeSend;

async function load() {
  vi.resetModules();
  const consent = await import('../../src/lib/consent');
  const visit = await import('../../src/lib/visitCount');
  const analytics = await import('../../src/lib/analytics');
  return { ...consent, ...visit, ...analytics };
}

beforeEach(() => {
  trackListeners(window);
  trackListeners(document);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(START) });
  setTimeZone('America/New_York');
  localStorage.clear();
  sessionStorage.clear();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete window.va;
  delete window.vaq;
  delete window.gtag;
  posthogTrack.mockClear();
  goTo('/');
  document.cookie = `${CONSENT_KEY}=; Max-Age=0; Path=/`;
});

afterEach(() => {
  undoListeners();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('세도 되는가 — 판정 표', () => {
  const ok = { now: new Date(START), hostname: 'cocotripkr.com', consent: 'unset', timeZone: 'Asia/Seoul' } as const;

  for (const consent of ['unset', 'accepted', 'dismissed', 'revoked'] as const) {
    for (const timeZone of ['Europe/Paris', 'America/New_York']) {
      for (const now of [BEFORE, START]) {
        for (const hostname of ['cocotripkr.com', 'www.cocotripkr.com', 'localhost', 'x-git-y.vercel.app', 'cocotripkr.com.evil.com']) {
          const expected = now === START && hostname.endsWith('cocotripkr.com')
            && (consent === 'accepted' || (consent === 'unset' && timeZone !== 'Europe/Paris'));
          it(`${consent} · ${timeZone} · ${now} · ${hostname} → ${expected}`, () => {
            expect(canCountVisit({ now: new Date(now), hostname, consent, timeZone })).toBe(expected);
          });
        }
      }
    }
  }

  it('이름이 Europe/ 로 시작하지 않는 유럽과 못 읽은 시간대도 동의 뒤에만 센다', () => {
    for (const timeZone of [
      'Asia/Nicosia', 'Asia/Famagusta', 'Atlantic/Reykjavik', 'Atlantic/Canary', 'Atlantic/Madeira', 'Atlantic/Azores',
      'Atlantic/Faroe', 'Atlantic/Faeroe', 'Africa/Ceuta', 'Arctic/Longyearbyen', 'Atlantic/Jan_Mayen', 'CET', 'EET', 'WET', 'UTC', 'Etc/UTC', 'Etc/GMT-1', 'Etc/Unknown', '', undefined as unknown as string,
    ]) {
      expect(canCountVisit({ ...ok, timeZone }), timeZone).toBe(false);
      expect(canCountVisit({ ...ok, timeZone, consent: 'accepted' }), timeZone).toBe(true);
    }
  });

  it('시계를 못 읽으면 안 센다', () => {
    expect(canCountVisit({ ...ok, now: new Date(NaN) })).toBe(false);
  });

  it('시작일은 글자 그대로, 운영 주소 목록은 privacyVersions.ts 와 같다 (그 파일을 불러오지 않고)', () => {
    expect(VISIT_COUNT_START).toBe('2026-12-27');
    const src = readFileSync('src/lib/visitCount.ts', 'utf8');
    expect(src).toContain("VISIT_COUNT_START = '2026-12-27'");
    expect(src).not.toMatch(/(?:from|import\()\s*['"][^'"]*privacyVersions/);
    const hosts = (text: string) => /PRODUCTION_HOSTS = (?:new Set\()?\[([^\]]+)\]/.exec(text)![1].match(/'[^']+'/g)!.sort();
    expect(hosts(src)).toEqual(hosts(readFileSync('src/pages/privacyVersions.ts', 'utf8')));
  });
});

describe('화면 이름 — 아는 공개 화면만', () => {
  it('고정 화면은 그대로, 끝 빗금은 같은 화면', () => {
    for (const page of [
      '/', '/tours', '/charter', '/planner', '/map', '/assistant', '/links', '/whatsapp-support', '/community',
      '/community/new', '/guide', '/about', '/terms', '/privacy', '/account-deletion', '/travel-terms',
      '/food-map',
    ]) {
      expect(visitPageName(page)).toBe(page);
      expect(visitPageName(`${page}/`)).toBe(page);
      expect(visitPageName(`${page}?token=SECRET#t=SECRET`)).toBe(page);
    }
  });

  it('공개한 상세 주소만 그대로, 나머지 상세·번호는 묶음 이름으로 (한 번 더 거쳐도 같다)', async () => {
    expect(visitPageName('/tours/seoul-city-full-day')).toBe('/tours/:slug'); // 목록을 받기 전
    await loadPublished();
    for (const page of INDEXABLE_ROUTES) expect(visitPageName(page)).toBe(page);
    expect(INDEXABLE_ROUTES).toContain('/tours/seoul-city-full-day');
    for (const [address, name] of [
      ['/tours/jane-doe', '/tours/:slug'],
      ['/tours/010-1234-5678', '/tours/:slug'],
      ['/tours/Seoul-City', '/tours/:slug'],
      ['/guide/821012345678', '/guide/:slug'],
      ['/region/jane-doe?x=1', '/region/:slug'],
      ['/my-plans/AbC123_x', '/my-plans/:planId'],
      ['/s/AbC123?token=SECRET', '/s/:id'],
      ['/community/post/AbC123/', '/community/post/:postId'],
    ]) {
      expect(visitPageName(address)).toBe(name);
      expect(visitPageName(name)).toBe(name);
    }
  });

  it('나머지는 보내지 않는다', () => {
    for (const address of [
      '/admin', '/admin/payments', '/booking', '/booking/manage', '/booking/manage#t=SECRET', '/mood', '/mood/dev-ui',
      '/dev/transit-test', '/preview/icons', '/cart', '/mypage', '/my-plans', '/my-plans/', '/nope', '/a@b.com', '/jane.doe@example.com',
      '/tours/a/b',
      '/region/', '/Tours', '/ADMIN', '/my-plans/a/b', '/s/a/b', '/community/post', '/community/post/a/b',
      '/https://example.com/?x=1', '/x://y',
    ]) {
      expect(visitPageName(address), address).toBeNull();
    }
  });
});

describe('스크립트와 전송', () => {
  it('셀 수 있으면 beforeSend 를 먼저 줄 세우고 태그 하나를 붙인다 (자동 화면 기록은 끔)', async () => {
    const { countPage } = await load();
    expect(scriptTags()).toBe(0);
    countPage('/');
    goTo('/tours/seoul-night-tour');
    countPage('/tours/seoul-night-tour');
    await vi.waitFor(() => expect(sent()).toHaveLength(2)); // 상세 화면은 공개 목록을 받은 뒤에 센다
    expect(scriptTags()).toBe(1);
    expect(document.querySelector<HTMLScriptElement>('script')!.getAttribute('src')).toBe('/_vercel/insights/script.js');
    expect(document.querySelector('script')!.getAttribute('data-disable-auto-track')).toBe('1');
    expect((window.vaq![0] as ArrayLike<unknown>)[0]).toBe('beforeSend');
    expect(sent()).toEqual([
      ['pageview', { path: '/', route: '/' }],
      ['pageview', { path: '/tours/seoul-night-tour', route: '/tours/seoul-night-tour' }],
    ]);
  });

  const closed: Array<[string, () => void]> = [
    ['시작일 전', () => vi.setSystemTime(new Date(BEFORE))],
    ['시작일 전 (동의함)', () => { vi.setSystemTime(new Date(BEFORE)); localStorage.setItem(CONSENT_KEY, 'accepted'); }],
    ['닫기', () => localStorage.setItem(CONSENT_KEY, 'dismissed')],
    ['철회', () => localStorage.setItem(CONSENT_KEY, 'revoked')],
    ['유럽에서 아직 안 고름', () => setTimeZone('Europe/Berlin')],
  ];
  for (const [label, arrange] of closed) {
    it(`${label} → 태그 0개, 대기 줄도 없음 (화면·단추·홍보 링크)`, async () => {
      arrange();
      goTo('/?utm_source=instagram');
      const { countPage, countClick, initUtmCapture } = await load();
      countPage('/');
      countClick('whatsapp_click', 'body');
      initUtmCapture();
      expect(scriptTags()).toBe(0);
      expect(window.va).toBeUndefined();
      expect(window.vaq).toBeUndefined();
    });
  }

  it('한국 0시가 지나면 열어 둔 화면에서도 다음 이동부터 센다', async () => {
    vi.setSystemTime(new Date(BEFORE));
    const { countPage } = await load();
    countPage('/');
    vi.setSystemTime(new Date(START));
    countPage('/tours');
    expect(sent()).toEqual([['pageview', { path: '/tours', route: '/tours' }]]);
  });

  it('유럽: 동의를 누르면 지금 화면을 한 번 센다', async () => {
    setTimeZone('Europe/Berlin');
    goTo('/charter?token=SECRET');
    const { countPage, setConsent } = await load();
    countPage('/charter');
    expect(scriptTags()).toBe(0);
    setConsent('accepted'); // 여기서 저절로 센다 — 화면을 다시 부르지 않는다
    expect(sent()).toHaveLength(1);
    countPage('/charter');
    expect(scriptTags()).toBe(1);
    expect(sent()).toEqual([['pageview', { path: '/charter', route: '/charter' }]]);
  });

  it('유럽 밖: 이미 센 화면에서 동의를 눌러도 두 번 세지 않는다', async () => {
    const { countPage, setConsent } = await load();
    countPage('/');
    setConsent('accepted');
    expect(sent()).toHaveLength(1);
  });

  it('저장소를 못 읽는 브라우저: 고르지 않은 상태로 보이면 안 세고(전에 닫기를 눌렀을 수 있다), 동의하면 센다', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    try {
      const { countPage, countClick, setConsent } = await load();
      countPage('/');
      countClick('whatsapp_click', 'body');
      expect(scriptTags()).toBe(0);
      expect(window.vaq).toBeUndefined();
      setConsent('accepted');
      expect(sent()).toHaveLength(1);
    } finally {
      blocked.mockRestore();
    }
  });

  for (const choice of ['dismissed', 'revoked'] as const) {
    it(`세던 중 ${choice} → 그 뒤 0건, 줄에 남은 것도 beforeSend 가 버린다`, async () => {
      const { countPage, countClick, setConsent } = await load();
      countPage('/');
      const gate = beforeSend();
      expect(gate({ type: 'pageview', url: 'https://cocotripkr.com/' })).not.toBeNull();
      setConsent(choice);
      countPage('/tours');
      countClick('quote_click', 'body');
      expect(sent()).toHaveLength(1);
      expect(gate({ type: 'pageview', url: 'https://cocotripkr.com/' })).toBeNull();
    });

    it(`다른 탭에서 ${choice} → 이 탭도 그 뒤 0건`, async () => {
      localStorage.setItem(CONSENT_KEY, 'accepted');
      const { countPage } = await load();
      countPage('/');
      localStorage.setItem(CONSENT_KEY, choice);
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY, newValue: choice }));
      countPage('/tours');
      expect(sent()).toHaveLength(1);
      expect(beforeSend()({ type: 'event', url: 'https://cocotripkr.com/tours' })).toBeNull();
    });
  }

  it('공개 목록을 받는 사이에 떠난 상세 화면은 세지 않고, 떠난 뒤의 화면도 한 번만 센다', async () => {
    const { countPage, loadPublished, setConsent } = await load();
    goTo('/tours/seoul-night-tour');
    countPage('/tours/seoul-night-tour');
    goTo('/');
    countPage('/');
    await loadPublished();
    await new Promise((done) => setTimeout(done, 0));
    setConsent('accepted');
    expect(sent()).toEqual([['pageview', { path: '/', route: '/' }]]);
  });

  it('저장이 안 된 닫기: 다른 탭이 상관없는 값을 바꿔도, 다음에 다시 열어도 세지 않는다', async () => {
    localStorage.setItem(CONSENT_KEY, 'accepted');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const stuck = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });
    try {
      const { countPage, setConsent } = await load();
      countPage('/');
      setConsent('dismissed');
      for (const key of ['cocotrip_lang', '']) window.dispatchEvent(new StorageEvent('storage', { key, newValue: 'ja' }));
      countPage('/tours');
      const again = await load();
      expect(again.readConsent()).toBe('dismissed'); // 전에 적힌 '동의'가 되살아나지 않는다
      again.countPage('/tours');
      expect(sent()).toHaveLength(1);
      // 옛 '동의'가 저장소에 남아 있어도 거절이 이기고, 다시 동의하면 풀린다
      expect(localStorage.getItem(CONSENT_KEY)).toBe('accepted');
      again.setConsent('accepted');
      expect(again.readConsent()).toBe('accepted');
      expect(document.cookie).not.toContain(CONSENT_KEY);
    } finally {
      full.mockRestore();
      stuck.mockRestore();
    }
  });

  it('beforeSend 는 ? 와 # 을 늘 지우고 같은 화면 이름을 쓴다', async () => {
    const { countPage } = await load();
    countPage('/');
    const url = (address: string) => beforeSend()({ type: 'pageview', url: `https://cocotripkr.com${address}` })?.url;
    expect(url('/planner?prefillHotel=Lotte&token=SECRET#t=SECRET')).toBe('https://cocotripkr.com/planner');
    expect(url('/s/AbC123?token=SECRET')).toBe('https://cocotripkr.com/s/:id');
    expect(url('/my-plans/:planId')).toBe('https://cocotripkr.com/my-plans/:planId');
    expect(url('/booking/manage#t=SECRET')).toBeUndefined();
    expect(url('/jane@example.com')).toBeUndefined();
    expect(beforeSend()({ type: 'pageview', url: 'http://[' })).toBeNull();
  });

  it('같은 화면이 잇달아 오면 한 번, 나갔다 돌아오면 다시 센다', async () => {
    const { countPage } = await load();
    for (const page of ['/tours', '/tours', '/tours/', '/', '/tours', '/admin', '/tours', '/my-plans/a', '/my-plans/b']) countPage(page);
    expect(sent().map(([, data]) => data.path)).toEqual(['/tours', '/', '/tours', '/tours', '/my-plans/:planId', '/my-plans/:planId']);
  });

  it('window.va 가 터져도 밖으로 나오지 않는다', async () => {
    window.va = () => { throw new Error('blocked'); };
    const { countPage, countClick, countSource, trackBookNow, setConsent } = await load();
    expect(() => {
      countPage('/');
      countClick('book_click', 'body');
      countSource({ utm_source: 'instagram' });
      trackBookNow('tour');
      setConsent('accepted');
    }).not.toThrow();
  });
});

describe('단추 클릭 — 한 번 누르면 많아야 한 건', () => {
  /** GA 를 켠 채로(동의함) 클릭 듣기를 단다. */
  async function loadWithGa() {
    localStorage.setItem(CONSENT_KEY, 'accepted');
    vi.stubEnv('VITE_GA_MEASUREMENT_ID', 'G-TEST');
    const gtag = vi.fn();
    window.gtag = gtag;
    const modules = await load();
    modules.initWhatsAppTracking();
    const gaNames = () => gtag.mock.calls.filter(([kind]) => kind === 'event').map(([, name]) => name);
    return { ...modules, gaNames };
  }
  function click(html: string) {
    document.body.innerHTML = html;
    const target = document.querySelector('[data-hit]')!;
    target.addEventListener('click', (e) => e.preventDefault());
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  const counted = (name: string, placement: string, page = '/') => [['event', { name, data: { page, placement } }]];

  it('WhatsApp 링크 = GA 한 건 + 방문 수 한 건', async () => {
    const { gaNames } = await loadWithGa();
    click('<a href="https://wa.me/821087140611"><span data-hit>chat</span></a>');
    expect(gaNames()).toEqual(['whatsapp_click']);
    expect(sent()).toEqual(counted('whatsapp_click', 'body'));
  });

  it('WhatsApp 이면서 견적이면 WhatsApp 한 건만', async () => {
    const { gaNames } = await loadWithGa();
    click('<div data-cta="quote"><a data-hit data-cta="quote" href="https://wa.me/821087140611?text=quote">q</a></div>');
    expect(gaNames()).toEqual(['whatsapp_click']);
    expect(sent()).toEqual(counted('whatsapp_click', 'body'));
  });

  it('견적 = data-cta 또는 본문의 /charter 링크. GA·PostHog 에는 새 이름이 없다', async () => {
    const { gaNames } = await loadWithGa();
    for (const html of [
      '<button data-cta="quote"><span data-hit>ask</span></button>',
      '<a data-hit href="/charter">c</a>',
      '<a data-hit href="/charter/?from=home">c</a>',
    ]) {
      window.vaq = undefined;
      click(html);
      expect(sent(), html).toEqual(counted('quote_click', 'body'));
    }
    expect(gaNames()).toEqual([]);
    expect(posthogTrack).not.toHaveBeenCalled();
  });

  it('메뉴·머리말·꼬리말의 /charter, 다른 사이트, 다른 화면, 꺼진 단추는 견적이 아니다', async () => {
    await loadWithGa();
    for (const html of [
      '<header><a data-hit href="/charter">c</a></header>',
      '<footer><a data-hit href="/charter">c</a></footer>',
      '<nav><a data-hit href="/charter">c</a></nav>',
      '<a data-hit href="https://example.com/charter">c</a>',
      '<a data-hit href="/charter-new">c</a>',
      '<a data-hit href="/tours">c</a>',
      '<button data-cta="quote" disabled><span data-hit>ask</span></button>',
    ]) click(html);
    expect(window.vaq).toBeUndefined();
  });

  it('자리 = 가장 먼저 표시한 자리, 없으면 header·footer·dialog·body', async () => {
    await loadWithGa();
    const wa = '<a data-hit href="https://wa.me/1">w</a>';
    for (const [html, place] of [
      [`<header>${wa}</header>`, 'header'],
      [`<footer>${wa}</footer>`, 'footer'],
      [`<div role="dialog">${wa}</div>`, 'dialog'],
      [`<footer><div data-cta-place="chat">${wa}</div></footer>`, 'chat'],
    ]) {
      window.vaq = undefined;
      click(html);
      expect(sent(), html).toEqual(counted('whatsapp_click', place));
    }
  });

  it('투어 예약 단추 = GA book_now_click 한 건 + 방문 수 book_click 한 건', async () => {
    goTo('/tours/seoul-night-tour?utm_source=x');
    const { trackBookNow, gaNames, loadPublished } = await loadWithGa();
    await loadPublished();
    trackBookNow('tour');
    expect(gaNames()).toEqual(['book_now_click']);
    expect(sent()).toEqual(counted('book_click', 'body', '/tours/seoul-night-tour'));
    expect(posthogTrack).not.toHaveBeenCalled();
  });

  it('안 세는 화면에서 누른 것은 안 보낸다, 번호가 든 화면은 묶음 이름으로', async () => {
    await loadWithGa();
    const wa = '<a data-hit href="https://wa.me/1">w</a>';
    goTo('/booking/manage#t=SECRET');
    click(wa);
    expect(window.vaq).toBeUndefined();
    goTo('/s/AbC123?token=SECRET');
    click(wa);
    expect(sent()).toEqual(counted('whatsapp_click', 'body', '/s/:id'));
  });

  it('화면 파일의 표시가 그대로 있다', () => {
    const read = (file: string) => readFileSync(file, 'utf8');
    expect(read('src/pages/ToursPage.tsx')).toMatch(/data-testid="tours-inquire-cta"\s+data-cta="quote"/);
    expect(read('src/components/charter/InquiryForm.tsx')).toContain('type="submit" data-cta="quote"');
    expect(read('src/sections/home/v3/sections/Road.tsx')).toContain('data-cta="quote" href={mailtoUrl(');
    expect(read('src/components/ChatWidget.tsx')).toContain('data-cta-place="chat"');
    expect(read('src/App.tsx')).toMatch(/countPage\(location\.pathname\);/);
  });
});

describe('홍보 링크 (visit_source)', () => {
  it('거른 utm_source·utm_campaign 만, 페이지를 연 동안 한 번, 기기에는 저장하지 않는다', async () => {
    goTo('/links?utm_source=instagram&utm_medium=bio&utm_campaign=dec&utm_content=x&token=SECRET');
    const { initUtmCapture } = await load();
    initUtmCapture();
    initUtmCapture();
    expect(sent()).toEqual([['event', { name: 'visit_source', data: { utm_source: 'instagram', utm_campaign: 'dec' } }]]);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('있는 것만 싣고, 없거나 걸러진 값이면 보내지 않는다', async () => {
    goTo('/?utm_campaign=dec&utm_source=jane@example.com');
    (await load()).initUtmCapture();
    expect(sent()).toEqual([['event', { name: 'visit_source', data: { utm_campaign: 'dec' } }]]);

    window.vaq = undefined;
    goTo('/?utm_medium=bio&utm_source=jane@example.com');
    (await load()).initUtmCapture();
    expect(sent()).toEqual([]);
  });
});

it('자동 시험의 차단기가 우리 주소로 나가는 방문 수 요청도 안다', () => {
  expect(isAnalyticsUrl('https://cocotripkr.com/_vercel/insights/view')).toBe(true);
  expect(isAnalyticsUrl('https://cocotripkr.com/_vercel/insights/script.js')).toBe(true);
  expect(isAnalyticsUrl('https://cocotripkr.com/charter?x=/_vercel/insights/')).toBe(false);
});
