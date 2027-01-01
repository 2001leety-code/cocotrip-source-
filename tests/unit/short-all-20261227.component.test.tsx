// @vitest-environment jsdom
// 짧게 보기 넷째 묶음: 안 맞는 결제, 쿠폰, 투어 가능한 날, 플랜 찾기, 후기, 번역, 상품, 배차 시간표, 달력.
// 서버가 됐다고 해야 도장, 답을 못 받으면 같은 단추를 다시 내지 않기, 못 읽은 것을 0 으로 말하지 않기.
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askServer, type Did } from '@/lib/didIt';
import { forgetJobs } from '@/lib/jobs';
import { ShortMismatch } from '@/components/short/ShortMismatch';
import { ShortCoupon } from '@/components/short/ShortCoupon';
import { ShortOpenDays } from '@/components/short/ShortOpenDays';
import { ShortPlans } from '@/components/short/ShortPlans';
import { ShortReviewGate } from '@/components/short/ShortReviewGate';
import { ShortTranslations } from '@/components/short/ShortTranslations';
import { ShortGoods } from '@/components/short/ShortGoods';
import { ShortDispatchDay } from '@/components/short/ShortDispatchDay';
import { ShortDecisions } from '@/components/short/ShortDecisions';
import { ShortMonth } from '@/components/short/ShortMonth';
import { ShortMenu } from '@/components/short/ShortMenu';
import { regionName } from '@/lib/regionName';
import { forgetReplyKorean } from '@/lib/replyKorean';
import type { PlanDetail } from '@/pages/AdminPlans';
import type { ReportedReview } from '@/pages/AdminReviews';

void React;
const show = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);
const sheet = () => screen.getByRole('dialog');
/** 꾹 누르는 단추는 화면 읽기 프로그램으로 두 번 눌러야 된다. */
const press = (name: string | RegExp) => {
  const button = within(sheet()).getByRole('button', { name });
  fireEvent.click(button, { detail: 0 });
  if (button.textContent?.startsWith('한 번 더 누르면 돼요')) fireEvent.click(button, { detail: 0 });
};
const stamped = (text: string) => waitFor(() => expect(document.querySelector('.cg-stamp')?.textContent).toBe(text));
const yes = async (): Promise<Did> => ({ ok: true });
const lost = async (): Promise<Did> => ({ ok: false, unsure: true, error: '연결 끊김' });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => { cleanup(); forgetJobs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); await new Promise((next) => { setTimeout(next, 30); }); });

describe('서버에 시킨 일의 답', () => {
  const token = async () => 'fake';
  const answer = (status: number, body: string) => async () => new Response(body, { status });
  it('됐다, 안 됐다(까닭), 모른다를 나눈다', async () => {
    expect(await askServer(token, '/x', 'POST', {}, { send: answer(200, '{"ok":true}') })).toMatchObject({ ok: true });
    expect(await askServer(token, '/x', 'POST', {}, { send: answer(409, '{"ok":false,"error":"이미 끝남"}') })).toMatchObject({ ok: false, error: '이미 끝남' });
    expect((await askServer(token, '/x', 'POST', {}, { send: answer(409, '{"ok":false}') })).unsure).toBe(false);
    expect(await askServer(token, '/x', 'POST', {}, { send: answer(504, '<html>') })).toMatchObject({ ok: false, unsure: true });
    expect(await askServer(token, '/x', 'POST', {}, { send: async () => { throw new TypeError('Failed to fetch'); } })).toMatchObject({ ok: false, unsure: true });
  });
  it('까닭 없는 5xx, 빈 답, 증거 없는 200 은 모르는 것이고, 돈이 안 나갔다고 아는 까닭만 안 된 것이다', async () => {
    const ask = (status: number, body: string, proof?: (json: Record<string, unknown>) => boolean) => askServer(token, '/x', 'POST', {}, { send: answer(status, body), proof });
    for (const [status, body] of [[500, '{"ok":false,"error":"x"}'], [200, ''], [200, '{}'], [200, '[]'], [202, '{"ok":true}'], [408, '{"ok":false}'], [409, '{"ok":false,"code":"REFUND_RESULT_UNKNOWN"}'], [502, '{"ok":false,"code":"REFUND_RESULT_UNKNOWN"}']] as const) expect(await ask(status, body), body).toMatchObject({ ok: false, unsure: true });
    expect(await ask(502, '{"ok":false,"code":"PAYPAL_REFUND_FAILED"}')).toMatchObject({ ok: false, unsure: false });
    expect((await ask(504, '<html>')).error).toBe('됐는지 확인하지 못했어요 (504)');
    expect(await ask(200, '{"ok":true,"code":"REFUND_PENDING_VERIFICATION"}')).toMatchObject({ ok: false, unsure: true });
    expect(await ask(200, '{"ok":true}', (json) => typeof json.couponId === 'string')).toMatchObject({ ok: false, unsure: true });
  });
  it('보내기도 전에 막히면 안 보낸 것이다', async () => {
    const send = vi.fn();
    expect(await askServer(async () => { throw new Error('로그인 끝남'); }, '/x', 'POST', {}, { send })).toMatchObject({ ok: false, unsure: false });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('금액이 안 맞는 결제', () => {
  const item = { orderID: 'O1', flow: 'single', userEmail: 'g@example.invalid', expectedAmountMinor: 30000, expectedCurrency: 'USD', actualAmountMinor: 29000, actualCurrency: 'USD', paymentCaptured: true, captureID: 'C1', captureStatus: 'COMPLETED', mismatchCode: 'AMOUNT_MISMATCH', mismatchDetail: 'expected=30000', createdAtMs: Date.parse('2026-12-26T01:00:00Z') };
  const page = (over: object = {}) => show(<ShortMismatch items={[item] as never} truncated={false} loading={false} error={null} onReload={() => undefined} money={(n, c) => `${c}${((n || 0) / 100).toFixed(2)}`} onResolve={yes} onGone={() => undefined} {...over} />);
  const open = () => fireEvent.click(screen.getByRole('button', { name: /덜 받았어요/ }));

  it('경고는 목록과 창에 그대로 있고, 까닭은 쉬운 말이 먼저 나온다', () => {
    page();
    expect(document.body.textContent).toContain('결제 화면의 환불 단추도 이 주문에는 못 써요');
    open();
    expect(sheet().textContent).toContain('여기서는 돈이 움직이지 않아요');
    expect(sheet().textContent).toContain('받은 돈이 주문한 돈과 달라요');
    expect(sheet().textContent).toContain('AMOUNT_MISMATCH');
  });
  it('환불 기록은 한 번 더 묻고, 서버가 됐다고 해야 도장이 찍힌다', async () => {
    const onResolve = vi.fn(yes); const onGone = vi.fn();
    page({ onResolve, onGone });
    open();
    press('환불했다고 적기');
    expect(onResolve).not.toHaveBeenCalled();
    expect(sheet().textContent).toContain('여기서는 환불이 되지 않아요');
    press('꾹 눌러 환불 기록');
    await stamped('환불 기록');
    expect(onResolve.mock.calls).toEqual([['O1', 'REFUNDED', '']]);
    expect(onGone).toHaveBeenCalledWith('O1');
  });
  it('답을 못 받으면 도장도 없고 같은 단추도 없다', async () => {
    page({ onResolve: lost });
    open();
    press('반려');
    press('꾹 눌러 반려');
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('답을 못 받았어요');
    expect(within(sheet()).queryByRole('button', { name: /꾹 눌러/ })).toBeNull();
    expect(document.querySelector('.cg-stamp')).toBeNull();
  });
  it('처리 중인 돈과 모르는 돈을 안 받았다고 하지 않고, PayPal이 거절한 것만 안 받은 것이다', () => {
    for (const [status, word, line] of [['PENDING', '처리 중', '처리 중이에요'], ['DECLINED', '돈 안 받음', '들어오지 않았어요'], [null, '받았는지 모름', '몰라요'], ['NEW_WORD', '받았는지 모름', '몰라요']] as const) {
      page({ items: [{ ...item, paymentCaptured: false, captureStatus: status }] });
      const row = screen.getByRole('button', { name: /g@example.invalid/ });
      expect(row.textContent).toContain(word);
      expect(row.textContent).toContain(line);
      expect(row.textContent).not.toContain('덜 받았어요');
      if (status !== 'DECLINED') expect(row.textContent).not.toContain('안 받음');
      fireEvent.click(row);
      expect(sheet().textContent?.includes('두 번 낼 수 있어요')).toBe(status === 'PENDING');
      cleanup();
    }
  });
  it('못 읽은 것을 없다고 하지 않는다', () => {
    page({ items: null, error: '실패' });
    expect(screen.getByRole('alert').textContent).toContain('없다는 뜻이 아니에요');
    expect(screen.queryByText(/결제가 없어요/)).toBeNull();
  });
});

describe('쿠폰 한 장', () => {
  const kinds = [{ key: 'p5', name: '5% 할인' }, { key: 'k5', name: '₩50,000 할인' }];
  const fill = () => fireEvent.change(screen.getByPlaceholderText('guest@example.com'), { target: { value: 'a@example.invalid' } });
  it('적는 대로 쿠폰이 바뀌고, 묻고 나서 한 번만 나간다', async () => {
    const onSend = vi.fn(async () => ({ ok: true, coupon: { couponId: 'c', name: '₩50,000 할인', targetEmail: 'a@example.invalid', expiresAt: Date.parse('2027-03-01T00:00:00Z') } }));
    show(<ShortCoupon kinds={kinds} sent={[]} onSend={onSend} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: '₩50,000 할인' }));
    expect(document.querySelector('.cs-coupon')?.textContent).toContain('₩50,000 할인');
    fireEvent.click(screen.getByRole('button', { name: '이 쿠폰 보내기' }));
    expect(onSend).not.toHaveBeenCalled();
    press('꾹 눌러 보내기');
    expect(await screen.findByText('보냄')).toBeTruthy();
    expect(onSend.mock.calls).toEqual([['a@example.invalid', 'k5', 90]]);
  });
  it('자판이 단추를 가려도 자판의 "이동"으로 물어보는 창까지 가고, 그것만으로는 보내지 않는다', () => {
    const onSend = vi.fn(yes);
    show(<ShortCoupon kinds={kinds} sent={[]} onSend={onSend} />);
    const form = screen.getByPlaceholderText('guest@example.com').closest('form') as HTMLFormElement;
    fireEvent.submit(form);
    expect(document.querySelector('dialog')).toBeNull();
    fill();
    fireEvent.submit(form);
    expect(sheet().textContent).toContain('쿠폰을 줄까요?');
    expect(onSend).not.toHaveBeenCalled();
  });
  it('들어갔는지 모르면, 같은 손님께는 다시 보낼 수 없다', async () => {
    show(<ShortCoupon kinds={kinds} sent={[]} onSend={lost} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: '이 쿠폰 보내기' }));
    press('꾹 눌러 보내기');
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('두 장이 가지 않게');
    press('뒤로');
    expect(screen.getByRole('button', { name: '이 쿠폰 보내기' })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('guest@example.com'), { target: { value: 'b@example.invalid' } });
    expect(screen.getByRole('button', { name: '이 쿠폰 보내기' })).toBeEnabled();
  });
  it('가입하지 않은 이메일이면 쉬운 말로 알려 주고 도장을 찍지 않는다', async () => {
    show(<ShortCoupon kinds={kinds} sent={[]} onSend={async () => ({ ok: false, error: '이메일로 사용자를 찾지 못함: a@example.invalid' })} />);
    fill();
    fireEvent.click(screen.getByRole('button', { name: '이 쿠폰 보내기' }));
    press('꾹 눌러 보내기');
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('이 이메일로 가입한 손님이 없어요');
    expect(screen.queryByText('보냄')).toBeNull();
  });
  it('기간이 이상하면 보내지 않는다', () => {
    show(<ShortCoupon kinds={kinds} sent={[]} onSend={yes} />);
    fill();
    fireEvent.change(screen.getByDisplayValue('90'), { target: { value: '0' } });
    expect(screen.getByRole('alert').textContent).toContain('1일에서 3650일 사이');
    expect(screen.getByRole('button', { name: '이 쿠폰 보내기' })).toBeDisabled();
  });
});

describe('투어 가능한 날', () => {
  const page = (over: object = {}) => show(<ShortOpenDays tours={[{ id: 't', name: '서울' }]} tour="t" onTour={() => undefined} year={2026} month={11} onMove={() => undefined} today="2026-12-27" statusOf={(date) => (date === '2026-12-30' ? 'fully_booked' : 'available')} known failed={false} onRetry={() => undefined} onSave={async () => ''} {...over} />);
  it('날을 골라도 저장을 눌러야 바뀐다', async () => {
    const onSave = vi.fn(async () => '');
    page({ onSave });
    expect(document.body.textContent).toContain('막은 날 1일');
    fireEvent.click(screen.getByRole('button', { name: '12월 28일 가능' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '쉬는 날' }));
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(within(sheet()).getByRole('button', { name: '이대로 바꾸기' }));
    await stamped('쉬는 날');
    expect(onSave.mock.calls).toEqual([['2026-12-28', 'blackout']]);
  });
  it('못 바꾸면 까닭을 말하고 도장을 찍지 않는다', async () => {
    page({ onSave: async () => '권한이 없어요' });
    fireEvent.click(screen.getByRole('button', { name: '12월 28일 가능' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '만석' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '이대로 바꾸기' }));
    expect((await within(sheet()).findByRole('alert')).textContent).toContain('권한이 없어요');
    expect(sheet().textContent).toContain("지금은 '가능'이에요");
    expect(document.querySelector('.cg-stamp')).toBeNull();
  });
  it('저장됐는지 모르는 날 하나만 물음표로 잠근다', () => {
    page({ heldOf: (date: string) => date === '2026-12-28' });
    expect(screen.getByRole('button', { name: '12월 28일 모름' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '12월 29일 가능' })).toBeEnabled();
  });
  it('못 읽은 달은 물음표이고 누를 수 없다', () => {
    page({ known: false, failed: true });
    expect(screen.getByRole('button', { name: '12월 28일 모름' })).toBeDisabled();
    expect(document.body.textContent).not.toContain('모든 날에 예약을 받아요');
  });
});

describe('AI 플랜 찾기', () => {
  const plan = { planId: 'P1', title: '서울 3일', days: 3, userEmail: 'g@example.invalid', revisionCredits: 2, complaintsCount: 0, complaints: [], paymentStatus: 'paid', createdAt: '2026-12-20T00:00:00Z' } as unknown as PlanDetail;
  const page = async (over: object = {}) => {
    show(<ShortPlans onFind={async () => ({ plan })} onRead={async () => ({ plan: { ...plan, revisionCredits: 3 } })} onCredits={yes} onDelete={yes} reasons={{}} {...over} />);
    fireEvent.change(screen.getByPlaceholderText('guest@example.com'), { target: { value: 'P1' } });
    fireEvent.click(screen.getByRole('button', { name: '찾기' }));
    await screen.findByRole('dialog');
  };
  it('횟수가 바뀌었는지 모르면, 다시 읽기 전에는 고칠 수 없다', async () => {
    await page({ onCredits: lost });
    press('수정 횟수 고치기');
    expect(sheet().textContent).toContain('2번에서 3번으로 바꿀까요?');
    press('+1번');
    await within(sheet()).findByRole('alert');
    press('뒤로');
    expect(within(sheet()).queryByRole('button', { name: '수정 횟수 고치기' })).toBeNull();
    // 방금 끊긴 일은 서버가 아직 하는 중일 수 있다. 1분이 지나 읽은 것만 믿는다.
    press('다시 읽어 확인하기');
    await waitFor(() => expect(sheet().textContent).toContain('3번더 고칠 수 있어요'));
    expect(within(sheet()).queryByRole('button', { name: '수정 횟수 고치기' })).toBeNull();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    press('다시 읽어 확인하기');
    await waitFor(() => expect(within(sheet()).queryByRole('button', { name: '수정 횟수 고치기' })).toBeTruthy());
    expect(within(sheet()).getByRole('button', { name: '수정 횟수 고치기' })).toBeTruthy();
  });
  it('늦게 온 옛 답이 방금 고친 횟수를 되돌리지 않는다', async () => {
    const answers: ((value: object) => void)[] = [];
    await page({ onCredits: lost, onRead: () => new Promise((next) => { answers.push(next); }) });
    press('수정 횟수 고치기');
    press('+1번');
    await within(sheet()).findByRole('alert');
    press('뒤로');
    press('다시 읽어 확인하기');
    press('닫기');
    await new Promise((next) => { setTimeout(next, 30); });
    fireEvent.click(screen.getByRole('button', { name: '찾기' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    await screen.findByRole('dialog');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    press('다시 읽어 확인하기');
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1]({ plan: { ...plan, revisionCredits: 7 } });
    await waitFor(() => expect(sheet().textContent).toContain('7번더 고칠 수 있어요'));
    answers[0]({ plan: { ...plan, revisionCredits: 2 } });
    await new Promise((next) => { setTimeout(next, 20); });
    expect(sheet().textContent).toContain('7번더 고칠 수 있어요');
  });
  it('번호로 찾아 지운 뒤, 그 손님의 플랜이 다 없어졌다고 말하지 않는다', async () => {
    await page();
    press('플랜 지우기');
    press('꾹 눌러 지우기');
    await stamped('지움');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 3000 });
    expect(document.body.textContent).not.toContain('그 손님의 플랜이 없어요');
    expect(document.body.textContent).toContain('다른 플랜은 이메일로 찾아 주세요');
  });
  it('지우기는 사본을 남기는지 말하고, 손님이 부탁한 때만 안 남긴다', async () => {
    const onDelete = vi.fn(yes);
    await page({ onDelete });
    press('플랜 지우기');
    expect(sheet().textContent).toContain('30일 동안 남겨 둬요');
    fireEvent.click(within(sheet()).getByRole('checkbox'));
    expect(sheet().textContent).toContain('되살릴 수 없어요');
    press('꾹 눌러 사본 없이 지우기');
    await waitFor(() => expect(onDelete.mock.calls).toEqual([['P1', true]]));
  });
});

describe('후기, 번역, 결정할 일', () => {
  const review = { id: 'r1', status: 'reported', rating: 2, text: 'Bad words', authorName: 'G', targetType: 'tour', targetId: 'dmz-tour', createdAt: 1, reportReason: 'spam' } as unknown as ReportedReview;
  it('후기 지우기만 한 번 더 묻고, 숨기기는 바로 된다', async () => {
    const onDecide = vi.fn(yes);
    show(<ShortReviewGate reviews={[review]} loading={false} error={null} filter="reported" onFilter={() => undefined} onReload={() => undefined} onDecide={onDecide} token={null} />);
    fireEvent.click(screen.getByRole('button', { name: /Bad words/ }));
    expect(sheet().textContent).toContain('광고 같음');
    press('지우기');
    expect(onDecide).not.toHaveBeenCalled();
    expect(sheet().textContent).toContain('지우면 되돌릴 수 없어요');
    press('뒤로');
    press('숨기기');
    await stamped('숨김');
    expect(onDecide.mock.calls).toEqual([[review, 'hide']]);
  });
  it('한국어로 먼저 보기가 켜져 있어도, 처리방침에 없는 후기 글은 번역 AI 로 보내지 않는다', async () => {
    const calls: Array<string | undefined> = [];
    forgetReplyKorean();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => { calls.push(init?.method); return new Response(JSON.stringify({ ok: true, data: { enabled: true, korean: ['번역'] } }), { status: 200 }); }));
    try {
      show(<ShortReviewGate reviews={[{ ...review, id: 'r8' }]} loading={false} error={null} filter="reported" onFilter={() => undefined} onReload={() => undefined} onCheck={async () => true} onDecide={yes} token={async () => 't'} />);
      fireEvent.click(screen.getByRole('button', { name: /Bad words/ }));
      await waitFor(() => expect(calls.length).toBeGreaterThan(0));
      await new Promise((done) => setTimeout(done, 300));
      expect(calls).not.toContain('POST');
      expect(sheet().textContent).toContain('Bad words');
    } finally { vi.unstubAllGlobals(); forgetReplyKorean(); }
  });
  it('숨기기를 누르면 그 단추가 "적는 중"이 되고, 그대로 두기는 제 이름으로 남는다', async () => {
    let end: (did: { ok: boolean }) => void = () => undefined;
    show(<ShortReviewGate reviews={[{ ...review, id: 'r9' }]} loading={false} error={null} filter="reported" onFilter={() => undefined} onReload={() => undefined} onCheck={async () => true} onDecide={() => new Promise((done) => { end = done; })} token={null} />);
    fireEvent.click(screen.getByRole('button', { name: /Bad words/ }));
    press('숨기기');
    expect(within(sheet()).getByRole('status').textContent).toBe('적는 중');
    expect(within(sheet()).getByRole('button', { name: '그대로 두기' })).toBeDisabled();
    expect(within(sheet()).queryByRole('button', { name: '숨기기' })).toBeNull();
    end({ ok: true });
    await stamped('숨김');
  });
  it('번역은 바뀐 것이 있어야 저장되고, 실패하면 고침이라고 하지 않는다', async () => {
    const onSave = vi.fn(async () => ({ ok: false, error: '안 됨' }));
    show(<ShortTranslations items={[{ id: 't1', originalText: '경복궁', translatedText: 'Gyeongbok', lang: 'en', source: 'gemini' }] as never} total={1} limit={100} loading={false} error={null} lang="" onLang={() => undefined} source="" onSource={() => undefined} langs={{ en: '영어' }} onSearch={() => undefined} onReload={() => undefined} onSave={onSave} onDelete={yes} />);
    fireEvent.click(screen.getByRole('button', { name: /경복궁/ }));
    expect(within(sheet()).getByRole('button', { name: '이대로 고치기' })).toBeDisabled();
    fireEvent.change(within(sheet()).getByRole('textbox'), { target: { value: 'Gyeongbokgung Palace' } });
    press('이대로 고치기');
    expect((await within(sheet()).findByRole('alert')).textContent).toBe('안 됐어요. 안 됨');
    expect(document.querySelector('.cg-stamp')).toBeNull();
  });
  it('다시 읽어 서버의 번역이 달라졌으면, 손대지 않은 칸은 따라가고 고치던 글은 두고 알린다', () => {
    const item = { id: 't1', originalText: '경복궁', translatedText: 'Gyeongbok', lang: 'en', source: 'gemini' };
    const page = (translatedText: string) => <MemoryRouter><ShortTranslations items={[{ ...item, translatedText }] as never} total={1} limit={100} loading={false} error={null} lang="" onLang={() => undefined} source="" onSource={() => undefined} langs={{ en: '영어' }} onSearch={() => undefined} onReload={() => undefined} onCheck={async () => true} onSave={yes} onDelete={yes} /></MemoryRouter>;
    const view = render(page('Gyeongbok'));
    fireEvent.click(screen.getByRole('button', { name: /경복궁/ }));
    const box = () => within(sheet()).getByRole('textbox') as HTMLTextAreaElement;
    view.rerender(page('Palace A'));
    expect(box().value).toBe('Palace A');
    fireEvent.change(box(), { target: { value: 'My words' } });
    view.rerender(page('Palace B'));
    expect(box().value).toBe('My words');
    expect(sheet().textContent).toContain('"Palace B"로 보여요');
    press('지금 글로 두기');
    expect(box().value).toBe('Palace B');
    expect(sheet().textContent).not.toContain('적으신 글과 달라요');
  });
  it('저장하는 동안에는 적은 글을 바꿀 수 없고, 도장 옆에는 저장한 글이 보인다', async () => {
    const item = { id: 't1', originalText: '경복궁', translatedText: 'Palace A', lang: 'en', source: 'gemini' };
    let finish: (did: Did) => void = () => undefined;
    const page = (translatedText: string) => <MemoryRouter><ShortTranslations items={[{ ...item, translatedText }] as never} total={1} limit={100} loading={false} error={null} lang="" onLang={() => undefined} source="" onSource={() => undefined} langs={{ en: '영어' }} onSearch={() => undefined} onReload={() => undefined} onCheck={async () => true} onSave={() => new Promise((next) => { finish = next; })} onDelete={yes} /></MemoryRouter>;
    const view = render(page('Palace A'));
    fireEvent.click(screen.getByRole('button', { name: /경복궁/ }));
    fireEvent.change(within(sheet()).getByRole('textbox'), { target: { value: 'My words' } });
    view.rerender(page('Palace B'));
    press('이대로 고치기');
    await waitFor(() => expect(within(sheet()).getByRole('button', { name: '지금 글로 두기' })).toBeDisabled());
    finish({ ok: true });
    await stamped('고침');
    expect((within(sheet()).getByRole('textbox') as HTMLTextAreaElement).value).toBe('My words');
  });
  it('저장하는 사이 목록의 글이 바뀌어도 다른 장소를 열 수 없고, 앞 장소의 글이 섞이지 않는다', async () => {
    const item = (id: string, originalText: string, translatedText: string) => ({ id, originalText, translatedText, lang: 'en', source: 'gemini' });
    let finish: (did: Did) => void = () => undefined;
    const page = (first: string) => <MemoryRouter><ShortTranslations items={[item('t1', '경복궁', first), item('t2', '창덕궁', 'Changdeok')] as never} total={2} limit={100} loading={false} error={null} lang="" onLang={() => undefined} source="" onSource={() => undefined} langs={{ en: '영어' }} onSearch={() => undefined} onReload={() => undefined} onCheck={async () => true} onSave={() => new Promise((next) => { finish = next; })} onDelete={yes} /></MemoryRouter>;
    const view = render(page('Palace A'));
    fireEvent.click(screen.getByRole('button', { name: /경복궁/ }));
    fireEvent.change(within(sheet()).getByRole('textbox'), { target: { value: 'My words' } });
    press('이대로 고치기');
    view.rerender(page('Palace B'));
    expect(within(sheet()).getByRole('button', { name: '닫기' })).toBeDisabled();
    finish({ ok: true });
    await stamped('고침');
    expect((within(sheet()).getByRole('textbox') as HTMLTextAreaElement).value).toBe('My words');
  });
  it('챙길 일을 새로 읽으면 열린 창도 새 수가 되고, 읽는 중에는 옛 수를 말하지 않는다', () => {
    const page = (count: number, busy: boolean) => <MemoryRouter><ShortDecisions items={[]} drafts={[]} words={{}} loading={false} error={null} onReload={() => undefined} onCheck={async () => true} todos={{ groups: [{ key: 'a', label: '밀린 답장', count, lines: count ? ['첫째 줄'] : [], to: '/x' }] as never, problem: null, busy }} onDecide={yes} /></MemoryRouter>;
    const view = render(page(3, false));
    fireEvent.click(screen.getByRole('tab', { name: /챙길 일/ }));
    fireEvent.click(screen.getByRole('button', { name: /밀린 답장/ }));
    expect(screen.getByRole('dialog', { name: '밀린 답장 3건' })).toBeTruthy();
    view.rerender(page(3, true));
    expect(sheet().textContent).toContain('새로 읽는 중이에요');
    expect(sheet().textContent).not.toContain('첫째 줄');
    view.rerender(page(0, false));
    expect(sheet().textContent).toContain('이제 남은 것이 없어요');
  });
  it('못 읽은 결정할 일은 물음표이고, 없다고 하지 않는다', () => {
    show(<ShortDecisions items={null} drafts={[]} words={{}} loading={false} error="실패" onReload={() => undefined} todos={{ groups: null, problem: '못 읽었어요' }} onDecide={yes} />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['?확인할 일', '?챙길 일', '?맛집 글']);
    expect(screen.queryByText('확인할 일이 없어요.')).toBeNull();
  });
});

describe('상품, 배차 시간표, 달력, 메뉴', () => {
  it('이미 가져온 기본 투어는 덮어쓴다고 말하고 꾹 눌러야 한다. 목록을 못 읽으면 잠근다', () => {
    const page = (failed: boolean) => show(<ShortGoods title="상품 관리" name="상품" goods={[]} base={[{ id: 'b', name: '서울 하루', sub: '', already: true }]} loading={false} failed={failed} onReload={() => undefined} onNew={() => undefined} onEdit={() => undefined} onBring={yes} />);
    const first = page(false);
    fireEvent.click(screen.getByRole('tab', { name: /기본 투어/ }));
    fireEvent.click(screen.getByRole('button', { name: /서울 하루/ }));
    expect(sheet().textContent).toContain('되돌릴 수 없어요');
    expect(within(sheet()).getByRole('button', { name: '꾹 눌러 덮어쓰기' })).toBeEnabled();
    first.unmount();
    page(true);
    expect(screen.getByRole('tab', { name: /공개 중/ }).textContent).toBe('?공개 중');
    fireEvent.click(screen.getByRole('tab', { name: /기본 투어/ }));
    fireEvent.click(screen.getByRole('button', { name: /서울 하루/ }));
    expect(within(sheet()).getByRole('button', { name: '꾹 눌러 덮어쓰기' })).toBeDisabled();
  });
  it('이미 가져온 투어인지는 창이 열린 채로도 새로 안다', () => {
    const goods = (already: boolean, loading: boolean) => <MemoryRouter><ShortGoods title="상품 관리" name="상품" goods={[]} base={[{ id: 'b', name: '서울 하루', sub: '', already }]} loading={loading} failed={false} onReload={() => undefined} onNew={() => undefined} onEdit={() => undefined} onBring={yes} /></MemoryRouter>;
    const page = render(goods(false, true));
    fireEvent.click(screen.getByRole('tab', { name: /기본 투어/ }));
    fireEvent.click(screen.getByRole('button', { name: /서울 하루/ }));
    expect(within(sheet()).getAllByRole('button').at(-1)).toBeDisabled();
    page.rerender(goods(true, false));
    expect(within(sheet()).getByRole('button', { name: '꾹 눌러 덮어쓰기' })).toBeEnabled();
  });
  it('기사님 목록을 읽는 동안에는 배차가 없다고 하지 않고, 날짜를 넘기면 앞날의 창이 닫힌다', () => {
    const entry = { id: '1', start: 22, end: 24, tourName: '밤투어', timeText: '22:00', customer: '손님', pax: 2, driver: '김기사', vehicle: '카니발', unsure: '', going: true };
    const page = (date: string, loading: boolean, entries: object[]) => <MemoryRouter><ShortDispatchDay date={date} offset={0} onMove={() => undefined} loading={loading} live="live" error={null} noDrivers={false} toCheck={[]} rows={entries.length ? [{ key: 'k', driver: '김기사', vehicle: '카니발', count: 1, entries: entries as never }] : []} conflicts={new Set()} hours={[6, 24]} /></MemoryRouter>;
    const view = render(page('2026-12-27', true, []));
    expect(document.body.textContent).not.toContain('배차가 없어요');
    view.rerender(page('2026-12-27', false, [{ ...entry, id: '0', start: 21, tourName: '저녁투어' }, entry]));
    const bars = screen.getAllByRole('button', { name: /투어/ });
    expect(bars.map((bar) => bar.style.top)).toEqual(['1px', '47px']);
    // 짧고 늦은 막대도 "22:00" 이 잘리지 않을 너비이고, 줄 밖으로 나가지 않는다.
    for (const bar of bars) { const [left, width] = [parseFloat(bar.style.left), parseFloat(bar.style.width)]; expect(width).toBeGreaterThanOrEqual(18); expect(left + width).toBeLessThanOrEqual(100); }
    fireEvent.click(bars[1]);
    expect(sheet().textContent).toContain('밤투어');
    view.rerender(page('2026-12-28', false, [{ ...entry, tourName: '다른 투어' }]));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('겹친 배차는 접지 않고 말한다', () => {
    const entry = (id: string) => ({ id, start: 9, end: 12, tourName: `투어${id}`, timeText: '09:00', customer: '손님', pax: 2, driver: '김기사', vehicle: '카니발', unsure: '' });
    show(<ShortDispatchDay date="2026-12-27" offset={0} onMove={() => undefined} loading={false} live="live" error={null} noDrivers={false} toCheck={[]} rows={[{ key: 'k', driver: '김기사', vehicle: '카니발', count: 2, entries: [entry('1'), entry('2')] as never }]} conflicts={new Set(['1', '2'])} hours={[6, 24]} />);
    expect(screen.getByRole('alert').textContent).toContain('시간이 겹친 예약이 2건 있어요');
    fireEvent.click(screen.getByRole('button', { name: /투어1, 시간 겹침/ }));
    expect(sheet().textContent).toContain('다른 예약과 시간이 겹쳐요');
  });
  it('달력은 못 읽었을 때 예약이 없다고 하지 않는다', () => {
    const dayOf = (date: string) => ({ trips: date.endsWith('28') ? 2 : 0, waiting: true, shut: false, off: 0, names: [] });
    const page = show(<ShortMonth year={2026} month={11} days={[null, null, 27, 28]} today="2026-12-27" dayOf={dayOf} known away={false} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: '12월 28일 예약 2건, 정할 것이 남음' }).className).toContain('is-rest');
    expect(screen.getByRole('button', { name: '12월 27일 예약 없음' })).toBeTruthy();
    page.unmount();
    show(<ShortMonth year={2026} month={11} days={[27]} today="2026-12-27" dayOf={dayOf} known={false} away={false} onOpen={() => undefined} />);
    expect(screen.queryByRole('button', { name: /예약 없음/ })).toBeNull();
    cleanup();
    show(<ShortMonth year={2026} month={11} days={[28]} today="2026-12-27" dayOf={(date) => ({ ...dayOf(date), waiting: false })} known={false} away={false} onOpen={() => undefined} />);
    expect(screen.getByRole('button', { name: /예약 2건/ }).className).not.toContain('is-set');
  });
  it('메뉴에는 관리 화면이 하나도 빠지지 않는다', () => {
    const none = () => undefined;
    show(<ShortMenu cards={[]} failed={false} visitors={null} open={{ drivers: none, topup: none, access: none, places: none }} visitorsView={null} sheetView={null} tourForm={null} onTestPush={none} pushTesting={false} quotes paypal />);
    const found = new Set<string>();
    for (const tab of screen.getAllByRole('tab')) { fireEvent.click(tab); screen.queryAllByRole('link').forEach((link) => found.add(String(link.getAttribute('href')).split('?')[0])); if (tab.textContent === '무드') expect(screen.getAllByRole('listitem')).toHaveLength(3); }
    const routes = [...readFileSync('src/App.tsx', 'utf8').matchAll(/path="(\/admin\/[a-z-]+)"/g)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThan(15);
    // 들어올 수 있는 기기는 서버에서 켠 뒤에만 나오고, 알림 연결은 앱 안에서만 열리고, preview 둘은 개발할 때 보는 화면이다
    expect(routes.filter((path) => !found.has(path)).sort()).toEqual(['/admin/keys', '/admin/owner-app', '/admin/preview-ai-center', '/admin/preview-pwa-update']);
  });
  it('견적과 보증금은 서버에서 켠 뒤에만 메뉴에 나온다', () => {
    const none = () => undefined;
    show(<ShortMenu cards={[]} failed={false} visitors={null} open={{ drivers: none, topup: none, access: none, places: none }} visitorsView={null} sheetView={null} tourForm={null} onTestPush={none} pushTesting={false} />);
    expect(screen.queryByRole('link', { name: /견적과 보증금/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '돈' }));
    expect(screen.queryByRole('link', { name: /PayPal 입금/ })).toBeNull();
  });
  it('영어 지역 이름을 한글로, 모르는 것은 그대로', () => {
    expect([regionName('Seoul'), regionName('Multi-City'), regionName('Ulleung'), regionName(null)]).toEqual(['서울', '여러 도시', 'Ulleung', '']);
  });
});
