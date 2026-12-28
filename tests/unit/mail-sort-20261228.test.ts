import { describe, expect, it } from 'vitest';
import { dateIn, isGuestMail, isQuietMail, mailDigestView, mailSortLine, senderAddress, sortMail } from '../../api/_shared/mail-sort.js';
import { guestTopics, inboxView, safeOwnerView } from '../../api/_shared/owner-alert-view.js';

// 모두 지어낸 메일이다. 실제 메일의 글이나 이름을 옮기지 않는다.
const NOW = Date.parse('2026-12-28T09:00:00Z');
const KEY = 'a'.repeat(64);
const PROMO = ['INBOX', 'CATEGORY_PROMOTIONS'];
const INBOX = ['INBOX'];
type Reply = { autoSubmitted?: boolean; listHeader?: boolean; noReply?: boolean; references?: string[] };
const sort = (sender: string, subject: string, snippet = '', labelIds = INBOX, reply: Reply = {}, chosen = false) =>
  sortMail({ sender, subject, snippet, labelIds, reply, chosen }, NOW)!;
/** 폰에 뜨는 글 그대로. */
const shown = (sender: string, subject: string, snippet = '', labelIds = INBOX, reply: Reply = {}) =>
  inboxView(KEY, { channel: 'email', subject, text: snippet, mailSort: sort(sender, subject, snippet, labelIds, reply) });
const GUEST = 'Fake Guest <guest@example.com>';
const TIKTOK = 'TikTok <noreply@business.tiktok.com>';
const INSTA = 'Instagram <security@mail.instagram.com>';
const GYG = 'GetYourGuide <do-not-reply@notification.getyourguide.com>';

describe('손님을 놓치지 않는다', () => {
  it.each([
    ['Quote for airport pickup', '4 people from Incheon', INBOX, {}],
    ['hello', 'Do you have something for tomorrow', INBOX, {}],
    ['Up to 20% off?', 'Can I get a discount on my booking', PROMO, {}],
    ['Re: partnership proposal', 'thanks', INBOX, {}],
    ['제휴 문의', '단체 견적 부탁드려요', INBOX, {}],
    ['제휴 문의드립니다', '차에 와이파이가 있나요?', INBOX, {}],
    ['newsletter', 'I want to cancel, refund please', PROMO, { listHeader: true }],
    ['', '', INBOX, {}],
  ])('%s', (subject, text, labels, reply) => expect(sort(GUEST, subject, text, labels, reply)).toEqual({ version: 1, ring: 'now', group: 'guest' }));

  it('관공서 사람이 물어도 손님이다', () => expect(sort('가짜 주무관 <fake@city.go.kr>', '행사 차량 견적 변경 안내').group).toBe('guest'));
  it('보낸 사람을 못 읽거나 값이 이상해도 울린다', () => {
    for (const sender of ['', 'Fake', '<a@b> <>', 'x'.repeat(5000)]) expect(sort(sender, '50% off sale').ring).toBe('now');
    expect(sortMail(undefined as never)).toMatchObject({ ring: 'now' });
    for (const odd of [undefined, null, {}, 'later', { version: 2, ring: 'later' }, { version: 1, ring: 'x' }]) { expect(isQuietMail(odd)).toBe(false); expect(isGuestMail(odd)).toBe(true); }
  });
  it('보내는 곳 흉내에 속지 않는다: 이름이 아니라 주소의 끝을 본다', () => {
    expect(senderAddress('"Instagram <security@mail.instagram.com>" <fake@evil.example>')).toBe('fake@evil.example');
    expect(sort('Instagram <security@instagram.com.evil.example>', 'hi there').group).toBe('guest');
    expect(sort('x <a@notinstagram.com>', 'hi there').group).toBe('guest');
  });
  it('운영자가 손으로 표시한 메일은 늘 울린다', () => {
    expect(sort(TIKTOK, 'Survey', '', PROMO).ring).toBe('list');
    expect(sort(TIKTOK, 'Survey', '', PROMO, {}, true)).toMatchObject({ ring: 'now', body: expect.stringContaining('업무문의') });
  });
  it('모르는 곳의 자동 메일: 묻는 말이 있으면 울리고, 광고면 조용하다', () => {
    expect(shown('Form <noreply@fakeforms.example>', 'New survey response', 'I need a quote for my trip')).toMatchObject({ title: 'fakeforms.example에서 온 메일', body: expect.stringContaining('손님 문의인지') });
    expect(sort('Shop <noreply@fakeshop.example>', 'Winter sale: 30% off').ring).toBe('list');
    expect(sort('Shop <noreply@fakeshop.example>', 'Something odd').ring).toBe('now');
  });
  it('판매 사이트를 거쳐 온 손님 글은 광고나 안내로 세지 않는다', () => {
    const relay = sort('Fake <customer-ab12@reply.getyourguide.com>', 'Reminder about tomorrow');
    expect(relay).toMatchObject({ ring: 'now', group: 'guest', title: '겟유어가이드 · 답할 글이 왔어요' });
    expect(isGuestMail(relay)).toBe(true);
    expect(sort(GYG, 'Reminder: action needed for your booking').ring).toBe('now');
  });
});

describe('운영자가 보여 준 두 알림', () => {
  it('설문은 울리지 않는다', () => expect(sort(TIKTOK, 'Survey: tell us what you think', 'a few minutes of your time', PROMO)).toMatchObject({ ring: 'list', line: '틱톡 · 소식·설문' }));
  it('새 로그인은 어디서인지와 할 일을 말한다', () => {
    expect(shown(INSTA, 'New login to Instagram from Chrome on Windows', 'We noticed a login from a device you don&#39;t usually use. Seoul, South Korea'))
      .toEqual({ title: '인스타그램 · 새 로그인, 본인이 맞나요?', body: '윈도우 컴퓨터, 서울에서 들어왔다고 해요. 본인이면 그냥 두세요.\n아니면 인스타그램을 직접 열어 비밀번호를 바꿔 주세요.', path: `/admin/ai-center?inbox=${KEY}` });
  });
});

describe('회사 메일', () => {
  it.each([
    ['now', INSTA, 'Your password was changed', PROMO],
    ['now', 'Fake <noreply@tm.openai.com>', 'Your ChatGPT code is 123456', INBOX],
    ['now', 'Pay <service@paypal.com>', 'Your payment was declined', INBOX],
    ['now', 'Google <sc-noreply@google.com>', '보안 문제가 감지됨', INBOX],
    ['now', '국세청 <noreply@hometax.go.kr>', '[국세청] 전자고지 도착', INBOX],
    ['now', 'Namecheap <support@namecheap.com>', 'Your domain expires soon', INBOX],
    ['now', 'Mail <mailer-daemon@googlemail.com>', 'Delivery Status Notification (Failure)', INBOX],
    ['now', TIKTOK, 'Action required by December 30, 2026', INBOX],
    ['later', TIKTOK, 'Action required by March 31, 2027', INBOX],
    ['later', 'Google <sc-noreply@google.com>', '페이지 색인 생성 문제', INBOX],
    ['later', '홈택스 <x@hometax.go.kr>', '전자세금계산서 발급 가짜상사', INBOX],
    ['later', 'Mail <mailer-daemon@googlemail.com>', 'Delivery Status Notification (Delay)', INBOX],
    ['later', '가짜 <sales@fake-agency.co.kr>', '제휴 제안 드립니다', INBOX],
    ['later', GUEST, 'Automatic reply: hello', INBOX],
    ['list', 'Namecheap <support@namecheap.com>', 'Domain renewal sale', PROMO],
    ['list', 'Viator <info@e.viator.com>', 'Up to 20% off', PROMO],
    ['list', 'CocoTrip <help@cocotripkr.com>', '시험', INBOX],
  ])('%s %s %s', (ring, sender, subject, labels) => expect(sort(sender, subject, '', labels)).toMatchObject({ ring, group: expect.not.stringMatching(/^guest$/) }));

  it('판매 사이트 예약은 종류와 투어 날짜를 말한다', () => {
    expect(shown(GYG, 'Booking - S1 - GYG000', 'Your offer has been booked: Date: January 5, 2027 9:00 AM Fake Guest')).toMatchObject({ title: '겟유어가이드 · 새 예약', body: '투어 날짜: 2027년 1월 5일(화)\n판매 사이트에서 확정하고 기사님을 정해 주세요.' });
    expect(shown(GYG, 'A booking has been canceled')).toMatchObject({ title: '겟유어가이드 · 예약 취소' });
    expect(shown(GYG, 'Booking detail change: S1')).toMatchObject({ title: '겟유어가이드 · 예약 변경' });
  });
  it('코드, 링크, 메일 주소, 이름, 거래처 이름을 싣지 않고 링크를 누르라고 하지 않는다', () => {
    const said = [
      sort('Fake <noreply@tm.openai.com>', 'Your ChatGPT code is 123456', 'code 123456 https://evil.example'),
      sort('홈택스 <x@hometax.go.kr>', '전자세금계산서 발급 가짜상사'),
      sort('Pay <service@paypal.com>', '가짜손님 님이 결제하셨습니다', 'fake@example.com'),
      sort('SK <noreply@skopenapi.com>', '이용 안내 fake@example.com https://evil.example 0000000000'),
      sort(GYG, 'Booking - S1 - GYGFAKE1', 'Your offer has been booked: Fake Guest'),
    ].map((one) => JSON.stringify(one)).join('\n');
    expect(said).not.toMatch(/123456|https?:|fake@|가짜상사|가짜손님|GYGFAKE1|Fake Guest|0000000000|링크/);
  });
  it('알림 글은 모두 마지막 문을 지나고, 조용한 메일에는 한 줄이 있다', () => {
    const subjects = ['', 'New login', 'Invoice', 'Weekly update', '종료 안내 (2027년 3월 31일)', 'Payment failed', 'New booking', 'New message', '가'.repeat(400), 'dispute opened', 'not approved', 'Password changed'];
    for (const sender of [INSTA, TIKTOK, GYG, 'a <noreply@fake.example>', 'b <noreply@skopenapi.com>']) for (const subject of subjects) {
      const one = sort(sender, subject, 'New York, Windows');
      if (one.ring === 'now' && one.title) expect(safeOwnerView({ title: one.title, body: one.body, path: '/admin/ai-center' }), subject).not.toBeNull();
      if (one.ring !== 'now') expect(mailSortLine(one)).not.toBe('');
      expect(mailSortLine(one).length).toBeLessThanOrEqual(60);
    }
  });
  it('날짜 읽기', () => {
    expect(dateIn('by December 9, 2026')).toBe('2026-12-09'); expect(dateIn('on 3 May 2027')).toBe('2027-05-03');
    expect(dateIn('2027년 3월 31일')).toBe('2027-03-31'); expect(dateIn('2027-01-02')).toBe('2027-01-02'); expect(dateIn('Dec 9')).toBe('');
  });
});

describe('하루 한 번 모은 알림', () => {
  const later = (line: string) => ({ version: 1, ring: 'later', group: 'service', line });
  const ad = { version: 1, ring: 'list', group: 'ad', line: '광고' };
  it('볼 것이 없으면 없다', () => { expect(mailDigestView([])).toBeNull(); expect(mailDigestView([ad, ad, undefined])).toBeNull(); });
  it('같은 것은 묶고, 넘치면 몇 통인지 말하고, 문을 지난다', () => {
    const view = mailDigestView([later('가 · 청구'), later('가 · 청구'), ...['나', '다', '라', '마', '바', '사'].map(later), ad, { version: 1, ring: 'list', group: 'own', line: '우리가 보낸 메일' }, { version: 1, ring: 'now', group: 'guest' }]);
    expect(view).toEqual({ title: '급하지 않은 메일 8통', body: '가 · 청구 2통\n나\n다\n라\n마\n그 밖에 2통\n광고·소식 1통은 목록에만 있어요.', path: '/admin/ai-center' });
    expect(safeOwnerView(mailDigestView(Array.from({ length: 300 }, (_, i) => later(`${i} ${'가'.repeat(55)}`))))).not.toBeNull();
  });
});

describe('손님 글의 이름표', () => {
  it.each([
    ['Our flight is delayed by two hours', '비행기 지연'], ['비행기가 늦어질 것 같아요', '비행기 지연'], ['Where should we meet the van', '만나는 곳'],
    ['영수증 보내 주세요', '영수증'], ['Is there an English guide', '가이드·통역'],
  ])('%s', (text, topic) => expect(guestTopics(text)[0]).toBe(topic));
  it('무슨 일인지 못 고르면 어느 나라 말인지 말한다', () => {
    expect(shown(GUEST, 'hello (주)코코트립 team', 'I am writing to say hi')?.body).toMatch(/^영어로 온 글이에요/);
    expect(shown(GUEST, 'CocoTrip 안녕하세요', '반갑습니다')?.body).toMatch(/^한국어로 온 글이에요/);
  });
  it('사람 이름 같은 주소에서 온 로그인 코드는 손님 문의가 아니다', () => expect(shown('Fake <hello@fake.example>', 'Fake 로그인 코드: 000000')).toMatchObject({ title: 'fake.example · 인증 코드' }));
  it('다른 용건이 있으면 "예약 확인"을 덧붙이지 않는다', () => expect(shown(GUEST, 'Re: booking', 'Our flight is delayed')).toMatchObject({ title: '메일 답장 · 비행기 지연', body: '읽고 답장해 주세요.' }));
  it('답장은 답장이라고 말한다', () => expect(shown(GUEST, 'Re: Airport pickup', 'thanks')).toMatchObject({ title: '메일 답장 · 공항 픽업', body: '읽고 답장해 주세요.' }));
});
