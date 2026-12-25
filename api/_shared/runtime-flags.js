/**
 * 런타임 어드민 토글 (어드민 조종석, 2026-06-06) — Firestore admin_config/runtime_flags 읽기/쓰기.
 * 어드민이 Claude/재배포 없이 백엔드 플래그 on/off. 표준 런타임 플래그 패턴 (config doc + 캐시 + fail-safe).
 *
 * 안전 설계:
 *   - fail-safe: 읽기 실패/문서 미존재 → 화이트리스트 default (spec/env 기본값 유지). 장애 시 기존 동작.
 *   - ⚠️ RUNTIME_FLAG_KEYS 화이트리스트만 토글 가능 — 임의 키 쓰기 금지 (원격 제어 surface 보안).
 *   - 백엔드 read 플래그만 (프론트 VITE_ 빌드고정 플래그는 런타임 토글 불가 — 별도 정책).
 */

// 런타임 토글 가능한 백엔드 플래그 (label/desc/default). 신규 플래그는 여기 등록 + 백엔드 read 연결.
export const RUNTIME_FLAG_KEYS = {
  community_report_autohide_enabled: {
    label: '신고된 글 먼저 숨기기',
    desc: '켜면 커뮤니티에서 신고된 글과 댓글을 바로 숨깁니다. 지우지 않으며 관리 › 커뮤니티에서 되돌릴 수 있습니다. 한 번 두기로 하신 글은 다시 신고돼도 그대로 두고, 저절로 숨기는 것은 하루 10건까지입니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  reply_korean_enabled: {
    label: '답장을 한국어로 먼저 보기',
    desc: '켜면 메일·왓츠앱·채팅·문의 답장 화면에서 손님께 나갈 글의 한국어 전체 뜻이 먼저 크게 보이고, 외국어 글은 접혀 있습니다. 한국어로 고치면 AI가 외국어로 바꾼 뒤 그 글을 다시 한국어로 옮겨 보여 줍니다. 저장하거나 보내지는 않습니다. AI 호출이 글마다 한두 번 늘고 하루 상한이 따로 있습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  control_glance_enabled: {
    label: '새 첫 화면 (정할 것부터)',
    desc: '켜면 관리 앱을 열 때 "정할 것부터" 화면이 먼저 나옵니다. 지금 화면은 없어지지 않고 "자세히 보기"로 들어갑니다. 끄면 다음에 열 때부터 지금 화면으로 돌아갑니다.',
    default: false,
  },
  cron_heartbeat_enabled: {
    label: '자동 작업 기록',
    desc: '켜면 정해진 시각에 도는 작업이 끝날 때마다 "언제 돌았고 잘 끝났는지"를 작업마다 한 줄씩 적습니다(손님 정보는 적지 않음). 관리 첫 화면이 이 기록을 보고 "사이트가 알아서 하고 있어요"라고 말합니다. 꺼져 있으면 아무것도 적지 않고, 작업은 지금과 똑같이 돕니다.',
    default: false,
  },
  dispatch_app_enabled: {
    label: '배차 바로가기 (기사님 구글 로그인과 알림)',
    desc: '켜면 초대한 구글 계정의 기사님이 /driver 에 로그인해 배차 알림을 받고, 번호를 적지 않고 수락합니다. 끄면 화면과 알림이 멈추고, 카카오톡 링크는 켜고 끄는 것과 상관없이 그대로입니다. 켜기 전에 처리방침에 기사님 계정과 알림 항목을 넣어야 합니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  partner_dispatch_enabled: {
    label: '사장님 배차 올리기 (초대한 다른 회사)',
    desc: '켜면 초대할 때 회사 이름을 적은 사장님이 /driver 에서 자기 배차를 올립니다. "배차 바로가기"도 함께 켜져 있어야 합니다. 차와 기사님이 같은 회사인 일만 올릴 수 있습니다. 켜기 전에 국토교통부 답변, 이용 약속, 처리방침을 확인해야 합니다. 끄면 올린 배차의 링크도 모두 닫힙니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  email_ai_draft_enabled: {
    label: '메일 AI 초안',
    desc: '켜면 관리 화면 회사 메일 답장 칸에 "AI 초안" 단추가 동작합니다(제목 + 새 글 앞 1,000자를 AI 에 보냄, 저장·발송 없음, 보내기는 사람 확인 그대로). privacyVersions.ts 의 시행일 당일 한국 시간 0시부터 운영자가 켭니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  food_map_enabled: {
    label: '맛집·카페 지도',
    desc: '켜면 /food-map 화면이 열리고 누구나 맛보기 집을 봅니다. 확인한 집이 40곳을 넘으면 AI 플래너 구매 화면에 "지도 포함" 안내가 붙습니다(가격·결제는 그대로). 확인한 지 45일이 넘은 집은 저절로 숨습니다. 읽기 실패 시 꺼짐.',
    default: false,
  },
  inquiry_auto_ack_enabled: {
    label: '문의 자동 접수확인',
    desc: '켜면 로그인에서 이메일 소유가 확인되고 서버 검증·시간창·일일상한을 모두 통과한 새 문의에만 접수 확인 메일을 보냅니다. 최종 견적 답변은 계속 사람 승인입니다.',
    default: false,
  },
  llm_kill_switch: {
    label: 'LLM 호출 전면 중단 (킬스위치)',
    desc: '켜면 플래너·챗·번역 등 모든 AI(LLM) 호출을 즉시 503 으로 막습니다(공급자 불문). 비용 폭주·사고 시 재배포 없이 사용. 끄면 바로 복구.',
    default: false,
  },
  llm_use_claude: {
    label: 'AI 엔진: Claude 사용 (끄면 Gemini)',
    desc: '켜면 플래너·챗·번역 등 모든 AI 호출을 Claude 로 보냅니다. 끄면 Gemini(기본). Claude 키가 없거나 모델 생성에 실패하면 그 호출은 Gemini 로 처리하고 운영자에게 알립니다. 재배포 없이 새 요청부터 적용(서버 캐시 때문에 통상 30초 이내; 이미 시작된 호출은 그대로 끝납니다).',
    default: false,
  },
  transfer_margin_guard_enabled: {
    label: 'transfer 최소마진 가드',
    desc: '켜면 transfer 결제가 추정원가×배수 미달 시 차단(협의). ⚠️ 원가모델=추정치 — 실 기사일당/연료 교체 후 권장.',
    default: false,
  },
};

const COLLECTION = 'admin_config';
const DOC_ID = 'runtime_flags';
const TTL_MS = 30_000;
let _cache = null;
let _cacheAt = 0;

function defaultsObject() {
  const d = {};
  for (const [k, v] of Object.entries(RUNTIME_FLAG_KEYS)) d[k] = v.default;
  return d;
}

/**
 * 런타임 플래그 읽기 (30s 캐시, fail-safe). 화이트리스트 키만, boolean 만 신뢰.
 * @param {object} adminDb - initAdminDb 결과
 * @returns {Promise<object>} { [flagKey]: boolean }
 */
export async function getRuntimeFlags(adminDb) {
  const now = Date.now();
  if (_cache && now - _cacheAt < TTL_MS) return _cache;
  const defaults = defaultsObject();
  if (!adminDb) return _cache || defaults;
  try {
    const snap = await adminDb.collection(COLLECTION).doc(DOC_ID).get();
    const data = (snap && snap.exists) ? (snap.data() || {}) : {};
    const merged = { ...defaults };
    for (const k of Object.keys(RUNTIME_FLAG_KEYS)) {
      if (typeof data[k] === 'boolean') merged[k] = data[k];
    }
    _cache = merged;
    _cacheAt = now;
    return merged;
  } catch (err) {
    console.warn('[runtime-flags] read 실패 → 기본값(안전) 사용:', err.message);
    return _cache || defaults;
  }
}

/**
 * 외부 자동발송용 무캐시·fail-closed 읽기.
 * 문서 없음, 비 boolean, Firestore 오류는 모두 false이며 과거 캐시를 재사용하지 않는다.
 */
export async function getFailClosedRuntimeFlag(adminDb, key) {
  if (!adminDb || !RUNTIME_FLAG_KEYS[key] || RUNTIME_FLAG_KEYS[key].default !== false) return false;
  try {
    const snap = await adminDb.collection(COLLECTION).doc(DOC_ID).get();
    if (!snap || !snap.exists) return false;
    const data = snap.data() || {};
    return data[key] === true;
  } catch (err) {
    console.warn('[runtime-flags] 외부 자동화 플래그 read 실패 → OFF:', err.message);
    return false;
  }
}

/**
 * 런타임 플래그 쓰기 (화이트리스트 + boolean 검증). 캐시 즉시 무효화.
 * @returns {Promise<boolean>} 성공 여부
 */
export async function setRuntimeFlag(adminDb, key, value, byEmail) {
  if (!adminDb || !RUNTIME_FLAG_KEYS[key] || typeof value !== 'boolean') return false;
  const { FieldValue } = await import('firebase-admin/firestore');
  await adminDb.collection(COLLECTION).doc(DOC_ID).set({
    [key]: value,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: byEmail || 'admin',
  }, { merge: true });
  _cache = null; // 즉시 반영 (다음 read 가 fresh)
  _cacheAt = 0;
  return true;
}

/** 테스트용 캐시 리셋 */
export function __resetRuntimeFlagsCache() { _cache = null; _cacheAt = 0; }
