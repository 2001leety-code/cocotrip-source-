/**
 * 하루에 같은 오류가 여러 번 나면 감시 작업(_crons/ops-watchdog.js)이 '에러 폭증 — <기록 이름>' 카드를 남긴다.
 * 그 이름은 코드용이라 운영자가 읽을 수 없다. 화면에서만 쉬운 말로 바꾸고, 남긴 기록은 그대로 둔다.
 */
const NAMES = [
  ['push-vapid-auth-failed', '폰 알림을 못 보냄'],
  ['pdf-capture-cutoff', '손님 플랜 PDF 가 잘림'],
  ['plan-quality-local-tag-low', '플랜에 현지 추천 표시가 적음'],
  ['llm-switch-claude-unavailable', '쓰려던 AI 가 안 돼 다른 AI 로 씀'],
];

export function surgeName(title) {
  const known = NAMES.find(([key]) => String(title || '').includes(key));
  return known ? known[1] : '이름을 모르는 오류';
}
