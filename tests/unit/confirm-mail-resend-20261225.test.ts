/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore + cron handler scaffold. */
/**
 * 못 간 예약 확인 메일을 나중에 다시 보내기 (2026-12-25). 가짜 저장소와 가짜 처리기만 쓴다. 아무에게도 보내지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ db: null as any, trigger: vi.fn(), notify: vi.fn<(...args: any[]) => Promise<any>>(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => mock.db }));
vi.mock('../../api/_shared/cron-auth.js', () => ({ verifyCronRequest: async () => ({ ok: true }) }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: mock.notify }));
vi.mock('../../api/_shared/telegram-throttle.js', () => ({ throttledTelegramAlert: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_shared/booking-processor-trigger.js', () => ({ triggerBookingProcessor: mock.trigger, PENDING_PROCESSOR_RETRIES_COLLECTION: 'pending_processor_retries' }));

import { createFakeFirestore } from '../helpers/fake-firestore.js';
import handler from '../../api/_crons/processor-retry-sweep.js';
import { confirmMailVerdict, isBadAddressError, isCertainlyNotSent, RESEND_AFTER_MS } from '../../api/_shared/confirm-mail-resend.js';

const NOW = Date.parse('2099-01-10T03:00:00.000Z');
const HOUR = 3_600_000;
const ID = 'ORDER-1';
const RETRY = `pending_processor_retries/${ID}`;
const QUOTA = 'GMAIL_QUOTA_EXCEEDED: 480/500 today';
const BAD = "Can't send mail - all recipients were rejected: 550 5.1.1 <typo@example.invalid>: user unknown";
const flag = (on: boolean) => ({ 'admin_config/runtime_flags': { confirm_mail_auto_resend_enabled: on } });
const booking = (extra: any = {}) => ({
  status: 'CONFIRMED', bookingRef: 'CT-1', productType: 'charter_nami_chuncheon', tourDate: '2099-02-20', payerEmail: 'guest@example.invalid',
  voucherFailedAt: 1, voucherError: QUOTA, createdAt: NOW - HOUR, ...extra,
});
const retryDoc = (extra: any = {}) => ({ orderID: ID, payload: { orderID: ID }, status: 'pending', attempts: 4, outcome: 'retryable', ...extra });
const mailFailed = { ok: false, reason: 'outcome-retryable', outcome: 'retryable', retryable: true, docStatus: 'pending', stepStatus: { sheets: 'completed', email: 'retryable', loyalty: 'skipped_not_applicable' } };
const waiting = (extra: any = {}) => retryDoc({ status: 'manual-intervention', attempts: 5, mailResend: { attempts: 0, gaveUpAtMs: NOW - HOUR, nextAtMs: NOW - 1, state: 'waiting', ...extra } });

function setup(on: boolean, b: any, r: any) {
  mock.db = createFakeFirestore({ ...flag(on), ...(b ? { [`bookings/${ID}`]: b } : {}), [RETRY]: r });
  return mock.db;
}
async function run() {
  const res: any = { status: vi.fn(() => res), json: vi.fn((body: any) => { res.body = body; }) };
  await handler({} as any, res);
  return res.body;
}
const alerts = () => mock.notify.mock.calls.map((call) => String(call[1]).split('\n')[0].replace(/<[^>]+>/g, ''));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  mock.trigger.mockReset().mockResolvedValue(mailFailed);
  mock.notify.mockClear();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('스위치가 꺼져 있으면 지금까지와 똑같다', () => {
  it('다섯 번째 실패는 예전 글과 예전 칸 그대로 포기한다', async () => {
    const db = setup(false, booking(), retryDoc());
    expect(await run()).toEqual({ ok: true, swept: 1, succeeded: 0, retryAgain: 0, escalated: 1, heldOrphans: 0 });
    expect(db.__get(RETRY)).not.toHaveProperty('mailResend');
    expect(db.__get(RETRY)).toMatchObject({ status: 'manual-intervention', attempts: 5 });
    expect(alerts()).toEqual(['🚨 예약은 됐는데 확인 메일 같은 뒷일이 여러 번 해도 안 됐어요']);
  });

  it('차례가 된 문서가 있어도 보내지도 적지도 않는다. 스위치를 못 읽어도 꺼진 것으로 본다', async () => {
    setup(false, booking(), waiting());
    expect(await run()).toEqual({ ok: true, swept: 0, heldOrphans: 0 });
    expect(mock.db.__stats.writes).toBe(0);
    setup(true, booking(), waiting());
    mock.db.collection = ((collection) => (name: string) => { if (name === 'admin_config') throw new Error('down'); return collection(name); })(mock.db.collection);
    expect(await run()).toEqual({ ok: true, swept: 0, heldOrphans: 0 });
    expect(mock.trigger).not.toHaveBeenCalled();
    expect(mock.db.__stats.writes).toBe(0);
    expect(mock.notify).not.toHaveBeenCalled();
  });
});

describe('포기할 때', () => {
  it('먼 여행이면 조용히 1시간 뒤를 잡는다', async () => {
    const db = setup(true, booking(), retryDoc());
    await run();
    expect(db.__get(RETRY)).toMatchObject({ status: 'manual-intervention', attempts: 5, mailResend: { attempts: 0, nextAtMs: NOW + HOUR, state: 'waiting' } });
    expect(mock.notify).not.toHaveBeenCalled();
  });

  it('오늘·내일 떠나는 손님이면 운영자에게 채팅으로 알려 달라고 한다', async () => {
    setup(true, booking({ tourDate: '2099-01-11' }), retryDoc());
    await run();
    expect(alerts()).toEqual(['⚠️ 곧 떠나는 손님께 확인 메일이 아직 안 갔어요']);
  });

  it('주소가 틀렸으면 첫 실패에서 멈추고 다른 주소를 여쭤보라고 한 번 알린다', async () => {
    const db = setup(true, booking({ voucherError: BAD, bookerEmail: 'typo@example.invalid' }), retryDoc({ attempts: 0 }));
    await run();
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
    expect(db.__get(RETRY)).toMatchObject({ status: 'manual-intervention', attempts: 1, mailResend: { nextAtMs: null, state: 'bad_address' } });
    expect(alerts()).toEqual(['🚨 손님 메일 주소가 맞지 않아 확인 메일을 못 보냈어요']);
    const alert = mock.notify.mock.calls[0][1];
    expect(alert).toContain('CT-1');
    expect(alert).toContain('550 5.1.1');
    expect(alert).not.toContain('@'); // 주소는 알림에 넣지 않는다. 예약번호로 찾는다
    expect(JSON.stringify(db.__get(RETRY))).not.toContain('typo');
  });

  it('주소가 틀렸다고 이미 적혀 있으면 처리기를 부르지 않는다', async () => {
    const doc = retryDoc({ attempts: 0, stepStatus: mailFailed.stepStatus });
    const db = setup(true, booking({ voucherError: BAD }), doc);
    expect(await run()).toMatchObject({ swept: 1, escalated: 1 });
    expect(mock.trigger).not.toHaveBeenCalled();
    expect(db.__get(RETRY)).toMatchObject({ status: 'manual-intervention', attempts: 0, mailResend: { nextAtMs: null, state: 'bad_address' } });
    expect(alerts()).toEqual(['🚨 손님 메일 주소가 맞지 않아 확인 메일을 못 보냈어요']);
    // 주소를 고치고 다시 돌리면 막지 않는다.
    db.__patch(RETRY, { status: 'pending' });
    mock.trigger.mockResolvedValue({ ok: true, outcome: 'completed' });
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
    expect(db.__get(RETRY).status).toBe('done');
  });

  it.each([
    ['스위치 꺼짐', false, {}],
    ['표에 적기도 남음', true, { stepStatus: { ...mailFailed.stepStatus, sheets: 'retryable' } }],
    ['지난 결과를 모름', true, { stepStatus: null }],
  ])('주소가 틀려도 처리기를 부른다: %s', async (_label, on, extra) => {
    setup(on, booking({ voucherError: BAD }), retryDoc({ attempts: 0, stepStatus: mailFailed.stepStatus, ...extra }));
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['결과 미상', { voucherSentAtState: 'outcome_unknown' }],
    ['연결이 끊긴 실패', { voucherError: 'Connection closed unexpectedly' }],
    ['번호 없는 거절', { voucherError: 'Message failed' }],
    ['까닭이 안 적힘', { voucherError: null }],
  ])('안 갔다는 증거가 약하면 다시 보내지 않고 먼저 봐 달라고 한다: %s', async (_label, extra) => {
    const db = setup(true, booking(extra), retryDoc());
    await run();
    expect(db.__get(RETRY)).toMatchObject({ status: 'manual-intervention', mailResend: { nextAtMs: null, state: 'unknown' } });
    expect(alerts()).toEqual(['🚨 예약은 됐는데 확인 메일 같은 뒷일이 끝났는지 몰라요']);
    vi.setSystemTime(NOW + 48 * HOUR);
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['실패 기록 없음', { voucherFailedAt: null }],
    ['이미 보냄', { voucherSentAt: 1, voucherSentAtState: 'completed' }],
    ['취소', { status: 'CANCELED' }],
    ['환불 중', { status: 'REFUND_PENDING' }],
    ['캘린더에서 취소', { adminStatus: 'canceled' }],
    ['시험 결제', { paypalEnvironment: 'sandbox' }],
    ['지난 여행', { tourDate: '2099-01-09' }],
  ])('맡지 않는다: %s (예전 포기 알림만)', async (_label, extra) => {
    const db = setup(true, booking(extra), retryDoc());
    await run();
    expect(db.__get(RETRY)).not.toHaveProperty('mailResend');
    expect(alerts()).toEqual(['🚨 예약은 됐는데 확인 메일 같은 뒷일이 여러 번 해도 안 됐어요']);
  });
});

describe('차례가 됐을 때', () => {
  it('보내지면 끝났다고 적는다', async () => {
    const db = setup(true, booking(), waiting());
    mock.trigger.mockResolvedValue({ ok: true, outcome: 'completed' });
    expect((await run()).lateMails).toEqual({ due: 1, sent: 1, waiting: 0, closed: 0 });
    expect(mock.trigger).toHaveBeenCalledWith(expect.objectContaining({ payload: { orderID: ID }, db: null }));
    expect(db.__get(RETRY)).toMatchObject({ status: 'done', mailResend: { attempts: 1, nextAtMs: null, state: 'sent' } });
  });

  it('두 cron 이 겹쳐도 처리기는 한 번만 불린다', async () => {
    setup(true, booking(), waiting());
    await Promise.all([run(), run()]);
    expect(mock.trigger).toHaveBeenCalledTimes(1);
  });

  it('1시간, 6시간, 24시간에 한 번씩 세 번까지만. 끝까지 안 되면 한 번 알린다', async () => {
    const db = setup(true, booking(), retryDoc());
    await run();
    const sentAt: number[] = [];
    mock.trigger.mockClear();
    for (let t = NOW; t <= NOW + 72 * HOUR; t += HOUR / 2) {
      vi.setSystemTime(t);
      const before = mock.trigger.mock.calls.length;
      await run();
      if (mock.trigger.mock.calls.length > before) sentAt.push((t - NOW) / HOUR);
    }
    expect(RESEND_AFTER_MS).toHaveLength(3);
    expect(sentAt).toEqual([1, 6, 24]);
    expect(db.__get(RETRY).mailResend).toMatchObject({ attempts: 3, nextAtMs: null, state: 'gave_up' });
    expect(alerts()).toEqual(['🚨 예약은 됐는데 확인 메일 같은 뒷일이 여러 번 해도 안 됐어요']);
  });

  it.each([
    ['취소', { status: 'CANCELED' }, []],
    ['캘린더에서 취소', { adminStatus: 'cancelled' }, []],
    ['여행이 끝남', { tourDate: '2099-01-09' }, []],
    ['끊긴 실패로 바뀜', { voucherError: 'read ECONNRESET' }, ['🚨 예약은 됐는데 확인 메일 같은 뒷일이 끝났는지 몰라요']],
    ['결과 미상', { voucherSentAtState: 'outcome_unknown' }, ['🚨 예약은 됐는데 확인 메일 같은 뒷일이 끝났는지 몰라요']],
    ['주소 틀림', { voucherError: BAD }, ['🚨 손님 메일 주소가 맞지 않아 확인 메일을 못 보냈어요']],
  ])('그 사이 %s: 보내지 않고 닫는다', async (_label, extra, told) => {
    const db = setup(true, booking(extra), waiting());
    await run();
    await run();
    expect(mock.trigger).not.toHaveBeenCalled();
    expect(db.__get(RETRY).mailResend.nextAtMs).toBeNull();
    expect(alerts()).toEqual(told);
  });

  it('이번 발송이 결과 미상이면 더 보내지 않는다', async () => {
    const db = setup(true, booking(), waiting());
    mock.trigger.mockResolvedValue({ ok: false, manual: true, reason: 'outcome-manual_intervention', outcome: 'manual_intervention', docStatus: 'manual-intervention', stepStatus: { email: 'outcome_unknown' } });
    await run();
    vi.setSystemTime(NOW + 48 * HOUR);
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
    expect(db.__get(RETRY).mailResend).toMatchObject({ nextAtMs: null, state: 'unknown' });
    expect(alerts()).toEqual(['🚨 예약은 됐는데 확인 메일 같은 뒷일이 끝났는지 몰라요']);
  });

  it('처리기 답을 못 받았는데 예약 기록이 끝나 있으면 다시 보내지 않고 닫는다', async () => {
    const db = setup(true, booking(), waiting());
    mock.trigger.mockResolvedValue({ ok: false, reason: 'timeout-25000ms', outcome: 'retryable', retryable: true, docStatus: 'pending' });
    await run();
    expect(db.__get(RETRY).mailResend).toMatchObject({ attempts: 1, state: 'waiting' });
    db.__patch(`bookings/${ID}`, { voucherSentAt: 1, voucherSentAtState: 'completed', sheetsAppendedAt: 1, isFreeOrder: true });
    vi.setSystemTime(NOW + 10 * HOUR);
    await run();
    expect(mock.trigger).toHaveBeenCalledTimes(1);
    expect(db.__get(RETRY)).toMatchObject({ status: 'done', mailResend: { nextAtMs: null, state: 'sent' } });
    expect(mock.notify).not.toHaveBeenCalled();
  });

  it('다른 실행이 지금 보내는 중이면 기다린다', async () => {
    const db = setup(true, booking({ voucherSentAtState: 'in_progress', voucherSentAtStateAt: NOW - 1000 }), waiting());
    await run();
    expect(mock.trigger).not.toHaveBeenCalled();
    expect(db.__get(RETRY).mailResend.state).toBe('waiting');
    expect(confirmMailVerdict(ID, booking({ voucherSentAtState: 'in_progress', voucherSentAtStateAt: NOW - HOUR }), NOW)).toBe('unknown');
  });

  it('운영자가 화면에서 끝낸 예약은 건드리지 않는다', async () => {
    const db = setup(true, booking({ voucherSentAt: 1, voucherSentAtState: 'completed' }), { ...waiting(), status: 'done' });
    await run();
    expect(mock.trigger).not.toHaveBeenCalled();
    expect(db.__get(RETRY)).toMatchObject({ status: 'done', mailResend: { nextAtMs: null } });
    expect(mock.notify).not.toHaveBeenCalled();
  });
});

describe('주소 탓인지 가르기', () => {
  it.each([
    [BAD, true],
    ["Can't send mail - all recipients were rejected: 553-5.1.3 The recipient address is not a valid RFC 5321 address", true],
    ["Can't send mail - all recipients were rejected: 550 No such user", true],
    ["Can't send mail - all recipients were rejected: 550-5.1.1 The email account that you tried to reach does not exist. Please try\n550-5.1.1 double-checking the recipient's email address", true],
    ["Can't send mail - all recipients were rejected: 550 <sender@example.invalid>: Recipient address rejected: User unknown in local recipient table", true],
    ['No recipients defined', true],
    // 보내는 쪽 문제거나 어느 쪽인지 모르는 거절
    ["Can't send mail - all recipients were rejected: 550 5.1.8 Sender address rejected: Domain not found", false],
    ["Can't send mail - all recipients were rejected: 550 5.1.7 bad address syntax", false],
    ["Can't send mail - all recipients were rejected: 550 5.1.0 Address rejected", false],
    ["Can't send mail - all recipients were rejected: 550 5.2.1 The user you are trying to contact is receiving mail at a rate that prevents delivery", false],
    ["Can't send mail - all recipients were rejected: 550 Relaying denied", false],
    ["Can't send mail - all recipients were rejected: 530 Authentication required", false],
    ["Can't send mail - all recipients were rejected: 550 Requested action not taken: mailbox unavailable", false],
    ["Can't send mail - all recipients were rejected: 550 rejected", false],
    ["Can't send mail - all recipients were rejected: 450 4.2.1 try again later", false],
    ["Can't send mail - all recipients were rejected: 552 5.2.2 mailbox full", false],
    ["Can't send mail - all recipients were rejected: 550 5.4.5 Daily user sending quota exceeded", false],
    ["Can't send mail - all recipients were rejected: 550 5.7.1 blocked", false],
    ['Mail command failed: 550 5.4.5 Daily user sending quota exceeded', false],
    ['Message failed: 554 5.7.1 rejected', false],
    ['Invalid login: 535 5.7.8 bad credentials', false],
    [QUOTA, false], ['', false], [null, false],
  ])('%s → %s', (message, expected) => { expect(isBadAddressError(message)).toBe(expected); });
});

describe('확실히 안 간 실패만 다시 보낼 일이다', () => {
  it.each([
    [QUOTA, true], [BAD, true],
    ['GMAIL_USER 또는 GMAIL_APP_PASSWORD 환경변수가 설정되지 않았습니다.', true],
    ['Invalid login: 535 5.7.8 bad credentials', true],
    ['Mail command failed: 550 5.4.5 Daily user sending quota exceeded', true],
    ['Message failed: 554 5.7.1 rejected', true],
    ['getaddrinfo ENOTFOUND smtp.example.invalid', true],
    ['Message failed', false], ['Connection timeout', false], ['Connection closed unexpectedly', false], ['read ECONNRESET', false],
    ['unknown', false], ['', false], [null, false],
  ])('%s → %s', (message, expected) => { expect(isCertainlyNotSent(message)).toBe(expected); });
});
