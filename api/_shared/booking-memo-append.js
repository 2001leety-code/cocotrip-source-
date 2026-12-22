/**
 * 내 예약의 "변경 사유"를 예약 메모 뒤에 덧붙인다 (순수 함수, 2026-12-23).
 *
 * 메모 한 칸에 손님 전화번호·픽업·추가 선택·기사 언어가 들어 있는데, 변경 사유가 이 칸을 통째로 덮어
 * 그 뒤 기사 배차 글과 관리자 화면에서 연락처와 픽업이 사라졌다. 원래 메모는 두고 새 조각만 붙인다.
 *
 * - 손님 글이 ' | ' 나 줄바꿈으로 새 조각을 꾸미지 못하게 한다(메모를 읽는 곳은 조각 머리로 값을 가린다).
 * - 투어 메모의 맨 끝 조각 'Slot: …' 은 끝에 남긴다(pickup-time.js memoPickupTime 은 맨 끝만 읽는다).
 * - 원래 메모가 비어 있으면 손님 글만 남긴다(전과 같음).
 */
const CHANGE_MAX = 1000;

export function appendMemoChange(memo, change) {
  const text = Array.from(String(change).replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim()).slice(0, CHANGE_MAX).join('');
  const old = typeof memo === 'string' ? memo : '';
  if (!old) return text;
  if (!text) return old;
  const piece = `Change request: ${text}`;
  const parts = old.split(' | ');
  if (parts.length > 1 && parts[parts.length - 1].startsWith('Slot: ')) {
    return [...parts.slice(0, -1), piece, parts[parts.length - 1]].join(' | ');
  }
  return `${old} | ${piece}`;
}
