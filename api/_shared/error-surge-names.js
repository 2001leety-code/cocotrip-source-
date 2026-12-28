/**
 * 하루에 같은 오류가 여러 번 나면 감시 작업(_crons/ops-watchdog.js)이 '에러 폭증 — <기록 이름>' 카드를 남긴다.
 * 그 이름은 코드용이라 운영자가 읽을 수 없다. 화면에서만 쉬운 말로 바꾸고, 남긴 기록은 그대로 둔다.
 */
const NAMES = [
  ['push-vapid-auth-failed', '폰 알림을 못 보냄', '알림을 켜 둔 폰에 알림을 못 보냈어요. 다섯 번 안 되면 그 폰은 목록에서 저절로 빠져요.'],
  ['pdf-capture-cutoff:recovered', '손님 플랜 PDF 가 잘림', '손님이 받는 플랜 PDF가 잘려서 사이트가 바로 다시 만들었어요. 손님은 제대로 된 PDF를 받았어요.'],
  ['pdf-capture-cutoff:critical', '손님 플랜 PDF 가 잘림', '손님이 받는 플랜 PDF가 잘렸고 다시 만들지도 못했어요. 손님이 PDF를 못 받았을 수 있어요.'],
  ['pdf-capture-cutoff', '손님 플랜 PDF 가 잘림', '손님이 받는 플랜 PDF가 잘렸어요.'],
  ['plan-quality-local-tag-low', '플랜에 현지 추천 표시가 적음', '플랜에 현지 사람이 가는 곳 표시가 적었어요. 플랜은 그대로 만들어졌어요.'],
  ['llm-switch-claude-unavailable', '쓰려던 AI 가 안 돼 다른 AI 로 씀', '쓰려던 AI가 안 돼서 다른 AI가 대신했어요. 일이 멈추지는 않았어요.'],
];

const find = (text) => NAMES.find(([key]) => String(text || '').includes(key));

export function surgeName(title) {
  const known = find(title);
  return known ? known[1] : '이름을 모르는 오류';
}

/** 무슨 일이었는지 한두 문장. 모르는 오류는 모른다고 한다. */
export function surgeSay(key) {
  const known = find(key);
  return known ? known[2] : '무슨 오류인지 이 화면에서는 알 수 없어요. 클로드에게 말해 주세요.';
}

/** 같은 오류로 셀 이름의 앞부분. PDF 처럼 이름 뒤에 플랜 번호가 붙는 것은 그 앞까지만 본다. */
export function surgeFamily(key) {
  const known = find(key);
  return known ? known[0] : String(key || '');
}
