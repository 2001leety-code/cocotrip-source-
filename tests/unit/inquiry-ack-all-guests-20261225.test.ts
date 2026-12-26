/* eslint-disable @typescript-eslint/no-explicit-any -- fake Firestore scaffold. */
/**
 * 로그인하지 않은 손님께도 접수 메일 (2026-12-25, inquiry_ack_all_guests_enabled). 가짜 저장소와 가짜 발송만 쓴다.
 * 누구나 남의 주소를 적을 수 있다: 한 주소에 24시간 한 번, 하루 전체 한도, 문의 칸에서 온 것은 아무것도 싣지 않기.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';
import { inquiryResponseSweepTask } from '../../api/_crons/inquiry-response-sweep.js';
import { buildGuestInquiryAckTemplate } from '../../api/_shared/inquiry-auto-ack-template.js';
import { INQUIRY_AUTO_ACK_ELIGIBILITY_VERSION, INQUIRY_SUBMISSION_PROVENANCE } from '../../api/_shared/inquiry-auto-ack-constants.js';

const NOW = Date.UTC(2027, 0, 5, 6, 0, 0, 0);
const MIN = 60_000;
class At { constructor(readonly ms: number) {} toMillis() { return this.ms; } valueOf() { return this.ms; } }

const guest = (extra: any = {}) => ({
  vehicle: 'tour_custom', language: 'en', email: 'guest@example.com', name: 'Click http://evil.example', details: 'BUY NOW http://evil.example',
  region: 'evil-region', theme: 'evil-theme', eventDate: '2027-02-01', status: 'NEW', createdAt: new At(NOW - MIN),
  contractVersion: 'inquiry.v1', source: 'tour_custom_modal', submissionProvenance: INQUIRY_SUBMISSION_PROVENANCE,
  autoAckEligibilityVersion: null, rateLimitVerifiedForAutoAck: true, recipientVerifiedForAutoAck: false, autoAckCandidate: false, ...extra,
});
const signedIn = (extra: any = {}) => guest({ autoAckEligibilityVersion: INQUIRY_AUTO_ACK_ELIGIBILITY_VERSION, recipientVerifiedForAutoAck: true, autoAckCandidate: true, ...extra });

function store(inquiries: Record<string, any>, flags: any = { inquiry_auto_ack_enabled: true, inquiry_ack_all_guests_enabled: true }) {
  return createFakeFirestore({
    'admin_config/runtime_flags': flags,
    ...Object.fromEntries(Object.entries(inquiries).map(([id, data]) => [`charter_inquiries/${id}`, data])),
  }) as any;
}
const send = vi.fn<(mail: any) => Promise<any>>(async () => ({ messageId: 'fake' }));
const sweep = (db: any, now = NOW) => inquiryResponseSweepTask({ db, now, send, limit: 5 });
const counters = (db: any) => Object.keys(db.__dump()).filter((key) => key.startsWith('inquiry_auto_ack_'));

beforeEach(() => {
  send.mockReset().mockResolvedValue({ messageId: 'fake' });
  vi.stubEnv('INQUIRY_RESPONSE_WORKER_ENABLED', 'false');
  vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_ENABLED', 'true');
  vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_NOT_BEFORE', '2027-01-01T00:00:00.000Z');
  vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_MAX_AGE_MINUTES', '30');
  vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_DAILY_CAP', '20');
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('스위치', () => {
  it.each([
    ['새 스위치 꺼짐', { inquiry_auto_ack_enabled: true }],
    ['기존 스위치 꺼짐', { inquiry_ack_all_guests_enabled: true }],
  ])('%s: 로그인하지 않은 손님께는 보내지도 적지도 않는다', async (_label, flags) => {
    const db = store({ a: guest() }, flags);
    const before = db.__dump();
    await sweep(db);
    expect(send).not.toHaveBeenCalled();
    expect(db.__dump()).toEqual(before);
  });

  it('꺼져 있으면 로그인한 손님의 메일과 기록은 지금까지와 같다', async () => {
    const db = store({ a: signedIn({ email: 'a.b+x@gmail.com' }) }, { inquiry_auto_ack_enabled: true });
    await sweep(db);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].text).toContain('automatic confirmation');
    expect(counters(db)).toHaveLength(2);
  });

  it('환경변수가 꺼져 있으면 두 스위치가 켜져도 보내지 않는다', async () => {
    vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_ENABLED', 'false');
    await sweep(store({ a: guest() }));
    expect(send).not.toHaveBeenCalled();
  });
});

describe('켜졌을 때', () => {
  it('손님께 한 번 보내고, 문의 칸에서 온 것은 날짜도 종류도 싣지 않는다', async () => {
    const db = store({ 'CI-SECRET-1': guest({ phone: '010-0000-1234' }) });
    await sweep(db);
    await sweep(db, NOW + 5 * MIN);
    expect(send).toHaveBeenCalledOnce();
    const mail = send.mock.calls[0][0];
    expect(Object.keys(mail).sort()).toEqual(['html', 'subject', 'text', 'to']);
    expect(mail.to).toBe('guest@example.com');
    expect(mail.subject).toBe('We received an inquiry at CocoTrip');
    expect(mail.text).toContain('We received an inquiry on cocotripkr.com with this email address.');
    expect(mail.text).toContain('If you did not write to us, please ignore this email.');
    expect(`${mail.subject}${mail.text}${mail.html}`).not.toMatch(/evil|BUY NOW|Click|https?:|href|2027|tour|quote|car\b|bus\b|1234|CI-SECRET|guest@/i);
    expect(db.__get('charter_inquiries/CI-SECRET-1')).toMatchObject({ status: 'NEW', ackWorkflow: { deliveryStatus: 'sent' } });
  });

  it('종류와 날짜가 다른 문의도 손님께 가는 글은 똑같다', async () => {
    const db = store({
      a: guest({ email: 'a@example.com' }),
      b: guest({ email: 'b@example.com', vehicle: 'bus', source: 'charter_wizard', eventDate: '2027-03-09', name: 'Someone Else' }),
      c: guest({ email: 'c@example.com', vehicle: 'charter', contractVersion: 'inquiry.v2', source: 'plan_detail_charter_inquiry', eventDate: null }),
    });
    await sweep(db);
    expect(send).toHaveBeenCalledTimes(3);
    expect(new Set(send.mock.calls.map(([mail]) => `${mail.subject}\n${mail.text}\n${mail.html}`)).size).toBe(1);
  });

  it('주소를 확인하지 못한 손님의 주소는 발송 기록에 또 적지 않는다. 주소가 바뀌면 다시 보내기는 멈춘다', async () => {
    const db = store({ a: guest() });
    send.mockRejectedValueOnce(Object.assign(new Error('quota'), { preSend: true }));
    await sweep(db);
    expect(JSON.stringify(db.__get('charter_inquiries/a').ackWorkflow)).not.toContain('@');
    db.__patch('charter_inquiries/a', { email: 'other@example.com' });
    await sweep(db, NOW + 6 * MIN);
    expect(send).toHaveBeenCalledOnce();
    expect(db.__get('charter_inquiries/a').ackWorkflow).toMatchObject({ deliveryStatus: 'manual_required', lastDeliveryErrorCode: 'AUTO_ACK_RETRY_SNAPSHOT_CHANGED' });
  });

  it('두 cron 이 겹쳐도 한 통', async () => {
    const db = store({ a: guest() });
    await Promise.all([sweep(db), sweep(db)]);
    expect(send).toHaveBeenCalledOnce();
  });

  it('같은 주소로 여러 문의: 24시간 한 통. 자정(UTC)을 넘겨도, 점과 +꼬리로 바꿔도 같은 주소다', async () => {
    const late = Date.UTC(2027, 0, 5, 23, 58);
    const db = store({ a: guest({ email: 'some.guest@gmail.com', createdAt: new At(late - MIN) }) });
    await sweep(db, late);
    const add = (id: string, email: string, at: number, make = guest) => db.__set(`charter_inquiries/${id}`, make({ email, createdAt: new At(at - MIN) }));
    const next = late + 10 * MIN;
    add('b', 'some.guest@gmail.com', next); add('c', 'someguest+1@gmail.com', next); add('d', 'someguest@googlemail.com', next);
    add('e', 'some.guest@gmail.com', next, signedIn);
    await sweep(db, next);
    expect(send).toHaveBeenCalledOnce();
    const after = late + 24 * 60 * MIN + MIN;
    add('f', 'some.guest@gmail.com', after);
    await sweep(db, after);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('늦게 다시 보냈으면 24시간은 실제로 보낸 때부터 센다', async () => {
    const db = store({ a: guest() });
    send.mockRejectedValueOnce(Object.assign(new Error('quota'), { preSend: true }));
    await sweep(db);
    const sentAt = NOW + 20 * MIN;
    await sweep(db, sentAt);
    expect(send).toHaveBeenCalledTimes(2);
    const add = (id: string, at: number) => db.__set(`charter_inquiries/${id}`, guest({ createdAt: new At(at - MIN) }));
    add('b', NOW + 24 * 60 * MIN + MIN);
    await sweep(db, NOW + 24 * 60 * MIN + MIN); // 처음 잡은 때부터는 24시간, 받은 때부터는 23시간 41분
    expect(send).toHaveBeenCalledTimes(2);
    add('c', sentAt + 24 * 60 * MIN + MIN);
    await sweep(db, sentAt + 24 * 60 * MIN + MIN);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('주소는 해시로만 적고, 하루 전체 한도를 로그인한 손님과 같이 센다', async () => {
    vi.stubEnv('INQUIRY_RESPONSE_AUTO_ACK_DAILY_CAP', '2');
    const db = store({ a: guest({ email: 'a@example.com' }), b: signedIn({ email: 'b@example.com' }), c: guest({ email: 'c@example.com' }) });
    await sweep(db);
    expect(send).toHaveBeenCalledTimes(2);
    for (const key of counters(db)) {
      expect(key).not.toContain('@');
      expect(JSON.stringify(db.__get(key))).not.toContain('@');
    }
  });

  it.each([
    ['접속 횟수 제한을 못 셈', { rateLimitVerifiedForAutoAck: false }],
    ['서버가 저장한 문의가 아님', { submissionProvenance: null }],
    ['표식이 없는 옛 문의', { recipientVerifiedForAutoAck: undefined }],
    ['시간창 밖', { createdAt: new At(NOW - 31 * MIN) }],
    ['주소 꼴이 아님', { email: 'a@b.com,c@d.com' }],
    ['주소 없음', { email: null }],
    ['운영자가 이미 답함', { responseWorkflow: { deliveryStatus: 'sent' } }],
    ['닫힌 문의', { status: 'closed' }],
  ])('보내지 않는다: %s', async (_label, extra) => {
    await sweep(store({ a: guest(extra) }));
    expect(send).not.toHaveBeenCalled();
  });

  it('보내기 전에 실패한 것만 다시 하고, 결과를 모르면 다시 보내지 않는다', async () => {
    const db = store({ a: guest() });
    send.mockRejectedValueOnce(Object.assign(new Error('quota'), { preSend: true }));
    await sweep(db);
    await sweep(db, NOW + 6 * MIN);
    expect(send).toHaveBeenCalledTimes(2);
    expect(db.__get('charter_inquiries/a').ackWorkflow.deliveryStatus).toBe('sent');
    const other = store({ a: guest() });
    send.mockReset().mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
    await sweep(other);
    await sweep(other, NOW + 20 * MIN);
    expect(send).toHaveBeenCalledOnce();
    expect(other.__get('charter_inquiries/a').ackWorkflow.deliveryStatus).toBe('outcome_unknown');
  });
});

describe('메일 글', () => {
  it.each([
    ['ko', '무시하셔도 됩니다'], ['en', 'please ignore this email'], ['ja', '無視していただいて'], ['zh', '请忽略此邮件'],
  ])('%s: 받았다, 사람이 답한다, 연락할 곳, 아니면 무시. 시각 약속도 링크도 없다', (language, ignore) => {
    const mail = buildGuestInquiryAckTemplate(language)!;
    expect(mail.body).toContain(ignore);
    expect(mail.body).toMatch(/WhatsApp (at )?\+82 10-8714-0611/);
    expect(`${mail.subject}${mail.body}`).not.toMatch(/\d+\s*(분|시간|minute|hour|時間|小时|分钟|分以内)|https?:|[—–]|견적|투어|버스|차량|見積|ツアー|バス|报价|行程|巴士|包车/i);
  });

  it('모르는 언어면 보내지 않는다', () => {
    for (const language of ['fr', 'constructor', '', null, undefined]) expect(buildGuestInquiryAckTemplate(language)).toBeNull();
  });
});
