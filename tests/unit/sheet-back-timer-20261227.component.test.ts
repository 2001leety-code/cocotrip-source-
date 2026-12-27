// @vitest-environment jsdom
// 되돌아가기가 취소됐을 때를 위한 1초 뒤 확인이, 그다음 되돌아가기에 끼어들지 않는다 (2026-12-27).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('뒤로 단추: 앞의 1초 확인이 남아 있을 때', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); window.history.replaceState(null, ''); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('방금 연 창을 닫지 않는다', async () => {
    const { holdBack } = await import('@/lib/sheetBack');
    // 진짜 브라우저처럼 되돌아가기는 조금 뒤에 끝나고, 그때 알린다.
    vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.setTimeout(() => { window.history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')); }, 5);
    });
    const openAndClose = () => { const release = holdBack(() => undefined); vi.advanceTimersByTime(1); release(); vi.advanceTimersByTime(1); };
    openAndClose(); // 첫 창: 되돌아가기 시작, 1초 뒤 확인이 걸린다
    vi.advanceTimersByTime(995);
    openAndClose(); // 둘째 창: 되돌아가는 사이에 첫 창의 1초가 찬다
    const close = vi.fn();
    holdBack(close); // 셋째 창을 바로 연다
    vi.advanceTimersByTime(50);
    expect(close).not.toHaveBeenCalled();
  });
});
