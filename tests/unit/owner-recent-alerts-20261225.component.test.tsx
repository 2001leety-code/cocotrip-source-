// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnerRecentAlerts } from '../../src/components/OwnerRecentAlerts';
import { AdminWebchatInbox } from '../../src/components/AdminWebchatInbox';
import { AdminExternalInbox } from '../../src/components/AdminExternalInbox';
import AdminAllBookings from '../../src/pages/AdminAllBookings';
void React;

const auth = vi.hoisted(() => ({ user: { uid: 'owner', getIdToken: vi.fn(async () => 'synthetic-token') } }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));
const network = vi.fn();
const NOW = Date.now();
const json = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ ok: true, data }) });
const alert = (n: number, over = {}) => ({ id: String(n).repeat(64), kind: 'booking', atMs: NOW - n * 60_000, title: `새 예약 ${n}`, body: '12월 30일(수)\n$89.00', path: `/admin/all-bookings?focus=CT-${n}`, ...over });
const Where = () => { const at = useLocation(); return <p data-testid="where">{at.pathname}{at.search}</p>; };
const show = () => render(<MemoryRouter><OwnerRecentAlerts /><Where /></MemoryRouter>);

beforeEach(() => { localStorage.clear(); network.mockReset(); vi.stubGlobal('fetch', network); Element.prototype.scrollIntoView = vi.fn(); });
// 창을 닫을 때 초점을 돌려주는 일은 한 박자 뒤에 돈다. 기다리지 않으면 화면이 사라진 뒤에 돌아 'document is not defined' 가 난다.
afterEach(async () => { cleanup(); await new Promise((r) => setTimeout(r, 30)); vi.unstubAllGlobals(); });

describe('방금 온 알림', () => {
  it('누르면 그 건으로 가고, 누른 것은 다시 나오지 않는다', async () => {
    network.mockResolvedValue(json({ alerts: [alert(1), alert(2)] }));
    show();
    fireEvent.click(await screen.findByRole('link', { name: /새 예약 1/ }));
    expect(screen.getByTestId('where').textContent).toBe('/admin/all-bookings?focus=CT-1');
    const fresh = () => screen.getByRole('heading', { name: /방금 온 알림/ }).closest('section')!.querySelector('ul')!;
    expect(fresh().textContent).not.toContain('새 예약 1');
    cleanup(); show();
    await screen.findByText('새 예약 2');
    expect(fresh().textContent).not.toContain('새 예약 1');
    // 누른 것은 없어지지 않고 접힌 "지난 알림"에서 다시 볼 수 있다.
    expect(screen.getByText('지난 알림 1개').closest('details')?.textContent).toContain('새 예약 1');
    fireEvent.click(screen.getByRole('button', { name: '모두 봤어요' }));
    expect(screen.queryByText(/방금 온 알림/)).toBeNull();
    expect(screen.getByText('지난 알림 2개')).toBeTruthy();
  });
  it('하루가 지난 것은 안 눌렀어도 지난 알림에 날짜와 함께 있다', async () => {
    network.mockResolvedValue(json({ alerts: [alert(1), alert(2, { atMs: NOW - 2 * 86_400_000 })] }));
    show();
    expect(await screen.findByText('방금 온 알림 1개')).toBeTruthy();
    const past = screen.getByText('지난 알림 1개').closest('details')!;
    expect(past.open).toBe(false);
    expect(past.textContent).toMatch(/새 예약 2\d+\. \d+\. /);
  });
  it('결제 알림은 전체 글을 펼쳐 읽고 복사한다. 다른 알림에는 없다', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    network.mockResolvedValue(json({ alerts: [alert(1, { detail: '환불이 됐는지 아직 몰라요\n우리용: X-1' }), alert(2)] }));
    show();
    expect(await screen.findAllByText('전체 글 보기')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '이 글 복사하기', hidden: true }));
    expect(await screen.findByText('복사했어요')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('환불이 됐는지 아직 몰라요\n우리용: X-1');
  });
  it('세 개까지만 보이고 나머지는 수로 말한다', async () => {
    network.mockResolvedValue(json({ alerts: [1, 2, 3, 4, 5].map((n) => alert(n)) }));
    show();
    expect(await screen.findByText('방금 온 알림 5개')).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByText(/나머지 2개/)).toBeTruthy();
  });
  it('못 읽거나 이상한 줄이면 숨는다 — 관리자 화면 밖의 주소로는 가지 않는다', async () => {
    network.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ ok: false }) });
    show();
    await waitFor(() => expect(network).toHaveBeenCalled());
    expect(screen.queryByText(/방금 온 알림/)).toBeNull();
    cleanup();
    network.mockResolvedValueOnce(json({ alerts: [alert(1, { path: 'https://evil.invalid' }), alert(2, { path: '//evil.invalid' })] }));
    show();
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('알림에서 온 건이 바로 열린다', () => {
  it('사이트 채팅: 둘째 쪽에 있는 대화도 한 번 열린다', async () => {
    const sessions = Array.from({ length: 7 }, (_, i) => ({ sessionId: `sess_synthetic_owner_preview_${i}_chat`, lastMessageAtMs: NOW - (i + 1) * 60_000, lastMessageFrom: 'customer', ownerType: 'guest', language: 'en' }));
    const target = sessions[6];
    network.mockImplementation(async (url: string) => json(url.includes('?')
      ? { generatedAtMs: NOW, session: target, messagesPossiblyTruncated: false, messages: [{ id: 'm_1', from: 'customer', text: 'SYNTHETIC BODY', language: 'en', truncated: false, ts: target.lastMessageAtMs }] }
      : { generatedAtMs: NOW, sessions, possiblyTruncated: false }));
    const { rerender } = render(<AdminWebchatInbox language="ko" openId={target.sessionId} />);
    expect(await screen.findByText('SYNTHETIC BODY')).toBeTruthy();
    rerender(<AdminWebchatInbox language="ko" openId={target.sessionId} />);
    expect(network.mock.calls.filter(([url]) => String(url).includes('?'))).toHaveLength(1);
  });
  it('모르는 대화 번호면 아무것도 열지 않는다', async () => {
    network.mockResolvedValue(json({ generatedAtMs: NOW, sessions: [], possiblyTruncated: false }));
    render(<AdminWebchatInbox language="ko" openId="nope" />);
    await waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    expect(network.mock.calls.some(([url]) => String(url).includes('?'))).toBe(false);
  });
  it('메일·왓츠앱: 목록에 있는 그 글이 열린다', async () => {
    const id = 'c'.repeat(64);
    const messages = [{ id, channel: 'email', accountId: 'primary', kind: 'text', sender: 'guest@example.invalid', subject: 'SYNTHETIC SUBJECT', sourceAtMs: NOW - 60_000, receivedAtMs: NOW - 50_000, truncated: false }];
    render(<AdminExternalInbox language="ko" previewMode openId={id} previewData={{ generatedAtMs: NOW, listStatus: 'ok', channels: [], messages, possiblyTruncated: false } as never} />);
    expect(await screen.findByText('[Synthetic preview message]')).toBeTruthy();
  });
  it('급하지 않은 메일(?inbox=mail): 한 통이 아니라 메일만 추린 목록을 연다', async () => {
    const row = (id: string, channel: string, subject: string) => ({ id: id.repeat(64), channel, accountId: 'primary', kind: 'text', sender: 'guest@example.invalid', subject, sourceAtMs: NOW - 60_000, receivedAtMs: NOW - 50_000, truncated: false });
    const messages = [row('c', 'email', 'SYNTHETIC MAIL'), row('d', 'whatsapp', '')];
    const props = { language: 'ko', previewMode: true, openId: 'mail', previewData: { generatedAtMs: NOW, listStatus: 'ok', channels: [], messages, possiblyTruncated: false } } as never;
    const view = render(<AdminExternalInbox {...(props as object)} />);
    const filter = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    await waitFor(() => expect(filter.value).toBe('email'));
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    expect(screen.queryByText('[Synthetic preview message]')).toBeNull();
    // 추린 것을 사람이 바꾸면 다시 그려져도 되돌리지 않는다.
    fireEvent.change(filter, { target: { value: 'all' } });
    view.rerender(<AdminExternalInbox {...(props as object)} />);
    await new Promise((r) => setTimeout(r, 80));
    expect(filter.value).toBe('all');
  });
  it('메일만 추린 목록에서 왓츠앱 알림을 눌러도 그 글이 열린다', async () => {
    const row = (id: string, channel: string, subject: string) => ({ id: id.repeat(64), channel, accountId: 'primary', kind: 'text', sender: 'guest@example.invalid', subject, sourceAtMs: NOW - 60_000, receivedAtMs: NOW - 50_000, truncated: false });
    const messages = [row('c', 'email', 'SYNTHETIC MAIL'), row('d', 'whatsapp', '')];
    const props = { language: 'ko', previewMode: true, previewData: { generatedAtMs: NOW, listStatus: 'ok', channels: [], messages, possiblyTruncated: false } };
    const view = render(<AdminExternalInbox {...(props as object as never)} openId="mail" />);
    const filter = screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    await waitFor(() => expect(filter.value).toBe('email'));
    view.rerender(<AdminExternalInbox {...(props as object as never)} openId={'d'.repeat(64)} />);
    expect(await screen.findByText('[Synthetic preview message]')).toBeTruthy();
    expect(filter.value).toBe('all');
    // 메일 알림은 추린 목록을 그대로 두고 연다.
    fireEvent.change(filter, { target: { value: 'email' } });
    view.rerender(<AdminExternalInbox {...(props as object as never)} openId={'c'.repeat(64)} />);
    expect(await screen.findByText('[Synthetic preview message]')).toBeTruthy();
    expect(filter.value).toBe('email');
  });
  it('예약: 시험 예약 숨기기에 걸려도 맨 위에 보인다', async () => {
    const row = (id: string, over = {}) => ({ source: 'cocotrip', kind: 'paypal', id, bookingRef: id, label: `예약 ${id}`, date: '2026-12-30', amountKRW: 1, priceUSD: 1, status: 'CONFIRMED', detail: '', createdAtMs: 1, isTest: false, refundable: false, ...over });
    network.mockResolvedValue(json({ items: [row('A-1'), row('B-2', { isTest: true })], total: 2, counts: { cocotrip: 2, mood: 0, paypal: 2 } }));
    const view = render(<MemoryRouter initialEntries={['/admin/all-bookings?focus=B-2']}><AdminAllBookings /></MemoryRouter>);
    expect(await screen.findByText('방금 누른 예약')).toBeTruthy();
    expect(view.container.querySelector('article')?.textContent).toContain('예약 B-2');
  });
});
