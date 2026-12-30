/**
 * 회사 메일 나누기 — 폰을 울릴 메일, 하루 한 번 모아 말할 메일, 앱 목록에만 둘 메일 (2026-12-28, 운영자: "이렇게 올 거면 매일 들어가서 내가 보는 게 더 낫지").
 *
 * 메일을 받아 적을 때(company-gmail-inbox.js) 한 번만 나누고, 결과를 그 줄의 mailSort 에 둔다. 알림 쪽은 mailSort 만 읽는다(보낸 사람·제목·글을 다시 읽지 않는다).
 *   ring  now = 지금 울린다 · later = 하루 한 번 모아서(mailDigestView) · list = 앱 목록에만
 *   title/body = 알림에 뜰 우리 문장, line = 모아서 말할 때와 목록에 보일 한 줄
 *
 * 순서 (2026-12-28 PC 검사 뒤 바꿈): 사람이 쓴 메일인지 먼저 본다. 회사 안내·광고 규칙은 기계가 보낸 것이 확실한 메일(fromMachine)에만 쓴다.
 *   사람이 쓴 메일은 거의 다 울린다. 낱말 하나로 조용히 하지 않는다.
 *
 * 규칙
 *   - 손님을 놓치지 않는 쪽이 먼저다. 확실히 아닌 것만 조용히 하고, 모르면 now 다. 나누다 실패해도 null → 예전처럼 울린다.
 *   - 손님 메일(group: guest)은 여기서 글을 만들지 않는다. owner-alert-view.js 가 우리 이름표로만 만든다.
 *   - 보낸 곳 이름은 SERVICES 표나 자동 메일의 도메인에서만 온다. 메일에 적힌 이름은 쓰지 않는다.
 *   - 제목과 글을 그대로 옮기지 않는다. 우리가 정한 문장, 우리가 낸 금액, 날짜만 싣는다.
 *   - 날짜는 기계가 보낸 메일의 정해진 자리에서, 앞으로 올 날만 읽는다. 사람이 쓴 글의 날짜는 생년월일일 수 있어 읽지 않는다.
 *   - 인증 코드는 글에 싣지 않는다. 메일 속 링크를 누르라고 하지 않는다. 앱이나 사이트를 직접 열라고 한다.
 *   - AI 를 쓰지 않는다.
 */
import { koDates } from './owner-alert-view.js';

const DAY_MS = 86_400_000;
const str = (v) => (typeof v === 'string' ? v : '');
const OWN = /^(?:cocotripkr@gmail\.com|[^@]+@cocotripkr\.com)$/;

/** [주소 끝, 이름, { shop 손님 예약이 오는 판매 사이트, money 손님 돈이 들어오는 곳, people 담당자가 공용 주소로 직접 묻는 곳, forms 문의 양식의 답을 옮겨 주는 곳 }] — 앞에 있는 것이 먼저다. gmail·naver·kakao·daum 처럼 누구나 쓰는 메일 주소는 넣지 않는다. */
const SERVICES = [
  [/^sc-noreply@google\.com$/, '구글 서치콘솔', {}],
  [/^(?:payments?-noreply|billing-noreply|.*payments.*)@google\.com$/, '구글 결제', {}],
  [/^cloudplatform-noreply@google\.com$/, '구글 클라우드', {}],
  [/^(?:google-?business|business(?:profile)?)[\w-]*@google\.com$/, '구글 비즈니스 프로필', {}],
  [/^(?:no-?reply-?accounts?@google\.com|[^@]+@accounts\.google\.com)$/, '구글 계정', {}],
  ['google.com', '구글', { forms: true }], ['youtube.com', '유튜브', {}],
  ['instagram.com', '인스타그램', {}], ['threads.net', '스레드', {}], ['facebookmail.com', '페이스북', {}], ['facebook.com', '페이스북', {}], ['meta.com', '메타', {}],
  ['tiktok.com', '틱톡', {}], ['github.com', '깃허브', {}],
  ['kakaocorp.com', '카카오', {}], ['navercorp.com', '네이버', {}],
  ['skopenapi.com', 'SK 오픈 API', {}], ['tosspayments.com', '토스페이먼츠', { money: true }],
  ['paypal.com', 'PayPal', { money: true }], ['stripe.com', '스트라이프(결제)', { money: true }], ['namecheap.com', '네임칩(도메인)', {}], ['openai.com', 'ChatGPT', {}], ['anthropic.com', 'Claude', {}],
  ['vercel.com', '버셀(사이트 서버)', {}], ['sentry.io', '센트리(오류 기록)', {}], ['resend.com', '리센드(메일 발송)', {}], ['inngest.com', 'Inngest', {}], ['posthog.com', 'PostHog', {}],
  ['replit.com', 'Replit', {}], ['carto.com', 'CARTO(지도)', {}], ['manychat.com', 'Manychat', {}], ['metricool.com', '메트리쿨', {}], ['canva.com', '캔바', {}],
  ['airalo.com', 'Airalo', {}], ['awin.com', 'Awin', {}], ['apple.com', '애플', {}], ['microsoft.com', '마이크로소프트', {}], ['cloudflare.com', 'Cloudflare', {}],
  ['getyourguide.com', '겟유어가이드', { shop: true }], ['viator.com', '비아터', { shop: true }], ['tripadvisor.com', '트립어드바이저', { shop: true }],
  ['klook.com', '클룩', { shop: true }], ['kkday.com', 'KKday', { shop: true }], ['trip.com', '트립닷컴', { shop: true }], ['booking.com', '부킹닷컴', { shop: true }], ['agoda.global', '아고다', {}], ['agoda.com', '아고다', {}],
  ['hometax.go.kr', '국세청 홈택스', {}], ['nts.go.kr', '국세청', {}], ['taxsave.go.kr', '국세상담센터', {}], ['go.kr', '관공서', { people: true }], ['sgica.co.kr', '서울보증보험', {}],
];
const under = (domain, base) => domain === base || domain.endsWith(`.${base}`);

/** "이름 <주소>" 의 맨 끝 주소. 꼴이 이상하면 빈 글. */
export function senderAddress(sender) {
  const text = str(sender).trim();
  const found = /<([^<>\s]+)>$/.exec(text) || /^([^<>\s]+)$/.exec(text);
  const address = found ? found[1].toLowerCase() : '';
  return /^[^@\s]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(address) ? address : '';
}
function serviceOf(address) {
  const domain = address.split('@')[1] || '';
  const row = SERVICES.find(([key]) => (typeof key === 'string' ? under(domain, key) : key.test(address)));
  return row ? { name: row[1], ...row[2] } : null;
}
/** 자동 메일을 보낸 모르는 곳은 도메인으로 부른다: mail.example.co.kr → example.co.kr */
function siteName(address) {
  const parts = (address.split('@')[1] || '').split('.');
  return parts.slice(/^(?:co|or|ne|go|ac|com)$/.test(parts.at(-2) || '') && parts.length > 2 ? -3 : -2).join('.').slice(0, 40);
}

// ── 글에서 읽는 것 ──
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** 해가 적힌 날짜 하나. 우리 계정이나 예약을 다루는 곳이 자동으로 보낸 글에서만 부른다(손님 글의 날짜는 읽지 않는다). */
export function dateIn(text) {
  const names = MONTHS.map((m) => (m === 'may' ? 'may' : `${m.slice(0, 3)}(?:${m.slice(3)})?`)).join('|');
  const en = new RegExp(`\\b(${names})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (20\\d\\d)\\b`, 'i').exec(text);
  if (en) return iso(en[3], MONTHS.findIndex((m) => m.startsWith(en[1].toLowerCase().slice(0, 3))) + 1, en[2]);
  const enDay = new RegExp(`\\b(\\d{1,2}) (${names})\\.? (20\\d\\d)\\b`, 'i').exec(text);
  if (enDay) return iso(enDay[3], MONTHS.findIndex((m) => m.startsWith(enDay[2].toLowerCase().slice(0, 3))) + 1, enDay[1]);
  const ko = /(20\d\d)년 ?(\d{1,2})월 ?(\d{1,2})일/.exec(text);
  if (ko) return iso(ko[1], ko[2], ko[3]);
  const plain = /(?<!\d)(20\d\d)-(\d{2})-(\d{2})(?!\d)/.exec(text);
  return plain ? plain[0] : '';
}
/** 우리가 낸 돈. 청구서에 적힌 합계만. */
function amountIn(text) {
  const m = /(?:총 ?(?:청구 ?요금|결제 ?금액)|\bAmount\b)[^\d]{0,4}(\d[\d,]{0,10}(?:\.\d\d)?) ?(원|USD|KRW)/.exec(text);
  if (!m) return '';
  const [whole, cents] = m[1].replace(/,/g, '').split('.');
  const digits = Number(whole).toLocaleString('en-US');
  return m[2] === 'USD' ? `$${digits}${cents ? `.${cents}` : ''}` : `${digits}원`;
}
const DEVICES = [[/\bwindows\b/i, '윈도우 컴퓨터'], [/iphone/i, '아이폰'], [/ipad/i, '아이패드'], [/\bmac(?:os|book)?\b/i, '맥 컴퓨터'], [/samsung|galaxy/i, '삼성 폰'], [/android/i, '안드로이드 폰']];
const CITIES = [[/\bseoul\b|서울/i, '서울'], [/\bsuwon\b|수원/i, '수원'], [/\bincheon\b|인천/i, '인천'], [/\bbusan\b|부산/i, '부산'], [/south korea|\bkorea\b|대한민국/i, '한국']];
const pick = (list, text) => (list.find(([re]) => re.test(text)) || [])[1] || '';
/** 어디서 들어왔는지. 본인인지 알아보는 데 가장 쓸모 있다. 모르면 그 부분을 뺀다. */
function loginFrom(text) {
  const device = pick(DEVICES, text);
  const city = pick(CITIES, text);
  return device || city ? `${[device, city].filter(Boolean).join(', ')}에서 들어왔다고 해요.` : '';
}

// ── 무엇에 대한 것인가 ──
const SALE = /^\s*[([]광고[)\]]|\b\d{1,2}% ?off\b|\bup to \d{1,2}%|\bsale\b|\bpromo\b|\bdeals?\b|\bcoupon|할인|세일|쿠폰/i;
const NEWS = /weekly update|newsletter|webinar|boot ?camp|\brecap\b|what['’]s new|introducing|you['’]re invited|save the date|\bsurvey\b|feedback|how satisfied|few minutes of your time|optimi[sz]e your|insights|\bnow (?:live|available)\b|^new:|설문|만족도|의견을|소식지|활용 조사|뉴스레터|새로운 소식|공유한 콘텐츠|스토리를 추가|(?:확인해|만들어|그려|찾아) ?보세요/i;
const BULK_SENDER = /^opendata|recap|suggestion|digest|newsletter|^news|marketing|^email@|^agents@|promo/i;

/** 기한이나 변경을 알리는 제목이 무엇에 대한 것인지. */
const CHANGES = [
  [/action (?:required|needed)|attention required/i, '할 일이 있다는 안내'],
  [/deprecat|retire|종료|중단|탈퇴|삭제/i, '없어지는 것 안내'],
  [/만료|expir/i, '기한이 끝나는 것 안내'],
  [/수수료|price changes/i, '요금 변경 안내'],
];
const join = (...parts) => parts.filter(Boolean).join(' ');

/** 한 줄 = [어디를 볼지, 알아보는 말, 만드는 법]. 앞에 있는 것이 이긴다. 돈과 계정이 광고보다 먼저다. */
const say = (ring, what, body) => ({ ring, what, body });
/** Gmail 이 광고로 나눴어도 이미 일어난 입금을 말하는 글. 광고는 "받아 보세요"라고 하지 "받으셨습니다"라고 하지 않는다. */
const GOT_MONEY = /you(?:['’]ve| have)? (?:received|got) (?:a |your )?(?:payment|money|[$€£₩¥])|has sent you|money you received|payment received|paid your invoice|invoice .{0,40}(?:has been|was) paid\b|금액을 보냈|받은 금액|입금되(?:었|셨)|(?:인보이스|청구서)를? .{0,20}(?:결제|지불)(?:하셨|했|되었|됐)/i;
/** 돈을 달라는 글, 아직 끝나지 않았거나 되돌아가는 돈. 이런 말이 있으면 "들어왔다"고 하지 않는다. */
const MONEY_ASK = /\b(?:money|payment) request|request(?:s|ed|ing)? .{0,30}(?:money|payment|[$€£₩¥] ?\d)|\binvoice from\b|sent you (?:an? )?(?:invoice|estimate|request)|asking (?:you )?for|돈을? ?(?:요청|보내 ?달라)|(?:송금|결제|지불|금액)[을를]? ?요청|(?:인보이스|청구서)를? ?(?:보냈|받으)/i;
const MONEY_OPEN = new RegExp(`${MONEY_ASK.source}|request|\\bpending\\b|on hold|unclaimed|reversed|refund|returned|fail|declin|cancel|\\bwaiting\\b|reminder|요청|보류|대기|환불|취소|실패|거절|반환`, 'i');
const aboutMoney = (open) => say('now', '돈 이야기가 왔어요', `들어온 돈인지, 보내 달라는 돈인지 ${open} 확인해 주세요.`);
const RULES = [
  ['subject', /\b(?:verification|confirmation|security|login|one-?time|instagram|tiktok) code\b|\bcode is \d|\d{4,8} is your|인증 ?(?:번호|코드)|로그인 코드|자리 코드/i,
    ({ open }) => say('now', '인증 코드', `방금 로그인하거나 가입하셨으면 메일에서 코드를 보세요.\n하신 적이 없으면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['all', /계정 데이터 일부를 .{1,40}공유/, () => say('later', '다른 곳에 구글로 로그인한 기록')],
  ['all', /액세스를 허용|granted .{0,40}access|identity was (?:just )?linked|social identity added/i, ({ open }) => say('now', '다른 앱과 이어졌어요', `직접 하신 일이면 그냥 두세요. 어떤 앱인지는 메일에 있어요.\n아니면 ${open} 연결을 끊고 비밀번호를 바꿔 주세요.`)],
  ['all', /new (?:login|sign-?in)|logged in from|sign-?in (?:attempt|from)|trusted device|unrecogni[sz]ed device|로그인(?:이|을)? ?(?:발생|감지|시도)|새로 로그인/i,
    ({ text, open }) => say('now', '새 로그인, 본인이 맞나요?', `${[loginFrom(text), '본인이면 그냥 두세요.'].filter(Boolean).join(' ')}\n아니면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['subject', /(?:reset|set up|enable|update) your (?:2-factor|two-factor|password|login)|(?:2단계 인증|비밀번호).{0,12}(?:설정|변경|재설정)(?:해| ?필요)/i,
    ({ open }) => say('now', '로그인 설정을 확인하라는 안내', `가짜 메일일 수도 있으니 ${open} 확인해 주세요.`)],
  ['subject', /password|비밀번호|passkey|패스키|username changed|2-factor|two-factor|2단계 인증|authentication|security alert|보안 (?:경고|알림)|did you just|방금 .{1,30}(?:셨나요|습니까)|another way to log in|confirmed your (?:mobile|phone|email)|전화번호를 (?:추가|변경)|이메일 주소를 (?:추가|변경)/i,
    ({ open }) => say('now', '계정 설정이 바뀌었어요', `직접 하신 일이면 그냥 두세요.\n아니면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['subject', /전자고지|고지서|납부 ?안내|독촉|체납/, ({ open }) => say('now', '고지서가 왔어요', `${open} 금액과 낼 날짜를 확인해 주세요.`)],
  ['all', /(?:payment|결제).{0,30}(?:failed|declined|unsuccessful|실패|거절되)|past due|overdue|미납|연체|unpaid invoice|billing (?:issue|problem)|update your payment|카드.{0,10}만료/i,
    ({ open }) => say('now', '결제가 안 됐어요', `서비스가 멈출 수 있어요. ${open} 결제 카드를 확인해 주세요.`)],
  ['subject', /dispute|chargeback|분쟁|이의 ?제기|claim (?:was |has been )?(?:opened|filed)/i, ({ open }) => say('now', '분쟁이 들어왔어요', `답할 기한이 있을 수 있어요. ${open} 확인해 주세요.`)],
  ['all', /not approved|disapproved|\brejected\b|반려되|승인되지/i, ({ open }) => say('now', '신청이 통과되지 않았어요', `고쳐서 다시 낼 수 있는지 ${open} 확인해 주세요.`)],
  ['all', /suspended|deactivated|account.{0,25}(?:disabled|limited|restricted|closed)|정지되|이용이? 제한|\bviolat|정책 위반|manual action|보안 문제|직접 조치/i,
    ({ open }) => say('now', '계정이나 상품에 문제', `멈추거나 내려간 것이 있을 수 있어요. ${open} 확인해 주세요.`)],
  ['subject', /^urgent\b|긴급/i, ({ open }) => say('now', '급하다고 적힌 일', `${open} 무엇을 고쳐야 하는지 확인해 주세요.`)],
  ['subject', /quality issues|fix (?:your |the )?(?:quality )?issues/i, ({ open }) => say('now', '상품에 고칠 것이 있어요', `고치지 않으면 상품이 내려갈 수 있어요. ${open} 확인해 주세요.`)],
  ['subject', /사용량 *100 ?%|(?:usage|quota|rate) limit (?:reached|exceeded)|(?:reached|exceeded) your .{0,20}(?:limit|quota)/i, ({ open }) => say('now', '사용 한도를 다 썼어요', `이어진 기능이 잠깐 멈출 수 있어요. ${open} 확인해 주세요.`)],
  ['subject', /답변 ?완료|문의가 처리|your (?:support )?(?:ticket|request|case) (?:has been|was) (?:updated|answered|resolved)/i, () => say('now', '물어본 것에 답이 왔어요', '열어서 읽어 보세요.')],
  ['subject', /domain.{0,40}(?:expir|renewal)|도메인.{0,20}(?:만료|갱신)/i, ({ open, sale }) => (sale ? null : say('now', '도메인 기한이 다가와요', `놓치면 사이트가 안 열려요. ${open} 갱신을 확인해 주세요.`))],
  ['all', /transferring money (?:from .{1,20} )?to your bank|은행(?:으)?로 (?:이체|송금)/i, () => say('later', '은행으로 옮기는 돈 안내')],
  ['all', /paid your invoice|invoice .{0,40}(?:has been|was|is) paid\b|(?:인보이스|청구서)를? .{0,20}(?:결제|지불)(?:하셨|했|되었|됐)|money you received|(?:received|got) (?:a |your )?(?:payment|money)|payment received|you['’]ve got money|sent you (?:a payment|money|[$€£₩¥]? ?\d)|받은 금액|금액을 보냈|입금되|\bpayout\b/i,
    ({ open, subject, text, service, bulk }) => {
      if (!(service.money || /paid|결제|지불|받은|입금|received/i.test(subject)) || (bulk && !(service.money && GOT_MONEY.test(text)))) return null;
      return GOT_MONEY.test(text) && !MONEY_OPEN.test(text) ? say('now', '돈이 들어왔다고 해요', `${open} 들어온 돈과 예약이 맞는지 확인해 주세요.`) : aboutMoney(open);
    }],
  ['all', new RegExp(`${MONEY_ASK.source}|\\brefund|\\breversed\\b|\\bon hold\\b|환불|보류`, 'i'), ({ open, service }) => (service.money ? aboutMoney(open) : null)],
  ['subject', /색인|indexing|page indexing/i, () => say('later', '구글 검색에 안 나오는 페이지')],
  ['subject', /invoice|receipt|영수증|청구|자동 ?결제|결제 ?(?:처리 ?)?(?:완료|내역)|세금계산서|billing statement/i, ({ text, service }) => say('later', join('청구서·영수증', service.site ? '' : amountIn(text)))],
  ['subject', SALE, () => say('list', '광고')],
  ['subject', /action (?:required|needed)|attention required|deprecat|retire(?:ment|d)|종료|중단|만료|expir(?:e|ing|ation)|삭제 (?:예정 )?안내|변경 ?(?:예정|안내|에 대한)|수수료|price changes|reminder|important|deadline|upgrade starts|탈퇴/i, ({ subject, body, now, service }) => {
    const kind = (CHANGES.find(([re]) => re.test(subject)) || [])[1] || '바뀌는 것 안내';
    const date = service.site ? '' : comingDate(subject, now) || (lonelyDate(body) ? comingDate(body, now) : '');
    const left = date ? Date.parse(`${date}T15:00:00Z`) - now : Infinity; // 그날 자정(한국)까지
    // 판매 사이트가 하라는 일은 손님 예약일 수 있어서 미루지 않는다.
    return say(service.shop || left < 4 * DAY_MS ? 'now' : 'later', join(date ? koDates(date, now) : '', kind), '언제까지 무엇을 해야 하는지 열어서 확인해 주세요.');
  }],
  ['subject', NEWS, () => say('list', '소식·설문')],
  ['subject', /개인정보|이용약관|\bterms\b|privacy|legal/i, () => say('later', '약관·개인정보 안내')],
];
/**
 * 판매 사이트에서 온 예약 소식. 제목만으로 "취소됐다·바뀌었다"고 단정하지 않는다(PC 검사 2·3차: 항공권 취소, 취소를 묻는 글, "취소 확인 필요"가 모두
 * 예약 취소로 떴고, 따르면 살아 있는 예약에서 기사님을 뺀다). 무엇에 관한 메일인지만 말하고 예약 상태를 먼저 보라고 한다. 낱말을 하나씩 막는 식으로 늘리지 않는다.
 */
const TO_ANSWER = '답할 글이 왔어요'; // 손님일 수도, 그 회사 담당자일 수도 있다
const SHOP_RULES = [
  [/messages?\b|\bquestions?\b|\b(?:e|i)nquir(?:y|ies)\b|\b(?:replied|wrote|says?|said|asks?|asked)\b|\b(?:travell?er|customer|guest)\b[^:]{0,30}:|메시지|문의|질문|답글|(?:고객|손님|여행자)[^:]{0,20}[:：]/i, TO_ANSWER, '판매 사이트에서 읽고 답해 주세요.'],
  [/cancel|취소|キャンセル|取消/i, '취소 관련 메일이 왔어요', '우리 예약이 정말 취소됐는지 판매 사이트에서 먼저 확인해 주세요.'],
  [/\b(?:booking|reservation|order|tour|date|time|GYG[A-Z0-9]*)\b.{0,40}(?:\bchang|updated|modif|amend|resched)|(?:\bchang|updated|modif|amend|resched)\w*.{0,20}\b(?:booking|reservation|order)\b|(?:예약|주문|일정|날짜|인원).{0,12}변경/i, '변경 관련 메일이 왔어요', '우리 예약이 바뀐 것인지 판매 사이트에서 먼저 확인해 주세요.'],
  [/^(?:new )?(?:booking|reservation|order) ?(?:[-–:#]|confirm|request|received)|^new (?:booking|reservation|order)\b|\boffer has been booked|^(?:새|신규) ?(?:예약|주문)|(?:예약|주문)이? ?(?:접수|확정)(?:되|됨| ?안내|$)/i, '예약 관련 메일이 왔어요', '새 예약인지 판매 사이트에서 먼저 확인해 주세요.'],
  [/new review|left (?:you )?a review|review from|새 ?(?:후기|리뷰)/i, '새 후기', '판매 사이트에서 읽고 답해 주세요.'],
];
/** 겟유어가이드 새 예약 메일의 제목 전체: "Booking - S123 - GYG…". 이것만 새 예약이라고 말한다. */
const GYG_BOOKED = /^Booking - S\d+ - GYG[A-Z0-9]+$/;
const BOOKED = [GYG_BOOKED, '새 예약', '판매 사이트에서 확정하고 기사님을 정해 주세요.'];
/** 겟유어가이드 예약 메일의 틀: "Reference number GYG… Date March 6, 2027" · "Tour: … Date: November 14, 2026". 이 틀 밖의 날짜는 읽지 않는다. */
const TOUR_DATE = /\b(?:Reference number:? GYG[A-Z0-9]{4,16}|Tour: [^:]{1,120}?) Date:? ([A-Z][a-z]+ \d{1,2}, 20\d\d)\b/;

// ── 누가 쓴 메일인가 ──
const AUTO_LOCAL = /^(?:no-?_?reply|do-?_?not-?_?reply|notifications?|notify|alerts?|mailer|bounces?|automated|system|receipts?|invoice)(?:[-_+.]|$)|no-?_?reply|do-?_?not-?_?reply/i;
/** 이름표에 있는 회사가 안내를 보낼 때 쓰는 주소. 사람 이름 주소(gildong.hong@…)는 여기 없으므로 사람이다. */
const ROLE_LOCAL = /^(?:security|service|support|hello|info|help|team|mail|email|e?news|newsletters?|agents?|billing|payments?|accounts?|updates?|marketing|promo(?:tions?)?|opendata|hometax\w*|skopenapi|cloudplatform|statements?|community|events?|privacy|legal|bookings?|reservations?|orders?|confirmations?|suppliers?|[\w-]*(?:recap|suggestions?|digest))(?:[-_+.\d]|$)/i;
const RELAY = /^(?:customer|guest|travell?er)[-_+.\d]|@(?:[\w-]+\.)*(?:reply|guest|messages?|chat)\./i;
const REPLYING = /^\s*(?:re|답장|회신|回复|返信)\s*[:：]/i;
/** 사람 이름 같은 주소에서 와도 자동 메일이다: "로그인 코드: 000000". 예약 코드·확인 번호는 손님도 쓰므로 넣지 않는다. */
const CODE_MAIL = /(?:로그인|인증) ?(?:코드|번호)\D{0,6}\d{4,8}$|(?:login|sign-?in|verification|one-?time) code\D{0,6}\d{4,8}$|^\d{4,8} is your .{1,30}\bcode$/i;
const AWAY = /^(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|부재중 ?자동|자동 ?(?:회신|응답|답장))/i;

/** 묻거나 부탁하는 말. 하나라도 있으면 사람이 쓴 메일을 조용히 하지 않는다. */
const INQUIRY = /[?？ぁ-んァ-ヶ一-龥]|차량|기사|승합|(?:^|[^가-힣])밴(?:[^가-힣]|[을이은도으]|$)|버스|택시|대절|픽업|공항|투어|관광|여행|예약|견적|요금|가격|비용|얼마|취소|환불|변경|문의|일정|인원|손님|고객|단체|방문|도착|부탁|필요하|나요|까요|가요|습니까|주세요|주실|싶어요|싶습니다|배차|셔틀|행사|이동|모시|모셔|가이드|통역|숙소|호텔|할인|인승|운행|탑승|출발|요청|영수증|발급|증빙|서류|구합|구해|찾(?:고|습|아)|늦(?:어|을|습|게)|지연|연착|결항|잃어버|분실|두고 ?내|\d+ ?(?:명|대)(?![가-힣])|\d+ ?(?:명|대)[를을은는이가로씩]|(?:오전|오후|새벽|내일|모레|오늘) ?\d{1,2}시|\d{1,2}월 ?\d{1,2}일|\bplease\b(?! (?:do not|don['’]t|note|contact|visit|see|find|click|log))|\b(?:need|visit(?:ing)?|arriv\w*|stay(?:ing)?|guests?|clients?|hotel|(?:mini ?)?vans?|cars?|vehicles?|(?:mini ?)?bus(?:es)?|coach(?:es)?|drivers?|pick(?:ed)?[- ]?up|airport|transfers?|tours?|trips?|travel(?:l?ing)?|prices?|rates?|fares?|quot(?:e|es|ation|ing)|rfq|costs?|how much|book(?:ed|ing|ings)?|reserv(?:e|ed|ation|ations)|cancel\w*|refunds?|reschedul\w*|itinerary|pax|passengers?|people|delay\w*|late|lost|left (?:my|our)|flights?|landed|seats?|seater|luggage|charter|shuttles?|hire|event|receipt)\b/i;
/** 관공서나 회사의 공용 주소(info@)에서 사람이 배차를 물을 때의 말. 안내 메일에 흔한 말(변경, 요금)은 넣지 않는다. */
const TRADE = /차량|배차|버스|승합|대절|인승|픽업|공항|기사님|견적|투어|카시트|예약 ?(?:부탁|가능|하고|문의)|\b(?:vans?|minibus|coach|drivers?|pick-?up|airport|quote|quotation|itinerary|charter|tour (?:guide|booking|group))\b/i;
/** 손님이 문의 양식에 쓴 글을 옮겨 준 메일의 제목. */
const FORM_REPLY = /回答|回复|回覆|答复|提交|返信|\b(?:response|submission|entry|entries|answer|reply|replied|submitted|filled)(?:s|ed)?\b|응답|답변|제출/i;
const FORM_MAIL = /\bsurvey\b|\bform\b|설문|응답|\b(?:new|contact)\b.{0,20}\b(?:submission|entry|response|inquiry|enquiry|lead|message)\b|(?:문의|신청|응답|답변|설문)[가-힣 ]{0,8}(?:접수|도착|등록|제출)|새 ?(?:문의|응답|신청|메시지)/i;
/** 뉴스레터 틀로 온 메일에서도 손님일 수 있는 말. 여행 광고에도 흔한 낱말(tour, price)은 뺐다. */
/** 뉴스레터 틀로 와도 손님일 수 있는 지연·분실 연락. */
const LATE = /늦(?:어|을|습|게|은|었)|지연|연착|결항|비행기|항공(?:편|기)(?:이|가|은|는)? ?취소(?:되|된|됐|돼)|두고 ?(?:내|왔)|잃어버|분실|못 ?(?:가|갈|타)|\b(?:be|running|arrive|arriving|hours?|minutes?|mins?) late\b|\bdelay(?:ed|s)?\b|\blanded\b|\bmissed (?:my|our|the)\b|\bleft (?:my|our)\b|\bbe there (?:at|by|in|around)\b|\bcancel(?:l?ed|l?ing|lation)?\b.{0,30}\b(?:flight|trip|booking|tour|van)\b|\b(?:flight|trip|booking|tour|van)\b.{0,30}\bcancel/i;
/** 자기 이야기를 하는 글. 안내와 광고는 "나"라고 하지 않는다. */
const PERSON = /\b(?:my|me|mine|I|I['’](?:m|ve|d|ll)|we are|we['’](?:re|ll)|we (?:will|need|want|have|just|can(?:no|['’])t))\b/i;
const ASKS = /\b(?:quot(?:e|ation)|rfq|how much|refund|itinerary)\b|\bcancel (?:my|our|the|this)\b|\b(?:my|our) (?:booking|reservation|trip|tour|flight|group)\b|\bpick(?:ed)? ?(?:me |us )?up (?:from|at|on)\b|견적|예약 ?(?:취소|변경|가능|문의|하고)|환불|얼마|차량|셔틀|배차|기사님|픽업|(?:시간|날짜|일정|인원|장소) ?변경|재발급|\bpick[- ]?up (?:time|place|location|point|date)|\bshuttle\b|\bchange (?:the |our |my )?(?:time|date|pick[- ]?up)|\b(?:rent|hire|charter) (?:an?|the|one|two|three|\d+) (?:[\w-]+ ){0,2}(?:mini ?bus|bus|mini ?van|van|coach|car|vehicle)|매출 ?전표|(?:영수증|증빙|계산서)[^\n]{0,20}(?:보내|발급|부탁|필요|요청)|문의(?! ?(?:처|사항|하기|하세요|하시|전화|센터|메일|는|:|：))|행사 ?(?:차량|버스|셔틀)|비행기|지연|연착|\bflight (?:delay|is delayed|was cancel)|[ぁ-んァ-ヶ]|[一-龥]{2}/i;
/** 우리에게 팔려는 글. 단체 발송 표시가 있고 묻는 말(INQUIRY)이 하나도 없을 때만 미룬다. */
const PITCH = /제휴 ?제안|입점 ?(?:제안|안내)|솔루션 ?제안|마케팅 (?:활용|대행)|사업 ?공고|(?:정책 ?자금|지원 ?금|지원 ?사업|안정 ?자금)[^\n]{0,40}(?:안내|공고|상담|신청|모집|제안)|looking for partner agencies|\b(?:introduce|present) our (?:company|product|service|platform|solution)|i own the domain|domain name .{0,30}(?:sale|sell|buy)|\be-?sim provider\b|guest post|sponsored post|backlinks?\b|\bSEO (?:service|agency|expert|audit|package)/i;
/** 단체 발송 표시가 없어도 영업 글이라고 볼 수 있는 제목. 글 속 낱말은 보지 않는다. */
const SELLER = /^\s*\[?사업 ?공고|(?:정책 ?자금|지원 ?사업|안정 ?자금)[^\n]{0,30}(?:안내|공고|상담)|(?:제휴|입점|솔루션) ?제안|guest post|sponsored post|backlinks?\b|\bSEO (?:service|agency|expert|audit|package)|i own the domain|domain name .{0,30}(?:sale|sell)/i;
const MAYBE_PITCH = /제휴|협찬|협업|\bB2B\b|partnership|collaborat(?:e|ion) (?:with|proposal|opportunit)/i;

const unescape = (text) => text.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/[\u034f\u00ad\u200b-\u200f\u2060\ufeff]/g, '');
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function done(ring, group, line, title = '', body = '') {
  return { version: 1, ring, group, line: cut(line, 60), ...(title ? { title: cut(title, 60), body: cut(body, 280) } : {}) };
}
const guest = (hint = '') => ({ version: 1, ring: 'now', group: 'guest', ...(hint ? { hint } : {}) });

/** 앞으로 올 날만. 지난 날(생년월일)과 너무 먼 날(여권 만료)은 버린다. */
function comingDate(text, now) {
  const date = dateIn(text);
  const at = date ? Date.parse(`${date}T15:00:00Z`) : NaN;
  return at > now && at < now + 550 * DAY_MS ? date : '';
}
/** 글에 날짜가 하나뿐일 때만 그 날짜를 믿는다. */
const lonelyDate = (text) => (text.match(new RegExp(`\\b(?:${MONTHS.map((m) => m.slice(0, 3)).join('|')})[a-z]*\\.? \\d{1,2}\\b|\\d{1,2}월 ?\\d{1,2}일`, 'gi')) || []).length === 1;

/** 기계가 보낸 메일만 온다. */
function fromService(service, { address, subject, text, bulk, now }) {
  const { name } = service;
  const short = name.replace(/\(.+\)$/, '');
  const open = service.site ? '그곳 사이트를 직접 열어' : `${short}${/[lmnt]$/.test(short) || (/[가-힣]$/.test(short) && (short.charCodeAt(short.length - 1) - 0xac00) % 28) ? '을' : '를'} 직접 열어`;
  if (service.shop && !BULK_SENDER.test(address)) { // Gmail 이 예약 메일을 프로모션으로 나눠도 읽는다
    const gyg = address.endsWith('@notification.getyourguide.com');
    const hit = gyg && GYG_BOOKED.test(subject) ? BOOKED : SHOP_RULES.find(([re]) => re.test(subject));
    if (hit) {
      const date = gyg ? comingDate(TOUR_DATE.exec(text)?.[1] || '', now) : '';
      return done('now', hit[1] === TO_ANSWER ? 'guest' : 'shop', `${name} · ${hit[1]}`, `${name} · ${hit[1]}`, [date ? `투어 날짜: ${koDates(date, now)}` : '', hit[2]].filter(Boolean).join('\n'));
    }
  }
  const full = `${subject}\n${text}`;
  const context = { subject, body: text, text: full, open, now, service, bulk, sale: SALE.test(subject) };
  for (const [where, re, build] of RULES) {
    const found = re.test(where === 'all' ? full : subject) ? build(context) : null;
    if (!found) continue;
    const title = `${name} · ${found.what}`;
    return done(found.ring, 'service', title, found.ring === 'now' ? title : '', found.body);
  }
  // 판매 사이트의 기계 주소에는 손님 글도 온다. 광고 보내는 주소가 아니면 Gmail 분류만 보고 조용히 하지 않는다.
  if (bulk && !(service.shop && !BULK_SENDER.test(address))) return done('list', 'service', `${name} · 소식`);
  return done('now', 'service', `${name} · 새 메일`, `${name}에서 온 메일`, '제목만으로는 무슨 일인지 고르지 못했어요. 할 일이 있는지 열어서 확인해 주세요.');
}

/**
 * @param {{ sender?: string, subject?: string, snippet?: string, labelIds?: string[], reply?: object, chosen?: boolean }} mail
 *   reply = normalizeCompanyGmailReplyHeaders 의 결과, chosen = 운영자가 손으로 표식을 붙인 메일(늘 울린다)
 */
export function sortMail({ sender, subject: rawSubject, snippet, labelIds, reply, chosen = false } = {}, now = Date.now()) {
  try {
    const subject = unescape(str(rawSubject)).replace(/\s+/g, ' ').trim();
    const text = unescape(str(snippet)).replace(/\s+/g, ' ');
    const labels = Array.isArray(labelIds) ? labelIds : [];
    const flags = reply && typeof reply === 'object' ? reply : {};
    const sorted = sortOne({ subject, text, labels, flags, address: senderAddress(sender), now });
    if (!chosen || sorted.ring === 'now') return sorted;
    return done('now', sorted.group, sorted.line, sorted.line, '업무문의로 표시해 두신 메일이에요. 열어서 확인해 주세요.');
  } catch { return null; }
}

function sortOne({ subject, text, labels, flags, address, now }) {
  if (!address) return guest();
  if (labels.includes('SENT') || OWN.test(address)) return done('list', 'own', '우리가 보낸 메일');
  if (/^(?:mailer-daemon|postmaster)@/.test(address)) {
    return /delay|incomplete|지연/i.test(subject) ? done('later', 'bounce', '보낸 메일이 늦어지고 있어요')
      : done('now', 'bounce', '보낸 메일이 되돌아옴', '보낸 메일이 되돌아왔어요', '받는 주소가 틀렸을 수 있어요. 누구에게 보낸 메일인지 열어서 확인하고 다시 보내 주세요.');
  }
  const service = serviceOf(address);
  const full = `${subject}\n${text}`;
  const local = address.split('@')[0];
  const promo = labels.includes('CATEGORY_PROMOTIONS');
  const listed = flags.listHeader === true;
  const replying = REPLYING.test(subject) || (Array.isArray(flags.references) && flags.references.length > 0);
  if (flags.autoSubmitted === true && AWAY.test(subject)) return done('later', 'auto', '부재중 자동 답장');

  // 1. 사람이 쓴 메일인가. 판매 사이트가 옮겨 준 손님 글과 답장은 언제나 사람이다.
  const robot = AUTO_LOCAL.test(local) || flags.noReply === true || flags.autoSubmitted === true;
  const relayed = RELAY.test(address) || (Boolean(service) && replying);
  if (relayed && service?.shop) return done('now', 'guest', `${service.name} · ${TO_ANSWER}`, `${service.name} · ${TO_ANSWER}`, '손님이 쓴 글일 수 있어요. 읽고 답해 주세요.');
  const machine = !relayed && (robot || (Boolean(service) && ROLE_LOCAL.test(local)));
  const mail = { address, subject, text, now, bulk: promo || BULK_SENDER.test(address) };

  // 2. 기계가 보낸 것이 확실할 때만 회사 안내·광고 규칙을 쓴다.
  if (machine && service) {
    const sorted = fromService(service, mail);
    // info@, help@ 은 사람이 쓰기도 한다. 뉴스레터 틀이 아니고 묻는 말이 있으면, Gmail 이 광고로 나눴어도 조용히 하지 않는다.
    // opendata@ 은 활용 조사도 보내고 담당자가 문의도 보낸다. 조사·소식 제목일 때만 단체 발송으로 본다.
    // 관공서의 email@ 은 담당자가 함께 쓰는 주소이기도 하다. 뉴스레터 틀이나 광고로 온 것만 단체 발송으로 본다.
    const shared = /^opendata@/.test(address) || (/^email@/.test(address) && service.people === true && !listed && !promo);
    const massSender = BULK_SENDER.test(address) && !(shared && !NEWS.test(subject));
    const asked = !robot && !listed && !massSender && sorted.ring !== 'now' && (service.shop || service.people ? INQUIRY : TRADE).test(full);
    // 기계 주소나 뉴스레터 틀로 온 것도, 손님이 쓴 것 같은 말이 있으면 조용히 하지 않는다.
    const quiet = sorted.ring !== 'now';
    const guesty = quiet && (service.shop || service.people) && (ASKS.test(full) || LATE.test(full) || PERSON.test(full) || (service.people && !massSender && INQUIRY.test(full)));
    if (quiet && service.forms && FORM_REPLY.test(subject)) return done('now', 'service', `${service.name} · 새 메일`, `${service.name}에서 온 메일`, '문의 양식에 새 답이 온 것일 수 있어요. 열어서 확인해 주세요.');
    return asked || guesty
      ? done('now', 'service', `${service.name} · 새 메일`, `${service.name}에서 온 메일`, '손님이나 담당자가 물은 글일 수 있어요. 열어서 확인해 주세요.') : sorted;
  }
  if (machine || (!replying && CODE_MAIL.test(subject))) {
    const site = siteName(address);
    const sorted = fromService({ name: site, site: true }, { ...mail, bulk: promo && listed });
    // 모르는 곳의 자동 메일은 손님이 문의 양식에 쓴 글을 옮겨 준 것일 수 있다. 뉴스레터 틀이 아니면 묻는 말 하나로도 울린다.
    return FORM_MAIL.test(subject) || (sorted.ring !== 'now' && ((promo && listed ? ASKS : INQUIRY).test(full) || LATE.test(full) || PERSON.test(full)))
      ? done('now', 'service', `${site} · 새 메일`, `${site}에서 온 메일`, '손님 문의를 옮겨 준 메일일 수 있어요. 열어서 확인해 주세요.') : sorted;
  }

  // 3. 사람이 쓴 메일. 낱말만으로는 조용히 하지 않는다. 단체 발송 표시((광고), 뉴스레터 머리글, Gmail 프로모션)가 있고 손님 같은 말이 없을 때만 조용하다.
  //    그런 표시가 없는 영업 글은 제목이 영업 글의 틀 그대로일 때만 아침 모음으로 보낸다. 나머지는 울리고, 알림에 "제휴나 영업 이야기일 수도 있어요"를 붙인다.
  const hint = !replying && (PITCH.test(full) || MAYBE_PITCH.test(full)) ? 'pitch' : '';
  if (replying) return guest();
  const guestlike = ASKS.test(full) || LATE.test(full);
  if (/^\s*[([]광고[)\]]/.test(subject) && !guestlike) return done('list', 'ad', '광고');
  const adTitle = SALE.test(subject) || NEWS.test(subject);
  if (listed && (promo || adTitle) && !guestlike && ((promo && adTitle) || !INQUIRY.test(full))) return done('list', 'ad', '광고·소식');
  if ((listed || promo ? PITCH.test(full) : SELLER.test(subject)) && !INQUIRY.test(full) && !guestlike) return done('later', 'pitch', '제휴·영업 제안');
  return guest(hint);
}

const valid = (sort) => Boolean(sort) && typeof sort === 'object' && sort.version === 1 && ['now', 'later', 'list'].includes(sort.ring);
/** 폰을 울리지 않을 메일인가. 나눈 기록이 없거나 이상하면 울린다. */
export const isQuietMail = (sort) => valid(sort) && sort.ring !== 'now';
/** "10분 넘게 답을 기다려요" 를 셀 손님 메일인가. 나눈 기록이 없으면 손님으로 본다. */
export const isGuestMail = (sort) => !valid(sort) || sort.group === 'guest';
/** 앱 목록에 보일 한 줄. */
export const mailSortLine = (sort) => (valid(sort) && typeof sort.line === 'string' ? sort.line.slice(0, 60) : '');

const DIGEST_LINES = 5;
/** 급하지 않은 메일을 모은 한 통. 할 일이 있을 만한 것이 하나도 없으면 null(광고만 온 날은 조용하다). */
export function mailDigestView(sorts) {
  const quiet = sorts.filter(isQuietMail);
  const later = quiet.filter((sort) => sort.ring === 'later');
  if (!later.length) return null;
  const counts = new Map();
  for (const sort of later) { const line = mailSortLine(sort) || '그 밖의 안내'; counts.set(line, (counts.get(line) || 0) + 1); }
  const rows = [...counts].map(([line, n]) => `${cut(line, 40)}${n > 1 ? ` ${n}통` : ''}`);
  const more = [...counts.values()].slice(DIGEST_LINES).reduce((sum, n) => sum + n, 0);
  const listed = quiet.filter((sort) => sort.ring === 'list' && sort.group !== 'own').length;
  return { title: `급하지 않은 메일 ${later.length}통`,
    body: [...rows.slice(0, DIGEST_LINES), more ? `그 밖에 ${more}통` : '', listed ? `광고·소식 ${listed}통은 목록에만 있어요.` : ''].filter(Boolean).join('\n'), path: '/admin/ai-center?inbox=mail' };
}
