/**
 * Privacy policy versions (2026-11-20).
 *
 * 🔴 PRIVACY_EFFECTIVE_DATE is the day the text in Privacy.tsx takes effect, in Korea time. When the change
 *    goes live, set it to the production release date + 7 days (operator decision 2026-11-20). Until that
 *    day the page shows an upcoming-change notice; every older version in PREVIOUS_VERSIONS stays readable on the page.
 *    Next change: freeze the current Privacy.tsx CONTENT into its own file (like privacy20261130.ts) and put it first below,
 *    and write the date that is in PRIVACY_EFFECTIVE_DATE now ('2026-12-17') as the old first entry's nextEffective.
 *    2026-12-04: the 30-day admin delete copy row joined the pending revision, so the date moved 2026-12-10 → 2026-12-14
 *    (that row's release date + 7 days or later; release must be on or before 2026-12-07 in Korea, else move it again).
 *    The 11/30 version simply applies four days longer.
 *    2026-12-07: the inquiry/email sorting and reply-drafting AI wording (articles 5, 6, 12) joined the same pending revision.
 *    2026-12-08: the WhatsApp support inbox wording (articles 1, 3, 5, 6, 12) joined the same pending revision, so the date
 *    moved 2026-12-14 → 2026-12-16 (release assumed 2026-12-09 in Korea + 7 days). The 11/30 version applies two days longer.
 *    2026-12-10: the map background wording (CARTO now, OpenFreeMap for the new background; articles 5, 6 and 12) joined the
 *    same pending revision (operator 2026-12-10 "지금 넣기", knowing the WhatsApp support start moves with it), so the date
 *    moved 2026-12-16 → 2026-12-17 (release 2026-12-10 in Korea + 7 days). The 11/30 version applies one day longer.
 *    It went live 2026-12-10, so 2026-12-17 is final (no more "release day + 7 days" for this revision; see 2026-12-13).
 *    2026-12-13 (#1555): the must-visit links (articles 1, 5, 6, 12), the mail companies (Resend, Namecheap), Google Wallet
 *    pass items, the partner accommodation code (?stay=, #1563, articles 1 and 2), and in article 9
 *    the internal management plan and 2-step verification on the Google accounts used for admin sign-in joined this same
 *    2026-12-17 revision (operator 2026-12-13 "그냥 당겨도 된다": these rows get less than 7 days' notice, knowingly).
 *    The date stays 2026-12-17. LINK_PLACES_OPEN_DATE here and in api/link-places.js is the same day; at the next change
 *    do not touch it. #1563 keeps its server switch off until this revision applies.
 *    2026-12-19: the 2026-12-17 text is frozen as privacy20261217.ts. The new revision (Discord notifications in articles 5 and 6;
 *    dispatch requests to one or several rental car companies by a messenger such as KakaoTalk, items and retention in article 7)
 *    takes effect 2026-12-27 (release 2026-12-20 in Korea + 7 days). LINK_PLACES_OPEN_DATE stays 2026-12-17 (see below).
 *    2026-12-20: visit counting without cookies (Vercel Web Analytics; articles 5, 6, 10, 12) joined this same pending revision
 *    (operator 2026-12-20). It must be live on 2026-12-20 in Korea, else it misses the 7 days. VISIT_COUNT_START in
 *    src/lib/visitCount.ts is the same day, written out there; at the next change do not touch it.
 *    2026-12-21: unpaid Concert Private Van orders (hotel name and address, phone number, member email; article 3, own row: until 1 month after the show,
 *    operator 2026-12-21) joined this same pending revision when the van opened with the new design (operator 2026-12-21: opening before
 *    7 days of notice, knowingly, like 2026-12-13). The date stays 2026-12-27 because VISIT_COUNT_START and the cookie notice
 *    already promise it; that row gets 6 days of notice.
 *    2026-12-23: the WhatsApp user ID of guests who use a username (articles 1, 3, 6) joined this same pending revision
 *    (operator 2026-12-23 "12월 27일부터 받기", knowingly: less than 7 days of notice). USERNAME_SENDERS_OPEN_DATE in
 *    api/_shared/whatsapp-inbox.js is the same day, written out there; at the next change do not touch it.
 *    2026-12-25: the 2026-12-27 text is frozen as privacy20261227.ts. The new revision (the dispatch page for invited drivers and partner
 *    companies, Apple Inc., retention of driver records; articles 1, 2, 3, 5, 6, 7, 10, 12) is a DRAFT: '2027-01-04' assumes a release on
 *    2026-12-28 in Korea. 🔴 On the release day set PRIVACY_EFFECTIVE_DATE to that day + 7. Do not release before 2026-12-27: the page
 *    announces one upcoming revision at a time. The runtime flag dispatch_app_enabled stays off until this revision applies, and the
 *    code of claude/dispatch-consent-20261225 (agreement, deletion periods) must be live by then, because articles 1 and 3 describe it.
 *    2026-12-26: automatic replies to emails and quote inquiries (articles 1, 3, 5, 6, 12) joined this same draft (operator 2026-12-26 "처리방침에 함께 넣기").
 *    2026-12-27: the driver's mobile number emailed to the guest the day before (articles 1, 2, 3, 6, 7, 10, 12) joined this same draft
 *    (operator 2026-12-27; the drivers were told that day). The runtime flag guest_day_before_enabled stays off until this revision applies.
 *    2026-12-27: the WhatsApp start button went live with the 2026-12-27 text (#1757), so privacy20261227.ts was frozen again from main 80c4bedf.
 *    🔴 When the date here changes, the email and inquiry openDate in api/_shared/auto-reply-center.js (#1732) must be the same day.
 */
import { PRIVACY_20261130 } from './privacy20261130';
import { PRIVACY_20261217 } from './privacy20261217';
import { PRIVACY_20261227 } from './privacy20261227';

export const PRIVACY_EFFECTIVE_DATE = '2027-01-04';

const LOCALES = { en: 'en-US', ko: 'ko-KR', ja: 'ja-JP', zh: 'zh-CN' } as const;
export type PolicyLang = keyof typeof LOCALES;

/** 'YYYY-MM-DD' plus dayOffset days, written the way each language writes a date (November 27, 2026 / 2026년 11월 27일 / 2026年11月27日). */
export function formatPolicyDate(iso: string, lang: PolicyLang, dayOffset = 0): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + dayOffset)).toLocaleDateString(LOCALES[lang], {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** True while it is still before the effective date in Korea (UTC+9, no daylight saving time). */
export function isRevisionPending(now: Date = new Date(), effective: string = PRIVACY_EFFECTIVE_DATE): boolean {
  const todayInKorea = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return todayInKorea < effective;
}

/**
 * "가고 싶은 곳 링크" 칸 스위치 (꼭 갈 곳 1차 A5, 2026-12-09). 이 날 한국 시각 0시에 운영 화면에 칸이 열린다.
 * 글자 그대로 적는다 — PRIVACY_EFFECTIVE_DATE 를 가리키면 다음 개정 대기 때 칸이 다시 숨는다.
 * 서버 짝 = api/link-places.js LINK_PLACES_OPEN_DATE — 두 값은 같아야 한다(시험이 잠금). 값 = 이 칸을 적은 2026-12-17 판의 시행일(운영자 2026-12-13).
 */
export const LINK_PLACES_OPEN_DATE = '2026-12-17';

const PRODUCTION_HOSTS = new Set(['cocotripkr.com', 'www.cocotripkr.com']);

/**
 * 링크 칸을 그릴지. 운영 주소면 발효일(한국 시각)부터, 미리보기·localhost 는 늘 연다.
 * 주소를 모를 때(빌드 때 미리 그리기)는 닫는다 — 발효 전 운영 HTML 에 칸이 실리지 않게.
 */
export function isLinkPlacesOpen(
  now: Date = new Date(),
  hostname: string = typeof window === 'undefined' ? '' : window.location.hostname,
): boolean {
  if (!hostname) return false;
  if (!PRODUCTION_HOSTS.has(hostname.toLowerCase())) return true;
  return !isRevisionPending(now, LINK_PLACES_OPEN_DATE);
}

/** The policy as published before 2026-11-30 (origin/main 1a10f616), word for word. Do not edit. */
export const PREVIOUS_PRIVACY = {
  en: {
    pageTitle: 'Privacy Policy',
    articles: [
      {
        title: 'Article 1 (Collected Personal Information)',
        body: "주식회사 코코트립 (COCOTRIP, hereinafter referred to as the 'Company') is collecting the following personal information to provide smooth customer consultation and services.",
        list: [
          'Required Items: Full name, contact number (phone number), email address',
          'Optional Items: (For airport pickup) Flight number, other additional requests',
          'Automatically Collected: Service use record, access log, cookie, access IP information',
        ],
      },
      {
        title: 'Article 2 (Purpose of Processing Personal Information)',
        body: "'The Company' uses the collected personal information for the following purposes:",
        list: [
          'Implementation of contracts related to providing travel services and payment settlement',
          'Securing smooth communication channels such as customer consultation and complaint handling',
          'Developing new services, providing customized services, and guidance on event information',
        ],
      },
      {
        title: 'Article 3 (Retention and Use Period of Personal Information)',
        body: "In principle, after the purpose of collecting and using personal information is achieved, the information is destroyed without delay. However, if it is necessary to preserve it according to the provisions of relevant laws, 'the Company' keeps member information for a certain period set by the relevant laws as follows:",
        list: [
          'Records on contracts or withdrawal of subscription: 5 years (Act on Consumer Protection in Electronic Commerce, etc.)',
          'Records on payment and supply of goods: 5 years (Act on Consumer Protection in Electronic Commerce, etc.)',
          'Records on consumer complaints or dispute handling: 3 years (Act on Consumer Protection in Electronic Commerce, etc.)',
        ],
      },
      {
        title: 'Article 4 (Personal Information Protection Officer)',
        body: "'The Company' has designated relevant departments and personal information protection officers as follows to protect customers' personal information and handle complaints related to personal information.",
        contacts: [
          { label: 'Protection Officer', value: 'Kim Hyemi' },
          { label: 'Email', value: 'cocotripkr@gmail.com' },
        ],
        footer: 'If you need advice or report other privacy infringements, please contact the following organizations:',
        footerList: [
          'Privacy Infringement Reporting Center (privacy.kisa.or.kr / 118)',
          "Cyber Investigation Department of the Supreme Prosecutor's Office (www.spo.go.kr / 1301)",
          'Cyber Safety Bureau of the National Police Agency (cyberbureau.police.go.kr / 182)',
        ],
      },
    ],
  },
  ko: {
    pageTitle: '개인정보처리방침',
    articles: [
      {
        title: '제1조 (수집하는 개인정보 항목)',
        body: "주식회사 코코트립(이하 '회사')은 원활한 고객 상담 및 서비스 제공을 위해 아래와 같은 개인정보를 수집하고 있습니다.",
        list: [
          '필수항목: 성명, 연락처(전화번호), 이메일 주소',
          '선택항목: (공항 픽업 시) 항공편명, 기타 추가 요청사항',
          '자동 수집: 서비스 이용기록, 접속 로그, 쿠키, 접속 IP 정보',
        ],
      },
      {
        title: '제2조 (개인정보 처리 목적)',
        body: "'회사'는 수집한 개인정보를 다음 목적으로 사용합니다:",
        list: [
          '여행 서비스 제공에 따른 계약 이행 및 대금 정산',
          '고객 상담 및 민원 처리 등 원활한 의사소통 경로 확보',
          '신규 서비스 개발, 맞춤형 서비스 제공 및 이벤트 정보 안내',
        ],
      },
      {
        title: '제3조 (개인정보 보유 및 이용 기간)',
        body: "원칙적으로 개인정보의 수집 및 이용 목적이 달성된 후에는 해당 정보를 지체 없이 파기합니다. 다만, 관계 법령의 규정에 의하여 보존할 필요가 있는 경우 '회사'는 아래와 같이 관계 법령에서 정한 일정 기간 동안 회원 정보를 보관합니다:",
        list: [
          '계약 또는 청약철회에 관한 기록: 5년 (전자상거래 등에서의 소비자 보호에 관한 법률)',
          '대금 결제 및 재화 등의 공급에 관한 기록: 5년 (전자상거래 등에서의 소비자 보호에 관한 법률)',
          '소비자 불만 또는 분쟁 처리에 관한 기록: 3년 (전자상거래 등에서의 소비자 보호에 관한 법률)',
        ],
      },
      {
        title: '제4조 (개인정보 보호책임자)',
        body: "'회사'는 고객의 개인정보를 보호하고 개인정보와 관련한 불만을 처리하기 위하여 아래와 같이 관련 부서 및 개인정보보호 책임자를 지정하고 있습니다.",
        contacts: [
          { label: '보호책임자', value: '김혜미' },
          { label: '이메일', value: 'cocotripkr@gmail.com' },
        ],
        footer: '기타 개인정보 침해에 대한 상담이나 신고가 필요하신 경우 아래 기관에 문의하시기 바랍니다:',
        footerList: [
          '개인정보 침해신고센터 (privacy.kisa.or.kr / 118)',
          '대검찰청 사이버수사과 (www.spo.go.kr / 1301)',
          '경찰청 사이버안전국 (cyberbureau.police.go.kr / 182)',
        ],
      },
    ],
  },
  ja: {
    pageTitle: 'プライバシーポリシー',
    articles: [
      {
        title: '第1条（収集する個人情報）',
        body: "주식회사 코코트립（COCOTRIP、以下「当社」）は、円滑なカスタマーサポートおよびサービス提供のため、以下の個人情報を収集しています。",
        list: [
          '必須項目：氏名、連絡先（電話番号）、メールアドレス',
          '任意項目：（空港送迎の場合）フライト番号、その他の追加リクエスト',
          '自動収集：サービス利用記録、アクセスログ、Cookie、接続IPアドレス',
        ],
      },
      {
        title: '第2条（個人情報の利用目的）',
        body: "当社は収集した個人情報を以下の目的で使用します：",
        list: [
          '旅行サービス提供に関する契約の履行および代金決済',
          'カスタマーサポートおよび苦情処理など円滑なコミュニケーションチャネルの確保',
          '新サービスの開発、カスタマイズサービスの提供、イベント情報のご案内',
        ],
      },
      {
        title: '第3条（個人情報の保有および利用期間）',
        body: "原則として、個人情報の収集および利用目的が達成された後は、当該情報を遅滞なく破棄します。ただし、関係法令の規定により保存する必要がある場合、当社は以下のとおり関係法令が定める一定期間、会員情報を保管します：",
        list: [
          '契約または申込撤回に関する記録：5年（電子商取引等における消費者保護に関する法律）',
          '代金決済および財貨等の供給に関する記録：5年（電子商取引等における消費者保護に関する法律）',
          '消費者の苦情または紛争処理に関する記録：3年（電子商取引等における消費者保護に関する法律）',
        ],
      },
      {
        title: '第4条（個人情報保護責任者）',
        body: "当社はお客様の個人情報を保護し、個人情報に関する苦情を処理するため、以下のとおり関連部門および個人情報保護責任者を指定しています。",
        contacts: [
          { label: '保護責任者', value: 'Kim Hyemi' },
          { label: 'メール', value: 'cocotripkr@gmail.com' },
        ],
        footer: 'その他の個人情報侵害に関するご相談や通報が必要な場合は、以下の機関にお問い合わせください：',
        footerList: [
          '個人情報侵害申告センター (privacy.kisa.or.kr / 118)',
          '大検察庁サイバー捜査課 (www.spo.go.kr / 1301)',
          '警察庁サイバー安全局 (cyberbureau.police.go.kr / 182)',
        ],
      },
    ],
  },
  zh: {
    pageTitle: '隐私政策',
    articles: [
      {
        title: '第一条（收集的个人信息）',
        body: '주식회사 코코트립（COCOTRIP，以下简称"本公司"）为提供顺畅的客户咨询及服务，收集以下个人信息。',
        list: [
          '必填项目：姓名、联系方式（电话号码）、电子邮箱',
          '选填项目：（机场接机时）航班号、其他附加需求',
          '自动收集：服务使用记录、访问日志、Cookie、访问IP信息',
        ],
      },
      {
        title: '第二条（个人信息处理目的）',
        body: "本公司将收集的个人信息用于以下目的：",
        list: [
          '履行与旅行服务提供相关的合同及结算',
          '确保客户咨询及投诉处理等顺畅沟通渠道',
          '开发新服务、提供定制化服务及活动信息通知',
        ],
      },
      {
        title: '第三条（个人信息保留及使用期间）',
        body: "原则上，在个人信息的收集和使用目的达成后，将立即销毁相关信息。但如因相关法律法规需要保存，本公司将按以下规定期限保留会员信息：",
        list: [
          '合同或撤销订阅的记录：5年（电子商务中的消费者保护法等）',
          '付款及商品供应记录：5年（电子商务中的消费者保护法等）',
          '消费者投诉或争议处理记录：3年（电子商务中的消费者保护法等）',
        ],
      },
      {
        title: '第四条（个人信息保护负责人）',
        body: "本公司为保护客户个人信息并处理与个人信息相关的投诉，指定了以下部门及个人信息保护负责人。",
        contacts: [
          { label: '保护负责人', value: 'Kim Hyemi' },
          { label: '电子邮箱', value: 'cocotripkr@gmail.com' },
        ],
        footer: '如需咨询或举报其他隐私侵权行为，请联系以下机构：',
        footerList: [
          '个人信息侵害举报中心 (privacy.kisa.or.kr / 118)',
          '大检察厅网络调查部 (www.spo.go.kr / 1301)',
          '警察厅网络安全局 (cyberbureau.police.go.kr / 182)',
        ],
      },
    ],
  },
};

/** Older versions, newest first. Each applied until the day before `nextEffective` (Korea time). */
export const PREVIOUS_VERSIONS = [
  { nextEffective: PRIVACY_EFFECTIVE_DATE, text: PRIVACY_20261227 },
  { nextEffective: '2026-12-27', text: PRIVACY_20261217 },
  { nextEffective: '2026-12-17', text: PRIVACY_20261130 },
  { nextEffective: '2026-11-30', text: PREVIOUS_PRIVACY },
];
