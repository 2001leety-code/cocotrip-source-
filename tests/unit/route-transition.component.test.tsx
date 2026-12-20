// @vitest-environment jsdom
/**
 * 라우트 전환 회귀 잠금 (2026-08-02).
 *
 * 잠근 버그: App.tsx 라우트 전환부가 framer-motion `AnimatePresence mode="wait"` 였을 때,
 *   다음 페이지 mount 가 "이전 페이지 exit 애니메이션 완료" 에 묶여 있었다. 그 완료 신호는
 *   requestAnimationFrame 으로만 온다 → 백그라운드/비가시 탭에서는 rAF 가 안 돌아
 *   URL 만 바뀌고 화면은 이전 페이지에 영원히 멈춘다(에러 없음).
 *   /community → /community/new 에서 발견됐지만 커뮤니티 전용 문제가 아니라 전 라우트 문제였다.
 *
 * 그래서 이 테스트는 rAF 를 죽인 상태(= 백그라운드 탭)로 렌더한다.
 * vi.hoisted 로 import 보다 먼저 죽인다 — 애니메이션 라이브러리가 모듈 로드 시점에
 * 전역 rAF 를 캡처하는 경우까지 덮기 위해(누가 mode="wait" 를 되살려도 잡히게).
 */
import React, { Suspense, lazy } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryRouter, Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

const look = vi.hoisted(() => ({ v3: true }));
vi.mock('@/lib/homeV3Flag', () => ({ get HOME_V3() { return look.v3; } }));

vi.hoisted(() => {
  (globalThis as unknown as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 0;
  (globalThis as unknown as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};
});

vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'en', t: {}, changeLanguage: () => {} }),
}));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
// useAuth / authFetch / storage-upload 는 @/lib/firebase 를 끌고 오므로 mock (로그인 없는 게스트 상태).
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/lib/authFetch', () => ({ authFetch: vi.fn(async () => ({ ok: true, json: async () => ({ posts: [] }) })) }));
vi.mock('@/lib/storage-upload', () => ({ uploadCommunityPhoto: vi.fn() }));
// 2026-08-02: 커뮤니티 화면이 분석 모듈(analytics → posthog → consent → analyticsProps)을
// 직접 쓰게 되면서 이 테스트의 lazy import 경로에 실제 분석 스택이 딸려 들어왔다.
// 라우트 전환 테스트가 진짜 분석 초기화를 돌릴 이유가 없고(위 firebase mock 과 같은 이유),
// 전체 스위트를 함께 돌릴 때 이 모듈들 변환 시간이 아래 **setup 대기**를 1초 넘겨 실패시켰다.
// ⚠️ 잠금 대상(클릭 직후 동기 검사)은 그대로다 — 여기서 줄인 건 준비 단계 비용뿐.
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/posthog', () => ({ track: vi.fn() }));

import { RouteTransition } from '../../src/components/RouteTransition';

// App.tsx 와 같은 모양: 형제 커뮤니티 화면 전부가 **같은 모듈**을 가리키는 lazy 래퍼.
const CommunityPage = lazy(() => import('../../src/pages/CommunityPage'));
const CommunityComposePage = lazy(() =>
  import('../../src/pages/CommunityPage').then((m) => ({ default: m.CommunityComposePage })),
);
const CommunityPostPage = lazy(() =>
  import('../../src/pages/CommunityPage').then((m) => ({ default: m.CommunityPostPage })),
);

/**
 * lazy 청크가 resolve 되기를 기다리는 시간.
 *
 * 🔴 2026-08-04: 이 파일의 아래쪽 안전 타이머 검사 두 곳은 `{ timeout: 2000 }` 을 명시하는데
 *   위쪽 lazy 대기들은 testing-library 기본값 **1초**를 그대로 쓰고 있었다. 같은 파일에서
 *   한쪽만 시간을 준 것이다. 이 대기는 동적 import 가 실제로 끝나기를 기다리는 것이라
 *   전체 스위트가 병렬로 돌 때의 순간 부하에 좌우된다 — 실제로 파일 하나가 늘어난 것만으로
 *   `expected null to be truthy`(화면이 아직 "loading")로 넘어갔다.
 *   부하 때문에 흔들리는 검사는 회귀를 못 잡을 뿐 아니라, 진짜 회귀가 나도 "또 그거겠지" 로
 *   읽히게 만든다.
 *
 * ⚠️ 늘리면 안 되는 곳이 있다 — 클릭 직후의 `toBeNull()` 단언들은 **일부러 안 기다린다**.
 *   거기서 기다리면 mode="wait" 회귀를 놓친다(아래 주석 참조). 시간은 lazy 대기에만 준다.
 */
const LAZY_CHUNK_TIMEOUT_MS = 5000;

// App.tsx 의 AnimatedRoutes 와 같은 모양 — `<Routes location={...}>` 로 현재 location 을
// 명시 전달하는 것까지 동일해야 한다. 이걸 빼면 mode="wait" 회귀를 놓친다:
// AnimatePresence 가 붙잡아 둔 옛 엘리먼트 안의 <Routes> 가 context 의 새 location 을
// 읽어버려서, 실제로는 화면이 멈추는데 테스트만 통과한다.
function AppRoutes() {
  const location = useLocation();
  return (
    <RouteTransition>
      <Routes location={location}>
        <Route path="/community" element={<Suspense fallback={<div>loading</div>}><CommunityPage /></Suspense>} />
        <Route path="/community/new" element={<Suspense fallback={<div>loading</div>}><CommunityComposePage /></Suspense>} />
        <Route path="/community/post/:postId" element={<Suspense fallback={<div>loading</div>}><CommunityPostPage /></Suspense>} />
      </Routes>
    </RouteTransition>
  );
}

function SiblingRoutes() {
  const location = useLocation();
  return (
    <RouteTransition>
      <Routes location={location}>
        <Route path="/alpha" element={<><h1>Alpha screen</h1><Link to="/beta">go beta</Link></>} />
        <Route path="/beta" element={<><h1>Beta screen</h1><Link to="/alpha">back alpha</Link></>} />
      </Routes>
    </RouteTransition>
  );
}

const renderSiblings = () =>
  render(<MemoryRouter initialEntries={['/alpha']}><SiblingRoutes /></MemoryRouter>);

const renderFeed = () =>
  render(<MemoryRouter initialEntries={['/community']}><AppRoutes /></MemoryRouter>);

/**
 * 커뮤니티 화면이 부르는 fetch 를 **정확한 GET URL 만** 테스트별로 응답한다.
 *
 * 2026-10-17: 첫 피드 테스트가 fetch mock 없이 렌더해서 실제 `/api/community-posts?sort=latest`
 *   요청이 오프라인 가드에 막혔다. CommunityPage 의 load() 가 catch 로 삼켜서 테스트는 통과했고
 *   가드 거부 기록만 남았다. 그래서 여기서는:
 *   - 목록에 없는 URL·메서드는 원래 fetch 로 넘기지 않고 `unexpectedFetches` 에 따로 모은다.
 *     던지기만 하면 제품 catch 가 삼키므로, afterEach 에서 이 목록이 비었는지 단언한다.
 *   - 등록한 URL 이 실제로 불렸는지는 `expectAllRoutesFetched()` 로 확인한다.
 */
const unexpectedFetches: string[] = [];
const fetchedUrls: string[] = [];
let stubbedRoutes: Record<string, unknown> = {};

function stubCommunityFetch(routes: Record<string, unknown>) {
  stubbedRoutes = routes;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    const method = (init && init.method ? init.method : 'GET').toUpperCase();
    if (method !== 'GET' || !Object.prototype.hasOwnProperty.call(routes, url)) {
      unexpectedFetches.push(`${method} ${url}`);
      throw new Error(`unexpected fetch in route-transition test: ${method} ${url}`);
    }
    fetchedUrls.push(url);
    const body = routes[url];
    return { ok: true, status: 200, json: async () => body };
  }) as unknown as typeof fetch);
}

const expectAllRoutesFetched = () => {
  for (const url of Object.keys(stubbedRoutes)) expect(fetchedUrls).toContain(url);
};

afterEach(() => {
  // 언마운트 먼저, 그 다음 전역 복구 — 단언이 실패해도 복구는 반드시 한다.
  // (vi.hoisted 로 죽인 rAF 는 stubGlobal 이 아니라서 여기서 되살아나지 않는다.)
  try {
    cleanup();
  } finally {
    vi.unstubAllGlobals();
    const unexpected = unexpectedFetches.splice(0);
    fetchedUrls.length = 0;
    stubbedRoutes = {};
    expect(unexpected).toEqual([]);
  }
});

describe('새 페이지의 스크롤 자리', () => {
  it('새 페이지는 맨 위에서 시작하고, 첫 로드·물음표 뒤만 바뀜·뒤로 가기는 자리를 건드리지 않는다', () => {
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    function Browser() {
      const navigate = useNavigate();
      return <><button onClick={() => navigate(-1)}>back</button><Link to="/beta?tab=2#part">same page</Link></>;
    }
    const { container } = render(<MemoryRouter initialEntries={['/alpha']}><Browser /><SiblingRoutes /></MemoryRouter>);
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('go beta'));
    expect(container.textContent).toContain('Beta screen');
    expect(scrollTo.mock.calls).toEqual([[{ top: 0, behavior: 'instant' }]]);

    fireEvent.click(screen.getByText('same page'));
    fireEvent.click(screen.getByText('back'));
    fireEvent.click(screen.getByText('back'));
    expect(container.textContent).toContain('Alpha screen');
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('새 디자인을 끄면 지금 사이트처럼 자리를 건드리지 않는다', () => {
    look.v3 = false;
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    render(<MemoryRouter initialEntries={['/alpha']}><SiblingRoutes /></MemoryRouter>);
    fireEvent.click(screen.getByText('go beta'));
    look.v3 = true;
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('라우트 전환은 애니메이션 프레임에 의존하지 않는다 (rAF 죽은 백그라운드 탭)', () => {
  it('일반 형제 라우트 — 링크 클릭한 그 커밋에서 화면이 교체된다', () => {
    const { container } = renderSiblings();
    expect(screen.getByText('Alpha screen')).toBeTruthy();

    fireEvent.click(screen.getByText('go beta'));

    // 🔴 기다리지 않는다. 애니메이션 완료를 기다리는 구현이면 여기서 터진다.
    expect(container.textContent).toContain('Beta screen');
    expect(container.textContent).not.toContain('Alpha screen');
  });

  it('/community → /community/new — 링크 클릭 시 작성 화면으로 교체된다', async () => {
    stubCommunityFetch({ '/api/community-posts?sort=latest': { ok: true, data: { posts: [] } } });

    const { container } = renderFeed();
    await waitFor(() => expect(container.querySelector('.community-intro')).toBeTruthy(), { timeout: LAZY_CHUNK_TIMEOUT_MS });
    await waitFor(() => expectAllRoutesFetched(), { timeout: LAZY_CHUNK_TIMEOUT_MS });

    const write = container.querySelector('a[href="/community/new"]') as HTMLAnchorElement;
    expect(write).toBeTruthy();
    fireEvent.click(write);

    // 🔴 여기서 기다리지 않는다. 클릭이 처리된 그 커밋에서 이미 피드가 내려가 있어야 한다.
    //   기다리면(waitFor) mode="wait" 회귀를 못 잡는다 — jsdom 에서는 애니메이션이
    //   결국 끝나버려서 늦게라도 교체되기 때문. 잠글 대상은 "애니메이션을 기다리는가" 자체다.
    expect(container.querySelector('.community-intro')).toBeNull();

    // 그 다음 작성 화면이 뜬다 (lazy chunk resolve 한 틱).
    await waitFor(() => expect(screen.getByText('Share with the community')).toBeTruthy(), { timeout: LAZY_CHUNK_TIMEOUT_MS });
    expect(unexpectedFetches).toEqual([]);
  });

  it('/community → /community/post/:postId — 글 상세로 교체된다', async () => {
    const POST = {
      id: 'p1', title: '경복궁 같이 가실 분', body: '토요일 오전에 갑니다', lang: 'ko',
      type: 'buddy', category: 'buddies', authorName: '코코', likeCount: 0, replyCount: 0,
      createdAt: 1, translations: {},
    };
    stubCommunityFetch({
      '/api/community-posts?sort=latest': { ok: true, data: { posts: [POST] } },
      '/api/community-posts?id=p1': { ok: true, data: { post: POST, replies: [] } },
    });

    const { container } = renderFeed();
    const link = await waitFor(() => {
      const a = container.querySelector('a[href="/community/post/p1"]');
      if (!a) throw new Error('post link not rendered');
      return a as HTMLAnchorElement;
    }, { timeout: LAZY_CHUNK_TIMEOUT_MS });

    fireEvent.click(link);
    expect(container.querySelector('.community-intro')).toBeNull();   // 기다리지 않는다 (위 주석)
    await waitFor(() => expect(container.querySelector('.community-detail-title')).toBeTruthy(), { timeout: LAZY_CHUNK_TIMEOUT_MS });
    expectAllRoutesFetched();
    expect(unexpectedFetches).toEqual([]);
  });

  it('첫 렌더는 fade 없음 · 이동하면 붙고 · 안전 타이머가 다시 걷어낸다', async () => {
    const { container } = renderSiblings();
    const wrapper = () => container.firstElementChild as HTMLElement;

    // 첫 로드 = fade 없음 (프리렌더 콘텐츠 깜빡임 방지 — 기존 initial={false} 동작).
    expect(wrapper().className).toBe('');

    fireEvent.click(screen.getByText('go beta'));
    expect(wrapper().className).toBe('route-fade');

    // 타임라인이 멈춘 탭(비가시·headless)에서 CSS 애니메이션이 opacity:0 첫 프레임에
    // 갇히는 것 방지 — 안전 타이머가 클래스를 걷어내 기본 opacity(1) 로 돌아와야 한다.
    await waitFor(() => expect(wrapper().className).toBe(''), { timeout: 2000 });
  });

  it('첫 경로로 되돌아와도 "첫 로드"로 오인해 fade 를 빼먹지 않는다', async () => {
    const { container } = renderSiblings();
    const wrapper = () => container.firstElementChild as HTMLElement;

    fireEvent.click(screen.getByText('go beta'));
    await waitFor(() => expect(wrapper().className).toBe(''), { timeout: 2000 });

    fireEvent.click(screen.getByText('back alpha'));
    expect(container.textContent).toContain('Alpha screen');
    expect(wrapper().className).toBe('route-fade');
  });
});

describe('fade CSS 는 콘텐츠를 숨긴 채로 끝날 수 없다', () => {
  // 타임라인이 멈춘 환경(비가시 탭·headless)에서 애니메이션이 첫 프레임(opacity:0)에
  // 갇히지 않도록: routeFade 에 to/100% 가 없어야 하고 fill-mode 도 없어야 한다.
  // 둘 중 하나라도 들어오면 "화면이 안 보인다" 버그가 CSS 로 되살아난다.
  const css = readFileSync(resolve(__dirname, '../../src/index.css'), 'utf8');

  it('@keyframes routeFade 는 from 만 가진다', () => {
    const block = css.match(/@keyframes\s+routeFade\s*\{[\s\S]*?\n\}/);
    expect(block).toBeTruthy();
    expect(block![0]).toContain('from');
    expect(block![0]).not.toMatch(/\bto\b|100%/);
  });

  it('.route-fade 는 animation-fill-mode 를 쓰지 않는다', () => {
    const block = css.match(/\.route-fade\s*\{[\s\S]*?\n\}/);
    expect(block).toBeTruthy();
    expect(block![0]).not.toMatch(/fill-mode|forwards|both/);
  });
});
