/**
 * 관리 화면 오류 문구: 서버가 준 영어 원문 대신 무엇을 하면 되는지 말한다.
 * 이미 한국어인 문구와 모르는 문구는 그대로 둔다 (원인을 숨기지 않는다).
 */
const CONNECTION = '서버와 연결하지 못했습니다. 인터넷을 확인하고 다시 불러와 주세요.';
const DATABASE = '자료 저장소가 응답하지 않습니다. 잠시 뒤 다시 불러와 주세요.';
const PERMISSION = '이 자료를 볼 권한을 확인하지 못했습니다. 로그아웃한 뒤 다시 로그인해 주세요.';

export function adminErrorText(raw: unknown, fallback = '불러오지 못했습니다. 다시 시도해 주세요.'): string {
  const text = (raw instanceof Error ? raw.message : String(raw || '')).trim();
  if (!text || text === 'unknown') return fallback;
  if (/[가-힣]/.test(text)) return text;
  if (/failed to fetch|networkerror|load failed/i.test(text)) return CONNECTION;
  if (/firestore unavailable|db_unavailable|unavailable/i.test(text)) return DATABASE;
  if (/insufficient permissions|permission[-_ ]denied|unauthori[sz]ed|auth_failed/i.test(text)) return PERMISSION;
  return `${fallback} (${text})`;
}
