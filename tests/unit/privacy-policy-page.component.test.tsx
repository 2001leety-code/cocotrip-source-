// @vitest-environment jsdom
/**
 * The privacy policy page as rendered (operator decisions 2026-11-20): the retention and overseas
 * transfer tables, the phone cards, the upcoming-change notice that runs until the effective date in
 * privacyVersions.ts, the previous version kept on the page, the cookie article's link to the
 * overseas transfer article, and the complaint records row (operator decision 2026-11-22). The rest of
 * the wording is checked in privacy-policy-sections.test.ts.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import Privacy from '../../src/pages/Privacy';
import { PRIVACY_EFFECTIVE_DATE, formatPolicyDate, type PolicyLang } from '../../src/pages/privacyVersions';

void React;

const state = vi.hoisted(() => ({ language: 'ko' as 'ko' | 'en' | 'ja' | 'zh', mobile: false }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: state.language, t: {}, changeLanguage: () => {} }) }));
vi.mock('@/hooks/usePageMeta', () => ({ usePageMeta: () => {} }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => state.mobile }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/CookieSettings', () => ({ CookieSettings: () => null }));

const LANGS: PolicyLang[] = ['en', 'ko', 'ja', 'zh'];
// The effective date begins at midnight in Korea (UTC+9).
const EFFECTIVE = new Date(`${PRIVACY_EFFECTIVE_DATE}T00:00:00+09:00`).getTime();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(EFFECTIVE - 1000);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  state.language = 'ko';
  state.mobile = false;
});

const show = (language: PolicyLang, mobile = false) => {
  state.language = language;
  state.mobile = mobile;
  render(<Privacy />);
};
// Operator decision 2026-11-22: complaint and dispute records are kept 3 years, and past that while still being handled.
// Only that row states the 3 years; the inbox row points to it instead of repeating the number.
const COMPLAINTS: Record<PolicyLang, { years: string; handled: string }> = {
  en: { years: '3 years', handled: 'Complaints or disputes still being handled: until they are handled' },
  ko: { years: '3년', handled: '처리 중인 불만·분쟁은 처리를 마칠 때까지' },
  ja: { years: '3年', handled: '対応中の苦情・紛争は、対応を終えるまで' },
  zh: { years: '3年', handled: '尚在处理中的投诉或争议，保留至处理完毕为止' },
};
const cellsPerRow = (article: number) =>
  [...document.querySelectorAll(`#article-${article} tbody tr`)].map((tr) => tr.querySelectorAll('td').length);

describe('privacy policy page', () => {
  // 23 retention rows: the 2026-11-22 decisions added free AI itinerary applications, unpaid cart orders and two rows
  // for records on the 'Company' servers (errors and change requests; request limits and auto-reply checks);
  // 2026-12-04 added recovery copies of AI itineraries the 'Company' deleted; 2026-12-08 added two WhatsApp support rows
  // (messages and replies; status and not-accepted-number records) and the WhatsApp LLC overseas transfer row;
  // 2026-12-10 added the two map background rows (CARTO, OpenFreeMap); 2026-12-27 revision added the Discord row;
  // the dispatch page revision (2026-12-25) added seven retention rows and the Apple row.
  it.each(LANGS)('%s: retention table 35 × 2, overseas transfer table 17 × 6', (lang) => {
    show(lang);
    expect(cellsPerRow(3)).toEqual(Array(35).fill(2));
    expect(cellsPerRow(6)).toEqual(Array(17).fill(6));
    expect(document.querySelectorAll('#article-6 thead th[scope="col"]')).toHaveLength(6);
    // A table wider than the screen scrolls inside its own box; the box takes keyboard focus and is named by its article.
    const box = document.querySelector('#article-6 [role="region"]')!;
    expect(box.getAttribute('tabindex')).toBe('0');
    expect(box.getAttribute('aria-label')).toBe(document.querySelector('#article-6 h2')!.textContent!.replace(/^06/, ''));
  });

  it.each(LANGS)('%s: complaint records stay past 3 years while still being handled, stated in one row', (lang) => {
    show(lang);
    const rows = [...document.querySelectorAll('#article-3 tbody tr')].map((tr) => tr.textContent || '');
    const withYears = rows.filter((row) => row.includes(COMPLAINTS[lang].years));
    expect(withYears).toHaveLength(1);
    expect(withYears[0]).toContain(COMPLAINTS[lang].handled);
  });

  // 2026-12-21: an unpaid Concert Private Van order keeps the hotel and phone for 1 month (privacy-retention-sweep.js), like an unpaid cart order.
  const CART: Record<PolicyLang, string> = { en: 'Cart orders that were not paid for', ko: '결제하지 않은 장바구니 주문', ja: 'お支払いが完了しなかったカートの注文', zh: '未付款的购物车订单' };
  const CART_PERIOD: Record<PolicyLang, string> = { en: '1 month after the order was created', ko: '만든 날부터 1개월', ja: '作成日から1か月', zh: '创建之日起1个月' };
  const VAN: Record<PolicyLang, string[]> = {
    en: ['Concert Private Van', 'not paid', 'hotel name and address', 'phone number', '1 month after the show date', 'still being checked', 'member email'],
    ko: ['공연 전용 밴', '결제하지 않은', '호텔 이름·주소', '전화번호', '공연 날부터 1개월', '확인하는 중인', '회원 이메일'],
    ja: ['コンサート貸切バン', 'お支払いが完了しなかった', 'ホテル名・住所', '電話番号', '公演日から1か月', '確認中', 'メールアドレス'],
    zh: ['演唱会专车', '未付款', '酒店名称、地址', '电话号码', '演出之日起1个月', '仍在确认', '电子邮箱'],
  };
  it.each(LANGS)('%s: unpaid concert van orders have their own row: hotel and phone until 1 month after the show (operator 2026-12-21)', (lang) => {
    show(lang);
    const rows = [...document.querySelectorAll('#article-3 tbody tr')].map((tr) => tr.textContent || '');
    const van = rows.filter((row) => row.includes(VAN[lang][0]));
    expect(van).toHaveLength(1);
    for (const word of VAN[lang]) expect(van[0]).toContain(word);
    // Article 12 keeps the change after the notice above the page goes away on the effective date (Astra 24).
    const history = document.getElementById('article-12')!.textContent;
    for (const word of [VAN[lang][0], VAN[lang][4], VAN[lang][5], VAN[lang][6]]) expect(history).toContain(word);
    // The unpaid cart row stays as it was: 1 month after the order was created, no van in it.
    const cart = rows.filter((row) => row.includes(CART[lang]));
    expect(cart).toHaveLength(1);
    expect(cart[0]).not.toContain(VAN[lang][0]);
    for (const word of [CART_PERIOD[lang], VAN[lang][5]]) expect(cart[0]).toContain(word);
  });

  it('on a phone every table row becomes a card labelled by the column names', () => {
    show('ko', true);
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelectorAll('#article-3 dl')).toHaveLength(35);
    const cards = document.querySelectorAll('#article-6 dl');
    expect(cards).toHaveLength(17);
    expect([...cards[0].querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      '이전받는 자(연락처)', '이전되는 나라', '이전 시기·방법', '이전 항목', '이용 목적', '보유·이용 기간',
    ]);
  });

  it.each(LANGS)('%s: before the effective date a notice gives the date and opens the previous version', (lang) => {
    show(lang);
    const note = document.querySelector('[role="note"]')!;
    expect(note.textContent).toContain(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang));
    const previous = document.getElementById('privacy-previous') as HTMLDetailsElement;
    expect(previous.open).toBe(false);
    fireEvent.click(note.querySelector('a[href="#privacy-previous"]')!);
    expect(previous.open).toBe(true);
  });

  it('from the effective date in Korea the notice is gone and the previous version stays', () => {
    vi.setSystemTime(EFFECTIVE);
    show('ko');
    expect(document.querySelector('[role="note"]')).toBeNull();
    expect(document.getElementById('privacy-previous')).not.toBeNull();
  });

  // Newest first: the 2026-12-27 version (opened by the notice), the 2026-12-17 and 2026-11-30 versions (12 articles each), then the one before them (4).
  it.each(LANGS)('%s: every previous version keeps its articles and says until when it applied', (lang) => {
    show(lang);
    const versions = [...document.querySelectorAll('details')];
    expect(versions.map((d) => d.querySelectorAll('h3').length)).toEqual([12, 12, 12, 4]);
    expect(versions[0].id).toBe('privacy-previous');
    expect(versions[0].querySelector('summary')!.textContent).toContain(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang, -1));
    expect(versions[1].querySelector('summary')!.textContent).toContain(formatPolicyDate('2026-12-26', lang));
    expect(versions[2].querySelector('summary')!.textContent).toContain(formatPolicyDate('2026-12-16', lang));
    expect(versions[3].querySelector('summary')!.textContent).toContain(formatPolicyDate('2026-11-29', lang));
    expect(document.getElementById('article-12')!.textContent).toContain(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang));
  });

  // Same revision, operator 2026-12-04: recovery copies of AI itineraries the 'Company' deleted are kept 30 days after
  // deletion, and while a complaint about the itinerary is still being handled (PR #1538, admin_delete_audit). An itinerary
  // deleted at the data subject's request keeps no copy (AdminPlans "손님이 삭제를 요구함" → keepCopy:false).
  const DELETED_COPY: Record<PolicyLang, { row: string; period: string; held: string; noCopy: string }> = {
    en: {
      row: "Recovery copies of AI itineraries deleted by the 'Company'", period: '30 days after deletion',
      held: 'copies of itineraries with a complaint still being handled: until it is handled',
      noCopy: 'No recovery copy is kept of an itinerary deleted because its retention period ended or because you asked for its deletion (Article 8)',
    },
    ko: {
      row: "'회사'가 지운 AI 여행 일정의 복구용 사본", period: '지운 날부터 30일',
      held: '처리 중인 불만 신고가 있는 일정의 사본은 처리를 마칠 때까지',
      noCopy: '정보주체가 삭제를 요구해(제8조) 지우는 일정은 복구용 사본을 남기지 않습니다',
    },
    ja: {
      row: '当社が削除したAI旅行プランの復元用のコピー', period: '削除した日から30日',
      held: '対応中の苦情があるプランのコピーは、対応を終えるまで',
      noCopy: '削除の請求（第8条）により削除するプランは、復元用のコピーを残しません',
    },
    zh: {
      row: '本公司删除的AI行程的恢复用副本', period: '删除之日起30日',
      held: '有尚在处理中的投诉的行程的副本，保留至处理完毕为止',
      noCopy: '您要求删除（第八条）而删除的行程，不保留恢复用副本',
    },
  };
  it.each(LANGS)('%s: one retention row keeps deleted-itinerary copies 30 days (none on a deletion request); history names it', (lang) => {
    show(lang);
    const t = DELETED_COPY[lang];
    const rows = [...document.querySelectorAll('#article-3 tbody tr')].map((tr) => tr.textContent || '');
    const copy = rows.filter((row) => row.includes(t.row));
    expect(copy).toHaveLength(1);
    for (const part of [t.period, t.held, t.noCopy]) expect(copy[0]).toContain(part);
    expect(document.getElementById('article-12')!.textContent!.toLowerCase()).toContain(t.row.toLowerCase());
  });

  // Same revision, operator 2026-12-04: Article 4 says the whole database is backed up daily, each backup is kept 7 days
  // (Firestore backup schedule, retention 604800s) and a restored backup does not bring deleted information back.
  // Uploaded files stay restorable 7 days after deletion (Storage bucket soft delete 604800s); files deleted at the end of
  // their period or on a deletion request are not restored. Article 6's Google LLC row points to it, Article 12 names it.
  const BACKUP: Record<PolicyLang, {
    item: string; again: string; note: string; files: string; noRestore: string; filesNote: string; transfer: string; history: string; method: string;
  }> = {
    en: {
      item: 'keeps each backup for 7 days', again: 'because you asked for its deletion (Article 8) is deleted again', note: 'daily database backups for failure recovery are kept for 7 days',
      files: 'also remain restorable for 7 days after they are deleted', noRestore: 'because you asked for its deletion (Article 8) is not restored',
      filesNote: 'Files you uploaded remain restorable for 7 days after they are deleted', transfer: 'remain up to 7 days longer under Article 4', history: 'database backups and deleted files are kept',
      method: 'cannot be restored (for backups and files you uploaded, after the 7 days in the next item)',
    },
    ko: {
      item: '백업마다 7일 동안 보관합니다', again: '이미 지운 정보는 다시 지웁니다', note: '장애 복구용 데이터베이스 백업은 매일 만들어 7일 동안 보관합니다',
      files: '지운 날부터 7일 동안은 되살릴 수 있는 상태로 남고', noRestore: '지운 파일은 되살리지 않습니다',
      filesNote: '손님이 올린 파일은 지운 뒤에도 7일 동안 되살릴 수 있는 상태로 남습니다', transfer: '제4조에 따라 최대 7일', history: '데이터베이스 백업과 지운 파일의 보관 기간',
      method: '되살릴 수 없는 방법으로 지웁니다(백업과 손님이 올린 파일은 아래 항목의 7일이 지난 뒤)',
    },
    ja: {
      item: '各バックアップを7日間保管します', again: 'すでに削除した情報を再び削除します', note: '障害復旧用のデータベースのバックアップは毎日作成し、7日間保管します',
      files: '削除した日から7日間は復元できる状態で残り', noRestore: '削除したファイルは復元しません',
      filesNote: 'お客様がアップロードしたファイルは、削除後も7日間は復元できる状態で残ります', transfer: '第4条により最大7日間', history: 'データベースのバックアップと削除したファイルの保管期間',
      method: '復元できない方法で削除します（バックアップとお客様がアップロードしたファイルは、次の項目の7日間が過ぎた後）',
    },
    zh: {
      item: '每份备份保存7日', again: '将再次删除因保存期限届满或您要求删除（第八条）而已删除的信息', note: '用于故障恢复的数据库备份每日生成，保存7日',
      files: '自删除之日起7日内同样处于可恢复状态', noRestore: '而删除的文件不予恢复',
      filesNote: '您上传的文件在删除后7日内仍处于可恢复状态', transfer: '依第四条最多再保留7日', history: '数据库备份及已删除文件的保存期限',
      method: '以无法恢复的方式删除（备份及您上传的文件，在下一项所述7日届满之后）',
    },
  };
  it.each(LANGS)('%s: article 4 states the 7-day database backup and re-deletion after a restore', (lang) => {
    show(lang);
    const article4 = document.getElementById('article-4')!.textContent!;
    expect(article4).toContain(BACKUP[lang].item);
    expect(article4).toContain(BACKUP[lang].again);
  });

  it.each(LANGS)('%s: deleted uploaded files stay restorable 7 days, are never restored after a period end or deletion request; article 6 and 12 name it', (lang) => {
    show(lang);
    const t = BACKUP[lang];
    const article4 = document.getElementById('article-4')!.textContent!;
    expect(article4).toContain(t.files);
    expect(article4).toContain(t.noRestore);
    // Operator 2026-12-04 "붙여": the destruction method line points to the 7 days for backups and uploaded files.
    expect(article4).toContain(t.method);
    // "the next item" must stay the backup item: nothing may come between the method line and it.
    const items = [...document.querySelectorAll('#article-4 li')].map((li) => li.textContent || '');
    expect(items[items.findIndex((item) => item.includes(t.method)) + 1]).toContain(t.item);
    // Only the first Google LLC row (data storage) carries the extra 7 days.
    const lastCells = [...document.querySelectorAll('#article-6 tbody tr')].map((tr) => tr.querySelectorAll('td')[5].textContent || '');
    expect(lastCells[0]).toContain(t.transfer);
    expect(lastCells.filter((cell) => cell.includes(t.transfer))).toHaveLength(1);
    expect(document.getElementById('article-12')!.textContent).toContain(t.history);
  });

  // 2026-12-17 revision (was 2026-12-10): paid AI planner bookings keep trip preparation details 180 days after payment (PR #1533).
  it.each(LANGS)('%s: the trip preparation row carries the 180-day planner rule and the history is newest first', (lang) => {
    vi.setSystemTime(EFFECTIVE - 1000);
    show(lang);
    expect(document.querySelector('#article-3 tbody tr')!.textContent).toContain('180');
    const history = document.getElementById('article-12')!.textContent!;
    expect(history).toContain(formatPolicyDate('2026-11-30', lang));
    expect(history.indexOf(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang))).toBeLessThan(history.indexOf(formatPolicyDate('2026-11-30', lang)));
  });

  // Must-visit revision (2026-12-09): article 12 lists it in the 2026-12-17 line (operator 2026-12-13), before the 2026-11-30 line.
  const MUST_VISIT: Record<PolicyLang, { history: string }> = {
    en: { history: 'used to find must-visit places' },
    ko: { history: '꼭 갈 곳을 찾으려고' },
    ja: { history: '必ず行く場所を探すために' },
    zh: { history: '为查找必去地点' },
  };
  it.each(LANGS)('%s: article 12 names the must-visit link revision in the 2026-12-17 line', (lang) => {
    vi.setSystemTime(EFFECTIVE - 1000);
    show(lang);
    const history = document.getElementById('article-12')!.textContent!;
    const first = history.indexOf(formatPolicyDate('2026-12-17', lang));
    expect(history.indexOf(MUST_VISIT[lang].history)).toBeGreaterThan(first);
    expect(history.indexOf(MUST_VISIT[lang].history)).toBeLessThan(history.indexOf(formatPolicyDate('2026-11-30', lang)));
  });

  // 2026-12-27 revision (2026-12-19): Discord gets operator alerts without anything that identifies the customer, and dispatch
  // requests go through a messenger the 'Company' cannot delete from. Articles 5-7 and article 12 all say it.
  const MESSENGER: Record<PolicyLang, { messenger: string; notSent: string; flight: string; sign: string; signNote: string; gone: string; items: string }> = {
    en: { messenger: 'through a messenger such as KakaoTalk', notSent: 'names, contact details, email addresses, addresses and requests are not sent', flight: '(for airport transfers) flight number, terminal and number of bags', sign: '(when the driver holds a name sign) the name on the sign, given only to the driver who takes the booking', signNote: 'when the driver holds a name sign, the name on it', gone: "removed from the driver's chat", items: 'Booking number, PayPal order number, product, date and time of use, number of travelers, vehicle type, payment and refund amounts, booking and payment status' },
    ko: { messenger: '카카오톡 같은 메신저로 전달하', notSent: '이름·연락처·이메일·주소·요청사항은 보내지 않음', flight: '(공항 이동 시) 항공편명·터미널·짐 개수', sign: '(기사가 이름 피켓을 드는 경우) 예약을 맡은 기사에게만 피켓에 적을 이름', signNote: '기사가 이름 피켓을 드는 경우 피켓에 적을 이름', gone: '기사의 대화창에서 지워집니다', items: '예약 번호, PayPal 주문 번호, 상품, 이용 날짜·시각, 인원, 차종, 결제·환불 금액, 예약·결제 처리 상태' },
    ja: { messenger: 'カカオトークなどのメッセンジャーで送り', notSent: '氏名・連絡先・メールアドレス・住所・リクエストは送信しません', flight: '（空港送迎の場合）フライト番号・ターミナル・荷物の数', sign: '（ドライバーがネームボードを持つ場合）予約を担当するドライバーにのみ、ボードに書くお名前', signNote: 'ドライバーがネームボードを持つ場合', gone: 'ドライバーのチャットから削除されます', items: '予約番号、PayPal注文番号、商品、利用日と時刻、人数、車種、決済・返金の金額、予約・決済の処理状況' },
    zh: { messenger: '通过KakaoTalk等即时通讯软件发送', notSent: '不发送姓名、联系方式、电子邮箱、地址及需求', flight: '（机场接送时）航班号、航站楼、行李件数', sign: '（司机举接机牌时）仅向负责该预订的司机提供接机牌上的姓名', signNote: '司机举接机牌时还包括接机牌上的姓名', gone: '从司机的聊天窗口中删除', items: '预订编号、PayPal订单号、产品、使用日期及时间、人数、车型、付款及退款金额、预订及付款的处理状态' },
  };
  it.each(LANGS)('%s: Discord alerts and messenger dispatch are in articles 5 to 7 and article 12', (lang) => {
    vi.setSystemTime(EFFECTIVE - 1000);
    show(lang);
    const t = MESSENGER[lang];
    const text = (id: string) => document.getElementById(id)!.textContent!;
    expect(text('article-5')).toContain('Discord Inc.');
    expect(text('article-5')).toContain(t.notSent);
    // The items cell is locked word for word: api/_shared/discord-safe-text.js keeps these and nothing else.
    const discord = [...document.querySelectorAll('#article-6 tbody tr')].filter((tr) => tr.textContent!.includes('Discord Inc.'));
    expect(discord).toHaveLength(1);
    expect(discord[0].querySelectorAll('td')[3].textContent).toBe(t.items);
    expect(text('article-7')).toContain(t.messenger);
    expect(text('article-7')).toContain(t.flight);
    expect(text('article-7')).toContain(t.sign); // the tour confirmation mail promises a name sign (noteSign in api/_send-email.js)
    expect(text('article-7')).not.toContain(t.gone);
    for (const word of ['Discord Inc.', t.signNote, t.messenger]) expect(text('article-12')).toContain(word);
  });

  // Dispatch page revision (2026-12-25): what /driver collects is named before the page opens. The periods are the ones in
  // api/_shared/dispatch-members.js (1 year), driver-offer.js (7 days, 5 years after the filing deadline) and partner-dispatch.js (7 and 30 days).
  const DISPATCH: Record<PolicyLang, { who: string[]; year: string; pay: string; partner: string; page: string; cookie: string; law: string }> = {
    en: { who: ['invited drivers', 'answer through a link', 'partner companies who post dispatches'], year: 'after 1 year without a visit', pay: '5 years from the tax filing deadline', partner: '30 days after the day of the ride', page: "on the 'Company' dispatch page", cookie: 'a cookie that identifies that browser is kept for 30 days', law: '85-3' },
    ko: { who: ['초대받은 기사', '링크로 답하는 기사', '배차를 올리는 협력 회사의 담당자'], year: '1년 동안 들어오지 않으면', pay: '세금 신고 기한부터 5년', partner: '운행한 날이 지난 뒤 30일', page: "'회사'의 배차 화면으로도", cookie: '쿠키를 30일 동안', law: '제85조의3' },
    ja: { who: ['招待されたドライバー', 'リンクで回答するドライバー', '配車を登録する協力会社の担当者'], year: '1年間アクセスがない場合', pay: '税務申告期限から5年', partner: '運行日の翌日から30日', page: '当社の配車ページでも', cookie: 'Cookieを30日間', law: '第85条の3' },
    zh: { who: ['受邀司机', '通过链接回复的司机', '发布派车的合作公司负责人'], year: '1年未访问', pay: '报税期限起5年', partner: '行驶日结束后30日', page: '本公司的派车页面', cookie: 'Cookie 30日', law: '第85条之3' },
  };
  // Astra 2026-12-26: what the text promised and the code did not do (or did and the text did not say).
  const DISPATCH_FACTS: Record<PolicyLang, { invited: string; before: string; invitedOnly: string; opened: string; session: string; accepted: string; choice: string; hour: string; guest: string; venue: string; push: string }> = {
    en: { invited: 'the company name of partner company staff, when it sends an invitation', before: 'even before the driver answers', invitedOnly: 'only the name is stored', opened: 'that partner company can also see this', session: 'extended to 30 days again', accepted: 'time of acceptance', choice: '1 year after that choice', hour: 'when the driver presses that it has ended', guest: "the customer's name and contact details (phone number, messenger ID), given only to the driver who accepts", venue: 'the name of the venue', push: 'delivery of dispatch alerts received in Chrome' },
    ko: { invited: "협력 회사 담당자의 회사 이름은 '회사'가 초대할 때", before: '답하기 전에도', invitedOnly: '번호를 넣지 않아 이름만 저장됩니다', opened: '그 협력 회사도 볼 수 있습니다', session: '다시 30일로 늘어납니다', accepted: '수락한 때와', choice: '그렇게 고른 때부터 1년', hour: '기사가 끝났다고 누르면', guest: '배차를 수락한 기사에게만 손님 이름과 연락처(전화번호, 메신저 아이디)', venue: '공연장 이름도 보입니다', push: '크롬 등에서 받는 배차 알림 전달' },
    ja: { invited: '協力会社の担当者の会社名は当社が招待する際', before: '回答する前でも', invitedOnly: '氏名のみ保存されます', opened: 'その協力会社も見ることができます', session: '再び30日に延長されます', accepted: '承諾した時刻と', choice: '選んだ時から1年', hour: '終了ボタンを押した時', guest: '配車を承諾したドライバーにのみ、お客様のお名前と連絡先（電話番号、メッセンジャーID）', venue: '会場名も表示します', push: 'Chromeなどで受け取る配車通知の配信' },
    zh: { invited: '合作公司负责人的公司名称由本公司在邀请时填写', before: '在司机回复之前也会保存', invitedOnly: '仅保存姓名', opened: '该合作公司也可以看到', session: '重新延长至30日', accepted: '接受时间及', choice: '自选择之时起1年', hour: '司机按下结束按钮时删除', guest: '仅向接受派车的司机提供客人的姓名及联系方式（电话号码、即时通讯软件账号）', venue: '还会显示场馆名称', push: '在Chrome等浏览器中接收的派车通知的传送' },
  };
  it.each(LANGS)('%s: the dispatch text says what the code really does', (lang) => {
    show(lang);
    const t = DISPATCH_FACTS[lang];
    const text = (id: string) => document.getElementById(id)!.textContent!;
    for (const word of [t.invited, t.before, t.invitedOnly, t.opened]) expect(text('article-1')).toContain(word);
    for (const word of [t.session, t.accepted, t.choice, t.hour]) expect(text('article-3')).toContain(word);
    for (const word of [t.guest, t.venue]) expect(text('article-7')).toContain(word);
    expect(text('article-10')).toContain(t.session);
    const google = [...document.querySelectorAll('#article-6 tbody tr')].filter((tr) => /^Google LLC ?[(（]/.test(tr.textContent!));
    expect(google).toHaveLength(1);
    expect(google[0].textContent).toContain(t.push);
  });

  // Astra 2026-12-26: article 1 names the time of consent and the browser value; article 3 says when both go (dispatch-members.js NO_LOGIN, removeMember, endSession).
  it.each([
    ['en', 'time of consent to this processing', 'the time of consent are deleted as soon as they choose', 'a value that recognizes the browser', 'deleted when you sign out, choose KakaoTalk links, or the invitation ends'],
    ['ko', '이 정보의 처리에 동의한 때', '동의한 때는 고른 때 바로 지웁니다', '로그인한 브라우저를 알아보는 값', '로그아웃하거나 카카오톡 링크로 받기로 하거나 초대가 끝나면 지웁니다'],
    ['ja', 'この情報の処理に同意した時', '同意した時は選んだ時にすぐ削除します', 'ログインしたブラウザを識別する値', 'ログアウトするか、カカオトークのリンクで受け取ることを選ぶか、招待が終わると削除します'],
    ['zh', '同意处理这些信息的时间', '同意时间在选择时立即删除', '用于识别登录浏览器的值', '退出登录、选择通过KakaoTalk链接接收或邀请结束时删除'],
  ] as const)('%s: article 3 says when the time of consent and the browser value are deleted', (lang, consent, consentGoes, browser, browserGoes) => {
    show(lang);
    const rows = [...document.querySelectorAll('#article-3 tbody tr')].map((tr) => tr.textContent!);
    expect(rows.filter((row) => row.includes(consent) && row.includes(consentGoes))).toHaveLength(1);
    expect(rows.filter((row) => row.includes(browser) && row.includes(browserGoes))).toHaveLength(1);
  });

  // The day-before mail (2026-12-27): guest-day-before.js sends the number, driver-offer.js keeps it only after the notice and sweepDriverPhones
  // deletes it 3 hours after the last day (the next day), or within the hour when the ride is no longer this driver's.
  it.each([
    ['en', 'the number itself is stored only in the cases in the next item', 'after the page has said that the number will be stored and given to the customer', 'Until the day after the last day of the ride at the latest', 'Until the registration ends', 'the evening before the trip', "driver's name and mobile phone number", 'only in the cases in Article 1', 'does not store the number itself'],
    ['ko', '번호 그대로는 다음 항목의 경우에만 저장합니다', '번호를 저장하고 손님께 알린다는 안내를 보고 수락한 기사', '늦어도 마지막 운행일의 다음 날까지', '등록을 끝낼 때까지', '떠나기 전날 저녁부터', '기사의 이름과 휴대폰 번호', '제1조에 적은 경우에만', '번호 그대로를 저장하지 않습니다'],
    ['ja', '番号そのものは次の項目の場合にのみ保存します', '番号を保存しお客様にお知らせするという案内を見て承諾したドライバー', '遅くとも最終運行日の翌日まで', '登録を終えるまで', 'ご出発前日の夕方から', 'ドライバーの氏名と携帯電話番号', '第1条に記載した場合にのみ', '番号そのものを保存しません'],
    ['zh', '号码本身仅在下一项所列情形下保存', '在看到将保存号码并告知客人的说明后接受派车的司机', '最迟至最后行驶日的次日', '至登记结束为止', '自出发前一天傍晚起', '司机的姓名和手机号码', '仅在第一条所列情形下', '不保存号码本身'],
  ] as const)('%s: the driver number that the guest is given is in articles 1, 2, 3, 6, 7, 10, the notice and article 12', (lang, only, told, until, registered, evening, mail, cases, never) => {
    show(lang);
    const text = (id: string) => document.getElementById(id)!.textContent!;
    for (const word of [only, told]) expect(text('article-1')).toContain(word);
    for (const word of [until, registered]) expect(text('article-3')).toContain(word);
    const places = [text('article-2'), text('article-7'), document.querySelector('[role="note"]')!.textContent!, text('article-12')];
    for (const place of places) expect(place).toContain(evening);
    const resend = [...document.querySelectorAll('#article-6 tbody tr')].filter((tr) => tr.textContent!.includes('Plus Five Five'));
    expect(resend).toHaveLength(1);
    expect(resend[0].textContent).toContain(mail);
    expect(text('article-10')).toContain(cases);
    for (const id of ['article-1', 'article-10']) expect(text(id)).not.toContain(never);
  });

  it.each(LANGS)('%s: the dispatch page is in articles 1, 3, 5, 6, 7, 10, the notice and article 12', (lang) => {
    show(lang);
    const t = DISPATCH[lang];
    const text = (id: string) => document.getElementById(id)!.textContent!;
    for (const word of t.who) expect(text('article-1')).toContain(word);
    for (const word of [t.year, t.pay, t.partner]) expect(text('article-3')).toContain(word);
    expect([...document.querySelectorAll('#article-3 tbody tr')].filter((tr) => tr.textContent!.includes(t.law))).toHaveLength(2); // tax books, driver pay
    expect(text('article-5')).toContain('Apple Inc.');
    const apple = [...document.querySelectorAll('#article-6 tbody tr')].filter((tr) => tr.textContent!.includes('Apple Inc.'));
    expect(apple).toHaveLength(1);
    expect(text('article-7')).toContain(t.page);
    expect(text('article-10')).toContain(t.cookie);
    for (const place of [document.querySelector('[role="note"]')!.textContent!, text('article-12')]) expect(place).toContain('Google');
    expect(document.querySelector('[role="note"]')!.textContent).toContain('Apple');
    expect(text('article-12')).toContain('Apple');
  });

  it.each(LANGS)('%s: the cookie article links to the overseas transfer article', (lang) => {
    show(lang);
    expect(document.querySelector('#article-10 a[href="#article-6"]')).not.toBeNull();
  });
});
