/**
 * 디스코드로 나가는 운영자 알림에서 손님 정보를 뺀다 (2026-12-19).
 *
 * 막을 말 목록이 아니라 "남길 줄 목록"이다: 제목 + 아래 이름표 줄 중 **값의 꼴까지** 맞는 것만 남는다.
 * 여기 없는 줄(이름·연락처·주소·메모·사유·오류 원문)은 저절로 빠지므로, 새 알림 글이 생겨도 새지 않는다.
 * 제목(첫 줄)은 남는다 → 알림 글을 새로 쓸 때 첫 줄에 손님 이름·자유 글을 넣지 말 것.
 * 줄을 더할 때 = 이름표만이 아니라 값이 손님 글일 수 있는지도 본다(메모 안에 "인원: …" 이 들어 있을 수 있다).
 */
import { PAYMENT_ALERT_LINES } from './payment-alert-text.js';
import { loadPricingSpec, productDisplayLabel } from './pricing.js';
import { SHEET_DATE_LABEL, SHEET_DATE_LINES } from './sheet-date-lines.js';

// 예약 번호는 주소에 넣지 않는다. owner-notification-policy.js OWNER_PUSH_URL 과 같은 화면.
const ADMIN_LINE = '자세히: https://cocotripkr.com/admin/ai-center';

// ── 이름표 → 값의 꼴 ──
const REF_LABELS = new Set(['예약번호', '예약', '주문', 'order', 'orderid', 'bookingref', 'bookingid', 'paypal order']);
// 우리 예약 번호와 PayPal 주문 번호 꼴만 — 메모 속 "예약번호: 메신저ID" 는 안 걸린다.
const REF = /^(?:(?:CT|ADMIN-BYPASS|MANUAL|TEST)-[\w-]{3,60}|(?=\w*[A-Z])(?=\w*\d)[A-Z0-9]{12,20}(?:__\w{1,12})?)$/;

// 숫자·날짜·금액·건수만 있는 줄.
const STAT_LABELS = [
  '날짜', '시간', '인원', '일수', 'pax', '대상일', '답할 수 있는 마감',
  '금액', '결제 금액', '결제', '예상', '원화 환산', '환불액', '이번 환불', '누적 환불', '사용', '받은 금액', '들어온 돈', '환불할 금액', '직전',
  '대상', '발송', '발송 성공', '이미 발송됨', '스킵', '수신거부 스킵', '이미 전환', '오류', '건수', '오늘 발송',
  'WhatsApp 새 상담 글', 'WhatsApp 답이 필요한 글', '메일 답이 필요한 글', '인스타그램 답이 필요한 글', 'WhatsApp 받지 못한 글', 'WhatsApp 급해 보이는 글', 'WhatsApp 답하지 못한 글', 'WhatsApp 사용자 이름으로 온 글', 'D-0', 'D-1', 'D-2', 'D-3',
  '수동 환불 대상', '미답변 CS 티켓', '미응답 plan 신고', '가입 쿠폰 0건 회원', 'booking-processor 처리 누락',
  '오래된 미처리', '환불 요청 미처리', '미답변 차터 문의', '길 확인할 예약',
  '무료 Quick', '유료 Full', '채팅', 'Gemini 총 호출', 'AI 플래너 매출', '전환율', '이번주', '회원',
  '픽업', '전세', '셔틀', 'AI', '환율', '초과분', 'AI 순이익', '어제 매출', '이번주 누적', 'AI 플래너 유료', '신규 가입', '어제 오류', '확인/승인 대기', '승인/거절 대기',
  '어제 방문자', '신규 문의', '생성된 plan', '평균 quality score', '사용자 신고', 'CS 티켓', '에러 로그',
  '총 modify 요청', '총 요청', '폴백 발생', 'mutator 실패', 'LLM 폴백률', 'Mutator 실패율', '평균 elapsed',
  // 2026-12-22 아침 요약 한 통 — 모두 '이름표 N건' 꼴.
  '오늘 출발', '미답변 문의', '미응답 일정 신고', '가입 쿠폰 못 받은 회원', '바우처 처리 누락', '오래된 미처리 예약', 'SNS 글 초안', '이번달 AI 사용료',
  '남은 공연', '마지막 공연까지', '지난 공연',
  SHEET_DATE_LABEL, // 날짜 변경 뒤 시트에 적을 날짜(sheet-date-sync.js)
  '공연 시작', '호텔 픽업', // 공연 전용 밴 배차 글 — 날짜·시각만. 호텔·공연 이름 줄은 목록에 없어 빠진다.
];
const STAT_LABEL_SET = new Set(STAT_LABELS);
const STAT_WORDS = 'USD|KRW|KST|ms|허용오차|건|명|회|개|원|일|시간|분|오전|오후|미정|없음|매출|수수료|무료한도|환율|기준|현재|변화'
  + '|심각|높음|보통|낮음|결제 전환|리뷰요청 발송|이번달|지난주|운영원장|플랜|목록 생략';
const STAT = new RegExp(`^(?:[\\d\\s.,:$₩%()/|·~→↑↓×+=≈✅✓—–-]|${STAT_WORDS})+$`);
// "신규 문의 3건" 처럼 쌍점 없는 줄. 긴 이름표부터 맞춘다.
const STAT_SPACED = new RegExp(`^(${[...STAT_LABELS].sort((a, b) => b.length - a.length).join('|')})\\s+(.+)$`);

// 코드값(슬롯·종류·상태). 손님 메모 속 "tour: Kim" 과 헷갈리지 않게 굵은 이름표(<b>) 줄만 받는다.
const CODE_LABELS = new Set(['슬롯', 'tour', 'tourid', 'date/slot', '종류', '상태']);
const CODE = /^[\w-]+(?: \/ [\w-]+)*$/;
const VEHICLE = /^(?:hyundai )?(?:staria|sprinter|bus)(?:[ _]\d{1,2})?$/i;

// 돈 처리가 걸린 고정 문장 — 글자가 그대로 같을 때만 남긴다(변수가 섞인 줄은 넣지 말 것).
export const FIXED_LINES = new Set([
  '본문은 생략했습니다.',
  '⚠️ 시트 수동 갱신 필요',
  ...Object.values(SHEET_DATE_LINES), // 날짜 변경 뒤 시트 결과 — 바뀌지 않는 글
  // whatsapp-inbox-webhook.js buildWhatsAppMissedAlert
  '상담 중이 아닐 때 왔거나 시작 글과 동시에 온 글입니다.',
  '전화번호가 없어 받을 수 없는 글입니다.',
  '저장하지 않아서 내용을 볼 수 없고 답장할 수 없습니다.',
  // whatsapp-start-guide.js GUIDE_ALERT
  '손님께 119·112 안내와 시작 단추를 보냈습니다. 손님이 단추를 누르면 글이 관리 화면에 보이고 다시 알려 드립니다.',
  '같은 손님이 10분 안에 급한 글을 여러 번 보냈습니다. 119·112 안내와 시작 단추는 이미 보냈습니다.',
  '손님께 119·112 안내를 보냈습니다. 손님이 상담을 끝내서 글과 번호는 저장하지 않았고 볼 수 없습니다.',
  '오늘 픽업이 있으면 기사님께 먼저 확인해 주세요.',
  '손님께 시작 안내를 보내지 못했습니다. 글과 번호는 저장하지 않아서 볼 수 없습니다.',
  '클로드에게 "왓츠앱 시작 안내가 안 나가요"라고 알려 주세요.',
  // auto-reply-center.js AUTO_ALERT_REASONS (글자 그대로. whatsapp-auto-reply.test.ts 가 잠금)
  '손님이 사람과 이야기하고 싶어 합니다. 이 상담에는 봇이 더 답하지 않습니다.',
  '손님이 아프거나 다쳤을 수 있습니다. 먼저 봐 주세요.',
  '오늘 일이나 지금 일을 묻는 글입니다. 먼저 봐 주세요.',
  '취소·변경·환불 문의입니다. 봇은 규칙만 안내했습니다.',
  '가격이나 예약 문의입니다. 봇은 가격표의 값이나 예약 화면을 안내했습니다.',
  '봇의 안내에 답이 없는 질문입니다.',
  '담당자 확인이 필요한 답입니다. 봇은 확인하겠다고 답했습니다.',
  'AI에 맡기지 않은 글입니다. 직접 읽고 답장해 주세요.',
  '글이 아닌 메시지(사진·음성 등)입니다. 봇은 글로 적어 달라고 답했습니다.',
  '봇이 답하지 않은 글입니다. 직접 답장해 주세요.',
  '봇의 답장이 나갔는지 확인하지 못했습니다. 대화를 보고 직접 답장해 주세요.',
  '봇이 답하다가 멈춘 글입니다. 직접 답장해 주세요.',
]);

// 상품 이름은 관리자가 손으로 쓴 것일 수 있다("○○님 투어") → 아는 상품만. 목록에 없으면 줄이 빠진다.
const PRODUCT_CODE = /^(?:ai_planner|charter|tour|planner|cart|코코트립 서비스)(?:[_-][a-z0-9_-]+)?$/;
const PRODUCT_KEYS = [
  'ai_planner_full', 'charter_custom_estimate', 'charter_multiday', 'charter_transfer', 'tour_hourly', 'tour_seoul_night', 'cart',
  'kpop_shuttle_oneway', 'kpop_shuttle_roundtrip', 'concert_van_return', 'concert_van_roundtrip', 'charter_seoul_city', 'charter_seoul_suburb', 'charter_dmz',
  'charter_gangwon', 'charter_ski', 'charter_gyeongju', 'charter_busan', 'charter_nami_chuncheon', 'charter_seoraksan', 'charter_gyeongju_busan', 'charter_suwon', 'charter_winter_snow', 'charter_majang', 'charter_danyang', 'charter_chuncheon', 'charter_sokcho',
  'charter_gangneung', 'charter_yongpyong', 'charter_high1', 'charter_vivaldi', 'charter_gyeongju_seoul', 'charter_jeonju', 'combo_airport_seoul', 'combo_airport_nami',
  'combo_airport_dmz', 'combo_airport_gangwon', 'combo_airport_busan', 'airport_', 'combo_', 'charter_', 'kpop_',
];
function safeProduct(value) {
  const label = productDisplayLabel(value);
  if (label !== value) return label; // 아는 상품 코드
  return PRODUCT_CODE.test(value) || PRODUCT_KEYS.some((k) => productDisplayLabel(k) === value) ? value : '';
}

// 공연장 이름은 가격표(concert_van.venues)에 있는 것만 — 손님이 쓴 글은 같은 이름표여도 빠진다.
function safeVenue(value) {
  const table = (loadPricingSpec() || {}).concert_van;
  return table && Object.values(table.venues).some((v) => v.name_ko === value) ? value : '';
}

// ── 이메일·전화 꼴 가리기 ──
const EMAIL = /[^\s<>()@]+@[^\s<>()@]+/g;
const PHONE = /(?<![\w-])\+?\d[\d\s().-]{7,}\d(?!\w)/g;
function maskContact(s) {
  return s.replace(EMAIL, '[가림]').replace(PHONE, (m) => (
    m.replace(/\D/g, '').length < 9 || /^20\d\d[-.]\d\d?[-.]\d/.test(m) ? m : '[가림]'
  ));
}
function isStat(value) {
  if (!/\d|미정/.test(value) || !STAT.test(value)) return false;
  // 날짜·시각을 뺀 나머지에 전화번호만 한 숫자가 남으면 버린다.
  const rest = value.replace(/20\d\d[-./]\s?\d{1,2}[-./]\s?\d{1,2}/g, '|').replace(/\d{1,2}:\d{2}(?::\d{2})?/g, '|');
  if (maskContact(rest) !== rest) return false;
  // "010 / 1234 / 5678" 처럼 쪼개 쓴 번호: 금액·단위가 붙은 수를 빼고도 숫자가 7개 이상이면 버린다.
  const loose = rest.replace(/[$₩]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[$₩][1-9]\d{0,8}(?![\d])|(?<![\d.])(?:0|[1-9]\d*)\.\d{1,3}(?![\d.])|\d+\s?(?:USD|KRW|ms|건|명|회|개|원|일|시간|분|%)/g, '|');
  return loose.replace(/\D/g, '').length < 7;
}

function plain(html) {
  return html.replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ') // 빈칸이 수천 개인 메모가 아래 줄 검사를 느리게 하지 않게
    .trim();
}

/** 굵은 제목이면 굵은 곳까지만, 아니면 ':' · '→' · 'err=' 앞까지만(뒤는 오류 원문·글 번호일 수 있다). */
function safeTitle({ raw, text }) {
  const end = raw.lastIndexOf('</b>');
  const head = end >= 0 ? plain(raw.slice(0, end)) : text.split(/[:→]|\s\S+=/)[0];
  return maskContact(head).replace(/\*/g, '').trim().slice(0, 150);
}

// 손님이 쓴 글이 시작되는 줄: 배차 메모 · 예약 변경 내용 · 신고 상세 · 취소 사유 · 오류 알림의 origin 뒤(요청에서 온 값). 모두 그 글의 마지막 칸이라 여기서부터 끝까지 버린다 —
// 줄을 바꿔 "자동환불: 성공" 이나 "인원: …" 을 적으면 우리가 쓴 줄처럼 보이기 때문이다.
// 손님이 적은 취소 사유는 '고객 사유:' 라고 쓴다(cancelBooking.js) — 글자 모양으로는 서버 사유와 구별할 수 없다.
// '사유: COUPON_…' 처럼 서버 코드로 시작하는 사유는 아니다(뒤에 환불 안내가 온다). 관리자 글은 이름표가 굵다(<b>사유:</b>).
const CUSTOMER_TEXT = /^(?:📝 메모$|변경:|상세:|고객 사유:|origin: (?:test|customer)$|사유:(?! [A-Z][A-Z0-9_]{3,}(?:\s|$)))/;

/**
 * @param {string} html 텔레그램용 알림 글(HTML 또는 평문)
 * @returns {string} 디스코드로 보내도 되는 글
 */
export function discordSafeText(html) {
  const lines = String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/[^\S\n]+(<b>[^<\n]{1,24}:<\/b>)/g, '\n$1') // 한 줄에 이름표가 둘이면 나눈다
    .split('\n')
    .map((raw) => ({ raw, text: plain(raw) }))
    .filter((l) => l.text);
  const title = safeTitle(lines[0] || { raw: '', text: '' }) || '운영자 알림';
  const out = [`**${title}**`];

  // 같은 이름표는 처음 것만 — 손님 메모가 같은 이름표를 흉내 내도 뒤에 오므로 빠진다(값이 틀려도 자리는 쓴다).
  const seen = new Set();
  const add = (label, value) => {
    if (seen.has(label)) return;
    seen.add(label);
    if (value) out.push(`${label}: ${value}`);
  };

  const customerAt = lines.findIndex((l) => CUSTOMER_TEXT.test(l.raw.trim()));
  lines.slice(1, customerAt > 0 ? customerAt : undefined).forEach((line, i) => {
    const { raw, text } = line;
    // 뒤의 것 = 결제·환불 급한 알림의 바뀌지 않는 줄(손님 쪽·지금 하실 일)
    if (FIXED_LINES.has(text) || PAYMENT_ALERT_LINES.has(text)) { out.push(text); return; }

    // 예약 번호만 있는 줄(<code>) 과 목록 줄(" - <code>번호</code> 이름 …") → 번호만.
    const tag = raw.match(/^\s*([-•·]?)\s*<code>([^<]+)<\/code>/);
    if (tag) {
      const ref = REF.test(tag[2]) ? tag[2] : '';
      if (!tag[1]) add('예약번호', ref);
      else if (ref) out.push(`- ${ref}`);
      return;
    }
    if (i === 0) {
      // 꼬리표 없는 글(예약 변경 등)은 제목 바로 다음 줄이 예약 번호다.
      const bare = text.split(/\s/)[0];
      if (REF.test(bare)) { add('예약번호', bare); return; }
      // "[운영자 알림 · 환불]" 다음 줄 = 본문 제목(그림 글자로 시작).
      if (title.startsWith('[운영자 알림') && /^\p{Extended_Pictographic}/u.test(text)) {
        out.push(`**${safeTitle(line)}**`);
        return;
      }
    }

    const body = text.replace(/^[^\p{L}\p{N}]+/u, ''); // 그림 글자·글머리표
    const colon = body.match(/^(.{1,30}?)\s*(?:\([^)]*\))?\s*[:：]\s*(\S.*)$/);
    if (colon) {
      const label = colon[1];
      const key = label.toLowerCase();
      const value = colon[2].trim();
      if (REF_LABELS.has(key)) {
        const ref = value.split(/\s/)[0];
        add('예약번호', REF.test(ref) ? ref : '');
        return;
      }
      if (STAT_LABEL_SET.has(label)) {
        add(label, [value, value.split(' (')[0]].find(isStat));
        return;
      }
      if (label === '상품') {
        const [name, ...rest] = value.split(' · ');
        const product = safeProduct(name);
        add(label, product && [product, ...rest.filter(isStat)].join(' · '));
        return;
      }
      if (label === '차종') { add(label, VEHICLE.test(value) ? value : ''); return; }
      if (label === '공연장') { add(label, safeVenue(value)); return; }
      if (CODE_LABELS.has(key) && raw.includes('<b>')) { add(label, CODE.test(value) ? value : ''); return; }
      if (label === '함수') { add(label, /^[\w-]+$/.test(value) ? value : ''); return; }
    }
    const spaced = body.match(STAT_SPACED);
    if (spaced) { add(spaced[1], [spaced[2], spaced[2].split(' (')[0]].find(isStat)); return; }

    // MOOD 글은 이름표 없이 "업체 이름 · 날짜 시각" 이다 → 날짜와 금액 꼴만 집는다.
    if (title.includes('MOOD') && !/수정 요청|철회/.test(title)) {
      const day = text.match(/(?<!\d)20\d\d-\d\d-\d\d(?: \d\d:\d\d)?/);
      if (day) add('날짜', day[0]);
      const won = !text.startsWith('잔액') && text.match(/(?<![\d,])\d{1,3}(?:,\d{3})*원(?: → \d{1,3}(?:,\d{3})*원)?/);
      if (won) add('금액', won[0]);
    }
  });

  out.push(ADMIN_LINE);
  return out.join('\n');
}
