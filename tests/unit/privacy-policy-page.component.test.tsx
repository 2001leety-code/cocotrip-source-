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
import { PRIVACY_20261217 } from '../../src/pages/privacy20261217';
// The 2026-12-17 revision's notice is frozen with that version (the must-visit revision's notice replaced it on the page).
const NOTICE_1217 = (lang: PolicyLang) => PRIVACY_20261217[lang].changeSummary;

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
  // 2026-12-10 added the two map background rows (CARTO, OpenFreeMap).
  it.each(LANGS)('%s: retention table 25 × 2, overseas transfer table 15 × 6', (lang) => {
    show(lang);
    expect(cellsPerRow(3)).toEqual(Array(25).fill(2));
    expect(cellsPerRow(6)).toEqual(Array(15).fill(6));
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

  it('on a phone every table row becomes a card labelled by the column names', () => {
    show('ko', true);
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelectorAll('#article-3 dl')).toHaveLength(25);
    const cards = document.querySelectorAll('#article-6 dl');
    expect(cards).toHaveLength(15);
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

  // Newest first: the 2026-12-17 version (12 articles, opened by the notice), the 2026-11-30 version (12), then the one before it (4).
  it.each(LANGS)('%s: every previous version keeps its articles and says until when it applied', (lang) => {
    show(lang);
    const versions = [...document.querySelectorAll('details')];
    expect(versions.map((d) => d.querySelectorAll('h3').length)).toEqual([12, 12, 4]);
    expect(versions[0].id).toBe('privacy-previous');
    expect(versions[0].querySelector('summary')!.textContent).toContain(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang, -1));
    expect(versions[1].querySelector('summary')!.textContent).toContain(formatPolicyDate('2026-12-16', lang));
    expect(versions[2].querySelector('summary')!.textContent).toContain(formatPolicyDate('2026-11-29', lang));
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
  it.each(LANGS)('%s: one retention row keeps deleted-itinerary copies 30 days (none on a deletion request); notice and history name it', (lang) => {
    show(lang);
    const t = DELETED_COPY[lang];
    const rows = [...document.querySelectorAll('#article-3 tbody tr')].map((tr) => tr.textContent || '');
    const copy = rows.filter((row) => row.includes(t.row));
    expect(copy).toHaveLength(1);
    for (const part of [t.period, t.held, t.noCopy]) expect(copy[0]).toContain(part);
    const note = NOTICE_1217(lang);
    expect(note).toContain(t.row);
    expect(note).toContain(t.period);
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
  it.each(LANGS)('%s: article 4 states the 7-day database backup and re-deletion after a restore; the notice names it', (lang) => {
    show(lang);
    const article4 = document.getElementById('article-4')!.textContent!;
    expect(article4).toContain(BACKUP[lang].item);
    expect(article4).toContain(BACKUP[lang].again);
    expect(NOTICE_1217(lang)).toContain(BACKUP[lang].note);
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
    expect(NOTICE_1217(lang)).toContain(t.filesNote);
    // Only the first Google LLC row (data storage) carries the extra 7 days.
    const lastCells = [...document.querySelectorAll('#article-6 tbody tr')].map((tr) => tr.querySelectorAll('td')[5].textContent || '');
    expect(lastCells[0]).toContain(t.transfer);
    expect(lastCells.filter((cell) => cell.includes(t.transfer))).toHaveLength(1);
    expect(document.getElementById('article-12')!.textContent).toContain(t.history);
  });

  // 2026-12-17 revision (was 2026-12-10): paid AI planner bookings keep trip preparation details 180 days after payment (PR #1533).
  it.each(LANGS)('%s: the trip preparation row, the notice and the history all carry the 180-day planner rule', (lang) => {
    vi.setSystemTime(EFFECTIVE - 1000);
    show(lang);
    expect(document.querySelector('#article-3 tbody tr')!.textContent).toContain('180');
    expect(NOTICE_1217(lang)).toContain('180');
    const history = document.getElementById('article-12')!.textContent!;
    expect(history).toContain(formatPolicyDate('2026-11-30', lang));
    expect(history.indexOf(formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang))).toBeLessThan(history.indexOf(formatPolicyDate('2026-11-30', lang)));
  });

  // Must-visit revision (2026-12-09): the notice names it, says the pasted link and text are not stored and that only the
  // places you add are saved; article 12 lists it first, before the 2026-12-17 line. Never "added to the itinerary".
  const MUST_VISIT: Record<PolicyLang, { notice: string; saved: string; history: string }> = {
    en: { notice: 'must-visit places', saved: 'Only the places you add are saved with your itinerary', history: 'used to find must-visit places' },
    ko: { notice: '꼭 갈 곳', saved: '손님이 넣은 장소만 일정과 함께 저장합니다', history: '꼭 갈 곳을 찾으려고' },
    ja: { notice: '必ず行く場所', saved: 'お客様が入れた場所のみ旅行プランと一緒に保存します', history: '必ず行く場所を探すために' },
    zh: { notice: '必去地点', saved: '仅将您加入的地点与行程一起保存', history: '为查找必去地点' },
  };
  it.each(LANGS)('%s: the notice and article 12 name the must-visit link revision', (lang) => {
    vi.setSystemTime(EFFECTIVE - 1000);
    show(lang);
    const note = document.querySelector('[role="note"]')!.textContent!;
    expect(note).toContain(MUST_VISIT[lang].notice);
    expect(note).toContain(MUST_VISIT[lang].saved);
    expect(note).not.toMatch(/일정에 넣어|added to your itinerary|旅行プランに入れます|加进行程/);
    const history = document.getElementById('article-12')!.textContent!;
    const first = history.indexOf(`${formatPolicyDate(PRIVACY_EFFECTIVE_DATE, lang)}`);
    expect(history.indexOf(MUST_VISIT[lang].history)).toBeGreaterThan(first);
    expect(history.indexOf(MUST_VISIT[lang].history)).toBeLessThan(history.indexOf(formatPolicyDate('2026-12-17', lang)));
  });

  it.each(LANGS)('%s: the cookie article links to the overseas transfer article', (lang) => {
    show(lang);
    expect(document.querySelector('#article-10 a[href="#article-6"]')).not.toBeNull();
  });
});
