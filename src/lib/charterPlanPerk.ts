import { authFetch } from '@/lib/authFetch';

/**
 * 마이페이지가 열릴 때: 내 차터 예약에 딸린 AI 플래너 무료 이용권을 서버가 찾아 쿠폰함에 넣는다.
 * 쿠폰함은 실시간으로 바뀌므로 응답을 쓰지 않는다. 실패는 조용히 넘기고 다음에 열 때 다시 찾는다.
 */
export async function syncCharterPlanPerks(): Promise<void> {
  try {
    await authFetch('/api/charter-plan-perk', { method: 'POST' });
  } catch { /* 다음에 마이페이지를 열 때 다시 부른다 */ }
}
