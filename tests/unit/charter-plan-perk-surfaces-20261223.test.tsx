// @vitest-environment jsdom
/** 차터 예약 이용권 안내 — 화면·메일·서버 창구 (2026-12-23). 대상이 아닌 상품에는 아무 데도 나오지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const server = vi.hoisted(() => ({ verify: vi.fn(), db: vi.fn(), sync: vi.fn(), capture: vi.fn(async () => {}) }));
const client = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@/lib/authFetch', () => ({ authFetch: client.authFetch }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyOnboardingUserToken: server.verify }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: server.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: server.capture }));
vi.mock('../../api/_shared/charter-plan-perk.js', () => ({ syncCharterPlanPerks: server.sync }));

import { CharterPlanPerkDone, CharterPlanPerkOffer } from '../../src/components/CharterPlanPerkNote';
import { CHARTER_PLAN_PERK_SOURCE, charterPlanPerkCopy } from '../../api/_shared/charter-plan-perk-policy.js';
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import handler from '../../api/charter-plan-perk.js';
import { useCharterPlanPerk } from '../../src/hooks/useCharterPlanPerk';

const LANGS = ['en', 'ko', 'ja', 'zh'] as const;
afterEach(cleanup);

describe('화면', () => {
  const show = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);
  it.each(LANGS)('결제 전 한 줄과 완료 안내 (%s)', (lang) => {
    const copy = charterPlanPerkCopy(lang);
    show(<><CharterPlanPerkOffer productType="charter_dmz" language={lang} /><CharterPlanPerkDone productTypes={['airport_seoul_central', 'charter_dmz']} language={lang} guest /></>);
    for (const text of [copy.offer, copy.title, copy.how, copy.terms]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.cta })).toHaveAttribute('href', '/mypage?tab=coupons');
  });
  it('로그인한 손님에게는 로그인 안내를 빼고, 대상이 아닌 상품에는 아무것도 없다', () => {
    show(<CharterPlanPerkDone productTypes={['charter_dmz']} language="en" guest={false} />);
    expect(screen.queryByText(charterPlanPerkCopy('en').how)).toBeNull();
    cleanup();
    const { container } = show(<><CharterPlanPerkOffer productType="airport_seoul_central" language="en" /><CharterPlanPerkDone productTypes={['ai-planner-full', 'concert_van_return']} language="en" guest /></>);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('이용권 확인(useCharterPlanPerk)', () => {
  const pass = { code: 'CHARTER-AIPLAN-A', maxDays: 5, expiresAt: Date.UTC(2099, 0, 1) };
  const answer = (uid: string, passes = [pass]) => ({ ok: true, json: async () => ({ ok: true, uid, passes }) });
  function Probe({ uid }: { uid: string }) {
    const perk = useCharterPlanPerk(uid);
    return <button onClick={perk.refresh}>{perk.state}:{perk.passes.map((p) => p.code).join()}</button>;
  }
  beforeEach(() => { client.authFetch.mockReset(); });
  it('열 때 한 번 묻고, 다시 보기를 누르면 늦게 생긴 이용권이 나타난다', async () => {
    client.authFetch.mockResolvedValueOnce(answer('u1', [])).mockResolvedValueOnce(answer('u1'));
    render(<Probe uid="u1" />);
    expect(screen.getByText('checking:')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('ready:'));
    expect(await screen.findByText('ready:CHARTER-AIPLAN-A')).toBeInTheDocument();
    expect(client.authFetch).toHaveBeenCalledTimes(2);
  });
  it('실패·다른 회원의 답은 이용권 없음이 아니라 확인 실패, 로그인 전에는 묻지 않는다', async () => {
    client.authFetch.mockResolvedValueOnce(answer('someone-else')).mockRejectedValueOnce(new Error('offline'));
    const view = render(<Probe uid="" />);
    expect(screen.getByText('idle:')).toBeInTheDocument();
    expect(client.authFetch).not.toHaveBeenCalled();
    view.rerender(<Probe uid="u1" />);
    fireEvent.click(await screen.findByText('failed:'));
    await waitFor(() => expect(client.authFetch).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('failed:')).toBeInTheDocument();
  });
  it('찾아 둔 이용권도 다시 보는 중이나 실패면 쓸 수 있다고 내놓지 않는다(그 사이 예약이 취소됐을 수 있다)', async () => {
    client.authFetch.mockResolvedValueOnce(answer('u1')).mockRejectedValueOnce(new Error('offline'));
    render(<Probe uid="u1" />);
    fireEvent.click(await screen.findByText('ready:CHARTER-AIPLAN-A'));
    expect(screen.getByText('checking:')).toBeInTheDocument();
    expect(await screen.findByText('failed:')).toBeInTheDocument();
  });
  it('껐다 켜면 옛 답을 새 답처럼 쓰지 않는다', async () => {
    client.authFetch.mockResolvedValueOnce(answer('u1')).mockImplementationOnce(() => new Promise(() => {}));
    const view = render(<Probe uid="u1" />);
    await screen.findByText('ready:CHARTER-AIPLAN-A');
    view.rerender(<Probe uid="" />);
    view.rerender(<Probe uid="u1" />);
    expect(screen.getByText('checking:')).toBeInTheDocument();
  });
  it('계정이 바뀌면 앞 회원의 이용권을 바로 지운다', async () => {
    client.authFetch.mockResolvedValueOnce(answer('u1')).mockImplementationOnce(() => new Promise(() => {}));
    const view = render(<Probe uid="u1" />);
    await screen.findByText('ready:CHARTER-AIPLAN-A');
    await act(async () => { view.rerender(<Probe uid="u2" />); });
    expect(screen.getByText('checking:')).toBeInTheDocument();
  });
});

describe('쿠폰 목록', () => {
  it('useLoyalty 가 글자로 적은 출처가 정책 파일의 값과 같다(첫 화면 묶음에 글을 넣지 않으려고 따로 적음)', () => {
    expect(readFileSync(resolve(process.cwd(), 'src/hooks/useLoyalty.ts'), 'utf8')).toContain(`c.source !== '${CHARTER_PLAN_PERK_SOURCE}'`);
  });
});

it.each(LANGS)('누가 받는지 묻는 글에는 시행일이 있다 (%s)', (lang) => {
  const copy = charterPlanPerkCopy(lang);
  for (const text of [copy.planner, copy.wallet]) expect(text).toMatch(/December 23, 2026|2026년 12월 23일|2026年12月23日/);
});

describe('확인 메일', () => {
  const booking = { bookingRef: 'CT-1', bookedAt: Date.parse('2026-12-23T09:00:00+09:00') as unknown, customerName: 'Alex', product: 'charter_dmz', tourDate: '2026-12-30', paxCount: 2, amountUSD: '10.00' };
  it.each(LANGS)('차터 예약 메일에만 받는 방법·조건·링크가 있다 (%s)', (lang) => {
    const copy = charterPlanPerkCopy(lang);
    const { html, text } = buildDefaultConfirmationEmail(booking, null, null, lang);
    for (const part of [copy.how, copy.terms]) { expect(text).toContain(part); expect(html).toContain(part.replace(/>/g, '&gt;')); }
    expect(html).toContain('href="https://cocotripkr.com/mypage?tab=coupons"');
    const airport = buildDefaultConfirmationEmail({ ...booking, product: 'airport_seoul_central' }, null, null, lang);
    expect(airport.html + airport.text).not.toContain('tab=coupons');
  });
  it.each([
    ['시행 전에 예약하고 시행 뒤에 입금이 확인된 QR 예약', { bookingRef: 'CT-20261222-417', transactionId: 'PAYPALTX1' }],
    ['시행 전에 만든 예약을 뒤에 다시 보내는 메일', { bookedAt: Date.parse('2026-12-22T23:00:00+09:00') }],
    ['만든 때를 모르는 예약', { bookedAt: undefined }],
  ])('이용권을 못 받는 손님에게 약속하지 않는다: %s', (_name, extra) => {
    const mail = buildDefaultConfirmationEmail({ ...booking, ...extra }, null, null, 'en');
    expect(mail.html + mail.text).not.toContain('tab=coupons');
  });
});

describe('POST /api/charter-plan-perk', () => {
  const call = async (method = 'POST') => {
    const out = { status: 0, body: {} as Record<string, unknown> };
    await handler({ method, headers: {} }, { writeHead: (s: number) => { out.status = s; }, end: (b: string) => { out.body = JSON.parse(b); } });
    return out;
  };
  beforeEach(() => {
    vi.clearAllMocks();
    server.verify.mockResolvedValue({ ok: true, uid: 'u1', email: 'a@example.test', emailVerified: true });
    server.db.mockReturnValue({ fake: true });
    server.sync.mockResolvedValue({ issued: 1, revoked: 0, passes: [{ code: 'C', maxDays: 5, expiresAt: 9 }], justUsed: ['D'] });
  });
  it('토큰에서 확인한 신원만 넘긴다', async () => {
    expect(await call()).toEqual({ status: 200, body: { ok: true, uid: 'u1', passes: [{ code: 'C', maxDays: 5, expiresAt: 9 }], justUsed: ['D'] } });
    expect(server.sync).toHaveBeenCalledWith({ fake: true }, { uid: 'u1', email: 'a@example.test', emailVerified: true });
  });
  it('로그인하지 않았거나 POST 가 아니면 아무것도 하지 않는다', async () => {
    server.verify.mockResolvedValue({ ok: false, status: 401, error: 'no token' });
    expect((await call()).status).toBe(401);
    expect((await call('GET')).status).toBe(405);
    expect(server.sync).not.toHaveBeenCalled();
  });
  it('실패해도 500 으로 끝나고 내부 오류 글을 내보내지 않는다', async () => {
    server.sync.mockRejectedValue(new Error('secret detail'));
    const out = await call();
    expect(out.status).toBe(500);
    expect(JSON.stringify(out.body)).not.toContain('secret detail');
    expect(server.capture).toHaveBeenCalledTimes(1);
  });
});
