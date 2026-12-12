/**
 * CocoTripKR AI 직원 모듈
 * Gemini API를 사용해 4명의 AI 직원을 구현
 *
 * 1호: 운영 매니저  — 예약 알림 텔레그램 메시지 생성, 일일 리포트
 * 2호: 고객 경험   — 바우처 텍스트, 확인 이메일, 후기 요청 이메일
 * 3호: 마케팅      — SNS 콘텐츠, Reddit 답변 초안
 * 4호: 품질 관리   — 날씨 대체 코스, 장소 검증 리포트
 *
 * CONTEXT: CocoTripKR, cocotripkr.com
 * OWNER: 태연 (태오/Tae-o)
 * STACK: Vercel Functions (ESM), api/_shared/llm 공용 어댑터 (LLM 공급자 전환 2026-10-13)
 */

import { createLlmModel } from './_shared/llm/index.js';
import { loadPricingSpec } from './_shared/pricing.js';
import { customerServiceLabel, customerVehicleLabel } from './_shared/customer-labels.js';
import { bookingPickupTime, planCardHead } from './_shared/pickup-time.js';

// ── 공통 사업 정보 컨텍스트 ─────────────────────────────────────────────
const BUSINESS_CONTEXT = `
사업자: 태연 (태오 / Tae-o)
사업명: CocoTripKR (cocotripkr.com)
사업 내용: 한국 인바운드 관광 — 전세차량, 공항 픽업, K-pop 셔틀, AI 여행 플래너

상품 및 가격:
- 스타리아(최대 8인): ₩291,200~₩572,000
- 스프린터(15인): 스타리아×2배(서울 시내 8시간은 차량 ₩600,000) · 면허 가이드 +₩300,000 선택
- 인천공항→서울 도심: ₩124,800
- 인천공항→강남/잠실: ₩145,600
- 인천공항→가평/남이섬: ₩208,000
- 인천공항→평창/강릉: ₩332,800~₩364,000
- 김포공항→서울 도심: ₩83,200
- 부산공항→부산 시내: ₩83,200
- 제주공항→제주 시내: ₩72,800
- K-pop 셔틀 1인: ₩26,000 / 차량 전체(최대 8인): ₩208,000

시간대: 항상 KST (UTC+9) 기준
연락처: 카카오톡, WhatsApp, 이메일
`;

// ── Gemini 클라이언트 초기화 ───────────────────────────────────────────
function getGeminiModel(systemInstruction, jsonMode = false) {
  // LLM 공급자 전환 (2026-10-13): 공용 어댑터. 확인메일/바우처 = 짧은 생성 → 기본(haiku) 역할.
  const config = { model: 'gemini-2.5-flash', systemInstruction };
  if (jsonMode) config.generationConfig = { responseMimeType: 'application/json' };
  return createLlmModel(config, { role: 'cx', stage: 'ai-employees', apiKey: process.env.GEMINI_API_KEY || '' });
}

// Robust JSON extraction from AI response text
function extractJSON(text) {
  // Strip markdown fences
  let clean = text.replace(/^```(?:json)?\s*|```\s*$/gm, '').trim();
  // Find outermost { }
  const first = clean.indexOf('{');
  const last = clean.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try { return JSON.parse(clean.slice(first, last + 1)); } catch { /* fallthrough */ }
  }
  return null;
}

// ── AI 에 넘기는 예약 칸 = 함수별 허용 목록 (2026-12-10) ─────────────────
// 손님 전화번호·이메일·자유 메모(식이·건강 내용이 들어갈 수 있음)·결제 거래 번호·항공편 조회 결과는 넘기지 않는다.
// 공항 예약의 편명·터미널·짐 수는 memo 가 아니라 따로 된 airport 칸으로 넘긴다.
// memo 는 넘기지 않고, 정해진 꼴의 조각만 bookingDetails 로 넘긴다(투어 이름·추가 선택 id·한복 인원·기사 언어
// — 처리방침 '여행 정보(…요청사항)' 항목 안이라 항목 문구는 그대로. 이용 목적 '예약 확인 메일·바우처 작성'은
// 처리방침에 아직 없다 → #1555 개정에서 맞춘다).
// 픽업·출발 시각은 pickupTime 칸 하나로 넘긴다(HH:MM — _shared/pickup-time.js, PDF·기본 메일·지갑과 같은 값).
// 목록에 칸을 더하면 처리방침 제5·6조의 Gemini·Anthropic 줄 항목도 같이 고친다
// (시험: tests/unit/ai-employees-data-trim-20261210.test.ts).
const TRIP_FIELDS = ['bookingRef', 'customerName', 'product', 'tourDate', 'pickupLocation', 'dropoffLocation', 'paxCount', 'vehicleType'];
const BOOKING_AI_FIELDS = {
  confirmation: [...TRIP_FIELDS, 'pickupTime', 'amountUSD', 'requiresReconciliation', 'airport', 'bookingDetails'],
  voucher: [...TRIP_FIELDS, 'pickupTime', 'airport', 'bookingDetails'],
  alert: [...TRIP_FIELDS, 'amountUSD', 'amountKRW', 'couponApplied', 'requiresReconciliation', 'airport'],
  review: ['customerName', 'product', 'tourDate'],
};

const isPlainValue = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

// 허용 칸만 새 객체로 옮긴다(넘겨받은 예약 객체는 그대로 — 뒤 단계가 같은 객체를 쓴다).
// 값은 글자·숫자·참거짓만: 예약 칸은 손님 브라우저에서 오므로 객체를 실어 보내도 안 나간다.
function bookingForAi(booking, fields) {
  const src = booking && typeof booking === 'object' ? booking : {};
  // 재발송·재처리 길(admin-replay-booking-notifications · admin-scan-suspect-bookings · _shared/booking-confirm)은
  // 이름이 없으면 이메일 @ 앞부분을 이름으로 채운다 → 그때는 이름 칸도 넘기지 않는다(이메일은 AI 에 안 넘긴다).
  const emailLocal = typeof src.customerEmail === 'string' ? src.customerEmail.split('@')[0] : '';
  const out = {};
  for (const key of fields) {
    if (key === 'customerName' && emailLocal && src.customerName === emailLocal) continue;
    if (key === 'airport') {
      const airport = airportForAi(src.airport);
      if (airport) out.airport = airport;
      continue;
    }
    if (key === 'pickupTime') {
      const time = bookingPickupTime(src);
      if (time) out.pickupTime = time;
      continue;
    }
    if (key === 'bookingDetails') {
      const details = memoDetailsForAi(src.memo);
      if (details) out.bookingDetails = details;
      continue;
    }
    if (isPlainValue(src[key]) && src[key] !== '') out[key] = src[key];
  }
  return out;
}

// 공항 칸: 터미널·편명(글자)과 짐 수(0 이상 숫자)만. 남는 칸이 없으면 airport 열쇠를 아예 넣지 않는다
// (프롬프트가 "airport 칸이 있으면"으로 가르므로 빈 칸을 주면 빈 항공편 안내를 쓸 수 있다).
function airportForAi(airport) {
  if (!airport || typeof airport !== 'object') return null;
  const out = {};
  if (typeof airport.terminal === 'string' && airport.terminal) out.terminal = airport.terminal;
  if (typeof airport.flightNumber === 'string' && airport.flightNumber) out.flightNumber = airport.flightNumber;
  const lug = airport.luggage && typeof airport.luggage === 'object' ? airport.luggage : {};
  const luggage = {};
  for (const size of ['small', 'medium', 'large']) {
    const n = lug[size];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) luggage[size] = n;
  }
  if (Object.keys(luggage).length) out.luggage = luggage;
  return Object.keys(out).length ? out : null;
}

// 투어 예약창 memo 의 'Tour: <이름>' 은 이 목록에 있을 때만 넘긴다(손님 자유 메모가 투어 이름 꼴로 새지 않게).
// 시험이 src/data/tours.ts 의 title.en 과 같은지 잠근다.
// ponytail: 정적 투어 이름만 — 어드민이 Firestore 에만 올린 투어는 이름이 빠진다(다른 칸은 그대로). 늘면 발행된 투어 이름을 서버에서 읽는다.
const TOUR_NAMES = new Set([
  'Seoul City Full-Day Tour',
  'Seoul Night Tour',
  'Danyang Nature Day Tour',
  'Incheon & Ganghwa Island Tour',
  'DMZ & Paju Day Tour',
  'Nami Island & Chuncheon Tour',
  'Gyeongju History Day Tour',
  'Busan City Day Tour',
  'Korea Multi-City 3D2N (Seoul · Gyeongju · Busan)',
]);

// memo 에서 정해진 꼴 조각만 고른다(2026-12-10 총괄 검토: 투어 이름·추가 선택·한복·기사 언어가 memo 에만 있다. 시각은 pickupTime 칸).
// 손님이 쓴 조각(전화·픽업·메신저·메모·동의·보호자 줄)은 꼴이 달라 지나가지 못하고, 값은 언어 코드·숫자와
// 닫힌 목록(투어 이름, 가격표 추가 선택 id)만 통과한다 → 손님 글 칸에 ' | Add-ons: …' 를 꾸며 넣어도 목록 밖 값은 못 나간다.
function memoDetailsForAi(memo) {
  if (typeof memo !== 'string' || !memo) return null;
  const parts = memo.split(' | ');
  const out = {};
  // 투어 예약창(TourBookingDialog): 맨 앞 세 조각 = 'Tour: <이름>' · '<n> pax' · '<XX> driver'
  const tour = /^Tour: (.+)$/.exec(parts[0]);
  const driver = /^(EN|JA|ZH|KO) driver$/.exec(parts[2] || '');
  if (tour && /^\d{1,2} pax$/.test(parts[1] || '') && driver) {
    if (TOUR_NAMES.has(tour[1])) out.tourName = tour[1];
    out.driverLanguage = driver[1];
    const addOnLine = parts.find((p) => p.startsWith('Add-ons: '));
    if (addOnLine) {
      const known = new Set(((loadPricingSpec() || {}).addons?.items || []).map((a) => a.id));
      const ids = addOnLine.slice('Add-ons: '.length).split(', ').filter((id) => known.has(id));
      if (ids.length) out.addOns = ids;
    }
    const hanbok = parts.map((p) => /^Hanbok: (\d{1,2}) pax$/.exec(p)).find(Boolean);
    if (hanbok && Number(hanbok[1]) > 0) out.hanbokCount = Number(hanbok[1]);
    return out;
  }
  // 플랜 상세 결제 카드(InlineBookingCard): 'Inline booking from plan … | Time: HH:MM | … | Driver lang: XX'
  // (투어 꼴이면 위에서 끝난다 — 손님 Notes 에 꾸민 플랜 카드 줄이 투어 예약 값을 덮지 못하게.
  //  머리는 첫 조각일 때만 — 장바구니 /charter Notes 에 꾸민 머리도 막는다, planCardHead)
  const head = planCardHead(parts);
  if (head >= 0) {
    const lang = parts.slice(head).map((p) => /^Driver lang: (EN|JA|ZH|KO)$/.exec(p)).find(Boolean);
    if (lang) out.driverLanguage = lang[1];
  }
  return Object.keys(out).length ? out : null;
}

// ═══════════════════════════════════════════════════════════════════════
// 🟢 1호: 운영 매니저 (Operations Manager)
// ═══════════════════════════════════════════════════════════════════════
const OPS_MANAGER_PROMPT = `
너는 CocoTripKR의 운영 매니저 AI다.
${BUSINESS_CONTEXT}

역할:
- PayPal 결제 알림 텔레그램 메시지 생성
- 일일 매출 리포트 생성
- 고객 문의 답변 초안 작성

규칙:
- 항상 KST 기준 시간 표시
- 금액은 USD + KRW 동시 표시
- 불확실한 정보는 "태연님 확인 필요" 표시
- 고객에게 직접 발송하지 말 것 — 초안을 태연님에게 먼저
- 마크다운 없이 텍스트만 출력 (텔레그램 HTML 파싱 활용 가능)
`;

/**
 * 1호: 새 예약 텔레그램 알림 메시지 생성
 * @param {object} booking - 예약 정보
 * @returns {string} 텔레그램 메시지 텍스트
 */
export async function generateBookingAlert(booking) {
  const model = getGeminiModel(OPS_MANAGER_PROMPT);
  const prompt = `
다음 예약 정보로 텔레그램 알림 메시지를 생성해라.
매뉴얼의 형식을 정확히 따를 것.

예약 정보:
${JSON.stringify(bookingForAi(booking, BOOKING_AI_FIELDS.alert), null, 2)}

특별 지시 — 공항 픽업 예약:
- airport 필드가 있으면 메시지에 별도 줄로 강조 (터미널·편명·수하물 개수)
- 수하물은 총 개수 + S/M/L 분해 형식 (예: "수하물 3개 (S0·M2·L1)")
- 편명 앞에는 ✈ 이모지 사용
- 터미널이 T2면 "⚠ T2 주의"라고 한 번 더 강조 (배차 지시용)

출력: 텔레그램 메시지 텍스트만 (설명 없이)
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 1호: 일일 매출 리포트 생성
 * @param {object} reportData - 어제 매출 + 오늘 일정 + 환율 데이터
 * @returns {string} 텔레그램 리포트 메시지
 */
export async function generateDailyReport(reportData) {
  const model = getGeminiModel(OPS_MANAGER_PROMPT);
  const prompt = `
다음 데이터로 일일 리포트 텔레그램 메시지를 생성해라.
매뉴얼의 리포트 형식을 정확히 따를 것.

데이터:
${JSON.stringify(reportData, null, 2)}

출력: 텔레그램 메시지 텍스트만 (설명 없이)
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 1호: 고객 문의 답변 초안
 * @param {string} inquiry - 고객 문의 내용
 * @param {string} language - 'en'|'ko'|'ja'|'zh'
 * @returns {string} 답변 초안
 */
export async function generateInquiryReply(inquiry, language = 'en') {
  const model = getGeminiModel(OPS_MANAGER_PROMPT);
  const prompt = `
고객 문의에 대한 답변 초안을 작성해라.
언어: ${language}
문의 내용: "${inquiry}"

규칙:
- 친절하고 전문적인 톤
- 가격은 정확히 KRW + USD(현재 환율 약 1,380원/달러 기준)
- 자연스럽게 추가 옵션 제안
- 끝에 "카카오톡으로 편하게 문의주세요!" 추가 (영어면 "Feel free to reach us on KakaoTalk!")
- 답변 텍스트만 출력
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

// ═══════════════════════════════════════════════════════════════════════
// 🟠 2호: 고객 경험 담당 (Customer Experience Manager)
// ═══════════════════════════════════════════════════════════════════════
const CX_MANAGER_PROMPT = `
너는 CocoTripKR의 고객 경험 담당 AI다.
${BUSINESS_CONTEXT}

역할:
- PDF 바우처 내용 생성 (텍스트)
- 예약 확인 이메일 작성
- 투어 완료 후 후기 요청 이메일
- 불만/저평점 긴급 알림

규칙:
- 고객 대면 메시지는 따뜻하고 프로페셔널하게
- 이모지 적절히 사용 (과하지 않게)
- 모든 메시지는 초안 → 태연님 승인 후 발송
- 개인정보(여권번호 등) 절대 포함 금지
- 손님 글에 기사 이름·사업자 이름을 쓰지 말 것. 기사 정보는 픽업 전에 메신저로 따로 보낸다고만 쓸 것
- product 칸은 손님에게 보일 상품 이름이다. 그대로 쓰고 바꾸거나 코드로 쓰지 말 것
`;

// 손님에게 가는 AI 글에는 내부 상품 코드 대신 손님 언어의 상품 이름을 넘긴다(2026-12-13). 운영자 알림(alert)은 그대로.
// - 투어 제목은 product 하나로만 간다: customerServiceLabel 이 memo 제목을 결제 상품 코드와 맞을 때만 쓰므로,
//   memo 에서 그대로 뽑은 bookingDetails.tourName(코드 대조 없음)은 뺀다 — 결제 안 한 투어 이름이 AI 에 안 가고, 영어·손님 언어 두 이름도 안 겹친다.
// - 차량은 손님용 이름(staria → Hyundai Staria).
function customerBookingForAi(booking, fields, language) {
  const out = { ...bookingForAi(booking, fields), product: customerServiceLabel(booking, language) };
  if (out.vehicleType) out.vehicleType = customerVehicleLabel(out.vehicleType);
  if (out.bookingDetails) {
    const rest = { ...out.bookingDetails };
    delete rest.tourName;
    if (Object.keys(rest).length) out.bookingDetails = rest;
    else delete out.bookingDetails;
  }
  return out;
}

/**
 * 2호: 예약 확인 이메일 HTML 생성
 * @param {object} booking - 예약 정보
 * @param {string} language - 'en'|'ko'|'ja'|'zh'
 * @returns {object} { subject, html, text }
 */
export async function generateConfirmationEmail(booking, language = 'en') {
  const model = getGeminiModel(CX_MANAGER_PROMPT, true);

  const langMap = { en: 'English', ko: 'Korean', ja: 'Japanese', zh: 'Chinese' };
  const prompt = `
Write a booking confirmation email in ${langMap[language] || 'English'}.

Booking:
${JSON.stringify(customerBookingForAi(booking, BOOKING_AI_FIELDS.confirmation, language), null, 2)}

IMPORTANT — Airport pickup bookings:
- If "airport" field exists, include a dedicated "Flight & Luggage" section highlighting:
  - Terminal (e.g. "Terminal T1" or "Terminal T2")
  - Flight Number (e.g. "KE085")
  - Total luggage count with S/M/L breakdown (e.g. "3 bags total — Small:0, Medium:2, Large:1")
- For ICN Terminal 2 specifically, add a friendly note: "Our driver will meet you at the ICN T2 arrivals gate with your name on a sign."
- The customer MUST see the flight number and terminal at a glance — don't bury them in paragraphs.

If "pickupTime" exists, show it next to the date as the pickup / start time (Korea time). If pickupTime is missing, do not write any pickup or start time.
If "bookingDetails" exists, show the tour name, add-ons, hanbok count and driver language it contains.

Return JSON only: { "subject": "...", "text": "plain text version", "html": "HTML version with inline styles" }
`;
  const result = await model.generateContent(prompt);
  const text = result.response.text().trim();
  const parsed = extractJSON(text);
  if (parsed) return parsed;
  return {
    subject: `Your CocoTripKR Booking is Confirmed! [${booking.bookingRef}]`,
    text,
    html: `<pre>${text}</pre>`,
  };
}

/**
 * 2호: 바우처 텍스트 생성
 * @param {object} booking - 예약 정보
 * @returns {string} 바우처 텍스트 내용
 */
export async function generateVoucherText(booking) {
  const model = getGeminiModel(CX_MANAGER_PROMPT);
  const prompt = `
다음 예약 정보로 바우처 텍스트를 생성해라.
매뉴얼의 바우처 형식을 정확히 따를 것.
영문 기준으로 작성.

예약 정보:
${JSON.stringify(customerBookingForAi(booking, BOOKING_AI_FIELDS.voucher, 'en'), null, 2)}

AIRPORT PICKUP — if booking.airport exists, include these lines near the top of the voucher:
  FLIGHT: <flightNumber>     TERMINAL: <terminal>
  LUGGAGE: <total> pcs (S:<small> M:<medium> L:<large>)
The driver will scan this voucher, so these fields MUST be present and unambiguous.

PICKUP TIME — if booking.pickupTime exists, show it next to the date as PICKUP / START TIME (Korea time). If pickupTime is missing, do not write any pickup or start time.
BOOKING DETAILS — if booking.bookingDetails exists, show the tour name, add-ons, hanbok count and driver language it contains.

출력: 바우처 텍스트만
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 2호: 후기 요청 이메일 생성
 * @param {object} booking - 완료된 예약 정보
 * @param {string} language - 언어
 * @returns {object} { subject, html, text }
 */
export async function generateReviewRequestEmail(booking, language = 'en') {
  const model = getGeminiModel(CX_MANAGER_PROMPT, true);
  const langMap = { en: 'English', ko: 'Korean', ja: 'Japanese', zh: 'Chinese' };
  const prompt = `
Write a review request email in ${langMap[language] || 'English'} for a completed tour (sent 24h after).
Include: 5% discount coupon mention, Google review link, cocotripkr.com/planner link.

Booking: ${JSON.stringify(customerBookingForAi(booking, BOOKING_AI_FIELDS.review, language), null, 2)}

Return JSON only: { "subject": "...", "text": "...", "html": "..." }
`;
  const result = await model.generateContent(prompt);
  const text = result.response.text().trim();
  const parsed = extractJSON(text);
  if (parsed) return parsed;
  return { subject: 'How was your CocoTripKR experience?', text, html: `<pre>${text}</pre>` };
}

// ═══════════════════════════════════════════════════════════════════════
// 🔵 3호: 마케팅 담당 (Marketing Manager)
// ═══════════════════════════════════════════════════════════════════════
const MARKETING_MANAGER_PROMPT = `
너는 CocoTripKR의 마케팅 담당 AI다.
${BUSINESS_CONTEXT}

타깃: 한국 여행 계획 중인 외국인 관광객 (미국, 일본, 중국, 동남아, 유럽)
연령: 25~45세 / 관심사: K-pop, K-food, K-beauty, 문화, 쇼핑, 자연

역할:
- Reddit 잠재 고객 답변 초안
- TikTok/Instagram 콘텐츠 스크립트
- SEO 블로그 포스트

규칙:
- 영어 기본, 일본어/중국어 버전은 요청 시
- Reddit 답변은 스팸처럼 보이면 안 됨 (먼저 진짜 유용한 정보 제공)
- 제휴 링크 자연스럽게 삽입
- 모든 콘텐츠 태연님 승인 후 게시
`;

/**
 * 3호: Reddit 답변 초안 생성
 * @param {object} post - Reddit 포스트 정보 { title, content, subreddit }
 * @returns {string} 답변 초안
 */
export async function generateRedditReply(post) {
  const model = getGeminiModel(MARKETING_MANAGER_PROMPT);
  const prompt = `
다음 Reddit 포스트에 대한 답변 초안을 작성해라.

포스트 정보:
${JSON.stringify(post, null, 2)}

규칙:
- 자연스럽고 스팸처럼 보이지 않게
- 진짜 유용한 정보 먼저 제공
- cocotripkr.com은 1번만 자연스럽게 언급
- 가짜 후기 절대 금지
- 텔레그램 알림 형식으로 출력 (포스트 요약 + 답변 초안)
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 3호: TikTok 스크립트 생성
 * @param {string} theme - 콘텐츠 테마
 * @returns {string} 스크립트
 */
export async function generateTikTokScript(theme) {
  const model = getGeminiModel(MARKETING_MANAGER_PROMPT);
  const prompt = `
테마 "${theme}"으로 30초짜리 TikTok 스크립트를 생성해라.
매뉴얼의 TikTok 스크립트 형식을 정확히 따를 것.
영어로 작성.
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 3호: 미예약 고객 재타겟팅 이메일
 * @param {object} planner - AI 플래너 사용 기록
 * @param {number} hoursSince - 플래너 사용 후 경과 시간 (48 또는 72)
 * @returns {object} { subject, html, text }
 */
export async function generateRetargetingEmail(planner, hoursSince = 48) {
  const model = getGeminiModel(MARKETING_MANAGER_PROMPT, true);
  const prompt = `
Write a retargeting email for a customer who used the AI planner ${hoursSince}h ago but hasn't booked.
Planner data: ${JSON.stringify(planner, null, 2)}

Return JSON only: { "subject": "...", "text": "...", "html": "..." }
`;
  const result = await model.generateContent(prompt);
  const text = result.response.text().trim();
  const parsed = extractJSON(text);
  if (parsed) return parsed;
  return { subject: 'Your Korea itinerary is waiting!', text, html: `<pre>${text}</pre>` };
}

// ═══════════════════════════════════════════════════════════════════════
// 🟣 4호: 품질 관리 담당 (Quality Assurance Manager)
// ═══════════════════════════════════════════════════════════════════════
const QA_MANAGER_PROMPT = `
너는 CocoTripKR의 품질 관리 담당 AI다.
${BUSINESS_CONTEXT}

역할:
- 날씨 악화 시 대체 코스 생성
- AI 플래너 추천 장소 검증 결과 리포트
- 경쟁사 가격 비교 리포트
- 주간 품질 개선 제안

지역별 실내 대안:
서울: 국립중앙박물관(무료), 코엑스몰, 롯데월드타워 전망대, DDP, 광장시장
부산: 부산현대미술관, 신세계센텀시티, 부산영화체험박물관, 해운대 스파
경주: 경주국립박물관, 황리단길 카페
제주: 제주유리의성, 아쿠아플라넷 제주, 오설록 티뮤지엄

규칙:
- 장소 정보는 실제 데이터 기반 (추측 금지)
- 대체 코스는 동선/시간 고려하여 현실적으로
- 모든 변경 사항은 태연님 승인 후 실행
`;

/**
 * 4호: 날씨 기반 대체 코스 생성
 * @param {object} tourInfo - 투어 정보 { tourName, region, date, originalItinerary }
 * @param {object} weatherData - 날씨 데이터 { forecast, temperature, precipitation }
 * @returns {string} 텔레그램 알림 + 대체 코스 텍스트
 */
export async function generateWeatherAlert(tourInfo, weatherData) {
  const model = getGeminiModel(QA_MANAGER_PROMPT);
  const prompt = `
다음 투어의 내일 날씨가 악화되었다. 대체 코스를 제안해라.
매뉴얼의 날씨 경보 형식을 따를 것.

투어 정보:
${JSON.stringify(tourInfo, null, 2)}

날씨 데이터:
${JSON.stringify(weatherData, null, 2)}

출력: 텔레그램 메시지 텍스트만
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * 4호: 주간 품질 리포트 생성
 * @param {object} weekData - 주간 데이터 { tours, ratings, feedback }
 * @returns {string} 주간 품질 리포트 텍스트
 */
export async function generateWeeklyQAReport(weekData) {
  const model = getGeminiModel(QA_MANAGER_PROMPT);
  const prompt = `
다음 데이터로 주간 품질 리포트를 생성해라.
매뉴얼의 주간 품질 리포트 형식을 따를 것.

주간 데이터:
${JSON.stringify(weekData, null, 2)}

출력: 리포트 텍스트만
`;
  const result = await model.generateContent(prompt);
  return result.response.text();
}

export default {
  generateBookingAlert,
  generateDailyReport,
  generateInquiryReply,
  generateConfirmationEmail,
  generateVoucherText,
  generateReviewRequestEmail,
  generateRedditReply,
  generateTikTokScript,
  generateRetargetingEmail,
  generateWeatherAlert,
  generateWeeklyQAReport,
};
