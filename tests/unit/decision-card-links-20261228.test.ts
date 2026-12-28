// '결정할 일'의 '보러 가기'가 눌러도 그대로이던 일(2026-12-28 운영자 화면): 카드의 갈 곳이 결정할 일 자신이었다.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_SCREENS, bookingAt, decisionLink, plainDecision, planAt, surgeKeyOf, todoLink, todoScreen } from '../../api/_shared/decision-card.js';
import { checkPaymentInvariants, checkStuckStreamingPlans } from '../../api/_shared/opsWatchdogChecks.js';
import { surgeSay } from '../../api/_shared/error-surge-names.js';

const DAY = 86_400_000;
const holder = vi.hoisted(() => ({ cards: [] as Record<string, unknown>[], errors: [] as Record<string, unknown>[], fail: false, asked: null as unknown }));
vi.mock('../../api/_shared/admin-auth.js', () => ({ verifyAdminToken: async () => ({ ok: true, uid: 'a', email: 'a@example.invalid' }) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({
  initAdminDb: () => ({
    collection: (name: string) => {
      let since = 0; let most = 1e9;
      const query = {
        where: (_f: string, op: string, value: unknown) => { if (name === 'error_log') { holder.asked = [op, value]; since = Number(value); } return query; }, orderBy: () => query, select: () => query, limit: (n: number) => { most = n; return query; },
        get: async () => {
          if (name === 'error_log' && holder.fail) throw new Error('읽기 막힘');
          const rows = name === 'error_log' ? holder.errors.filter((row) => Number(row.createdAt) >= since).sort((a, b) => Number(b.createdAt) - Number(a.createdAt)) : holder.cards;
          return { docs: rows.slice(0, most).map((row, i) => ({ id: `d${i}`, data: () => row })) };
        },
      };
      return query;
    },
  }),
}));
const { default: handler } = await import('../../api/admin-decisions.js');
const { cardFor } = await import('../../api/_crons/ops-watchdog.js');
const { groupOperatorTodo } = await import('../../api/_crons/operator-todo-reminder.js');
const ask = async () => { let body = ''; await handler({ method: 'GET', url: '/api/admin-decisions', headers: {} } as never, { writeHead: () => undefined, end: (b: string) => { body = b; } } as never); return JSON.parse(body).items as { recent?: { days: number; count: number; more: boolean; lastAtMs: number } | null }[]; };

describe('카드가 가리키는 곳', () => {
  it('결제 카드는 그 예약으로, 플랜 카드는 그 플랜으로 간다. 이미 쌓인 카드의 틀린 주소는 쓰지 않는다', () => {
    const link = '/admin/decisions';
    expect(decisionLink({ dedupeKey: 'overcharge-7AB12', link })).toBe('/admin/all-bookings?focus=7AB12');
    expect(decisionLink({ dedupeKey: 'integrity-7AB12', link })).toBe('/admin/all-bookings?focus=7AB12');
    expect(decisionLink({ dedupeKey: 'plan-stuck-abc_1-2', link })).toBe('/admin/plans?find=abc_1-2');
  });
  it('지금 보는 화면, 없는 화면, 바깥 주소로는 보내지 않는다', () => {
    for (const link of ['/admin/decisions', '/admin/decisions?x=1', '/admin', '/admin/nowhere', 'https://example.com', '//example.com', 'javascript:alert(1)', '/admin/ops/../x', '', undefined]) expect(decisionLink({ dedupeKey: 'x', link }), String(link)).toBe('');
    expect(decisionLink({ dedupeKey: 'overcharge-a/b?c', link: '/admin/decisions' })).toBe('');
    expect(decisionLink({ dedupeKey: 'x', link: '/admin/payments?tab=a' })).toBe('/admin/payments?tab=a');
    expect(decisionLink(null)).toBe('');
  });
  it('갈 수 있는 화면 목록은 정말 있는 화면이다', () => {
    const routes = [...readFileSync('src/App.tsx', 'utf8').matchAll(/path="\/admin\/([^"/]*)"/g)].map((m) => m[1]);
    for (const name of CARD_SCREENS) expect(routes, name).toContain(name);
    expect(CARD_SCREENS).not.toContain('decisions');
  });
  it('감시 작업은 결정할 일 자신을 갈 곳으로 적지 않는다', () => {
    const code = readFileSync('api/_crons/ops-watchdog.js', 'utf8');
    expect(code).toContain('link: decisionLink(card)');
    expect(code).not.toMatch(/link: '\/admin\/decisions'/);
  });
});

describe('카드의 말', () => {
  const surge = (key: string, over: object = {}) => ({ type: 'error-surge', title: `에러 폭증 — ${key}`, summary: '하루 4회', dedupeKey: `error-surge-${key}-2026-12-11`, link: '/admin/decisions', ...over });
  it('오류 카드는 무슨 일이었는지와 요즘도 나는지를 말한다', () => {
    const quiet = plainDecision(surge('llm-switch-claude-unavailable', { recent: { days: 7, count: 0, more: false, lastAtMs: 0 } }));
    expect(quiet).toMatchObject({ link: '', calm: true, summary: '하루에 여러 번 났어요. 그날 4번' });
    expect(quiet.says).toEqual([surgeSay('llm-switch-claude-unavailable'), '지난 7일 동안은 한 번도 안 났어요.']);
    const still = plainDecision(surge('push-vapid-auth-failed', { recent: { days: 7, count: 3, more: false, lastAtMs: Date.parse('2026-12-27T16:00:00Z') } }));
    expect(still.calm).toBe(false);
    expect(still.says[1]).toContain('3번 났어요. 마지막은 12월 28일이에요');
  });
  it('못 읽었으면 안 난다고 하지 않는다', () => {
    for (const recent of [null, undefined]) { const card = plainDecision(surge('pdf-capture-cutoff:critical', { recent })); expect(card.calm).toBe(false); expect(card.says[1]).toBe('지금도 나는지는 못 읽었어요.'); }
  });
  it('이름은 날짜를 떼고 읽는다', () => {
    expect(surgeKeyOf(surge('pdf-capture-cutoff:recovered'))).toBe('pdf-capture-cutoff:recovered');
    expect(surgeKeyOf({ title: '에러 폭증 — a&gt;b' })).toBe('a>b');
  });
  it('결제와 플랜 카드에는 코드용 이름과 그림 글자, 풀리지 않은 기호가 없다', () => {
    const over = plainDecision({ type: 'payment-audit', title: '결제 금액 초과 — charter_dmz', summary: '7AB12 청구 ₩200,000 &gt; 정가 ₩150,000 (+₩50,000)', dedupeKey: 'overcharge-7AB12' });
    expect(over).toMatchObject({ title: '정가보다 크게 적힌 예약', summary: '예약에 적힌 돈 ₩200,000, 정가 ₩150,000. ₩50,000 커요.' });
    // 예약 화면의 환불은 전액 환불뿐이다. 차액을 거기서 돌려주라고 하지 않는다.
    expect(over.says.join(' ')).toContain('전부 돌려줘요');
    expect(over.says.join(' ')).not.toMatch(/돌려드릴 수 있어요/);
    const stuck = plainDecision({ type: 'plan-stuck', title: '🚨 결제 후 plan 미생성 — 45분+', summary: 'plan x 45분째 streaming', dedupeKey: 'plan-stuck-x' });
    expect(JSON.stringify(stuck)).not.toMatch(/🚨|streaming|미생성/);
    expect(stuck.summary).toContain('45분');
    expect(plainDecision({ type: 'ops', title: '🚦 교통 서비스', summary: 'a &lt; b' })).toMatchObject({ title: '교통 서비스', summary: 'a < b', link: '' });
  });
});

describe('감시 작업이 만든 카드에서 갈 곳까지', () => {
  type Card = { title: string; dedupeKey: string };
  const paid = (amountUSD: unknown) => checkPaymentInvariants([{ id: 'ORD-1_a', orderID: 'ORD-1_a', status: 'CONFIRMED', productType: 'charter_dmz', amountUSD, amountKRW: 150000 }], {} as never).findings.map((f: unknown) => plainDecision({ ...(cardFor(f, '2026-12-28') as Card), link: '/admin/decisions' }));
  it('달러 금액이 음수면 그 숫자를 그대로, 비었거나 글자면 제대로 안 적혔다고 말한다. 돈을 안 냈다고 하지 않는다', () => {
    expect(paid('-5')[0]).toMatchObject({ link: '/admin/all-bookings?focus=ORD-1_a', title: '달러 금액을 확인할 예약', summary: '확정된 예약인데 달러 금액이 -$5로 적혀 있어요.' });
    for (const amount of [0, undefined, 'abc']) { const [card] = paid(amount); expect(card.summary).toBe('확정된 예약인데 달러 금액이 0이거나 제대로 안 적혀 있어요.'); expect(`${card.title}${card.summary}`).not.toMatch(/0원/); }
    expect(paid('100')).toEqual([]);
  });
  it('안 나온 플랜은 그 플랜으로 가고, 돈을 냈다고 못 박지 않는다', () => {
    const { findings } = checkStuckStreamingPlans([{ id: 'plan_ABCDEFGHIJ1234567890', status: 'streaming', _streaming_started_at: 1 }], { nowMs: 3_600_000 });
    const card = plainDecision(cardFor(findings[0], '2026-12-28') as Card);
    expect(card.link).toBe('/admin/plans?find=plan_ABCDEFGHIJ1234567890');
    expect(card.title).not.toContain('돈을');
  });
});

describe('챙길 일에서 바로 여는 줄', () => {
  it('신고는 줄여 보이는 번호가 아니라 온 번호로 그 플랜을 연다', () => {
    const [group] = groupOperatorTodo({ plan_complaints: [{ complaintId: 'pc1', planId: 'ABCDEFGHIJ123456', go: planAt('ABCDEFGHIJ1234567890'), reason: 'x', ageHours: 30 }, { complaintId: 'pc2', planId: '', go: planAt(''), reason: 'y', ageHours: 40 }] });
    expect(group.links).toEqual(['/admin/plans?find=ABCDEFGHIJ1234567890', '']);
    expect([todoLink(group, 0), todoLink(group, 1)]).toEqual(group.links);
    expect(todoScreen(group)).toBe('/admin/plans'); // 못 여는 줄이 있으면 찾는 화면은 남긴다
    expect(todoScreen({ ...group, lines: group.lines.slice(0, 1) })).toBe('');
  });
  it('이상한 번호와 바깥 주소로는 가지 않고, 옛 서버의 답도 읽는다', () => {
    for (const id of ['a/b', 'a?b', '', undefined, null, 'a b']) { expect(planAt(id)).toBe(''); expect(bookingAt(id)).toBe(''); }
    expect(todoLink({ key: 'x', lines: ['a'], links: ['https://example.com'] }, 0)).toBe('');
    expect(todoLink({ key: 'x', lines: ['a'] }, 0)).toBe('');
    expect(todoScreen({ key: 'couponWarnings', lines: ['a'] })).toBe('/admin/payments');
  });
});

describe('/api/admin-decisions 가 붙이는 요즘 기록', () => {
  const now = Date.now();
  beforeEach(() => { holder.fail = false; holder.errors = []; vi.spyOn(console, 'error').mockImplementation(() => undefined); holder.cards = [{ type: 'error-surge', title: '에러 폭증 — pdf-capture-cutoff:recovered', dedupeKey: 'error-surge-pdf-capture-cutoff:recovered-2026-08-09', createdAtMs: 1 }]; });
  it('같은 오류만 세고, 마지막 때를 준다', async () => {
    holder.errors = [{ key: 'pdf-capture-cutoff:recovered:plan1', createdAt: now - DAY }, { context: 'pdf-capture-cutoff:recovered:plan2', createdAt: now - 2 * DAY }, { key: 'other', createdAt: now }, { key: 'pdf-capture-cutoff:recovered', createdAt: now - 9 * DAY }];
    expect((await ask())[0].recent).toEqual({ days: 7, count: 2, more: false, lastAtMs: now - DAY });
  });
  it('이름 앞에 보낸 곳이 붙어 남은 기록도 센다. 안 세면 났는데도 안 났다고 한다', async () => {
    holder.errors = [{ context: 'cron/plan-delivery pdf-capture-cutoff:recovered', createdAt: now - DAY }];
    expect((await ask())[0].recent).toMatchObject({ count: 1 });
    holder.cards = [{ type: 'error-surge', title: '에러 폭증 — some/new-thing', dedupeKey: 'error-surge-some/new-thing-2026-12-09', createdAtMs: 1 }];
    holder.errors = [{ key: 'some/new-thing', createdAt: now - DAY }, { key: 'some/new-thing-else', createdAt: now - DAY }];
    expect((await ask())[0].recent).toMatchObject({ count: 1 });
  });
  it('못 읽거나, 잘려서 뒤에 더 있을 수 있으면 0 이라고 하지 않는다', async () => {
    holder.fail = true;
    expect((await ask())[0].recent).toBeNull();
    holder.fail = false; holder.errors = Array.from({ length: 2100 }, (_, i) => ({ key: 'other', createdAt: now - i }));
    expect((await ask())[0].recent).toBeNull();
  });
  it('오류 카드가 없으면 오류 기록을 읽지 않는다', async () => {
    holder.asked = null; holder.cards = [{ type: 'payment-audit', title: 'x', createdAtMs: 1 }];
    expect((await ask())[0].recent).toBeUndefined();
    expect(holder.asked).toBeNull();
  });
});
