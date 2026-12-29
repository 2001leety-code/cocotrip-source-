// @vitest-environment jsdom
/** 봇 가르치기 화면: 확인을 누르기 전에는 저장을 부르지 않고, 답장 아래의 물음은 있을 때만 뜬다. */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeachPrompt } from '@/components/TeachPrompt';
import { TeachFlow } from '@/components/short/TeachFlow';

void React;
const answer = { ko: '네, 차에 우산이 2개 있어요.', en: 'Yes, there are 2 umbrellas in the car.', ja: 'はい、車内に傘が2本あります。', zh: '有的，车上有2把雨伞。' };
const item = { ask: '차에 우산이 있나요?', askEn: '', answer, meaning: { en: '영어 뜻이에요', ja: '일본어 뜻이에요', zh: '중국어 뜻이에요' } };
const question = { key: 'chat:m1', source: 'chat' as const, createdAtMs: 1, question: '차에 우산이 있나요?', original: 'Umbrella?', partly: false, reply: '네, 우산 두 개 있어요.', closed: '' };
const taught = { revision: 4, id: 'LEARN-AAAA1111', ...item, on: true, kind: 'answer', mine: true, taughtAtMs: 1, updatedAtMs: 1, used: 0, lastUsedAtMs: null, log: [] };
const account = { getIdToken: async () => 'token' };
let sent: Record<string, unknown>[] = [];
let made: Record<string, unknown> = {};
let saved: { status: number; body: unknown } = { status: 200, body: { ok: true, data: { taught } } };
let open: unknown = question;

beforeEach(() => {
  sent = []; made = { blocks: [], ticks: [], item, compared: true, against: [], same: [] }; saved = { status: 200, body: { ok: true, data: { taught } } }; open = question;
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit = {}) => {
    if (!init.method) return new Response(JSON.stringify({ ok: true, data: { enabled: true, question: open } }));
    const body = JSON.parse(String(init.body)); sent.push(body);
    return body.action === 'make' ? new Response(JSON.stringify({ ok: true, data: made })) : new Response(JSON.stringify(saved.body), { status: saved.status });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const flow = (props = {}) => render(<TeachFlow token={account.getIdToken} question={question} enabled onDone={() => undefined} onClose={() => undefined} {...props} />);
const privacy = () => screen.getByRole('checkbox', { name: '손님 이름, 날짜, 연락처가 없어요' });
const button = () => screen.getByRole('button', { name: '네 언어로 만들기' });
const make = async () => { fireEvent.click(privacy()); fireEvent.click(button()); await screen.findByText('봇의 답'); };

it('입력과 초안은 따로 확인하고 원문을 바꾸면 이전 확인을 지운다', async () => {
  const ticks = ['Nuvella', 'Zorvia'].map(word => ({ code: 'NAME_CHECK', key: 'NAME_CHECK:' + word, sentences: [`Meet at ${word}.`], say: `'${word}'는 사람 이름이 아니에요` }));
  const preview = { ...made, ticks, against: [{ id: 'CAR-8', ko: '매뉴얼 답' }] };
  made = { blocks: [], ticks, item: null };
  flow();
  expect(button()).toBeDisabled();
  fireEvent.click(privacy());
  fireEvent.click(button());
  const names = () => screen.findByRole('checkbox', { name: /Nuvella.*Zorvia/ });
  fireEvent.click(await names());
  expect(sent[0].confirmed).toEqual({ question: question.original, said: question.reply });
  expect(button()).toBeEnabled();
  fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: 'Nuvella 또는 Zorvia' } });
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(privacy()).not.toBeChecked();
  expect(button()).toBeDisabled();
  fireEvent.click(privacy());
  fireEvent.click(button());
  const tick = await names();
  expect(button()).toBeDisabled();
  fireEvent.click(tick);
  made = preview;
  fireEvent.click(button());
  await screen.findByText('봇의 답');
  expect(sent[1].inputTicks).toEqual([]);
  expect(sent[2].inputTicks).toEqual(ticks.map(one => one.key));
  const manual = screen.getByRole('button', { name: '매뉴얼을 이 답으로 고쳐 달라고 남기기' });
  expect(manual).toBeDisabled();
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  for (const one of ticks) expect(screen.getByText(one.sentences[0])).toBeVisible();
  fireEvent.click(await names());
  fireEvent.click(manual);
  await waitFor(() => expect(sent[3]).toMatchObject({ use: 'manual', ticks: ticks.map(tick => tick.key) }));
});

describe('가르치는 두 걸음', () => {
  it('AI에 보낼 글이 바뀌면 편집란에 반영하고 새로 확인받는다', async () => {
    const prepared = { question: '입구는 어디예요?', said: '문 앞이에요.' };
    made = { blocks: [], ticks: [], item: null, prepared };
    flow();
    fireEvent.click(privacy()); fireEvent.click(button());
    expect(await screen.findByDisplayValue(prepared.question)).toBeEnabled();
    expect(screen.getByDisplayValue(prepared.said)).toBeEnabled();
    expect(privacy()).not.toBeChecked();
    expect(button()).toBeDisabled();
    made = { blocks: [], ticks: [], item };
    await make();
    expect(sent[1]).toMatchObject({ ...prepared, confirmed: prepared });
  });
  it('숫자 확인 때 네 언어와 모든 한글 뜻이 접히지 않는다', async () => {
    made = { ...made, ticks: [{ code: 'NUMBER_CHECK', say: '숫자 확인' }] };
    flow(); await make();
    for (const text of [...Object.values(answer), ...Object.values(item.meaning)]) expect(screen.getByText(text)).toBeVisible();
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '위를 확인해 주세요' })).toBeDisabled();
  });
  it('세 언어의 한글 뜻을 모두 보여 주고, 확인을 눌러야 저장한다', async () => {
    flow(); await make();
    for (const text of ['영어 뜻이에요', '일본어 뜻이에요', '중국어 뜻이에요', answer.ko]) expect(screen.getByText(text)).toBeTruthy();
    expect(sent.map((one) => one.action)).toEqual(['make']);
    fireEvent.click(screen.getByRole('button', { name: '네, 이렇게 답해요' }));
    await screen.findByText('배웠어요');
    expect(sent[1]).toMatchObject({ action: 'save', key: 'chat:m1', use: 'answer', item, ticks: [] });
  });
  it('입력에서 막힌 이유와 두 입력란을 그대로 보여 준다', async () => {
    made = { blocks: [{ code: 'NAME', say: '이름을 빼 주세요.' }], ticks: [], item: null };
    flow();
    fireEvent.click(privacy());
    fireEvent.click(screen.getByRole('button', { name: '네 언어로 만들기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('이름을 빼 주세요.');
    expect(screen.getByDisplayValue(question.original)).toBeTruthy();
    expect(screen.getByDisplayValue(question.reply)).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue(question.original), { target: { value: '우산?' } });
    expect(privacy()).not.toBeChecked();
    expect(button()).toBeDisabled();
    fireEvent.click(privacy());
    fireEvent.click(screen.getByRole('button', { name: '네 언어로 만들기' }));
    await waitFor(() => expect(sent[1]).toMatchObject({ key: question.key, question: '우산?' }));
  });
  it('편집하면서 교체하면 각각의 버전을 보내고 충돌 시 적던 글을 남긴다', async () => {
    made = { ...made, against: [{ id: 'LEARN-BBBB2222', revision: 7, ask: '우산?', ko: '없어요' }, { id: 'LEARN-CCCC3333', revision: 2, ask: '양산?', ko: '하나예요' }] };
    saved = { status: 409, body: { ok: false, code: 'CHANGED' } };
    flow({ question: undefined, taught });
    fireEvent.change(screen.getByLabelText('봇이 할 답'), { target: { value: '차에 우산 두 개 있어요.' } });
    await make();
    expect(screen.getByText('우산?').parentElement).toHaveTextContent('없어요');
    expect(screen.getByText('양산?').parentElement).toHaveTextContent('하나예요');
    fireEvent.click(screen.getByRole('button', { name: '전에 배운 답 2개를 모두 이 답으로 바꾸기' }));
    expect((await screen.findByRole('alert')).textContent).toContain('다른 창');
    expect(sent[1]).toMatchObject({ action: 'edit', id: taught.id, revision: 4, replacements: [{ id: 'LEARN-BBBB2222', revision: 7 }, { id: 'LEARN-CCCC3333', revision: 2 }] });
    fireEvent.click(screen.getByRole('button', { name: '고쳐 쓰기' }));
    expect(screen.getByDisplayValue('차에 우산 두 개 있어요.')).toBeTruthy();
  });
  it('막힌 글에는 저장 단추가 없고, 고쳐 쓰면 적던 글이 그대로 있다', async () => {
    made = { ...made, blocks: [{ code: 'DATE', say: '날짜가 들어 있어요' }] };
    flow(); fireEvent.change(screen.getByLabelText('내가 쓴 답'), { target: { value: '내일은 있어요' } }); await make();
    expect(screen.getByRole('alert').textContent).toContain('날짜가 들어 있어요');
    expect(screen.queryByRole('button', { name: /이렇게 답해요|저장$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '고쳐 쓰기' }));
    expect((screen.getByLabelText('내가 쓴 답') as HTMLTextAreaElement).value).toBe('내일은 있어요');
  });
  it('눌러서 확인할 것이 남으면 단추가 잠겨 있다', async () => {
    made = { ...made, ticks: [{ code: 'MONEY', say: '적힌 금액은 모든 손님께 같아요' }] };
    flow(); await make();
    expect((screen.getByRole('button', { name: '위를 확인해 주세요' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('적힌 금액은 모든 손님께 같아요'));
    fireEvent.click(screen.getByRole('button', { name: '네, 이렇게 답해요' }));
    await waitFor(() => expect(sent[1]).toMatchObject({ ticks: ['MONEY'] }));
  });
  it('매뉴얼과 다르면 매뉴얼 글을 보이고 고르게 한다', async () => {
    made = { ...made, against: [{ id: 'CAR-8', ask: '', ko: '매뉴얼에는 우산이 없다고 적혀 있어요.' }] };
    flow(); await make();
    expect(screen.getByText('매뉴얼에는 우산이 없다고 적혀 있어요.')).toBeTruthy();
    expect(screen.getByRole('button', { name: '매뉴얼 답 그대로 두고 닫기' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '매뉴얼을 이 답으로 고쳐 달라고 남기기' }));
    await screen.findByText('남겼어요');
    expect(sent[1]).toMatchObject({ use: 'manual' });
  });
  it('저장됐는지 답을 못 들으면 같은 번호로 다시 보낸다', async () => {
    saved = { status: 503, body: { ok: false, code: 'UNAVAILABLE' } };
    flow(); await make();
    fireEvent.click(screen.getByRole('button', { name: '네, 이렇게 답해요' }));
    await screen.findByText(/다시 눌러도 두 번 저장되지 않아요/);
    fireEvent.click(screen.getByRole('button', { name: '네, 이렇게 답해요' }));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2].draftId).toBe(sent[1].draftId);
  });
});

describe('답장 바로 아래의 물음', () => {
  it('매뉴얼 변경 요청 뒤에는 배웠다고 하지 않는다', async () => {
    made = { ...made, against: [{ id: 'CAR-8', ko: '없어요' }] };
    saved.body = { ok: true, data: { taught: { ...taught, kind: 'manual' } } };
    render(<TeachPrompt account={account} chat="sess_x" />);
    fireEvent.click(await screen.findByRole('button', { name: '가르치기' }));
    await make();
    fireEvent.click(screen.getByRole('button', { name: '매뉴얼을 이 답으로 고쳐 달라고 남기기' }));
    expect(await screen.findByText(/요청을 남겼어요/, {}, { timeout: 3500 })).toBeTruthy();
    expect(screen.queryByText(/배웠어요/)).toBeNull();
  });
  it('가르칠 질문이 있을 때만 뜨고, 창에서 바로 가르친다', async () => {
    render(<TeachPrompt account={account} chat="sess_x" />);
    fireEvent.click(await screen.findByRole('button', { name: '가르치기' }));
    expect(screen.getByText('손님이 물은 것')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith('/api/admin-teach?chat=sess_x', expect.anything());
  });
  it('없으면 아무것도 보이지 않고, 답장을 새로 보내면 다시 본다', async () => {
    open = null;
    const view = render(<TeachPrompt account={account} inbox="w1" turn={0} />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(view.container.textContent).toBe('');
    open = question; view.rerender(<TeachPrompt account={account} inbox="w1" turn={1} />);
    expect(await screen.findByText(/다음부터 이렇게 답할까요/)).toBeTruthy();
  });
});
