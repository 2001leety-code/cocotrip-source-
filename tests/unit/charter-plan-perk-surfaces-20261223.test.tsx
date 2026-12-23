// @vitest-environment jsdom
/** 차터 예약 이용권 안내 — 화면·메일·서버 창구 (2026-12-23). 대상이 아닌 상품에는 아무 데도 나오지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const server = vi.hoisted(() => ({ verify: vi.fn(), db: vi.fn(), sync: vi.fn(), capture: vi.fn(async () => {}) }));
vi.mock('../../api/_shared/user-auth.js', () => ({ verifyOnboardingUserToken: server.verify }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: server.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ captureError: server.capture }));
vi.mock('../../api/_shared/charter-plan-perk.js', () => ({ syncCharterPlanPerks: server.sync }));

import { CharterPlanPerkDone, CharterPlanPerkOffer } from '../../src/components/CharterPlanPerkNote';
import { charterPlanPerkCopy } from '../../api/_shared/charter-plan-perk-policy.js';
import { buildDefaultConfirmationEmail } from '../../api/_send-email.js';
import handler from '../../api/charter-plan-perk.js';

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

describe('확인 메일', () => {
  const booking = { bookingRef: 'CT-1', customerName: 'Alex', product: 'charter_dmz', tourDate: '2026-12-30', paxCount: 2, amountUSD: '10.00' };
  it.each(LANGS)('차터 예약 메일에만 받는 방법·조건·링크가 있다 (%s)', (lang) => {
    const copy = charterPlanPerkCopy(lang);
    const { html, text } = buildDefaultConfirmationEmail(booking, null, null, lang);
    for (const part of [copy.how, copy.terms]) { expect(text).toContain(part); expect(html).toContain(part.replace(/>/g, '&gt;')); }
    expect(html).toContain('href="https://cocotripkr.com/mypage?tab=coupons"');
    const airport = buildDefaultConfirmationEmail({ ...booking, product: 'airport_seoul_central' }, null, null, lang);
    expect(airport.html + airport.text).not.toContain('tab=coupons');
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
    server.sync.mockResolvedValue({ issued: 1, revoked: 0 });
  });
  it('토큰에서 확인한 신원만 넘긴다', async () => {
    expect(await call()).toEqual({ status: 200, body: { ok: true, issued: 1, revoked: 0 } });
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
