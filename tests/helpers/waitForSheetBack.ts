import { vi } from 'vitest';

// afterAll에서 자동 cleanup까지 끝난 뒤 호출한다.
export async function waitForSheetBack() {
  vi.useRealTimers();
  // 닫을 때 settle 한 번, jsdom이 뒤로 가기를 처리하는 두 단계, popstate 뒤 settle 한 번.
  // popstate가 leaving을 풀면 1초 뒤 확인은 아무 일도 하지 않는다.
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise<void>((done) => { setTimeout(done, 0); });
  }
}
