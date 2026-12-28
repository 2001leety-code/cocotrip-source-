/**
 * 회사 메일 나누기 — 폰을 울릴 메일, 하루 한 번 모아 말할 메일, 앱 목록에만 둘 메일 (2026-12-28, 운영자: "이렇게 올 거면 매일 들어가서 내가 보는 게 더 낫지").
 *
 * 메일을 받아 적을 때(company-gmail-inbox.js) 한 번만 나누고, 결과를 그 줄의 mailSort 에 둔다. 알림 쪽은 mailSort 만 읽는다(보낸 사람·제목·글을 다시 읽지 않는다).
 *   ring  now = 지금 울린다 · later = 하루 한 번 모아서(mailDigestView) · list = 앱 목록에만
 *   title/body = 알림에 뜰 우리 문장, line = 모아서 말할 때와 목록에 보일 한 줄
 *
 * 규칙
 *   - 손님을 놓치지 않는 쪽이 먼저다. 확실히 아닌 것만 조용히 하고, 모르면 now 다. 나누다 실패해도 null → 예전처럼 울린다.
 *   - 손님 메일(group: guest)은 여기서 글을 만들지 않는다. owner-alert-view.js 가 우리 이름표로만 만든다.
 *   - 보낸 곳 이름은 SERVICES 표나 자동 메일의 도메인에서만 온다. 메일에 적힌 이름은 쓰지 않는다.
 *   - 제목을 그대로 보이는 것은 우리 계정 소식만 보내는 곳(subject: true)의 한국어 제목뿐이다. 손님 이름이 제목에 올 수 있는 곳(판매 사이트, PayPal, 홈택스)은 안 된다.
 *   - 인증 코드는 글에 싣지 않는다. 메일 속 링크를 누르라고 하지 않는다. 앱이나 사이트를 직접 열라고 한다.
 *   - AI 를 쓰지 않는다.
 */
import { koDates } from './owner-alert-view.js';

const DAY_MS = 86_400_000;
const str = (v) => (typeof v === 'string' ? v : '');
const OWN = /^(?:cocotripkr@gmail\.com|[^@]+@cocotripkr\.com)$/;

/** [주소 끝, 이름, { subject 제목을 보여도 됨, shop 손님 예약이 오는 판매 사이트, people 담당자가 직접 물을 수 있는 곳 }] — 앞에 있는 것이 먼저다. */
const SERVICES = [
  [/^sc-noreply@google\.com$/, '구글 서치콘솔', { subject: true }],
  [/^(?:payments?-noreply|billing-noreply|.*payments.*)@google\.com$/, '구글 결제', { subject: true }],
  [/^cloudplatform-noreply@google\.com$/, '구글 클라우드', { subject: true }],
  [/^(?:google-?business|business(?:profile)?)[\w-]*@google\.com$/, '구글 비즈니스 프로필', {}],
  [/^(?:no-?reply-?accounts?@google\.com|[^@]+@accounts\.google\.com)$/, '구글 계정', {}],
  ['google.com', '구글', {}], ['youtube.com', '유튜브', {}],
  ['instagram.com', '인스타그램', {}], ['threads.net', '스레드', {}], ['facebookmail.com', '페이스북', {}], ['facebook.com', '페이스북', {}], ['meta.com', '메타', {}],
  ['tiktok.com', '틱톡', { subject: true }], ['github.com', '깃허브', {}],
  ['kakaocorp.com', '카카오', { subject: true }], ['kakao.com', '카카오', { subject: true }], ['navercorp.com', '네이버', { subject: true }],
  ['skopenapi.com', 'SK 오픈 API', { subject: true }], ['tosspayments.com', '토스페이먼츠', { subject: true }],
  ['paypal.com', 'PayPal', {}], ['stripe.com', '스트라이프(결제)', {}], ['namecheap.com', '네임칩(도메인)', {}], ['openai.com', 'ChatGPT', { subject: true }], ['anthropic.com', 'Claude', { subject: true }],
  ['vercel.com', '버셀(사이트 서버)', {}], ['sentry.io', '센트리(오류 기록)', {}], ['resend.com', '리센드(메일 발송)', {}], ['inngest.com', 'Inngest', {}], ['posthog.com', 'PostHog', {}],
  ['replit.com', 'Replit', {}], ['carto.com', 'CARTO(지도)', {}], ['manychat.com', 'Manychat', {}], ['metricool.com', '메트리쿨', {}], ['canva.com', '캔바', {}],
  ['airalo.com', 'Airalo', {}], ['awin.com', 'Awin', {}], ['apple.com', '애플', {}], ['microsoft.com', '마이크로소프트', {}], ['cloudflare.com', 'Cloudflare', {}],
  ['getyourguide.com', '겟유어가이드', { shop: true }], ['viator.com', '비아터', { shop: true }], ['tripadvisor.com', '트립어드바이저', { shop: true }],
  ['klook.com', '클룩', { shop: true }], ['kkday.com', 'KKday', { shop: true }], ['trip.com', '트립닷컴', { shop: true }], ['booking.com', '부킹닷컴', { shop: true }], ['agoda.global', '아고다', {}], ['agoda.com', '아고다', {}],
  ['hometax.go.kr', '국세청 홈택스', {}], ['nts.go.kr', '국세청', {}], ['taxsave.go.kr', '국세상담센터', {}], ['go.kr', '관공서', { people: true }], ['sgica.co.kr', '서울보증보험', { people: true }],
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
  const m = /(?:총 ?(?:청구 ?요금|결제 ?금액)|\bAmount\b)[^\d]{0,4}(\d[\d,]*(?:\.\d\d)?) ?(원|USD|KRW)/.exec(text);
  if (!m) return '';
  const [whole, cents] = m[1].replace(/,/g, '').split('.');
  const digits = Number(whole).toLocaleString('en-US');
  return m[2] === 'USD' ? `$${digits}${cents ? `.${cents}` : ''}` : `${digits}원`;
}
const HANGUL = /[가-힣]/;
/** 보여도 되는 제목: 한국어이고, 메일·링크·긴 숫자가 없을 때만. */
function plainSubject(subject) {
  const text = subject.replace(/^\s*\[[^\]]{1,30}\]\s*/, '').replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
  return HANGUL.test(text) && !/@|\d{5,}|[<>]/.test(text) ? text.slice(0, 80) : '';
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
const SALE = /\(광고\)|\b\d{1,2}% ?off\b|\bup to \d{1,2}%|\bsale\b|\bpromo\b|\bdeals?\b|\bcoupon|할인|세일|쿠폰/i;
const NEWS = /weekly update|newsletter|webinar|boot ?camp|\brecap\b|what['’]s new|introducing|you['’]re invited|save the date|\bsurvey\b|feedback|how satisfied|few minutes of your time|optimi[sz]e your|insights|\bnow (?:live|available)\b|^new:|설문|만족도|의견을|소식지|활용 조사|뉴스레터|새로운 소식|공유한 콘텐츠|스토리를 추가|(?:확인해|만들어|그려|찾아) ?보세요/i;
const BULK_SENDER = /recap|suggestion|digest|newsletter|^news|marketing|^email@|^agents@|promo/i;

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
const RULES = [
  ['subject', /\b(?:verification|confirmation|security|login|one-?time|instagram|tiktok) code\b|\bcode is \d|\d{4,8} is your|인증 ?(?:번호|코드)|로그인 코드|자리 코드/i,
    ({ open }) => say('now', '인증 코드', `방금 로그인하거나 가입하셨으면 메일에서 코드를 보세요.\n하신 적이 없으면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['all', /계정 데이터 일부를 .{1,40}공유/, () => say('later', '다른 곳에 구글로 로그인한 기록')],
  ['all', /액세스를 허용|granted .{0,40}access|identity was (?:just )?linked|social identity added/i, ({ text, open }) => {
    const app = /대한 ([\w가-힣 .-]{1,30}?)의 액세스를 허용/.exec(text);
    return say('now', app ? `${app[1]}에 권한을 줬어요` : '다른 계정과 이어졌어요', `직접 하신 일이면 그냥 두세요.\n아니면 ${open} 연결을 끊고 비밀번호를 바꿔 주세요.`);
  }],
  ['all', /new (?:login|sign-?in)|logged in from|sign-?in (?:attempt|from)|trusted device|unrecogni[sz]ed device|로그인(?:이|을)? ?(?:발생|감지|시도)|새로 로그인/i,
    ({ text, open }) => say('now', '새 로그인, 본인이 맞나요?', `${[loginFrom(text), '본인이면 그냥 두세요.'].filter(Boolean).join(' ')}\n아니면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['subject', /password|비밀번호|passkey|패스키|username changed|2-factor|two-factor|2단계 인증|authentication|security alert|보안 (?:경고|알림)|did you just|방금 .{1,30}(?:셨나요|습니까)/i,
    ({ open }) => say('now', '계정 설정이 바뀌었어요', `직접 하신 일이면 그냥 두세요.\n아니면 ${open} 비밀번호를 바꿔 주세요.`)],
  ['subject', /전자고지|고지서|납부 ?안내|독촉|체납/, ({ open }) => say('now', '고지서가 왔어요', `${open} 금액과 낼 날짜를 확인해 주세요.`)],
  ['all', /(?:payment|결제).{0,30}(?:failed|declined|unsuccessful|실패|거절되)|past due|overdue|미납|연체|unpaid invoice|billing (?:issue|problem)|update your payment|카드.{0,10}만료/i,
    ({ open }) => say('now', '결제가 안 됐어요', `서비스가 멈출 수 있어요. ${open} 결제 카드를 확인해 주세요.`)],
  ['subject', /dispute|chargeback|분쟁|이의 ?제기|claim (?:was |has been )?(?:opened|filed)/i, ({ open }) => say('now', '분쟁이 들어왔어요', `답할 기한이 있을 수 있어요. ${open} 확인해 주세요.`)],
  ['all', /not approved|disapproved|\brejected\b|반려되|승인되지/i, ({ open }) => say('now', '신청이 통과되지 않았어요', `고쳐서 다시 낼 수 있는지 ${open} 확인해 주세요.`)],
  ['all', /suspended|deactivated|account.{0,25}(?:disabled|limited|restricted|closed)|정지되|이용이? 제한|\bviolat|정책 위반|manual action|보안 문제|직접 조치/i,
    ({ open }) => say('now', '계정이나 상품에 문제', `멈추거나 내려간 것이 있을 수 있어요. ${open} 확인해 주세요.`)],
  ['subject', /^urgent\b|긴급/i, ({ open }) => say('now', '급하다고 적힌 일', `${open} 무엇을 고쳐야 하는지 확인해 주세요.`)],
  ['subject', /domain.{0,40}(?:expir|renewal)|도메인.{0,20}(?:만료|갱신)/i, ({ open, sale }) => (sale ? null : say('now', '도메인 기한이 다가와요', `놓치면 사이트가 안 열려요. ${open} 갱신을 확인해 주세요.`))],
  ['subject', /(?:received|got) (?:a |your )?(?:payment|money)|payment received|you['’]ve got money|입금/i, () => say('now', '돈이 들어왔다고 해요', '사이트의 예약과 맞는지 확인해 주세요.')],
  ['subject', /색인|indexing|page indexing/i, () => say('later', '구글 검색에 안 나오는 페이지')],
  ['subject', /invoice|receipt|영수증|청구|자동 ?결제|결제 ?(?:완료|내역)|세금계산서|billing statement|->/i, ({ text }) => say('later', `청구서·영수증${amountIn(text) ? ` ${amountIn(text)}` : ''}`)],
  ['subject', SALE, () => say('list', '광고')],
  ['subject', /action (?:required|needed)|attention required|deprecat|retire(?:ment|d)|종료|중단|만료|expir(?:e|ing|ation)|삭제 (?:예정 )?안내|변경 ?(?:예정|안내|에 대한)|수수료|price changes|reminder|important|upgrade starts|탈퇴/i, ({ subject, now, shop }) => {
    const kind = (CHANGES.find(([re]) => re.test(subject)) || [])[1] || '바뀌는 것 안내';
    const date = dateIn(subject);
    const day = date ? koDates(date, now) : '';
    const left = date ? Date.parse(`${date}T15:00:00Z`) - now : Infinity; // 그날 자정(한국)까지
    // 판매 사이트가 하라는 일은 손님 예약일 수 있어서 미루지 않는다.
    return { ...say(shop || (left > 0 && left < 4 * DAY_MS) ? 'now' : 'later', join(day, kind), '언제까지 무엇을 해야 하는지 열어서 확인해 주세요.'), said: true };
  }],
  ['subject', NEWS, () => say('list', '소식·설문')],
  ['subject', /개인정보|이용약관|\bterms\b|privacy|legal/i, () => say('later', '약관·개인정보 안내')],
];
/** 판매 사이트의 예약 소식. 손님 이름과 예약번호는 읽지 않는다. */
const GUEST_WROTE = '답할 글이 왔어요'; // 손님일 수도, 그 회사 담당자일 수도 있다
const SHOP_RULES = [
  [/was cancel?led|booking has been cancel?led|(?:booking|reservation|order).{0,20}cancel|예약 ?취소|주문 ?취소/i, '예약 취소', '기사님과 일정에서도 빼 주세요.'],
  [/detail change|booking has (?:been )?changed|(?:booking|reservation).{0,20}(?:changed|updated|modified)|예약 ?변경/i, '예약 변경', '바뀐 날짜와 인원을 확인해 주세요.'],
  [/^(?:new )?(?:booking|reservation|order)\b ?(?:-|–|:|#|confirm|request|received)|^new (?:booking|reservation|order)\b|offer has been booked|(?:새|신규) ?(?:예약|주문)|예약(?:이)? ?(?:접수|확정|완료)/i, '새 예약', '판매 사이트에서 확정하고 기사님을 정해 주세요.'],
  [/new message|sent you a message|message from|question from|새 ?메시지|고객 ?문의/i, GUEST_WROTE, '판매 사이트에서 답해 주세요.'],
  [/new review|left (?:you )?a review|review from|새 ?(?:후기|리뷰)/i, '새 후기', '판매 사이트에서 읽고 답해 주세요.'],
];

const ASKS = /\b(?:quote|quotation|rfq|how much|cancel(?:lation)?|refund|reservation|itinerary)\b|\b(?:my|our|the|a) (?:booking|trip|tour|flight|group of)\b|\bpick(?:ed)? ?(?:me |us )?up (?:from|at|on)\b|견적|예약 ?(?:하|을|이|가능|문의)|취소|환불|얼마|予約|預訂|预订|见积|見積|取消|退款|报价/i;
const PITCH = /제휴 ?제안|협찬|제안 ?(?:드리|드립|드려)|제안차|파트너십 제안|입점|솔루션 ?제안|마케팅 (?:활용|대행)|정책자금|정부지원|지원금|지원사업|경영안정자금|엑스포|partnership (?:opportunit|proposal)|\bB2B\b|looking for partner agencies|\b(?:introduce|offer|present) our\b|\bFAM\b.{0,10}tour|familiari[sz]ation|\bdomain name\b|i own the domain|group accommodation|esim provider|guest post|sponsored post|backlink|collaborat(?:e|ion) proposal/i;
const AUTO_LOCAL = /^(?:no-?_?reply|do-?_?not-?_?reply|noreply|notifications?|notify|alerts?|mailer|bounce|automated|system|updates?)(?:[-_+.]|$)|no-?reply|do-?not-?reply/i;
/** 사람 이름 같은 주소에서 와도 자동 메일이다: "로그인 코드: 000000" */
const CODE_MAIL = /(?:코드|인증번호|\bcode)\D{0,6}\d{4,8}$|^\d{4,8} is your\b/i;
const AWAY = /^(?:automatic reply|auto(?:matic)?[- ]?(?:reply|response)|out of (?:the )?office|부재중|자동 ?(?:회신|응답|답장))/i;

const unescape = (text) => text.replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/[\u034f\u00ad\u200b-\u200f\u2060\ufeff]/g, '');
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function done(ring, group, line, title = '', body = '') {
  return { version: 1, ring, group, line: cut(line, 60), ...(title ? { title: cut(title, 60), body: cut(body, 280) } : {}) };
}
const GUEST_NOTE = [/^(?:customer|guest|travell?er)|@(?:[\w-]+\.)*(?:reply|guest|messages?)\./i, /^\s*re\s*:/i];
const GUEST = Object.freeze({ version: 1, ring: 'now', group: 'guest' });

function fromService(service, address, subject, text, promo, now) {
  const { name } = service;
  const short = name.replace(/\(.+\)$/, '');
  const open = service.site ? '그곳 사이트를 직접 열어' : `${short}${/[가-힣]$/.test(short) && (short.charCodeAt(short.length - 1) - 0xac00) % 28 ? '을' : '를'} 직접 열어`;
  const full = `${subject}\n${text}`;
  if (service.shop && !SALE.test(subject)) {
    const hit = SHOP_RULES.find(([re]) => re.test(subject) || (AUTO_LOCAL.test(address) && !promo && /offer has been booked|booking has/.test(re.source) && re.test(text)))
      || (GUEST_NOTE[0].test(address) || GUEST_NOTE[1].test(subject) ? SHOP_RULES.find(([, what]) => what === GUEST_WROTE) : null);
    if (hit) {
      const date = dateIn(/\bDate:? .{0,60}/.exec(text)?.[0] || '');
      const day = date ? koDates(date, now) : '';
      return done('now', hit[1] === GUEST_WROTE ? 'guest' : 'shop', `${name} · ${hit[1]}`, `${name} · ${hit[1]}`, [day ? `투어 날짜: ${day}` : '', hit[2]].filter(Boolean).join('\n'));
    }
  }
  const context = { subject, text: full, open, now, shop: service.shop === true, sale: SALE.test(subject) };
  for (const [where, re, build] of RULES) {
    if (!re.test(where === 'all' ? full : subject)) continue;
    const found = build(context);
    if (!found) continue;
    const said = service.subject ? plainSubject(subject) : '';
    const title = `${name} · ${found.what}`;
    const amount = amountIn(full);
    return done(found.ring, 'service', found.ring === 'later' && said ? `${name} · ${join(said, amount)}` : title, found.ring === 'now' ? title : '', [found.said ? said : '', found.body].filter(Boolean).join('\n'));
  }
  if (promo || BULK_SENDER.test(address)) return done('list', 'service', `${name} · 소식`);
  const said = service.subject ? plainSubject(subject) : '';
  return done('now', 'service', `${name} · ${said || '새 메일'}`, `${name}에서 온 메일`, said ? `${said}\n할 일이 있는지 열어서 확인해 주세요.` : '제목만으로는 무슨 일인지 고르지 못했어요. 할 일이 있는지 열어서 확인해 주세요.');
}

/**
 * @param {{ sender?: string, subject?: string, snippet?: string, labelIds?: string[], reply?: object, chosen?: boolean }} mail
 *   reply = normalizeCompanyGmailReplyHeaders 의 결과, chosen = 운영자가 손으로 표식을 붙인 메일(늘 울린다)
 */
export function sortMail({ sender, subject: rawSubject, snippet, labelIds, reply, chosen = false } = {}, now = Date.now()) {
  try {
    const subject = unescape(str(rawSubject)).trim();
    const text = unescape(str(snippet));
    const labels = Array.isArray(labelIds) ? labelIds : [];
    const flags = reply && typeof reply === 'object' ? reply : {};
    const address = senderAddress(sender);
    const sorted = sortOne({ subject, text, labels, flags, address, now });
    if (!chosen || sorted.ring === 'now') return sorted;
    return done('now', sorted.group, sorted.line, sorted.line, '업무문의로 표시해 두신 메일이에요. 열어서 확인해 주세요.');
  } catch { return null; }
}

function sortOne({ subject, text, labels, flags, address, now }) {
  const promo = labels.includes('CATEGORY_PROMOTIONS');
  if (!address) return GUEST;
  if (labels.includes('SENT') || OWN.test(address)) return done('list', 'own', '우리가 보낸 메일');
  if (/^(?:mailer-daemon|postmaster)@/.test(address)) {
    return /delay|incomplete|지연/i.test(subject) ? done('later', 'bounce', '보낸 메일이 늦어지고 있어요')
      : done('now', 'bounce', '보낸 메일이 되돌아옴', '보낸 메일이 되돌아왔어요', '받는 주소가 틀렸을 수 있어요. 누구에게 보낸 메일인지 열어서 확인하고 다시 보내 주세요.');
  }
  const service = serviceOf(address);
  if (service && !(service.people && !AUTO_LOCAL.test(address) && flags.noReply !== true && ASKS.test(subject))) return fromService(service, address, subject, text, promo, now);
  if (AWAY.test(subject)) return done('later', 'auto', '부재중 자동 답장');
  const full = `${subject}\n${text}`;
  const replying = /^\s*(?:re|답장|回复|返信)\s*:/i.test(subject) || (Array.isArray(flags.references) && flags.references.length > 0);
  const automatic = flags.autoSubmitted === true || flags.noReply === true || AUTO_LOCAL.test(address) || CODE_MAIL.test(subject);
  if (automatic) {
    const sorted = fromService({ name: siteName(address), site: true }, address, subject, text, promo, now);
    // 모르는 곳의 자동 메일이라도 묻는 말이 있으면 손님 글을 옮겨 준 것일 수 있다.
    return sorted.ring === 'list' && !promo && ASKS.test(full)
      ? done('now', 'service', `${siteName(address)} · 새 메일`, `${siteName(address)}에서 온 메일`, '예약이나 견적 이야기가 적혀 있어요. 손님 문의인지 열어서 확인해 주세요.') : sorted;
  }
  if (/\(광고\)/.test(subject)) return done('list', 'ad', '광고');
  // 사람이 쓴 듯한 메일. 이어지는 대화이거나 묻는 말이 있으면 무엇이든 울린다.
  if (replying || ASKS.test(full)) return GUEST;
  if (PITCH.test(full)) return done('later', 'pitch', '제휴·영업 제안');
  if (promo && flags.listHeader === true) return done('list', 'ad', '광고');
  if (flags.listHeader === true && (SALE.test(subject) || NEWS.test(subject))) return done('list', 'ad', '소식·설문');
  return GUEST;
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
    body: [...rows.slice(0, DIGEST_LINES), more ? `그 밖에 ${more}통` : '', listed ? `광고·소식 ${listed}통은 목록에만 있어요.` : ''].filter(Boolean).join('\n'), path: '/admin/ai-center' };
}
