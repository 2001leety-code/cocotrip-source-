// 식당 등급 문구 — 서버(dietary-trust)와 화면(diet-dishes)이 같이 쓴다. 화면이 도시 표까지 싣지 않게 따로 둔다(2026-12-23).
/**
 * 등급별 **정직한** 손님 문구 (ko/en/ja/zh).
 *
 * 🔴 muslim_friendly / vegan_options 를 인증(certified)처럼 적으면 안 된다 — 이 둘은
 * Google Places 기반 "친화" 등급이고 인증서 확인이 0이다. 문구가 등급을 감추면
 * 데이터 등급 분리 자체가 무의미해진다.
 */
const DIETARY_EVIDENCE_NOTES = {
  halal_certified: {
    ko: '할랄 인증 근거를 운영자가 직접 확인한 곳입니다. 방문 전 영업시간을 확인하세요.',
    en: 'Halal certification verified by our team. Please confirm opening hours before visiting.',
    ja: 'ハラール認証の根拠を当社が確認済みです。訪問前に営業時間をご確認ください。',
    zh: '清真认证依据已由我们核实。前往前请确认营业时间。',
  },
  muslim_friendly: {
    ko: '무슬림 친화 등록 정보 — 할랄 인증은 확인되지 않았습니다. 방문 전 매장에 할랄 여부와 영업시간을 확인하세요.',
    en: 'Muslim-friendly listing — halal certification NOT verified. Please confirm halal status and opening hours with the restaurant.',
    ja: 'ムスリムフレンドリーの登録情報 — ハラール認証は未確認です。訪問前に店舗へハラール対応と営業時間をご確認ください。',
    zh: '穆斯林友好登记信息 — 清真认证未经核实。前往前请向餐厅确认清真状况与营业时间。',
  },
  vegan_restaurant: {
    ko: '비건 전문점으로 운영자가 직접 확인한 곳입니다. 방문 전 영업시간을 확인하세요.',
    en: 'Verified vegan restaurant, checked by our team. Please confirm opening hours before visiting.',
    ja: '当社が確認したヴィーガン専門店です。訪問前に営業時間をご確認ください。',
    zh: '经我们核实的纯素餐厅。前往前请确认营业时间。',
  },
  vegan_options: {
    ko: '비건 메뉴가 있다고 등록된 곳 — 비건 전문점으로 확인된 것은 아닙니다. 방문 전 매장에 재료와 영업시간을 확인하세요.',
    en: 'Listed as having vegan options — NOT verified as a fully vegan restaurant. Please confirm ingredients and opening hours with the restaurant.',
    ja: 'ヴィーガン対応ありと登録された店 — ヴィーガン専門店として確認されたものではありません。訪問前に材料と営業時間をご確認ください。',
    zh: '登记为提供纯素选项 — 并非已核实的纯素专门餐厅。前往前请向餐厅确认食材与营业时间。',
  },
};

/**
 * @param {string} status verification_status
 * @param {string} [lang] ko|en|ja|zh (기타 값은 en)
 * @returns {string} 등급을 숨기지 않는 문구. 미지의 등급이면 '' (문구를 지어내지 않는다).
 */
export function describeDietaryEvidence(status, lang = 'en') {
  const notes = DIETARY_EVIDENCE_NOTES[String(status || '')];
  if (!notes) return '';
  const l = ['ko', 'en', 'ja', 'zh'].includes(String(lang)) ? String(lang) : 'en';
  return notes[l];
}

/**
 * 글 안에 들어 있는 등급 문구의 등급들(적힌 순서). 어느 언어로 저장됐든 찾는다 — 모델이 쓴 글과 서버가 붙인 문구를 가를 때 쓴다.
 * @param {unknown} text
 * @returns {string[]}
 */
export function evidenceStatusesInText(text) {
  const body = String(text || '');
  return Object.keys(DIETARY_EVIDENCE_NOTES)
    .map((status) => ({ status, at: Math.max(...Object.values(DIETARY_EVIDENCE_NOTES[status]).map((note) => body.indexOf(note))) }))
    .filter((found) => found.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((found) => found.status);
}
