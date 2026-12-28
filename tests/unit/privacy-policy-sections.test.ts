/**
 * The privacy policy carries the articles Korean law expects (destruction, entrustment, overseas
 * transfer, provision to third parties, data subject rights, safety measures, cookies, policy
 * changes) in all four languages, with the same article order, the same overseas recipients and
 * one effective date taken from privacyVersions.ts (operator decisions 2026-11-20). The text is
 * read from the source the way legal-docs-trade-name.test.ts does; the rendered page is checked in
 * privacy-policy-page.component.test.tsx.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LINK_PLACES_OPEN_DATE, PREVIOUS_PRIVACY, PREVIOUS_VERSIONS, PRIVACY_EFFECTIVE_DATE, formatPolicyDate, isRevisionPending } from '../../src/pages/privacyVersions';
import { LINK_PLACES_OPEN_DATE as SERVER_LINK_PLACES_OPEN_DATE } from '../../api/link-places.js';
import { VISIT_COUNT_START } from '../../src/lib/visitCount';
import { USERNAME_SENDERS_OPEN_DATE } from '../../api/_shared/whatsapp-inbox.js';
import { PRIVACY_20261130 } from '../../src/pages/privacy20261130';
import { PRIVACY_20261217 } from '../../src/pages/privacy20261217';
import { PRIVACY_20261227 } from '../../src/pages/privacy20261227';

const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');
const src = read('src/pages/Privacy.tsx');
const count = (needle: string) => src.split(needle).length - 1;

// File order is en, ko, ja, zh. Each language lists 12 articles in this order.
const TITLES: Record<string, string[]> = {
  en: [
    'Article 1 (Collected Personal Information)',
    'Article 2 (Purpose of Processing Personal Information)',
    'Article 3 (Retention and Use Period of Personal Information)',
    'Article 4 (Procedure and Method of Destroying Personal Information)',
    'Article 5 (Entrustment of Personal Information Processing)',
    'Article 6 (Overseas Transfer of Personal Information)',
    'Article 7 (Provision of Personal Information to Third Parties)',
    'Article 8 (Rights and Obligations of Data Subjects and How to Exercise Them)',
    'Article 9 (Measures to Ensure the Safety of Personal Information)',
    'Article 10 (Installation, Operation and Refusal of Cookies and Other Automatic Collection Tools)',
    'Article 11 (Personal Information Protection Officer)',
    'Article 12 (Changes to This Privacy Policy)',
  ],
  ko: [
    '제1조 (수집하는 개인정보 항목)',
    '제2조 (개인정보 처리 목적)',
    '제3조 (개인정보 보유 및 이용 기간)',
    '제4조 (개인정보의 파기 절차 및 방법)',
    '제5조 (개인정보 처리업무의 위탁)',
    '제6조 (개인정보의 국외 이전)',
    '제7조 (개인정보의 제3자 제공)',
    '제8조 (정보주체의 권리·의무 및 행사 방법)',
    '제9조 (개인정보의 안전성 확보 조치)',
    '제10조 (쿠키 등 개인정보 자동 수집 장치의 설치·운영 및 거부)',
    '제11조 (개인정보 보호책임자)',
    '제12조 (개인정보처리방침의 변경)',
  ],
  ja: [
    '第1条（収集する個人情報）',
    '第2条（個人情報の利用目的）',
    '第3条（個人情報の保有および利用期間）',
    '第4条（個人情報の破棄の手続きおよび方法）',
    '第5条（個人情報の処理業務の委託）',
    '第6条（個人情報の国外移転）',
    '第7条（個人情報の第三者提供）',
    '第8条（情報主体の権利・義務およびその行使方法）',
    '第9条（個人情報の安全性確保措置）',
    '第10条（Cookieなど個人情報の自動収集装置の設置・運用および拒否）',
    '第11条（個人情報保護責任者）',
    '第12条（プライバシーポリシーの変更）',
  ],
  zh: [
    '第一条（收集的个人信息）',
    '第二条（个人信息处理目的）',
    '第三条（个人信息保留及使用期间）',
    '第四条（个人信息的销毁程序及方法）',
    '第五条（个人信息处理业务的委托）',
    '第六条（个人信息的跨境转移）',
    '第七条（向第三方提供个人信息）',
    '第八条（信息主体的权利、义务及行使方法）',
    '第九条（个人信息安全保障措施）',
    '第十条（Cookie等个人信息自动收集装置的设置、运营及拒绝）',
    '第十一条（个人信息保护负责人）',
    '第十二条（隐私政策的变更）',
  ],
};

// Overseas recipients (article 6): [name, contact, times named, times the contact appears]. Each is named in
// article 5 and article 6 of every language (8 times) with its contact once per language (4 times); Google LLC
// has two more article 6 rows, for Gemini (the AI used when Claude is unavailable) and for Google Wallet, and
// article 7 names it as the recipient of the Wallet pass (Google also uses it for its own services, so it is a
// provision, not entrustment); the article 12 history of the 2026-12-17 revision names its article 6 row once per
// language (it now points to article 4's backup and deleted-file periods) (24 and 12).
const RECIPIENTS: Array<[string, string, number, number]> = [
  ['Google LLC', 'googlekrsupport@google.com', 24, 12],
  ['Anthropic PBC', 'privacy@anthropic.com', 8, 4],
  ['Vercel Inc.', 'privacy@vercel.com', 8, 4],
  ['PayPal Pte. Ltd.', 'skrprivacy@paypal.com', 8, 4],
  ['Inngest Inc.', 'hello@inngest.com', 8, 4],
  ['Functional Software, Inc.', 'compliance@sentry.io', 8, 4],
  ['Telegram Messenger Inc.', 'edpo.com/telegram-gdpr-data-request', 8, 4],
  ['PostHog Inc.', 'privacy@posthog.com', 8, 4],
  // 2026-12-17 revision: WhatsApp LLC also carries the WhatsApp support inbox (articles 5 and 6), on top of its
  // messenger line in article 6 — 3 per language.
  ['WhatsApp LLC', 'whatsapp.com/legal/privacy-policy', 12, 4],
  // 2026-12-17 revision: the map background companies. Article 5 names the services (CARTO, OpenFreeMap) in its route
  // search and maps line; the company name and contact are in the article 6 row only — 1 per language.
  ['CartoDB Inc.', 'legal@carto.com', 4, 4],
  ['Hyperknot Software Kft.', 'info@openfreemap.org', 4, 4],
];

// Companies behind the messengers the 'Company' contacts customers through (article 6), once per language.
// WhatsApp LLC is counted with the recipients above.
const MESSENGERS = [
  'Kakao Corp.',
  'LY Corporation',
  'WeChat International Pte. Ltd.',
  'Shenzhen Tencent Computer Systems Company Limited',
];

// How each language quotes a button name in running text.
const QUOTES = [
  ['ko', (l: string) => `'${l}'`],
  ['en', (l: string) => `'${l}'`],
  ['ja', (l: string) => `「${l}」`],
  ['zh', (l: string) => `"${l}"`],
] as const;
const cookieBanner = (lang: string) => JSON.parse(read(`src/i18n/locales/${lang}.json`)).cookieBanner;

describe('privacy policy articles', () => {
  it('every language lists the same 12 articles in the same order', () => {
    const titles = [...src.matchAll(/title: '([^']+)'/g)].map((m) => m[1]);
    expect(titles).toEqual([...TITLES.en, ...TITLES.ko, ...TITLES.ja, ...TITLES.zh]);
  });

  it.each(RECIPIENTS)('%s is named in articles 5 and 6 of every language, with its contact', (name, contact, named, contacts) => {
    expect(count(name)).toBe(named);
    expect(count(contact)).toBe(contacts);
  });

  // Inquiry and email sorting and reply drafting go to Claude first and Gemini when Claude is unavailable (operator
  // decision 2026-12-07; the items are what Brain really sends). Purpose wording: article 5 Google + Anthropic and
  // article 6 Anthropic + Gemini rows = 4 per language (the closing bracket after it keeps the article 12 sentence
  // from being counted); the item wording (sender name and email address) is in the article 6 Anthropic row once.
  // 2026-12-09 (must-visit links): "finding places in pasted links" sits between that wording and the bracket.
  it.each([
    ['en', 'sorting inquiries and emails, drafting replies and choosing the prepared answer for automatic replies, finding the places named in links or shop names you paste (', 'sender name and email address, subject and content'],
    ['ko', '문의·메일 분류, 답장 초안 작성과 자동 답장에 쓸 안내 고르기, 손님이 붙여 넣은 링크·가게 이름에서 장소 찾기(', '보낸 사람 이름·이메일 주소, 제목, 내용'],
    ['ja', 'お問い合わせ・メールの分類、返信の下書き作成と自動返信に使う案内の選択、お客様が貼り付けたリンク・店名からの場所の検索（', '送信者の氏名・メールアドレス、件名、内容'],
    ['zh', '咨询及邮件的分类、回复草稿的撰写及自动回复所用说明的选择、从您粘贴的链接或店名中查找地点（', '发件人姓名及电子邮箱、标题、内容'],
  ])('articles 5 and 6 name inquiry and email sorting and reply drafting in every language (%s)', (_lang, purpose, items) => {
    expect(count(purpose)).toBe(4);
    expect(count(items)).toBe(1);
  });

  // Must-visit links (2026-12-09, api/link-places.js): the pasted text goes to the AI (Claude first, Gemini when Claude is
  // unavailable) = purpose in article 5 Google + Anthropic and article 6 Anthropic + Gemini rows (4 per language), the item in
  // the article 6 Anthropic row once; the outside requests (link previews, Naver search) and "not stored" in the article 5
  // footer once; the saved places in article 1 and the article 6 Inngest row (they ride the planner intent to the worker,
  // api/_ai_core/inngestDispatch.js) = twice. Never a word that the places are put into the itinerary.
  it.each([
    ['en', 'finding the places named in links or shop names you paste', 'the links and text you paste (video titles, descriptions and captions) and shop names you type', 'Must-visit places: to read a link you paste', 'must-visit places you add (place name, address and map location)', 'the link and text you paste are not stored'],
    ['ko', '손님이 붙여 넣은 링크·가게 이름에서 장소 찾기', '손님이 붙여 넣은 링크·글(영상 제목·설명·캡션)과 적은 가게 이름', '꼭 갈 곳: 손님이 붙여 넣은 링크를 읽으려고', '꼭 갈 곳으로 넣은 장소(이름·주소·지도 위치)', '붙여 넣은 링크와 글은 저장하지 않습니다'],
    ['ja', 'お客様が貼り付けたリンク・店名からの場所の検索', 'お客様が貼り付けたリンク・文章（動画のタイトル・説明・キャプション）と入力した店名', '必ず行く場所：お客様が貼り付けたリンクを読み取るため', '「必ず行く場所」に入れた場所（名前・住所・地図上の位置）', '貼り付けたリンクと文章は保存しません'],
    ['zh', '从您粘贴的链接或店名中查找地点', '您粘贴的链接和文字（视频标题、说明及帖子文案）以及您输入的店名', '必去地点：为读取您粘贴的链接', '加入“必去地点”的地点（名称、地址、地图位置）', '也不保存您粘贴的链接和文字'],
  ])('must-visit links: articles 1, 5 and 6 name the pasted text, the AI use and the outside requests (%s)', (_lang, purpose, items, footer, saved, notStored) => {
    expect(count(purpose)).toBe(4);
    expect(count(items)).toBe(1);
    expect(count(footer)).toBe(1);
    expect(count(saved)).toBe(2);
    expect(count(notStored)).toBe(1); // the article 5 footer; the notice that also said it is in the frozen 2026-12-17 text
  });

  // #1555 revision bundle (2026-12-12), one place each per language unless said otherwise:
  // (나) Resend sends the automatic booking emails, Namecheap forwards mail sent to @cocotripkr.com to the company Gmail
  //      (shared note resend-privacy-lines-and-manual-table v3.1): an article 5 line and an article 6 row each.
  // (라) dropped 2026-12-13: since #1582 no AI writes booking confirmation emails or vouchers (fixed template in
  //      api/_send-email.js), so the policy no longer names that purpose or its booking details (locked below).
  // (다) The Google Wallet pass shows the pickup or start time and, for estimate-priced bookings, the reconciliation notice
  //      (api/_create-wallet-pass.js): the article 6 wallet row. The wallet mail line says the same (api/_send-email.js).
  it.each([
    ['en', 'Plus Five Five, Inc. (Resend): Sending automatic emails', "['Plus Five Five, Inc. — Resend (support@resend.com)', 'USA'", 'Namecheap, Inc.: Forwarding emails', "['Namecheap, Inc. — Email forwarding (dpo@namecheap.com)', 'USA'", 'pickup or start time (if chosen), the estimate-based pricing reconciliation notice (estimate-priced bookings only)'],
    ['ko', 'Plus Five Five, Inc.(Resend): 예약 안내 메일 등 자동 메일 발송', "['Plus Five Five, Inc. — Resend (support@resend.com)', '미국'", "Namecheap, Inc.: '회사' 도메인", "['Namecheap, Inc. — 메일 전달 (dpo@namecheap.com)', '미국'", '픽업·출발 시각(고른 경우), 추정가 정산 안내(추정가로 결제한 예약만)'],
    ['ja', 'Plus Five Five, Inc.（Resend）：予約案内メール', "['Plus Five Five, Inc. — Resend（support@resend.com）', '米国'", 'Namecheap, Inc.：当社ドメイン', "['Namecheap, Inc. — メール転送（dpo@namecheap.com）', '米国'", 'お迎え・出発の時刻（選んだ場合）、見積もりベース料金の精算のご案内（見積もり料金のご予約のみ）'],
    ['zh', 'Plus Five Five, Inc.（Resend）：发送预订通知邮件', "['Plus Five Five, Inc. — Resend（support@resend.com）', '美国'", 'Namecheap, Inc.：将发送至', "['Namecheap, Inc. — 邮件转发（dpo@namecheap.com）', '美国'", '接送或出发时间（如已选择）、预估价结算说明（仅限按预估价支付的预订）'],
  ])('revision bundle: mail companies and wallet pass items (%s)', (_lang, resend5, resend6, namecheap5, namecheap6, wallet) => {
    for (const line of [resend5, resend6, namecheap5, namecheap6, wallet]) expect(count(line), line).toBe(1);
  });

  // (라) stays out: no language may say again that AI writes booking confirmation emails or vouchers.
  it('no language says AI writes booking confirmation emails or vouchers (#1582 uses a fixed template)', () => {
    for (const phrase of ['confirmation emails and vouchers', '확인 메일·바우처', '확인 메일과 바우처', '予約確認メール・バウチャー', '予約確認メールとバウチャー', '预订确认邮件及凭证']) {
      expect(count(phrase), phrase).toBe(0);
    }
  });

  // Article 6 "how to refuse": Namecheap gets mail only when a guest writes to @cocotripkr.com, so writing to the company
  // Gmail instead keeps it there, with no limit on the service (independent review 2026-12-12).
  it.each([
    ['en', "Data goes to Namecheap only if you email a 'Company' domain address (@cocotripkr.com)."],
    ['ko', "'회사' 도메인 메일 주소(@cocotripkr.com)로 메일을 보내지 않으면 Namecheap으로 이전되지 않습니다."],
    ['ja', '当社ドメインのメールアドレス（@cocotripkr.com）にメールを送らなければ、Namecheapには移転されません。'],
    ['zh', '仅在您向本公司域名邮箱（@cocotripkr.com）发送邮件时才会转移至Namecheap。'],
  ])('article 6 says how to keep mail away from Namecheap (%s)', (_lang, refuse) => {
    expect(count(refuse)).toBe(1);
  });

  // Partner accommodation code (?stay=, #1563): the whole article 1 line, the whole notice sentence and the whole article 12
  // sentence, once each per language, so no language can drop or widen one promise. Facts: api/capturePaypalOrder.js
  // (booking + payment attempt record), src/lib/stayCode.ts (memory only; ?stay= removed from the address bar before
  // Sentry and analytics start), api/_shared/stay-referral-report.js (read only for the referral fee table).
  it.each([
    ['en', "When you book, or try to pay for a booking, after opening the site from a partner accommodation's QR card or a link the accommodation gave you: the accommodation code in the card or link. The code contains nothing that identifies you. It is saved with that booking and its payment record whether or not you accept cookies, kept for the same period as the contract and payment records in Article 3, and used only to settle the referral fee with that accommodation. The accommodation is told only how many bookings came through its code. The 'Company' does not store the code on your device.", "Articles 1 and 2: If you book, or try to pay for a booking, after opening the site from a partner accommodation's QR card or a link it gave you, the accommodation code in it is saved with that booking and its payment record (whether or not you accept cookies; it contains nothing that identifies you, and the 'Company' does not store it on your device) and used only to settle the referral fee with that accommodation.", "Articles 1 and 2 — added the accommodation code from a partner accommodation's QR card or link (saved with a booking and its payment record and used only to settle the referral fee)."],
    ['ko', "제휴 숙소의 QR 카드나 숙소가 알려 준 링크로 사이트를 열어 예약하거나 결제를 시도한 경우: 카드나 링크에 들어 있는 숙소 코드. 이 코드에는 손님을 알아볼 수 있는 정보가 들어 있지 않습니다. 쿠키 동의와 관계없이 그 예약·결제 기록과 함께 저장되어 제3조의 계약·결제 기록과 같은 기간 동안 보관하며, 그 숙소와 소개비를 정산하는 데에만 씁니다. 숙소에는 그 코드로 들어온 예약 건수만 알립니다. 코드는 손님 기기에 저장하지 않습니다.", "제1조·제2조: 제휴 숙소의 QR 카드나 숙소가 알려 준 링크로 사이트를 열어 예약하거나 결제를 시도하면, 그 안의 숙소 코드를 그 예약·결제 기록과 함께 저장하고(쿠키 동의와 관계없음, 손님을 알아볼 수 있는 정보가 없고 손님 기기에는 저장하지 않음) 그 숙소와 소개비를 정산하는 데에만 씁니다.", "제1조·제2조에 제휴 숙소 QR 카드·링크의 숙소 코드(예약·결제 기록과 함께 저장, 소개비 정산에만 씀)를 더했습니다."],
    ['ja', "提携宿泊施設のQRカードまたは宿泊施設から案内されたリンクからサイトを開いて予約した場合、または支払いを試みた場合：カードまたはリンクに含まれる宿泊施設コード。このコードにはお客様を特定できる情報は含まれません。Cookieへの同意の有無にかかわらずその予約・決済の記録と一緒に保存し、第3条の契約・決済の記録と同じ期間保管し、その宿泊施設との紹介料の精算にのみ使います。宿泊施設には、そのコードから入った予約の件数のみを伝えます。コードはお客様の端末には保存しません。", "第1条・第2条：提携宿泊施設のQRカードまたは宿泊施設から案内されたリンクからサイトを開いて予約するか、支払いを試みると、そこに含まれる宿泊施設コードをその予約・決済の記録と一緒に保存し（Cookieへの同意の有無にかかわらず。お客様を特定できる情報は含まれず、お客様の端末には保存しません）、その宿泊施設との紹介料の精算にのみ使います。", "第1条・第2条に、提携宿泊施設のQRカード・リンクの宿泊施設コード（予約・決済の記録と一緒に保存し、紹介料の精算にのみ使う）を加えました。"],
    ['zh', "通过合作住宿的二维码卡片或住宿提供的链接打开网站并预订或尝试付款时：卡片或链接中包含的住宿代码。该代码不含任何可识别您身份的信息。无论您是否同意Cookie，该代码都会与该预订及付款记录一起保存，保存期限与第三条的合同及付款记录相同，且仅用于与该住宿结算介绍费。本公司向该住宿告知的仅为通过其代码产生的预订数量。本公司不会将该代码保存在您的设备上。", "第一条、第二条：通过合作住宿的二维码卡片或住宿提供的链接打开网站并预订或尝试付款时，其中的住宿代码将与该预订及付款记录一起保存（与是否同意Cookie无关；该代码不含可识别您身份的信息，本公司也不会将其保存在您的设备上），且仅用于与该住宿结算介绍费。", "并在第一条、第二条中新增合作住宿二维码卡片或链接中的住宿代码（与预订及付款记录一起保存，仅用于结算介绍费）。"],
  ])('partner accommodation code: article 1, the 2026-12-17 notice and article 12 (%s)', (_lang, item, notice, history) => {
    for (const line of [item, history]) expect(count(line), line).toBe(1);
    expect(JSON.stringify(PRIVACY_20261217)).toContain(JSON.stringify(notice).slice(1, -1));
  });

  // Article 2 referral-fee purpose (operator 2026-12-12 "넣음": #1563's monthly table looks at the booking's site language and
  // phone prefix to flag likely Korean guests) and article 9 (internal management plan approved 2026-12-12; admin = Google
  // accounts used to sign in have 2-step verification: sign-in methods checked in Firebase Auth, 2-step in the Google
  // security page, both 2026-12-12; the code does not force Google sign-in, so the text does not promise it). Whole sentences, once each per language.
  it.each([
    ["en", "Settling referral fees with partner accommodations (using the accommodation code in Article 1; to check whether a booking qualifies for the fee, the 'Company' looks at that booking's site language and the first digits of its phone number)", "The 'Company' has established and carries out an internal management plan for personal information and checks it at least once a year.", "The Google accounts used to sign in to the administrator screens have 2-step verification turned on.", "Article 9 — added the internal management plan for personal information, and that the Google accounts used to sign in to the administrator screens have 2-step verification turned on."],
    ["ko", "제휴 숙소 소개비 정산(제1조의 숙소 코드를 쓰며, 소개비 대상 예약인지 확인하려고 그 예약의 화면 언어와 전화번호 앞자리를 봅니다)", "개인정보 내부관리계획을 세워 시행하고, 1년에 1번 이상 점검합니다.", "관리자 화면 로그인에 쓰는 구글 계정에는 2단계 인증을 켜 두었습니다.", "제9조에 개인정보 내부관리계획과, 관리자 화면 로그인에 쓰는 구글 계정에 2단계 인증을 켜 둔 것을 더했습니다."],
    ["ja", "提携宿泊施設との紹介料の精算（第1条の宿泊施設コードを使い、紹介料の対象となる予約かどうかを確認するため、その予約の画面の言語と電話番号の先頭の数字を確認します）", "個人情報の内部管理計画を定めて実施し、年1回以上点検しています。", "管理者画面へのログインに使うGoogleアカウントでは、2段階認証を有効にしています。", "第9条に、個人情報の内部管理計画と、管理者画面へのログインに使うGoogleアカウントで2段階認証を有効にしていることを加えました。"],
    ["zh", "与合作住宿结算介绍费（使用第一条中的住宿代码；为确认预订是否属于介绍费对象，会查看该预订的网站语言及电话号码开头的数字）", "本公司制定并实施个人信息内部管理计划，并每年至少检查一次。", "用于登录管理员页面的Google账号均已开启两步验证。", "并在第九条中新增个人信息内部管理计划，以及用于登录管理员页面的Google账号已开启两步验证的内容。"],
  ])('article 2 referral purpose and article 9 plan and admin sign-in, with their article 12 sentence (%s)', (_lang, purpose, plan, admin, history) => {
    for (const line of [purpose, plan, admin, history]) expect(count(line), line).toBe(1);
  });

  // Article 4 names the customer upload folders (deleted files restorable 7 days); a new upload folder in storage.rules
  // must be added to that sentence first. tours/ is operator-only product photos.
  it('storage.rules has only the upload folders article 4 names (plus the operator-only tours/)', () => {
    const folders = [...read('storage.rules').matchAll(/match \/([a-z_]+)\/\{\w+\}\/\{allPaths/g)].map((m) => m[1]);
    expect(folders).toEqual(['reviews', 'free_claims', 'tours', 'community']);
  });

  // Telegram's privacy policy names no country. Discord Inc. (USA) is in articles 5 and 6 since the 2026-12-27 revision: it gets
  // operator alerts with everything that identifies the customer left out (api/_shared/notify.js sendDiscord).
  it('names no recipient the service does not use and no country the recipient does not state', () => {
    expect(src).not.toMatch(/telegram\.org\/support|Arab Emirates|아랍에미리트|アラブ首長国連邦|阿拉伯联合酋长国/);
  });

  it.each(MESSENGERS)('%s is named as a messenger company in every language', (name) => {
    expect(count(name)).toBe(4);
  });

  // 2026-12-27: reviews are translated too, for the operator to read (2 lines in article 5, 2 rows in article 6, the items once, the change twice).
  it.each([
    ['ko', '번역(문의·메일·WhatsApp 상담 글·후기·커뮤니티 글)', '번역할 문의 내용, 후기와 커뮤니티 글', 'AI로 번역하는 글에 후기를 더했습니다'],
    ['en', 'translation (inquiries, emails, WhatsApp support messages, reviews and community posts)', 'inquiry text, reviews and community posts to be translated', 'added reviews to the texts that AI translates'],
    ['ja', '翻訳（お問い合わせ・メール・WhatsApp相談メッセージ・レビュー・コミュニティ投稿）', '翻訳するお問い合わせ内容・レビュー・コミュニティ投稿', 'AIで翻訳する文章にレビューを追加しました'],
    ['zh', '翻译（咨询内容、邮件、WhatsApp咨询消息、评价及社区帖子）', '需翻译的咨询内容、评价及社区帖子', '在由AI翻译的内容中新增评价'],
  ])('%s: reviews are among the texts AI translates', (_lang, list, items, change) => {
    expect([count(list), count(items), count(change)]).toEqual([4, 1, 2]);
  });

  it('every language takes the effective date from privacyVersions.ts, with no date written by hand', () => {
    expect(src).toContain('applies from ${DATE.en}');
    expect(src).toContain('${DATE.ko}부터 적용됩니다');
    expect(src).toContain('${DATE.ja}から適用されます');
    expect(src).toContain('自${DATE.zh}起施行');
    expect(src).not.toMatch(/\d{4}년 \d{1,2}월 \d{1,2}일|\d{4}年\d{1,2}月\d{1,2}日|(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}/);
  });

  it('the effective date is written the way each language writes dates', () => {
    expect(PRIVACY_EFFECTIVE_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatPolicyDate('2026-11-27', 'en')).toBe('November 27, 2026');
    expect(formatPolicyDate('2026-11-27', 'ko')).toBe('2026년 11월 27일');
    expect(formatPolicyDate('2026-11-27', 'ja')).toBe('2026年11月27日');
    expect(formatPolicyDate('2026-11-27', 'zh')).toBe('2026年11月27日');
    // The previous version applied until the day before, which may fall in the previous month or year.
    expect(formatPolicyDate('2026-12-01', 'ko', -1)).toBe('2026년 11월 30일');
    expect(formatPolicyDate('2027-01-01', 'en', -1)).toBe('December 31, 2026');
  });

  // Older versions are the texts as published, word for word: before 2026-11-30 (origin/main 1a10f616) and
  // from 2026-11-30 until PRIVACY_EFFECTIVE_DATE (origin/main e04bd383). Never change these fingerprints.
  it('the previous versions stay the published texts, unchanged', () => {
    const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
    expect(sha(PREVIOUS_PRIVACY)).toBe('669b4a436e716a3c');
    expect(sha(PRIVACY_20261130)).toBe('69dfe433c612058f');
    // 2026-12-17 text (origin/main b79ca794 Privacy.tsx CONTENT with its date), frozen when the 2026-12-27 revision was made.
    expect(sha(PRIVACY_20261217)).toBe('35230c4eb1b42d1f');
    // 2026-12-27 text (origin/main 80c4bedf Privacy.tsx CONTENT with its dates, WhatsApp automatic replies and the start button included), frozen again on 2026-12-27 when the button went live.
    expect(sha(PRIVACY_20261227)).toBe('b8610c311d6e4b74');
    expect(PREVIOUS_VERSIONS.map((v) => v.nextEffective)).toEqual([PRIVACY_EFFECTIVE_DATE, '2026-12-27', '2026-12-17', '2026-11-30']);
    expect(PREVIOUS_VERSIONS.map((v) => v.text)).toEqual([PRIVACY_20261227, PRIVACY_20261217, PRIVACY_20261130, PREVIOUS_PRIVACY]);
  });

  // The must-visit rows are in the 2026-12-17 revision (operator 2026-12-13), the one right after the 11/30 text. Opening
  // the link field (screen and server) before it takes effect would collect data the policy does not cover yet. The
  // 11/30 entry keeps that start as its nextEffective after the next revision too, so this lock outlives this revision.
  it('the must-visit link field opens on the day the revision that covers it takes effect', () => {
    const start = PREVIOUS_VERSIONS.find((v) => v.text === PRIVACY_20261130)!.nextEffective;
    expect(start).toBe('2026-12-17');
    expect(LINK_PLACES_OPEN_DATE).toBe(start);
    expect(SERVER_LINK_PLACES_OPEN_DATE).toBe(start);
  });

  // Visit counting without cookies (Vercel Web Analytics) is covered by the 2026-12-27 revision. Later revisions leave it alone.
  it('visit counting starts on the day the revision that covers it takes effect', () => {
    expect(VISIT_COUNT_START).toBe('2026-12-27');
  });

  // Same rule for guests who use a WhatsApp username: their user ID is stored only once the policy names it. That is
  // the 2026-12-27 revision; later revisions leave USERNAME_SENDERS_OPEN_DATE alone.
  it('WhatsApp guests without a phone number are received on the day the revision that names the user ID takes effect', () => {
    expect(USERNAME_SENDERS_OPEN_DATE).toBe('2026-12-27');
  });

  // Facts: src/lib/visitCount.ts (no storage, names only, dismissed/revoked = off, European time zone = only after consent).
  it.each([
    ['en', ['uses no cookies', 'stores nothing on your device', 'type and version', 'on which page and where on it', 'after 24 hours', 'are not sent', 'no longer counted', "time zone is in Europe, they are counted only after you consent"]],
    ['ko', ['쿠키를 쓰지 않고', '기기에 아무것도 저장하지 않습니다', '종류와 버전', '누른 화면과 자리', '24시간 뒤', '보내지 않습니다', '그 뒤로는 세지 않고', '기기 시간대가 유럽이면 동의하신 뒤에만 셉니다']],
    ['ja', ['Cookieを使わず', '端末には何も保存しません', '種類とバージョン', '押されたページと位置', '24時間後', '送信しません', 'それ以降は数えず', 'タイムゾーンがヨーロッパの場合は、同意した後にのみ数えます']],
    ['zh', ['不使用Cookie', '不在您的设备上保存任何内容', '类型及版本', '所在页面和位置', '24小时后', '不发送', '此后将不再计数', '时区在欧洲，仅在您同意后才会计数']],
  ] as const)('article 10 says how visits are counted without cookies (%s)', (_lang, facts) => {
    const line = src.split(/\r?\n/).find((l) => /\(Vercel Web Analytics\):|（Vercel Web Analytics）：/.test(l) && l.includes(facts[0]) && l.includes(facts[4]));
    expect(line).toBeTruthy();
    for (const fact of facts) expect(line).toContain(fact);
  });

  // What the card promises: the start day, "until you press <dismiss>", and the European time zone rule.
  it.each([
    ['en', 'From December 27, 2026,', (b: string) => `until you press ${b}`, "if your device's time zone is in Europe, only after you accept"],
    ['ko', '2026년 12월 27일부터', (b: string) => `'${b}'를 누르기 전까지`, '기기 시간대가 유럽이면 동의하신 뒤에만'],
    ['ja', '2026年12月27日から', (b: string) => `「${b}」を押すまで`, '端末のタイムゾーンがヨーロッパの場合は同意した後のみ'],
    ['zh', '自2026年12月27日起', (b: string) => `在您点击「${b}」之前`, '如果您设备的时区在欧洲，仅在您同意后'],
  ] as const)('the cookie card says from when until when visits are counted without cookies (%s)', (lang, day, until, europe) => {
    expect(VISIT_COUNT_START).toBe('2026-12-27');
    const card = cookieBanner(lang);
    for (const text of [card.bodyShort, card.bodyBefore]) {
      for (const part of [day, until(card.dismiss)]) expect(text).toContain(part);
    }
    // the rule is the device's time zone, not where the visitor is; the phone text leaves it to the policy
    expect(card.bodyBefore).toContain(europe);
  });

  it('the upcoming-change notice runs until the effective date begins in Korea (UTC+9)', () => {
    expect(isRevisionPending(new Date('2026-11-26T14:59:59Z'), '2026-11-27')).toBe(true); // 23:59:59 on 26 Nov in Korea
    expect(isRevisionPending(new Date('2026-11-26T15:00:00Z'), '2026-11-27')).toBe(false); // midnight on 27 Nov in Korea
  });

  // The refusal steps name the buttons on this page; a renamed button would leave them pointing nowhere.
  it('the refusal steps use the cookie-settings button name of each language', () => {
    for (const [lang, quoted] of QUOTES) expect(count(quoted(cookieBanner(lang).settingsLink)), lang).toBe(2);
  });

  it('the cookie article uses the accept button name of each language', () => {
    for (const [lang, quoted] of QUOTES) expect(count(quoted(cookieBanner(lang).accept)), lang).toBe(1);
  });

  // Rights requests and transfer refusals go to the protection officer; the article number must follow it.
  it('every language points to the protection officer in article 11', () => {
    expect(count('Protection Officer in Article 11')).toBe(2);
    expect(count('제11조의')).toBe(2);
    expect(count('第11条の')).toBe(2);
    expect(count('第十一条的')).toBe(2);
    expect(src).not.toMatch(/in Article 10\b|제10조의|第10条の|第十条的/);
  });

  // English uses the short name the way article 1 defines it (#1514 review follow-up).
  it("English says the 'Company', the way article 1 defines it", () => {
    expect(src).not.toMatch(/'[Tt]he Company'/);
    expect(src).not.toContain('is collecting');
    expect(src).toContain("The 'Company' uses the collected personal information");
  });
});
