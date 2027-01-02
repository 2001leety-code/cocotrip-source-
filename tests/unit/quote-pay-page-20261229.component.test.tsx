// @vitest-environment jsdom
// 손님이 보증금을 내는 화면(/quote): 링크 열쇠 숨기기, 동의 뒤에만 PayPal, 답이 끊기면 다시 내게 하지 않기.
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

void React;
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'ko', t: (key: string) => key, changeLanguage: vi.fn() }) }));
vi.mock('@/sections/Header', () => ({ Header: () => null }));
vi.mock('@/sections/Footer', () => ({ Footer: () => null }));
interface Options { createOrder: () => Promise<string>; onApprove: (data: { orderID: string }) => Promise<void>; onError: () => void }
const paypal = vi.hoisted(() => ({ options: null as unknown, fail: false }));
vi.mock('@/lib/paypalSdk', () => ({ loadPaypal: async () => { if (paypal.fail) throw new Error('PAYPAL_BLOCKED'); return { Buttons: (options: unknown) => { paypal.options = options; return { render: async () => undefined, close: async () => undefined }; } }; } }));
const { default: QuotePayPage } = await import('../../src/pages/QuotePayPage');

const QUOTE = { state: 'open', guestName: 'Mina', language: 'en', pax: 4, stopWait: true, totalKRW: 700_000, depositKRW: 140_000, depositUSD: '$103.70', days: [{ date: '2027-05-03', balanceKRW: 280_000 }, { date: '2027-05-06', balanceKRW: 280_000 }] };
let bodies: Record<string, unknown>[] = [];
function serve(answers: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); bodies.push(body);
    const answer = answers[body.action] as { status?: number; data?: unknown } | undefined;
    if (!answer) throw new TypeError('network');
    const status = answer.status ? answer.status : 200;
    return { ok: status === 200, status, json: async () => ({ ok: status === 200, data: answer.data }) };
  }));
}
const show = (hash = '#t=q1.key') => { window.history.replaceState(null, '', `/quote${hash}`); render(<MemoryRouter><QuotePayPage /></MemoryRouter>); };
const options = () => paypal.options as Options;
beforeEach(() => { bodies = []; paypal.options = null; paypal.fail = false; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('/quote', () => {
  it('열쇠는 주소에서 바로 지우고, 견적을 쓴 언어로 금액과 날짜를 보인다', async () => {
    serve({ view: { data: QUOTE } });
    show();
    await screen.findByText('$103.70');
    expect(window.location.hash).toBe('');
    expect(screen.getAllByText('₩280,000')).toHaveLength(2);
    expect(screen.getByText(/Free cancellation until 24 hours/)).toBeTruthy();
    expect(screen.getByText(/up to 30 minutes of waiting/)).toBeTruthy();
    expect(paypal.options).toBeNull();
    // 로그인으로 잠근 시험판에서도 열리고, 다른 사이트로는 로그인 정보가 가지 않는다
    expect(vi.mocked(fetch).mock.calls[0]).toMatchObject(['/api/quote-pay', { credentials: 'same-origin', referrerPolicy: 'no-referrer' }]);
  });
  it('동의한 뒤에만 PayPal 이 열리고, 내면 받았다고 한다', async () => {
    serve({ view: { data: QUOTE }, order: { data: { state: 'open', orderID: 'O1' } }, capture: { data: { state: 'paid' } } });
    show();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(paypal.options).not.toBeNull());
    expect(await options().createOrder()).toBe('O1');
    await act(async () => { await options().onApprove({ orderID: 'O1' }); });
    expect(screen.getByText('Deposit received')).toBeTruthy();
    expect(bodies.map((body) => body.action)).toEqual(['view', 'order', 'capture']);
  });
  it('돌려준 보증금은 돌려줬다고 하고, 받을 돈과 취소 조건을 말하지 않는다', async () => {
    serve({ view: { data: { state: 'refunded', language: 'en', depositKRW: 140_000, depositUSD: '$103.70' } } });
    show();
    await screen.findByText('Deposit returned');
    expect(document.body.textContent).not.toMatch(/undefined|NaN|Mina/);
    expect(screen.queryByText('₩280,000')).toBeNull();
    expect(screen.queryByText(/Free cancellation/)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('청구한 뒤 답이 끊기면 다시 내는 단추를 거두고 확인 중이라고 한다', async () => {
    serve({ view: { data: QUOTE }, order: { data: { state: 'open', orderID: 'O1' } } });
    show();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(paypal.options).not.toBeNull());
    await act(async () => { await options().onApprove({ orderID: 'O1' }); });
    expect(screen.getByText(/Please do not pay again/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('주문을 못 만들거나 거절되면 돈이 안 나갔다고 말한다', async () => {
    serve({ view: { data: QUOTE }, order: { status: 500 }, capture: { data: { state: 'declined' } } });
    show();
    fireEvent.click(await screen.findByRole('checkbox'));
    await waitFor(() => expect(paypal.options).not.toBeNull());
    await act(async () => { await options().createOrder().catch(() => undefined); });
    expect(screen.getByRole('alert').textContent).toContain('did not start and you were not charged');
    await act(async () => { await options().onApprove({ orderID: 'O1' }); });
    expect(screen.getByRole('alert').textContent).toContain('did not go through and you were not charged');
  });
  it('PayPal 이 막혔을 때, 닫힌 링크, 틀린 링크, 못 읽었을 때의 말', async () => {
    paypal.fail = true;
    serve({ view: { data: QUOTE } });
    show();
    fireEvent.click(await screen.findByRole('checkbox'));
    await screen.findByText(/PayPal did not open/);
    for (const [answer, words] of [[{ data: { state: 'closed' } }, /닫힌 링크/], [{ status: 404 }, /열리지 않는 링크/], [{ status: 500 }, /화면을 열지 못했어요/]] as const) {
      cleanup(); serve({ view: answer }); show();
      expect(await screen.findByText(words)).toBeTruthy();
    }
    cleanup(); serve({ view: { data: { state: 'late', language: 'ja' } } }); show();
    expect(await screen.findByText(/期限が切れました/)).toBeTruthy(); // 견적을 쓴 말로 알린다
    cleanup(); document.documentElement.scrollTop = 900; serve({ view: { data: { state: 'late', language: 'ja' } } }); show();
    await screen.findByText(/期限が切れました/);
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(0)); // 말이 화면 밖 위에 있지 않다
    cleanup(); window.history.replaceState(null, ''); show('');
    expect(await screen.findByText(/열리지 않는 링크/)).toBeTruthy();
  });
});
