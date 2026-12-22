// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminProducts from '@/pages/AdminProducts';
import AdminZoneCourses from '@/pages/AdminZoneCourses';

const state = vi.hoisted(() => ({
  authLoading: false,
  getDocs: vi.fn(),
  fetchZones: vi.fn(),
  importStatic: vi.fn(),
  saveZone: vi.fn(),
  publishZone: vi.fn(),
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { uid: 'test-user' }, loading: state.authLoading }) }));
vi.mock('@/lib/firebase', () => ({ db: {} }));
vi.mock('sonner', () => ({ Toaster: () => null, toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(), query: vi.fn(), orderBy: vi.fn(), getDocs: state.getDocs,
}));
vi.mock('@/lib/tours-firestore', () => ({
  resolvePhotoUrl: (url: string) => url,
  importStaticTour: state.importStatic,
}));
vi.mock('@/lib/zone-courses-firestore', () => ({
  fetchZoneCoursesList: state.fetchZones,
  saveDraft: state.saveZone,
  publishDraft: state.publishZone,
}));

function deferred<T>() {
  let finish!: (value: T) => void;
  return { promise: new Promise<T>((resolve) => { finish = resolve; }), finish };
}

function page(Component: React.ComponentType) {
  return <MemoryRouter><Component /></MemoryRouter>;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.authLoading = false;
});
afterEach(cleanup);

describe('상품 목록을 확인하지 못했을 때', () => {
  const rows = (fromCache: boolean) => ({ docs: [], metadata: { fromCache } });
  it.each([['읽기 실패', () => Promise.reject(new Error('unavailable'))], ['끊긴 채 받은 빈 목록', () => Promise.resolve(rows(true))]])(
    '%s면 상품이 없다고 하지 않고, 기본 투어로 덮어쓰지 못하게 한다', async (_name, answer) => {
      state.getDocs.mockImplementation(answer);
      render(page(AdminProducts));
      expect(await screen.findByRole('alert')).toHaveTextContent('상품이 없다는 뜻이 아닙니다');
      expect(screen.queryByText('첫 상품 등록하기')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /기본 투어 가져오기/ }));
      for (const button of screen.getAllByRole('button', { name: '가져오기' })) expect(button).toBeDisabled();
      state.getDocs.mockImplementation(() => Promise.resolve(rows(false)));
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '다시 불러오기' })); });
      expect(screen.getAllByRole('button', { name: '가져오기' })[0]).toBeEnabled();
      expect(state.importStatic).not.toHaveBeenCalled();
    });
});

describe('admin catalog auth refresh loading', () => {
  it('keeps product refresh visibly loading after auth returns', async () => {
    const first = deferred<{ docs: unknown[] }>();
    const refresh = deferred<{ docs: unknown[] }>();
    state.getDocs.mockReturnValueOnce(first.promise).mockReturnValueOnce(refresh.promise);
    const view = render(page(AdminProducts));
    await act(async () => { first.finish({ docs: [] }); });

    state.authLoading = true;
    view.rerender(page(AdminProducts));
    state.authLoading = false;
    view.rerender(page(AdminProducts));

    expect(screen.getByRole('button', { name: /새로고침|Refresh/ })).toBeDisabled();
    await act(async () => { refresh.finish({ docs: [] }); });
    expect(screen.getByRole('button', { name: /새로고침|Refresh/ })).not.toBeDisabled();
    expect(state.importStatic).not.toHaveBeenCalled();
  });

  it('keeps zone-course refresh visibly loading after auth returns', async () => {
    const first = deferred<unknown[]>();
    const refresh = deferred<unknown[]>();
    state.fetchZones.mockReturnValueOnce(first.promise).mockReturnValueOnce(refresh.promise);
    const view = render(page(AdminZoneCourses));
    await act(async () => { first.finish([]); });

    state.authLoading = true;
    view.rerender(page(AdminZoneCourses));
    state.authLoading = false;
    view.rerender(page(AdminZoneCourses));

    expect(screen.getByRole('button', { name: /새로고침|Refresh/ })).toBeDisabled();
    await act(async () => { refresh.finish([]); });
    expect(screen.getByRole('button', { name: /새로고침|Refresh/ })).not.toBeDisabled();
    expect(state.saveZone).not.toHaveBeenCalled();
    expect(state.publishZone).not.toHaveBeenCalled();
  });
});
