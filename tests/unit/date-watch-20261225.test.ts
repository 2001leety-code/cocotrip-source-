/**
 * 날짜 지킴이 (2026-12-25) — 조용히 끝나거나 낡는 것을 아침 요약이 미리 말한다.
 * 날짜는 모두 고정값이다. 실제 오늘 날짜를 쓰지 않으므로 어느 날 갑자기 CI 가 깨지지 않는다.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectDateWatch, dateWatchLines, privacySweepLine, realTables, speaksToday, TAX_DATES, WRITTEN_DATES } from '../../api/_shared/dateWatch.js';
import { SERVICE_REGISTRY } from '../../api/_shared/serviceRegistry.js';

const DAY = 86_400_000;
const plus = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const EMPTY = { holidaysThrough: '2099-12-31', spec: null, foodSamples: [], concerts: [], placeFacts: {}, services: [], written: [], taxDates: [] };
const say = (today: string, over: object = {}) => dateWatchLines(today, { ...EMPTY, ...over });
const entry = (date: string) => ({ date, before: '곧 끝나요.', after: '끝났어요.', todo: '고쳐요.', file: '', proof: '' });

describe('언제 말하나', () => {
  const DUE = '2027-06-16'; // 수요일
  it('30·14·7일 전 하루씩, 3일 전부터 당일까지 매일', () => {
    const spoken = Array.from({ length: 41 }, (_, i) => 40 - i).filter((left) => speaksToday(DUE, plus(DUE, -left)));
    expect(spoken).toEqual([30, 14, 7, 3, 2, 1, 0]);
  });
  it('어느 하루가 빠져도 당일까지 다시 말한다', () => {
    for (let missed = 1; missed <= 30; missed++) {
      const later = Array.from({ length: missed }, (_, i) => i).some((left) => speaksToday(DUE, plus(DUE, -left)));
      expect(later, `${missed}일 전`).toBe(true);
    }
  });
  it('지난 것은 월요일마다, once 는 첫 월요일 한 번만', () => {
    const past = Array.from({ length: 21 }, (_, i) => plus(DUE, i + 1));
    expect(past.filter((d) => speaksToday(DUE, d))).toEqual(['2027-06-21', '2027-06-28', '2027-07-05']);
    expect(past.filter((d) => speaksToday(DUE, d, true))).toEqual(['2027-06-21']);
  });
});

describe('무엇을 말하나 (지어낸 표)', () => {
  it('앞, 당일, 지난 뒤의 말이 다르다', () => {
    const written = [entry('2027-06-16')];
    expect(say('2027-06-15', { written })).toEqual(['6월 16일(1일 뒤): 곧 끝나요. 고쳐요.']);
    expect(say('2027-06-16', { written })).toEqual(['오늘(6월 16일): 곧 끝나요. 고쳐요.']);
    expect(say('2027-06-21', { written })).toEqual(['6월 16일 지남: 끝났어요. 고쳐요.']);
  });
  it('손으로 적은 날짜가 60일 넘게 지나면 하나씩 말하지 않고 정리하라는 한 줄만', () => {
    const written = [entry('2027-01-01'), entry('2027-01-02')];
    expect(say('2027-06-21', { written, taxDates: ['2027-01-10'] })).toEqual([expect.stringContaining('적어 둔 날짜 3개가 두 달 넘게')]);
    expect(say('2027-06-22', { written })).toEqual([]);
  });
  it('다섯 줄까지, 넘으면 "외 N건". 다가오는 것이 지난 것보다 먼저', () => {
    const lines = say('2027-06-21', { written: ['2027-06-10', '2027-06-22', '2027-06-21', '2027-06-09', '2027-06-23', '2027-06-24', '2027-06-11'].map(entry) });
    expect(lines).toHaveLength(6);
    expect(lines.map((l) => l.split(':')[0])).toEqual(['오늘(6월 21일)', '6월 22일(1일 뒤)', '6월 23일(2일 뒤)', '6월 24일(3일 뒤)', '6월 9일 지남', '외 2건']);
  });
  it('세금 날은 7일 전부터, 한 줄로 묶는다', () => {
    expect(say('2026-12-28', { taxDates: TAX_DATES })).toEqual([]); // 1/11 의 14일 전
    expect(say('2027-01-04', { taxDates: TAX_DATES })).toHaveLength(1);
    expect(say('2027-01-08', { taxDates: TAX_DATES })).toEqual([expect.stringMatching(/^세금 날짜 확인: 1월 10일\(2일 뒤\), 1월 11일\(3일 뒤\)\./)]);
  });
  it('공연: 30일 넘게 비는 곳과 마지막 공연. 1일에는 다른 알림이 있어 조용하고, 다음 공연이 오면 빈 구간은 사라진다', () => {
    const concerts = [{ dates: ['2027-02-20', '2027-02-21'] }, { dates: ['2027-04-17'] }, { dates: ['깨진 날짜'] }, {}];
    expect(say('2027-02-20', { concerts })).toEqual(['2월 21일(1일 뒤): 이 뒤로 4월 17일까지 K-pop 공연이 없어요. 그 사이 공연을 찾아 목록에 넣어요.']);
    expect(say('2027-03-01', { concerts })).toEqual([]);
    expect(say('2027-03-08', { concerts })).toHaveLength(1);
    expect(say('2027-04-17', { concerts })).toEqual(['오늘(4월 17일): K-pop 공연 목록이 끝나요. 새 공연을 넣어요.']);
    expect(say('2027-02-20', { concerts: [{ dates: ['2027-02-21'] }, { dates: ['2027-03-23'] }] })).toEqual([]); // 딱 30일
  });
  it('관광지 사실: 90일 넘은 것만 월요일 한 줄, 이름은 셋까지. 확인 못 한 곳(null)은 세지 않는다', () => {
    const placeFacts = { 가: { checkedOn: '2027-01-01' }, 나: { checkedOn: '2027-01-01' }, 다: { checkedOn: '2027-01-01' }, 라: { checkedOn: '2027-01-01' }, 마: { checkedOn: '2027-03-23' }, 바: { checkedOn: null } };
    expect(say('2027-06-21', { placeFacts })).toEqual(['확인한 지 90일 넘은 관광지 4곳(가, 나, 다 등)이 있어요. 입장료와 쉬는 날을 다시 확인해요.']);
    expect(say('2027-06-22', { placeFacts })).toEqual([]);
  });
  it('열쇠: 날짜가 없으면 매달 1일에만, 날짜가 있으면 바꿀 날을 센다', () => {
    const services = [{ key: 'a', label: '가 열쇠', kind: 'rotation', rotationDays: 90, lastRotated: null }, { key: 'b', label: '나 열쇠', kind: 'rotation', rotationDays: 90, lastRotated: '2027-03-19' }];
    expect(say('2027-06-01', { services })).toEqual([expect.stringContaining('바꾼 날을 모르는 열쇠 1개(가 열쇠)')]);
    expect(say('2027-06-02', { services })).toEqual([]);
    expect(say('2027-06-16', { services })).toEqual(['6월 17일(1일 뒤): 나 열쇠 바꿀 날이에요. 새것으로 바꾸고 바꾼 날을 적어요.']);
  });
});

describe('손님 정보 정리 줄', () => {
  const NOW = Date.parse('2027-01-05T23:30:00Z');
  const last = (over: object = {}) => ({ ok: true, timedOut: false, checkedAtMs: NOW - 4 * 3_600_000, ...over });
  it('잘 끝났으면 조용하다', () => expect(privacySweepLine(last(), NOW)).toBeNull());
  it.each([
    ['오류', last({ ok: false }), /오류가 났어요/],
    ['덜 끝남', last({ timedOut: true }), /다 끝나지 않았어요/],
    ['48시간 넘음', last({ checkedAtMs: NOW - 49 * 3_600_000 }), /이틀 넘게/],
    ['하룻밤 빠짐', last({ checkedAtMs: NOW - 28 * 3_600_000 }), /어젯밤/],
    ['기록 없음', null, /기록이 없어요/],
    ['깨진 기록', {}, /기록이 없어요/],
  ])('%s 이면 말한다', (_name, value, text) => expect(privacySweepLine(value, NOW)).toMatch(text));
});

describe('실제 표', () => {
  const real = (today: string) => dateWatchLines(today, realTables());

  it('손으로 적은 날짜마다 근거 글이 아직 그 파일에 있다 (글을 고쳤으면 WRITTEN_DATES 의 줄도 지우거나 새 날짜로 바꾼다)', () => {
    for (const w of WRITTEN_DATES) {
      expect(w.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(readFileSync(resolve(process.cwd(), w.file), 'utf8').includes(w.proof), `${w.date} "${w.proof}" 가 ${w.file} 에 없다 → dateWatch.js 에서 이 줄을 지우거나 새 날짜로 바꾼다`).toBe(true);
    }
  });
  it('도메인 끝나는 날이 적혀 있고, 끝나기 전에 말한다', () => {
    const domain = SERVICE_REGISTRY.find((s) => s.key === 'domain')!;
    expect(real(plus(domain.expiryDate!, -1)).join('\n')).toContain('도메인 기간이 끝나요');
  });
  it('2027년 내내 다섯 줄을 넘지 않고, 말 안에 파일 이름이나 빈 값이 없다', () => {
    for (let d = '2026-12-26'; d <= '2028-01-31'; d = plus(d, 1)) {
      const lines = real(d);
      expect(lines.length, d).toBeLessThanOrEqual(6);
      expect(lines.join('\n'), d).not.toMatch(/undefined|NaN|\.js|\.ts|\.json|_/);
    }
  });
});

describe('collectDateWatch — 던지지 않는다', () => {
  afterEach(() => vi.restoreAllMocks());
  it('DB 가 깨지면 날짜 줄은 살고 못 불러온 것에 적힌다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await collectDateWatch({ collection: () => { throw new Error('down'); } }, '2026-12-31', Date.parse('2026-12-30T23:30:00Z'));
    expect(out.failed).toEqual(['손님 정보 정리 결과']);
    expect(out.lines.length).toBeGreaterThan(0);
  });
});
