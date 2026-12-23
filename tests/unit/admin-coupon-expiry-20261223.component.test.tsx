// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

void React;
const user = vi.hoisted(() => ({ uid: 'u', getIdToken: async () => 'fake' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user, loading: false }) }));
const { default: AdminCoupons } = await import('@/pages/AdminCoupons');
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('만료 기간을 지우고 다시 적은 대로 발행하고, 비워 두면 발행하지 않는다', async () => {
  const fetchMock = vi.fn<(url: string, init?: { body?: string }) => Promise<unknown>>(async () => ({ ok: true, json: async () => ({ ok: true, data: { couponId: 'COUPON-00000001', label: '5%', targetEmail: 'a@example.test', expiresAt: '2027-01-22T00:00:00Z' } }) }));
  vi.stubGlobal('fetch', fetchMock);
  const type = userEvent.setup();
  render(<MemoryRouter><AdminCoupons /></MemoryRouter>);
  const days = screen.getByRole('spinbutton', { name: /만료 기간/ });
  await type.type(screen.getAllByRole('textbox')[0], 'a@example.test');
  await type.clear(days);
  await type.click(screen.getByRole('button', { name: /발행$/ }));
  expect(screen.getByText(/1일에서 3650일 사이/)).toBeInTheDocument();
  const issues = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('issue-coupon'));
  expect(issues()).toHaveLength(0);
  await type.type(days, '30');
  await type.click(screen.getByRole('button', { name: /발행$/ }));
  await waitFor(() => expect(issues()).toHaveLength(1));
  expect(JSON.parse(String(issues()[0][1]?.body))).toMatchObject({ expiryDays: 30 });
});
