// @vitest-environment jsdom
//
// 회귀 잠금 (2026-07-28) — /admin/reviews 가 관리자를 홈으로 튕기던 문제 + 응답 규격 불일치.
//
// 원인: useAuth 는 공유 컨텍스트가 아니라 컴포넌트마다 새 인스턴스라 첫 렌더에서 항상
//   user=null 이다. AdminReviews 가 중앙 AdminRoute 와 별개로 자체 ADMIN_EMAILS 검사를
//   하면서 loading 을 안 보고 navigate('/') 를 즉시 실행 → 관리자도 홈으로 이동.
// 두 번째 원인: 서버는 { ok, data:{ reviews } } 인데 화면이 최상위 body.reviews 를 읽어
//   항상 undefined → "Unexpected response shape".
//
// ⚠️ authFetch·useLanguage 를 mock 하는 이유: `@/lib/firebase` 를 끌어와 CI(env 없음)에서
//    수집 단계가 통째로 죽는다(선례 PR #1172).
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

void React;

const authFetchMock = vi.fn();
const navigateMock = vi.fn();

// 짧은 화면의 단추가 로그인한 분의 열쇠를 쓴다. 여기서는 옛(긴) 화면을 시험하므로 없는 것으로 둔다.
vi.mock('../../src/hooks/useAuth', () => ({ useAuth: () => ({ user: null, loading: false, error: null }) }));
vi.mock('../../src/lib/authFetch', () => ({ authFetch: (...a: unknown[]) => authFetchMock(...a) }));
vi.mock('../../src/hooks/useLanguage', () => ({
  useLanguage: () => ({
    language: 'ko',
    t: {
      admin: {
        success: '완료',
        statusLabels: { kept: '유지', hidden: '숨김', deleted: '삭제' },
        toasts: { reviewAction: '{status} {id}', actionFailed: '실패' },
        reviews: {
          confirmDelete: '{name} 후기를 삭제할까요? {text}', title: '리뷰 관리', refresh: '새로고침', itemCount: '{n}건',
          filters: { reported: '신고', hidden: '숨김', all: '전체' },
          emptyReported: '신고된 리뷰가 없습니다',
          emptyHidden: '숨긴 리뷰가 없습니다',
          emptyAll: '리뷰가 없습니다',
          statusBadge: { reported: '신고', hidden: '숨김', published: '공개' },
          actions: { keep: '유지', restore: '다시 보이기', hide: '숨기기', delete: '삭제' },
          reportDetails: '신고 내역',
          noReason: '사유 없음',
          noReasonGiven: '사유 미기재',
          byReporter: '신고자 {id}',
          metaAuthor: '작성자 {name}',
          metaTarget: '대상 {id}',
          metaType: '유형 {type}',
          unknown: '알 수 없음',
          viewPlan: '플랜 보기',
        },
      },
    },
    changeLanguage: () => {},
  }),
}));
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigateMock };
});

const { default: AdminReviews } = await import('../../src/pages/AdminReviews');

function renderPage() {
  return render(<MemoryRouter><AdminReviews /></MemoryRouter>);
}

beforeEach(() => {
  cleanup();
  authFetchMock.mockReset();
  navigateMock.mockReset();
});

describe('/admin/reviews — 인증 경합', () => {
  it('마운트 직후 홈으로 리다이렉트하지 않는다', async () => {
    authFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, data: { reviews: [], count: 0 } }),
    });
    renderPage();
    // 첫 렌더에서 user=null 이어도 화면을 떠나면 안 된다.
    expect(navigateMock).not.toHaveBeenCalled();
    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('권한 판단을 화면에서 다시 하지 않는다 (중앙 AdminRoute + 서버 토큰으로 통일)', async () => {
    const src = await import('fs').then((fs) =>
      fs.readFileSync('src/pages/AdminReviews.tsx', 'utf8'));
    const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code).not.toContain('ADMIN_EMAILS');
    expect(code).not.toContain("navigate('/')");
  });
});

describe('/admin/reviews — 응답 규격', () => {
  it('{ ok, data:{ reviews } } 를 정상 파싱한다', async () => {
    authFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          reviews: [{
            id: 'r1', authorUid: 'u1', authorName: '홍길동', targetType: 'tour',
            targetId: 't1', rating: 2, text: '별로였어요', status: 'reported', createdAt: 1,
          }],
          count: 1,
        },
      }),
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('별로였어요')).toBeTruthy());
    // 규격 오류 문구가 뜨면 안 된다.
    expect(screen.queryByText(/Unexpected response shape/)).toBeNull();
  });

  it('0건과 API 실패를 서로 다른 화면으로 보여준다', async () => {
    // (1) 0건 = 정상 빈 상태
    authFetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, data: { reviews: [], count: 0 } }),
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('신고된 리뷰가 없습니다')).toBeTruthy());

    // (2) 실패 = 오류 표시, "없음"으로 위장되지 않음
    cleanup();
    authFetchMock.mockResolvedValue({
      ok: false, status: 500, statusText: 'Server Error',
      json: async () => ({ ok: false, error: 'boom' }),
    });
    renderPage();
    await waitFor(() => expect(screen.getByText(/HTTP 500/)).toBeTruthy());
    expect(screen.queryByText('신고된 리뷰가 없습니다')).toBeNull();
  });
});

// 2026-12-23 — 화면이 서버 답을 data.success 로 확인했다. 서버는 { ok: true, data } 를 주므로
// 처리가 끝나도 목록이 그대로였고, 실패해도 아무 안내가 없었다.
describe('AdminReviews — 처리 버튼', () => {
  const review = (status: string) => ({ id: 'review-1', authorUid: 'u1', authorName: 'Guest', targetType: 'tour', targetId: 't1', rating: 5, text: 'nice ride', status, createdAt: 1 });
  const answer = (ok: boolean, body: unknown) => ({ ok, status: ok ? 200 : 500, statusText: '', json: async () => body });
  const list = (status = 'reported') => answer(true, { ok: true, data: { reviews: [review(status)], count: 1 } });

  it('서버가 처리했다고 답하면 목록에서 빠진다', async () => {
    authFetchMock.mockResolvedValueOnce(list()).mockResolvedValueOnce(answer(true, { ok: true, data: { reviewId: 'review-1', decision: 'keep' } }));
    renderPage();
    await screen.findByText('nice ride');
    fireEvent.click(screen.getByRole('button', { name: '유지' }));
    await waitFor(() => expect(screen.queryByText('nice ride')).toBeNull());
  });

  it('서버가 거절하면 실패를 알리고 목록에 남긴다', async () => {
    authFetchMock.mockResolvedValueOnce(list()).mockResolvedValueOnce(answer(false, { ok: false, error: 'x' }));
    renderPage();
    await screen.findByText('nice ride');
    fireEvent.click(screen.getByRole('button', { name: '숨기기' }));
    expect(await screen.findByText('실패')).toBeTruthy();
    expect(screen.getByText('nice ride')).toBeTruthy();
  });

  it('삭제는 확인 창에서 취소하면 서버를 부르지 않는다', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    authFetchMock.mockResolvedValueOnce(list());
    renderPage();
    await screen.findByText('nice ride');
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));
    expect(confirm).toHaveBeenCalledWith('Guest 후기를 삭제할까요? nice ride');
    expect(authFetchMock).toHaveBeenCalledTimes(1);
    confirm.mockRestore();
  });

  it('신고된 적 없는 후기에는 신고 상자를 그리지 않는다', async () => {
    authFetchMock.mockResolvedValueOnce(list('published'));
    renderPage();
    await screen.findByText('nice ride');
    expect(screen.queryByText('신고 내역')).toBeNull();
  });

  it('탭을 빨리 바꾸면 늦게 온 앞 탭의 답을 새 탭에 섞지 않는다', async () => {
    let answerAll: (value: unknown) => void = () => undefined;
    authFetchMock
      .mockResolvedValueOnce(answer(true, { ok: true, data: { reviews: [], count: 0 } }))
      .mockImplementationOnce(() => new Promise((resolve) => { answerAll = resolve; }))
      .mockResolvedValueOnce(answer(true, { ok: true, data: { reviews: [], count: 0 } }));
    renderPage();
    await screen.findByText('신고된 리뷰가 없습니다');
    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    fireEvent.click(screen.getByRole('button', { name: '숨김' }));
    await screen.findByText('숨긴 리뷰가 없습니다');
    answerAll(list('published'));
    await Promise.resolve();
    await waitFor(() => expect(screen.getByText('숨긴 리뷰가 없습니다')).toBeTruthy());
    expect(screen.queryByText('nice ride')).toBeNull();
  });
});
