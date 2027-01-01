import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = (file: string) => readFileSync(join(__dirname, '../..', file), 'utf8');
const model = 'claude-haiku-5-5';
const a = { question: 'Is the sample gate open?', entries: [{ id: 'TEST-1', text: 'Open' }] };
const b = { question: 'Where is the sample stop?', entries: [{ id: 'TEST-2', text: 'Outside' }] };
const line = (id: string) => 'CHECK | status=answer | lang=en | money=no | urgent=no | cancel=no | entries=' + id;
const options = () => ({
  synthetic: true, version: 'v1', cache: new Map<string, string>(), report: vi.fn(),
  ask: vi.fn(async ({ entries }: { entries: typeof a.entries, model: string, question: string }) => ({ model, answer: line(entries[0].id) })),
});
const load = async () => (await import('../../scripts/_lib/answer-replay.mjs')).answerReplay;

describe('offline checks', () => {
  it('keeps the standalone station check isolated from credentials', () => {
    const src = source('scripts/verify-translate.mjs');
    expect(src).not.toContain("'.env'");
    expect(src).toContain("'x-llm-mock': '1'");
  });
  it('always mocks the translation request even if planner real mode is set', () => {
    const src = source('tests/e2e/full-plan-translation-pdf.spec.ts').split('request.post(`${BASE_URL}/api/translate-plan`')[1];
    expect(src.split('timeout:')[0]).toContain("'x-llm-mock': '1'");
  });
  it('fails closed on misses, deduplicates, and replays twice without calls', async () => {
    const run = await load();
    const opts = options();
    await expect(run([a], opts)).rejects.toThrow(/miss/);
    expect(opts.ask).not.toHaveBeenCalled();
    const expected = [line('TEST-1'), line('TEST-2'), line('TEST-1')];
    expect(await run([a, b, a], opts, ['--real'])).toEqual(expected);
    expect(opts.report).toHaveBeenCalledWith({ model, calls: 2, estimatedUsd: expect.any(Number) });
    expect(opts.report.mock.calls[0][0].estimatedUsd).toBeCloseTo(0.00354, 8);
    expect(opts.report.mock.invocationCallOrder[0]).toBeLessThan(opts.ask.mock.invocationCallOrder[0]);
    expect(opts.ask).toHaveBeenCalledTimes(2);
    expect(opts.ask.mock.calls[0][0].model).toBe(model);
    expect([...opts.cache.keys()]).toEqual([expect.stringMatching(/^[a-f0-9]{64}$/), expect.stringMatching(/^[a-f0-9]{64}$/)]);
    expect([...opts.cache.values()]).toEqual(expected.slice(0, 2));
    opts.ask.mockClear();
    for (let i = 0; i < 2; i++) expect(await run([a, b, a], opts)).toEqual(expected);
    expect(opts.ask).not.toHaveBeenCalled();
    const changed = { ...a, entries: [{ id: 'TEST-1', text: 'Closed' }] };
    await run([changed, b], opts, ['--real']);
    expect(opts.ask).toHaveBeenCalledTimes(1);
    expect(opts.ask.mock.calls[0][0].question).toBe(a.question);
    await expect(run([b], { ...opts, version: 'v2' })).rejects.toThrow(/miss/);
  });
  it('stops before any of 201 calls and permits exactly 200', async () => {
    const run = await load();
    const opts = options();
    const rows = Array.from({ length: 201 }, (_, i) => ({ ...a, question: 'Sample ' + i }));
    await expect(run(rows, opts, ['--real'])).rejects.toThrow(/200/);
    expect(opts.report.mock.calls[0][0].calls).toBe(201);
    expect(opts.ask).not.toHaveBeenCalled();
    await run(rows.slice(1), opts, ['--real']);
    expect(opts.ask).toHaveBeenCalledTimes(200);
  });
  it('rejects unmarked input, unrelated IDs, free text, provider fallback and corrupt replay', async () => {
    const run = await load();
    const opts = options();
    await expect(run([a], { ...opts, synthetic: false }, ['--real'])).rejects.toThrow();
    expect(opts.ask).not.toHaveBeenCalled();
    for (const reply of [{ model, answer: line('TEST-2') }, { model, answer: line('TEST-1') + '\nextra' },
      { model: 'other', answer: line('TEST-1') }]) {
      opts.ask.mockResolvedValueOnce(reply);
      await expect(run([a], opts, ['--real'])).rejects.toThrow();
      expect(opts.cache.size).toBe(0);
    }
    await run([a], opts, ['--real']);
    opts.cache.set([...opts.cache.keys()][0], 'extra');
    await expect(run([a], opts)).rejects.toThrow();
  });

  it('QA1 permits only an unambiguous single real flag', async () => {
    const run = await load();
    const opts = options();
    const modes = ['--real=false', undefined, null, false, '', '--real', '--really', [],
      ['--real=false'], ['--really'], ['--real', 'false'], ['--real', '--real'],
      ['--real=false', '--real'], ['--real', '--replay'], { includes: () => true }];
    for (const mode of modes) {
      await expect(run([a], opts, mode)).rejects.toThrow(/miss/);
      expect(opts.ask).not.toHaveBeenCalled();
    }
    await run([a], opts, ['--real']);
    expect(opts.ask).toHaveBeenCalledTimes(1);
  });
  it('QA1 separates language and exact fixture inputs for recording and replay', async () => {
    const run = await load();
    const opts = options();
    const en = { ...a, lang: 'en' };
    const ja = { ...a, lang: 'ja' };
    const english = line('TEST-1');
    const japanese = english.replace('lang=en', 'lang=ja');
    await run([en], opts, ['--real']);
    opts.ask.mockClear();
    await expect(run([ja], opts)).rejects.toThrow(/miss/);
    expect(opts.ask).not.toHaveBeenCalled();
    opts.ask.mockResolvedValueOnce({ model, answer: japanese });
    expect(await run([en, ja, ja], opts, ['--real'])).toEqual([english, japanese, japanese]);
    expect(opts.ask).toHaveBeenCalledExactlyOnceWith({ ...ja, model });
    opts.ask.mockClear();
    expect(await run([ja, en], opts)).toEqual([japanese, english]);
    for (const changed of [{ ...ja, channel: 'chat' }, { ...ja, history: ['sample'] },
      { ...ja, question: a.question + ' ' }, a]) {
      await expect(run([changed], opts)).rejects.toThrow(/miss/);
    }
    expect(opts.ask).not.toHaveBeenCalled();
  });
});
