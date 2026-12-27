import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGlance, DECIDE_KINDS, monthSales, salesFromMs, sortWorkItem } from '../../api/_shared/control-glance.js';
import { amountAt, dayWord, decideRows, decideText, driverName, money, productName, salesSummary, stateLine, timeWord, whenAt, type DecideItem, type GlanceData } from '@/lib/controlGlance';
import { doubtGlanceHome, isGlanceHome, onGlanceHomeChange, opensGlance, setGlanceHome } from '@/lib/controlHome';

const NOW = Date.parse('2026-12-25T15:00:00+09:00');
const H = 3_600_000;

type Item = Record<string, unknown>;
const work = (over: Item): Item => ({ workItemId: `${over.sourceSystem}:${over.sourceRecordId}`, deepLink: '/x', ageHours: 1, priority: 'P1', nextAction: '', status: 'open', title: '', ...over });
const build = (over: Item = {}) => buildGlance({
  nowMs: NOW, workItems: [], reservations: [], summary: { openCs: 0 }, docs: {}, failures: [], heartbeatOn: false, ...over,
} as unknown as Parameters<typeof buildGlance>[0]);

describe('정할 것은 다섯 종류뿐', () => {
  it('종류가 다섯 가지다', () => expect([...DECIDE_KINDS]).toEqual(['driver', 'refund', 'money', 'answer', 'quote']));

  it.each([
    [{ type: 'reservation', sourceSystem: 'pending_bookings', nextAction: '입금 확인' }, {}, 'money'],
    [{ type: 'reservation', sourceSystem: 'bookings', nextAction: '배차 필요' }, {}, 'driver'],
    [{ type: 'reservation', sourceSystem: 'bookings', nextAction: '환불 확인' }, {}, 'refund'],
    [{ type: 'reservation', sourceSystem: 'bookings', nextAction: '확인 메일 확인' }, { processorRetrying: true }, 'retrying'],
    [{ type: 'reservation', sourceSystem: 'bookings', nextAction: '확인 메일 확인' }, {}, 'trouble'],
    [{ type: 'payment_review', nextAction: '' }, {}, 'money'],
    [{ type: 'cs', nextAction: '' }, {}, 'answer'],
    [{ type: 'inquiry', sourceSystem: 'charter_inquiries', nextAction: '' }, {}, 'quote'],
    [{ type: 'inquiry', sourceSystem: 'pending_free_claims', nextAction: '' }, {}, 'notice'],
    [{ type: 'automation', status: 'retrying', nextAction: '' }, {}, 'retrying'],
    [{ type: 'automation', status: 'exhausted', nextAction: '' }, {}, 'trouble'],
    [{ type: 'decision', nextAction: '' }, { decisionType: 'payment-audit' }, 'money'],
    [{ type: 'decision', nextAction: '' }, { decisionType: 'plan-stuck' }, 'trouble'],
    [{ type: 'decision', nextAction: '' }, { decisionType: 'content-draft' }, 'notice'],
    [{ type: 'something-new', nextAction: '' }, {}, 'trouble'],
  ])('%j → %s', (item, context, place) => expect(sortWorkItem(item, context)).toBe(place));
});

describe('buildGlance', () => {
  const driverDocs = [
    { id: '11', data: { name: '박기사', vehicle: '쏠라티' } },
    { id: '22', data: { name: '김기사', vehicle: '스타리아' } },
    { id: '33', data: { name: '이기사', active: false } },
  ];

  it('같은 날 이미 맡은 기사님은 뒤로 가고, 쉬는 기사님은 나오지 않는다', () => {
    const glance = build({
      workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'A', nextAction: '배차 필요', priority: 'P0' })],
      docs: {
        drivers: driverDocs,
        bookings: [
          { id: 'A', data: { status: 'CONFIRMED', tourDate: '2026-12-28', tourTime: '09:00', paxCount: 4 } },
          { id: 'B', data: { status: 'CONFIRMED', tourDate: '2026-12-28', driverChatId: '22', driver: '김기사', dispatchedTo: { name: '김기사' }, dispatchStatus: 'accepted', acceptedAt: NOW - H, dispatchedAt: NOW - 2 * H } },
        ],
      },
    });
    expect(glance.decide).toHaveLength(1);
    expect(glance.decide[0]).toMatchObject({ kind: 'driver', urgent: true, recordId: 'A', pax: 4, date: '2026-12-28', time: '09:00' });
    expect(glance.decide[0].drivers).toEqual([{ id: '11', name: '박기사', vehicle: '쏠라티', busy: false, asked: '' }, { id: '22', name: '김기사', vehicle: '스타리아', busy: true, asked: '' }]);
  });

  it('기사님을 찾을 예약끼리는 급한 것, 그다음 먼저 떠나는 것이 앞이고, 다른 일의 자리는 그대로다', () => {
    const trip = (id: string, tourDate: string, tourTime: string) => ({ id, data: { status: 'CONFIRMED', tourDate, tourTime } });
    const need = (id: string, priority: string) => work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: id, nextAction: '배차 필요', priority });
    const glance = build({
      workItems: [need('LATE', 'P0'), work({ type: 'cs', sourceSystem: 'cs_tickets', sourceRecordId: 'Q' }), need('EARLY', 'P0'), need('NEXT', 'P1')],
      docs: { drivers: driverDocs, bookings: [trip('LATE', '2026-12-26', '08:00'), trip('EARLY', '2026-12-26', '06:30'), trip('NEXT', '2026-12-26', '05:00')] },
    });
    expect(glance.decide.map((item) => item.recordId)).toEqual(['EARLY', 'Q', 'LATE', 'NEXT']);
  });

  it('이 예약을 이미 물은 기사님은 그 결과를 달고 뒤로 간다', () => {
    const asked = (over: Item) => ({ id: 'x', data: { orderID: 'A', sentAt: NOW - H, ...over } });
    const four = [...driverDocs.slice(0, 2), { id: '44', data: { name: '최기사' } }, { id: '55', data: { name: '한기사' } }, { id: '66', data: { name: '홍기사' } }];
    const glance = build({
      workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'A', nextAction: '배차 필요' })],
      docs: {
        drivers: four,
        bookings: [{ id: 'A', data: { status: 'CONFIRMED', tourDate: '2026-12-28', dispatchStatus: 'rejected', dispatchedTo: { chatId: 66, name: '홍기사' }, dispatchedAt: NOW - H, updatedAt: NOW - H / 2 } }],
        dispatch_messages: [asked({ driverChatId: 11, status: 'rejected' }), asked({ driverChatId: 22, status: 'expired' }), asked({ driverChatId: 44, status: 'expired', closedReason: 'REPLACED' }), asked({ driverChatId: 55, status: 'sent', sentAt: NOW - 60_000 })],
      },
    });
    expect(Object.fromEntries(glance.decide[0].drivers.map((row: { id: string; asked: string }) => [row.id, row.asked]))).toEqual({ 11: 'rejected', 22: 'no_answer', 44: '', 55: 'waiting', 66: 'rejected' });
    expect(glance.decide[0].drivers[0].id).toBe('44');
  });

  it('다시 해 보는 중인 예약만 빼고, 다른 예약의 못 끝낸 일은 보인다', () => {
    const mail = (id: string) => work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: id, nextAction: '확인 메일 확인' });
    const glance = build({ workItems: [mail('A'), mail('B')], docs: { pending_processor_retries: [{ id: 'A', data: { status: 'pending' } }, { id: 'C', data: { status: 'held' } }] } });
    expect(glance.troubles.map((line: { id: string }) => line.id)).toEqual(['bookings:B']);
  });

  it('곧 떠나는 예약을 못 읽었으면 누가 비어 있는지 말하지 않는다', () => {
    const glance = build({
      failures: ['bookings_ahead'], workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'A', nextAction: '배차 필요' })],
      docs: { drivers: driverDocs, bookings: [{ id: 'A', data: { tourDate: '2026-12-28' } }] },
    });
    expect(glance.decide[0].drivers).toBeNull();
    expect(glance.counts.today).toBeNull();
  });

  it('명단을 못 읽으면 빈 명단이 아니라 모른다고 한다', () => {
    const glance = build({
      failures: ['drivers'], workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'A', nextAction: '배차 필요' })],
      docs: { bookings: [{ id: 'A', data: { tourDate: '2026-12-28' } }] },
    });
    expect(glance.decide[0].drivers).toBeNull();
    expect(glance.unread).toEqual(['drivers']);
  });

  it('손님 이름과 연락처를 내보내지 않는다', () => {
    const data = { status: 'CONFIRMED', tourDate: '2026-12-25', customerName: 'Secret Name', userEmail: 'guest@secret.test', phone: '+1-555-0100', createdAt: NOW - H, amountUSD: 10, paymentVerified: true };
    const glance = build({
      workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'A', nextAction: '배차 필요', customer: 'Secret Name' })],
      reservations: [{ workItemId: 'bookings:A', sourceSystem: 'bookings', sourceRecordId: 'A', reservationStatus: 'CONFIRMED', tripAtMs: NOW, deepLink: '/x' }],
      docs: { bookings: [{ id: 'A', data }], bookings_month: [{ id: 'A', data }], drivers: [] },
    });
    expect(glance.trips).toHaveLength(1);
    expect(JSON.stringify(glance)).not.toMatch(/Secret|secret|555-0100/);
  });

  it('못 읽은 것은 0 이 아니라 모름이다', () => {
    const glance = build({ failures: ['bookings', 'cs_tickets', 'bookings_month'] });
    expect(glance.counts).toEqual({ today: null, week: null, waiting: null });
    expect(glance.sales).toBeNull();
    expect(glance.trips).toBeNull();
  });

  it('시험 예약은 세지 않고 뺐다고 말한다', () => {
    const glance = build({
      workItems: [work({ type: 'reservation', sourceSystem: 'bookings', sourceRecordId: 'T', nextAction: '배차 필요' })],
      docs: { bookings: [{ id: 'T', data: { paymentMethod: 'admin-bypass' } }] },
    });
    expect(glance.decide).toHaveLength(0);
    expect(glance.notices.map((line: { label: string }) => line.label)).toEqual(['시험 예약 1건은 빼고 세었어요']);
  });

  it('시험 예약에서만 멈춘 뒤처리는 못 끝낸 일이 아니고, 진짜가 하나라도 섞이면 알린다', () => {
    const item = work({ type: 'automation', sourceSystem: 'processor_retry', sourceRecordId: 'q', status: 'attention' });
    const test1 = { id: 'A__L0', data: { status: 'manual-intervention', createdAt: '2026-06-02T00:00:00Z' } };
    const test2 = { id: 'ADMIN-BYPASS-1', data: { status: 'permanent-failure' } };
    const real = { id: 'B', data: { status: 'manual-intervention', createdAt: '2026-12-20T00:00:00Z' } };
    const unknown = { id: 'C', data: { status: 'manual-intervention' } };
    const of = (list: unknown[]) => build({ workItems: [item], docs: { pending_processor_retries: list } });
    expect(of([test1, test2]).troubles).toHaveLength(0);
    expect(of([test1, test2]).notices.map((line: { label: string }) => line.label)).toEqual(['시험 예약에서 멈춘 뒤처리 2건은 빼고 세었어요']);
    expect(of([test1, real]).troubles).toHaveLength(1);
    expect(of([test1, unknown]).troubles).toHaveLength(1);
    expect(of([]).troubles).toHaveLength(1);
  });

  it('여러 번 난 오류는 한 줄로 모으고 코드용 이름을 보이지 않는다', () => {
    const card = (id: string, key: string, at: string) => ({ id, data: { type: 'error-surge', title: `에러 폭증 — ${key}`, summary: `${key} 5회 (임계 4)`, createdAtMs: Date.parse(at) } });
    const rowsOf = [card('1', 'push-vapid-auth-failed', '2026-09-14T00:00:00Z'), card('2', 'pdf-capture-cutoff:critical:unknown', '2026-08-10T00:00:00Z'), card('3', 'brand-new-key', '2026-12-11T23:45:00Z')];
    const glance = build({ workItems: rowsOf.map((row) => work({ type: 'decision', sourceSystem: 'decision_queue', sourceRecordId: row.id })), docs: { decision_queue: rowsOf } });
    expect(glance.notices).toHaveLength(1);
    expect(glance.notices[0].label).toBe('같은 오류가 하루에 여러 번 난 것 3가지');
    expect(glance.notices[0].detail).toBe('마지막은 12월 12일. 폰 알림을 못 보냄, 손님 플랜 PDF 가 잘림, 이름을 모르는 오류');
  });

  it('예전 무료 신청은 여러 건이어도 알아 둘 일 한 줄', () => {
    const claim = (id: string) => work({ type: 'inquiry', sourceSystem: 'pending_free_claims', sourceRecordId: id });
    const glance = build({ workItems: [claim('1'), claim('2')] });
    expect(glance.decide).toHaveLength(0);
    expect(glance.notices).toHaveLength(1);
    expect(glance.notices[0].label).toBe('예전 무료 플랜 신청 2건');
  });

  it('다시 해 보는 중인 일은 정할 것이 아니고 몇 번 했는지 말한다', () => {
    const glance = build({
      workItems: [work({ type: 'automation', sourceSystem: 'email_retry', sourceRecordId: 'q', status: 'retrying' })],
      docs: { pending_email_retries: [{ id: '1', data: { status: 'pending', attempts: 2 } }, { id: '2', data: { status: 'pending' } }, { id: '3', data: { status: 'sent', attempts: 4 } }] },
    });
    expect(glance.decide).toHaveLength(0);
    expect(glance.retrying).toEqual([expect.objectContaining({ label: '손님 메일', count: 2, tried: 2, limit: 5 })]);
  });
});

describe('이번 달 매출', () => {
  const paid = (iso: string, usd: number, over: Item = {}) => ({ id: iso, status: 'CONFIRMED', paymentVerified: true, amountUSD: usd, tourDate: '2027-01-10', _createdAtMs: Date.parse(iso), ...over });

  it('한국 날짜로 이번 달은 오늘까지, 지난달은 끝까지 센다', () => {
    const sales = monthSales([paid('2026-12-01T00:10:00+09:00', 100), paid('2026-11-30T23:50:00+09:00', 40), paid('2026-12-25T09:00:00+09:00', 60)], NOW);
    expect(sales).toMatchObject({ month: '2026-12', today: 25, days: 31 });
    expect(sales.daily).toHaveLength(25);
    expect(sales.last).toHaveLength(30);
    expect(sales.daily[0].usd).toBe(100);
    expect(sales.last[29].usd).toBe(40);
    expect(sales.daily[24]).toEqual({ usd: 60, count: 1 });
  });

  it('1월에는 지난해 12월과 견준다', () => {
    const jan = Date.parse('2027-01-01T00:30:00+09:00');
    const sales = monthSales([paid('2026-12-31T23:00:00+09:00', 70)], jan);
    expect(sales).toMatchObject({ month: '2027-01', today: 1, days: 31 });
    expect(sales.last).toHaveLength(31);
    expect(sales.last[30].usd).toBe(70);
    expect(salesFromMs(jan)).toBe(Date.parse('2026-12-01T00:00:00+09:00'));
  });

  it('지난달 이맘때와 견주는 말', () => {
    const day = (usd: number) => ({ usd, count: usd ? 1 : 0 });
    const base = { month: '2026-12', today: 2, days: 31 };
    expect(salesSummary({ ...base, daily: [day(10), day(20)], last: [day(5), day(5), day(900)] })).toMatchObject({ total: 30, diffText: '+$20', up: true, note: '지난달 이맘때보다' });
    expect(salesSummary({ ...base, daily: [day(0), day(1)], last: [day(5), day(5)] })).toMatchObject({ diffText: '−$9', up: false });
    expect(salesSummary({ ...base, daily: [day(0), day(0)], last: [day(0), day(0), day(3)] })).toMatchObject({ diffText: '', note: '지난달 이맘때도 없었어요' });
  });

  it('차가 달리는 동안 금액은 줄지 않고 끝에는 합계와 같다', () => {
    const daily = [3, 0, 8, 5].map((usd) => ({ usd, count: 1 }));
    const steps = Array.from({ length: 21 }, (_, i) => amountAt(daily, i / 20));
    expect(steps[0]).toBe(0);
    expect(steps[20]).toBe(16);
    expect(steps.every((value, i) => i === 0 || value >= steps[i - 1])).toBe(true);
    expect(whenAt(0)).toBe(0);
    expect(whenAt(1)).toBe(1);
    expect(whenAt(0.5)).toBeCloseTo(0.5);
  });
});

const glance = (over: Partial<GlanceData> = {}): GlanceData => ({
  generatedAt: new Date(NOW).toISOString(), glanceHome: true, limited: false, decide: [], troubles: [], retrying: [], notices: [],
  cron: { status: 'ok', total: 24, checked: 24, waiting: 0, troubles: [], jobs: [] }, done: { total: 0, items: [] }, sales: null,
  counts: { today: 0, week: 0, waiting: 0 }, trips: [], unread: [], ...over,
});

describe("'사이트가 알아서' 는 사실일 때만", () => {
  const cron = glance().cron;
  const line = { id: 'x', link: '/', label: '손님 메일', detail: '' };
  it('기록이 모두 정상일 때', () => expect(stateLine(glance())).toEqual({ tone: 'ok', text: '나머지는 사이트가 알아서 하고 있어요' }));
  it.each([
    ['못 읽은 자료', { unread: ['bookings'] }, 'warn'],
    ['못 끝낸 일', { troubles: [line] }, 'warn'],
    ['늦은 자동 작업', { cron: { ...cron, status: 'trouble' as const, troubles: [{ job: 'a', label: 'a', state: 'late' as const, lastRunAtMs: 0, lastOkAtMs: 0, work: 0 }] } }, 'warn'],
    ['기록이 꺼짐', { cron: { ...cron, status: 'off' as const } }, 'quiet'],
    ['아직 모름', { cron: { ...cron, status: 'unknown' as const } }, 'quiet'],
    ['다시 하는 중', { retrying: [{ ...line, count: 1, tried: 1, limit: 5 }] }, 'work'],
  ])('%s이 있으면 말하지 않는다', (_name, over, tone) => {
    const state = stateLine(glance(over));
    expect(state.tone).toBe(tone);
    expect(state.text).not.toContain('알아서');
  });
  it.each(['off', 'unknown'] as const)('자동 작업 기록이 %s 이어도, 다시 하는 중인 일은 눌러서 볼 수 있게 먼저 말한다', (status) => {
    const state = stateLine(glance({ cron: { ...cron, status }, retrying: [{ ...line, count: 1, tried: 1, limit: 5 }] }));
    expect(state).toEqual({ tone: 'work', text: '사이트가 다시 해 보는 일이 1가지 있어요' });
  });
});

describe('정할 것 한 줄의 글', () => {
  const item = (over: Partial<DecideItem>): DecideItem => ({ id: 'bookings:1', kind: 'driver', link: '/cal', ageHours: 5, urgent: false, source: 'bookings', recordId: '1', date: '2026-12-26', time: '09:00', product: '', pax: 4, ...over });

  it('기사님: 답 없음, 거절, 겹침, 안 물어봄을 다르게 말한다', () => {
    const why = (state: string) => decideText(item({ dispatch: { state, driver: '김기사' } }), NOW).why;
    expect(why('no_answer')).toBe('김기사님이 답이 없어요. 손님 4명.');
    expect(why('rejected')).toContain('거절한 기사님이');
    expect(why('none')).toContain('아직 아무에게도 묻지 않았어요');
    const clash = decideText(item({ dispatch: { state: 'mismatch', driver: '김기사' } }), NOW);
    expect(clash.title).toBe('내일 9시 예약, 기사님이 겹쳤어요');
    expect(clash.secondary).toBeUndefined(); // 겹친 배차는 여기서 또 보내지 않는다
  });

  it('같은 일은 한 줄로 모으되 기사님과 환불은 하나씩 둔다', () => {
    const rows = decideRows([
      item({ id: 'q1', kind: 'quote', source: 'charter_inquiries', ageHours: 2 }), item({ id: 'd1' }), item({ id: 'q2', kind: 'quote', source: 'charter_inquiries', ageHours: 50 }),
      item({ id: 'd2' }), item({ id: 'r1', kind: 'refund' }), item({ id: 'r2', kind: 'refund' }), item({ id: 'm1', kind: 'money', source: 'pending_bookings' }), item({ id: 'm2', kind: 'money', source: 'payment_reviews' }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['quote:charter_inquiries', 'd1', 'd2', 'r1', 'r2', 'money:pending_bookings', 'money:payment_reviews']);
    expect(decideText(rows[0], NOW)).toMatchObject({ title: '견적을 기다리는 문의 2건', why: '가장 오래된 것은 2일 지났어요.' });
    expect(rows.reduce((sum, row) => sum + (row.together || 1), 0)).toBe(8);
  });

  it('날짜, 시각, 금액, 이름', () => {
    expect([dayWord('2026-12-25', NOW), dayWord('2026-12-26', NOW), dayWord('2027-01-05', NOW), dayWord('', NOW)]).toEqual(['오늘', '내일', '1월 5일', '날짜 모름']);
    expect([timeWord('09:00'), timeWord('18:40'), timeWord('later')]).toEqual(['9시', '18시 40분', '']);
    expect([money(1234.5), money(9.9, 2)]).toEqual(['$1,235', '$9.9']);
    expect([productName('airport_seoul_central'), productName('manager', 'mood_bookings'), productName('')]).toEqual(['공항 → 서울 도심', '무드 매니저', '예약']);
    expect([driverName('김기사'), driverName('김태수')]).toEqual(['김기사님', '김태수 기사님']);
  });
});

describe('어느 화면부터 열까', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) || null, setItem: (key: string, value: string) => { store.set(key, value); } });
  });
  const at = (search: string, hash = '') => ({ search, hash });

  it('꺼져 있으면 지금 화면, 켜져 있으면 새 화면. 지금 화면은 언제나 열 수 있다', () => {
    expect(opensGlance(at(''), false)).toBe(false);
    expect(opensGlance(at('?view=glance'), false)).toBe(true);
    expect(opensGlance(at(''), true)).toBe(true);
    expect(opensGlance(at('?view=full'), true)).toBe(false);
    expect(opensGlance(at('', '#ops-inbox'), true)).toBe(false); // 알림에서 여는 길
    for (const from of ['?inbox=m1', '?chat=c1', '?inbox=m1&view=glance']) expect(opensGlance(at(from), true), from).toBe(false); // 누른 메일이나 대화를 바로 연다
  });

  it('서버가 답하지 않으면 지금 화면은 두고, 앱을 다시 열면 지금까지의 화면', async () => {
    setGlanceHome(true);
    doubtGlanceHome();
    expect(isGlanceHome()).toBe(true);
    vi.resetModules();
    const again = await import('@/lib/controlHome');
    expect(again.isGlanceHome()).toBe(false);
    again.setGlanceHome(true); // 다시 읽어 켜져 있으면 돌아온다
    expect(again.isGlanceHome()).toBe(true);
    setGlanceHome(false);
  });

  it('서버 답을 적어 두고 바뀔 때만 알린다', () => {
    const heard = vi.fn();
    const stop = onGlanceHomeChange(heard);
    expect(isGlanceHome()).toBe(false);
    setGlanceHome(false);
    setGlanceHome(true);
    setGlanceHome(true);
    expect(isGlanceHome()).toBe(true);
    setGlanceHome(false);
    expect(isGlanceHome()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
  });
});
