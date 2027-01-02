// @vitest-environment jsdom
// 컨트롤 "견적과 보증금"의 미리 채운 견적: 보기, 꾹 눌러 보내기, 고치기, 치우기. 손님은 모두 지어낸 이름이다.
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdminQuotesHandler } from '../../api/admin-quotes.js';
import { EXTERNAL_INBOX_REPLY_POLICY_VERSION } from '../../api/_shared/external-inbox-reply-policy.js';
import { forgetQuotesOn } from '@/hooks/useQuotesOn';
import { forgetJobs } from '@/lib/jobs';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

void React;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const auth = vi.hoisted(() => ({ user: { email: 'admin@test.invalid', uid: 'a', getIdToken: async () => 'token' }, loading: false, error: null }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
const { default: AdminQuotes } = await import('../../src/pages/AdminQuotes');

const ID = 'a'.repeat(64);
const day = (plus: number) => new Date(Date.now() + 9 * 3_600_000 + plus * 86_400_000).toISOString().slice(0, 10);
const ride = (more: Any = {}) => ({ date: day(9), time: '17:30', arrival: true, from: 'Incheon Terminal 2', to: 'Myeongdong', fromKo: '인천공항 2터미널', toKo: '명동', stops: [], priceKRW: 131_000, lines: [{ key: 'ride', krw: 131_000 }], km: null, driveMinutes: null, found: [], ...more });
const row = (more: Any = {}) => ({ schemaVersion: 1, status: 'ready', rev: 1, channel: 'email', sourceId: ID, caseId: 'case', quoteId: 'q', sourceAtMs: Date.now() - 600_000, createdAtMs: Date.now(), updatedAtMs: Date.now(), expiresAtMs: Date.now() + 86_400_000,
  guestName: 'Mina Test', language: 'en', pax: 3, bags: 2, childSeats: 0, vehicle: 'staria_9', tour: null, asks: [], reasons: [], missing: [], rides: [ride()], ...more });
let db: ReturnType<typeof createFakeFirestore>;
let sent: Any[] = [];
let lose = false;
function serve(data: Any) {
  sent = []; lose = false;
  const at = data.sourceAtMs;
  db = createFakeFirestore({ 'admin_config/runtime_flags': { deposit_quote_enabled: true, quote_pay_enabled: true, auto_quote_ready_enabled: true }, [`auto_quotes/${ID}`]: data,
    [`external_inbox_messages/${ID}`]: { channel: 'email', caseId: 'case', kind: 'email', sourceAtMs: at, gmailReply: { recipient: 'guest@example.invalid' } } });
  const envelope = { messageId: ID, channel: 'email', accountId: 'company@example.invalid', providerMessageId: 'mail123', recipient: 'guest@example.invalid', sourceAtMs: at, receivedAtMs: at, captureStartAtMs: at - 1000, expiresAtMs: at + 30 * 86_400_000, consentVersion: 'support-reply.v1',
    policy: { version: EXTERNAL_INBOX_REPLY_POLICY_VERSION, accountId: 'company@example.invalid', accountVerified: true, recipientVerified: true, direction: 'inbound', live: true, isEcho: false, email: { contextVerified: true, singleMailbox: true, headerControls: false, autoSubmitted: false, listHeader: false, noReply: false, ambiguous: false, threadId: 'thread123', rfcMessageId: '<mail123@example.invalid>', subject: 'Airport', references: [] } } };
  const send = async ({ text }: Any) => { sent.push(text); return { status: 'provider_accepted', receiptVerified: true, providerMessageId: 'r.1' }; };
  const handler = createAdminQuotesHandler({ authenticate: async () => ({ ok: true, uid: 'a', email: 'a@test.invalid' }), loadDb: async () => db, loadChannels: async () => ({ email: { ready: true, resolveEnvelope: async () => structuredClone(envelope), send, flags: { replyEnabled: true, dispatchEnabled: true } } }) } as Any);
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    let status = 0; let text = '';
    await handler({ method: init.method || 'GET', headers: {}, query: {}, body: init.body ? JSON.parse(String(init.body)) : undefined }, { writeHead: (code: number) => { status = code; }, end: (value: string) => { text = value; } });
    if (init.body && lose) throw new TypeError('network');
    return { ok: status === 200, status, json: async () => JSON.parse(text) };
  }));
  render(<MemoryRouter initialEntries={[`/admin/quotes?focus=${ID}`]}><AdminQuotes /></MemoryRouter>);
}
// 글은 창이 열리기 조금 전에 먼저 붙는다. 컴퓨터가 바쁘면 그 틈에 단추를 못 찾으므로 창이 열린 것까지 기다린다.
const opened = async (text: string) => { await screen.findByText(text); await screen.findByRole('dialog'); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** 키보드와 화면 읽기로 누르면 두 번 눌러 확인한다. */
const hold = (name: RegExp) => { press(name); fireEvent.click(screen.getByRole('button', { name: /한 번 더|꾹|보내기/ })); };

beforeEach(() => {
  vi.stubEnv('VERCEL_ENV', 'production');
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  cleanup(); forgetJobs(); forgetQuotesOn(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  await new Promise((done) => { setTimeout(done, 0); });
  await waitFor(() => expect(Boolean((window.history.state as { sheetBack?: number } | null)?.sheetBack)).toBe(false));
});
afterAll(async () => { await new Promise((done) => { setTimeout(done, 1_200); }); });

describe('미리 채운 견적', () => {
  it('한국어 뜻을 먼저 보이고, 꾹 누르면 그 글이 한 번 나가고 보증금 칸으로 간다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    expect(screen.getAllByText(/131,000원/).length).toBeGreaterThan(0);
    expect(screen.getByText('영어로 이렇게 나가요')).toBeTruthy();
    hold(/꾹 눌러 이대로 보내기/);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toContain('https://cocotripkr.com/quote');
    await waitFor(() => expect(screen.queryByText('손님께 갈 견적')).toBeNull());
    await waitFor(() => expect(screen.getByText('보증금 기다림')).toBeTruthy());
  });
  it('답이 끊기면 다시 보내는 단추를 내지 않는다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    lose = true;
    hold(/꾹 눌러 이대로 보내기/);
    await waitFor(() => expect(screen.getByText(/다시 보내지 마세요/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: /보내기$/ })).toBeNull();
    expect(sent).toHaveLength(1);
  });
  it('까닭이 있으면 글 위에 보인다', async () => {
    serve(row({ reasons: ['BUSY', 'ADDRESS'] }));
    await waitFor(() => expect(screen.getByText('그날 다른 예약이나 보낸 견적이 있어요')).toBeTruthy());
  });
  it('금액이 비어 있으면 고치기가 먼저 열리고, 채우면 보낼 글이 나온다', async () => {
    serve(row({ vehicle: '', pax: 20, bags: 20, reasons: ['BUS'], rides: [ride({ priceKRW: null, lines: [] })] }));
    await opened('금액과 차를 넣어 주세요');
    press('버스');
    fireEvent.change(screen.getByLabelText('금액 (원, 세금 포함)'), { target: { value: '900000' } });
    press('고친 글 보기');
    await opened('손님께 갈 견적');
    expect(screen.getAllByText(/900,000원/).length).toBeGreaterThan(0);
    expect(sent).toHaveLength(0);
  });
  it('금액을 비운 채 누르면 무엇이 비었는지 말한다', async () => {
    serve(row({ vehicle: '', pax: 20, bags: 20, reasons: ['BUS'], rides: [ride({ priceKRW: null, lines: [] })] }));
    await opened('금액과 차를 넣어 주세요');
    press('고친 글 보기');
    expect((await screen.findByText(/비어 있는 칸: 차, 금액/)).textContent).toContain('아직 보낼 글이 안 돼요');
    expect(sent).toHaveLength(0);
  });
  it('3명을 12명으로 고치면 그 차로는 안 된다고 하고, 금액이 그대로면 그렇다고 보인다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    press('고치기');
    fireEvent.change(screen.getByLabelText('몇 명'), { target: { value: '12' } });
    press('고친 글 보기');
    expect(await screen.findByText(/스타리아 9인승에는 7명까지 타요/)).toBeTruthy();
    press('스프린터');
    press('고친 글 보기');
    await opened('손님께 갈 견적');
    expect(screen.getByText('내용을 고쳤는데 금액은 그대로예요')).toBeTruthy();
  });
  it('긴 이름이어도 몇 명인지는 줄지 않는 자리에 있다', async () => {
    serve(row({ guestName: 'Maximiliana Alexandrina Featherstonehaugh Test' }));
    await opened('손님께 갈 견적');
    const tail = [...document.querySelectorAll('.cs-title .shrink-0')].map((node) => node.textContent);
    expect(tail).toContain(' 3명');
  });
  it('보내지 않기는 묻고 나서 치운다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    press('보내지 않기');
    press('치우기');
    await waitFor(() => expect(db.__get(`auto_quotes/${ID}`).status).toBe('skipped'));
    expect(sent).toHaveLength(0);
    await waitFor(() => expect(screen.getByText('보낼 견적이 없어요.')).toBeTruthy());
  });
  it('되물을 글에는 금액이 없다', async () => {
    serve(row({ missing: [{ what: 'bags', date: '' }], bags: null }));
    await waitFor(() => expect(screen.getByText('되물을 글')).toBeTruthy());
    expect(screen.queryByText('금액을 어떻게 셌는지')).toBeNull();
  });
  it('그날이 차서 멈춘 결제는 까닭을 보이고, 눌러서 다시 연다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    hold(/꾹 눌러 이대로 보내기/);
    await waitFor(() => expect(screen.getByText('보증금 기다림')).toBeTruthy());
    const path = Object.keys(db.__dump()).find((name) => name.startsWith('deposit_quotes/'))!;
    db.__patch(path, { heldAtMs: 1, auto: true });
    press(/새로|refresh|Reload/i);
    await waitFor(() => expect(screen.getByText('그날이 차서 멈춤')).toBeTruthy());
    fireEvent.click(screen.getByText('그날이 차서 멈춤'));
    await opened('저절로 보낸 글 보기');
    press('그날 괜찮아요');
    press('네, 받을게요');
    await waitFor(() => expect(db.__get(path).daysOk).toBe(true));
  });
  it('다시 보내는 중인 메일은 아직 안 갔다고 하고, 기한이 지난 글은 복사하지 못한다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    hold(/꾹 눌러 이대로 보내기/);
    await waitFor(() => expect(screen.getByText('보증금 기다림')).toBeTruthy());
    const path = Object.keys(db.__dump()).find((name) => name.startsWith('deposit_quotes/'))!;
    const again = async (patch: Any, word: string) => { db.__patch(path, patch); press(/새로|refresh|Reload/i); fireEvent.click(screen.getByRole('tab', { name: /보낼 것/ })); await waitFor(() => expect(screen.getByText(word)).toBeTruthy()); fireEvent.click(screen.getByText(word)); };
    await again({ status: 'draft', sendWait: true }, '아직 안 갔어요');
    await opened('아직 손님께 안 갔어요');
    expect(screen.queryByRole('button', { name: /그만두기|글이 맞아요|복사/ })).toBeNull();
    press('닫기');
    await again({ sendWait: false, sendFailed: true, payByMs: Date.now() - 1000 }, '못 보냄');
    await opened('손님께 갈 글');
    expect(screen.getByText(/메일이 끝내 안 나갔어요/)).toBeTruthy();
    expect(screen.getByText(/결제 기한이 지났어요/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /글이 맞아요|복사/ })).toBeNull();
  });
  it('첫 차가 떠난 뒤에는 결제 링크를 복사하지 못하고 왜 그런지 말한다', async () => {
    serve(row());
    await opened('손님께 갈 견적');
    hold(/꾹 눌러 이대로 보내기/);
    await waitFor(() => expect(screen.getByText('보증금 기다림')).toBeTruthy());
    const path = Object.keys(db.__dump()).find((name) => name.startsWith('deposit_quotes/'))!;
    const kst = new Date(Date.now() + 9 * 3_600_000 - 3_600_000).toISOString();
    db.__patch(path, { payKey: 'K'.repeat(22), env: 'sandbox', rides: [ride({ date: kst.slice(0, 10), time: kst.slice(11, 16) })] });
    press(/새로|refresh|Reload/i);
    await waitFor(() => expect(screen.getByText('보증금 기다림')).toBeTruthy());
    fireEvent.click(screen.getByText('보증금 기다림'));
    await waitFor(() => expect(screen.getByText(/첫 차가 떠날 시각이 지나 링크로는 낼 수 없어요/)).toBeTruthy());
    expect(screen.queryByRole('button', { name: '결제 링크 복사' })).toBeNull();
  });
});
