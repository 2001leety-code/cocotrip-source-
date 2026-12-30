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
  ])('%s', (subject, text, labels, reply) => expect(sort(GUEST, subject, text, labels, reply)).toMatchObject({ ring: 'now', group: 'guest' }));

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
    expect(shown('Form <noreply@fakeforms.example>', 'New survey response', 'I need a quote for my trip')).toMatchObject({ title: 'fakeforms.example에서 온 메일', body: expect.stringContaining('손님 문의를 옮겨 준') });
    expect(sort('Shop <noreply@fakeshop.example>', 'Winter sale: 30% off', '', PROMO, { listHeader: true }).ring).toBe('list');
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
    ['later', '홈택스 <hometaxadmin@hometax.go.kr>', '전자세금계산서 발급 가짜상사', INBOX],
    ['later', 'Mail <mailer-daemon@googlemail.com>', 'Delivery Status Notification (Delay)', INBOX],
    ['later', '가짜 <sales@fake-agency.co.kr>', '제휴 제안 드립니다', INBOX],
    ['list', 'Namecheap <support@namecheap.com>', 'Domain renewal sale', PROMO],
    ['list', 'Viator <info@e.viator.com>', 'Up to 20% off', PROMO],
    ['list', 'CocoTrip <help@cocotripkr.com>', '시험', INBOX],
  ])('%s %s %s', (ring, sender, subject, labels) => expect(sort(sender, subject, '', labels)).toMatchObject({ ring, group: expect.not.stringMatching(/^guest$/) }));

  it('판매 사이트 예약은 종류와 투어 날짜를 말한다', () => {
    expect(shown(GYG, 'Booking - S1 - GYGFAKE1', 'Your offer has been booked: Fake Tour Fake Tour Reference number GYGFAKE1 Date January 5, 2027, 9:00 AM Fake Guest')).toMatchObject({ title: '겟유어가이드 · 새 예약', body: '투어 날짜: 2027년 1월 5일(화)\n판매 사이트에서 확정하고 기사님을 정해 주세요.' });
    expect(shown(GYG, 'A booking has been canceled', 'Tour: Fake Date: January 5, 2027, 9:00 AM')).toEqual(expect.objectContaining({ title: '겟유어가이드 · 취소 관련 메일이 왔어요', body: '투어 날짜: 2027년 1월 5일(화)\n우리 예약이 정말 취소됐는지 판매 사이트에서 먼저 확인해 주세요.' }));
    expect(shown(GYG, 'Booking detail change: S1')).toMatchObject({ title: '겟유어가이드 · 변경 관련 메일이 왔어요' });
  });
  it('코드, 링크, 메일 주소, 이름, 거래처 이름을 싣지 않고 링크를 누르라고 하지 않는다', () => {
    const said = [
      sort('Fake <noreply@tm.openai.com>', 'Your ChatGPT code is 123456', 'code 123456 https://evil.example'),
      sort('홈택스 <hometaxadmin@hometax.go.kr>', '전자세금계산서 발급 가짜상사'),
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
      if (one.ring === 'now' && one.title) expect(safeOwnerView({ title: one.title, body: one.body, path: '/admin/ai-center?inbox=mail' }), subject).not.toBeNull();
      if (one.ring !== 'now') expect(mailSortLine(one)).not.toBe('');
      expect(mailSortLine(one).length).toBeLessThanOrEqual(60);
    }
  });
  it('날짜 읽기', () => {
    expect(dateIn('by December 9, 2026')).toBe('2026-12-09'); expect(dateIn('on 3 May 2027')).toBe('2027-05-03');
    expect(dateIn('2027년 3월 31일')).toBe('2027-03-31'); expect(dateIn('2027-01-02')).toBe('2027-01-02'); expect(dateIn('Dec 9')).toBe('');
  });
});

// 2026-12-28 PC 검사에서 나온 여섯 가지와, 같은 꼴로 더 지어낸 것들.
describe('사람이 쓴 메일인지 먼저 본다', () => {
  const PEOPLE = ['홍길동 <gildong@kakao.com>', 'Jane <jane@naver.com>', 'x <a.b@hanmail.net>', 'x <jane.doe@fake-agency.example>', 'x <info@fake-agency.example>', 'x <sales@fake-agency.example>',
    'x <gildong.hong@kakaocorp.com>', 'x <jane.doe@klook.com>', 'x <abc123@reply.getyourguide.com>', 'x <customer-9@m.booking.com>', 'x <fake.123@guest.booking.com>', 'x <kim@korea.go.kr>'];
  const WORDS = ['쿠폰 적용 후 취소 가능한가요?', '공항 픽업 문의', '여수엑스포역 픽업 문의', '부재중 전화 확인했습니다, 예약 취소 부탁드립니다', 'Re: Coupon for my booking', 'What is your cancellation policy for this booking?',
    'B2B 여행사인데 5월 3일 기사 딸린 밴 요금을 보내 주세요', '제휴 제안 드렸던 여행사입니다. 45인승 버스 견적 부탁드려요', '정부지원사업 손님 20명 모시고 방문합니다', 'Partnership: need a van for our group on May 3', 'I want to introduce our company and book 3 vans',
    'Survey team visiting Seoul, driver needed', 'FAM tour group of 12, airport pickup', 'We are invited to an expo, how much is a minibus?', '할인 되나요', '의견을 듣고 싶어요, 투어 일정 관련', '만족도 조사 행사 참가자 차량', 'Reminder: my flight lands at 7', '영수증 부탁드립니다',
    'Invoice please', '비밀번호 말고 예약 코드: 12345', 'Booking confirmation code 12345', 'Your driver was late', '予約の変更をお願いします', '航班延误了', '見積もりをお願いします', 'Deal with my luggage?', 'Newsletter guest: cancel my booking', 'My partner and I arrive Friday', 'Jisoo Seo, hotel transfer'];
  it('사람이 쓴 문의는 어떤 낱말이 있어도 울리고, 답을 기다리는 문의로 센다', () => {
    for (const sender of PEOPLE) for (const words of WORDS) for (const labels of [INBOX, PROMO, ['INBOX', 'CATEGORY_UPDATES']]) for (const where of ['subject', 'text']) {
      const one = where === 'subject' ? sort(sender, words, '', labels) : sort(sender, '안녕하세요', words, labels);
      expect(one, `${sender} ${words}`).toMatchObject({ ring: 'now', group: 'guest' });
      expect(isGuestMail(one)).toBe(true);
    }
  });
  it('문의 양식이 옮겨 준 글도 울린다', () => {
    for (const words of WORDS) expect(sort('Form <noreply@fakeforms.example>', 'New form entry', words).ring, words).toBe('now');
    expect(sort('Form <noreply@fakeforms.example>', '영수증', '航班延误了').ring).toBe('now');
  });
  it('판매 사이트의 공용 주소에서 사람이 물어도 울린다', () => {
    for (const sender of ['x <info@klook.com>', 'x <help@kkday.com>', 'x <support@trip.com>']) for (const words of WORDS) expect(sort(sender, words).ring, words).toBe('now');
  });
  it('영업 글 같은 손님 메일은 울리면서 그럴 수도 있다고만 말한다', () => {
    expect(shown('x <a@fake-agency.example>', '제휴 제안', '45인승 버스 견적 부탁드려요')).toMatchObject({ title: '메일 문의 · 요금·견적', body: expect.stringContaining('제휴나 영업 이야기일 수도 있어요. 읽고 답장해 주세요.') });
    expect(shown('x <a@fake.example>', 'My partner and I arrive Friday')?.body).not.toContain('영업');
  });
  it('자동 답장은 머리글이 자동이라고 할 때만 조용하다', () => {
    expect(sort(GUEST, 'Automatic reply: hello', '', INBOX, { autoSubmitted: true }).ring).toBe('later');
    expect(sort(GUEST, 'Automatic reply: hello').ring).toBe('now');
  });
  it('판매 사이트 손님의 물음을 예약 취소라고 하지 않는다', () => {
    expect(shown('x <abc123@reply.getyourguide.com>', 'Is my booking cancelled?')?.title).toBe('겟유어가이드 · 답할 글이 왔어요');
        for (const subject of ['A booking has been canceled - S1 - GYGFAKE1', 'GYGFAKE1 was cancelled']) expect(shown(GYG, subject)?.title).toBe('겟유어가이드 · 취소 관련 메일이 왔어요');
    expect(sort(GYG, 'Booking - S1 - GYGFAKE1', '', PROMO).ring).toBe('now');
  });
});

describe('메일의 글과 날짜를 옮기지 않는다', () => {
  const SECRET = ['홍길동', 'Hong Gildong', 'https://evil.example/a', 'evil.example', '4321', '87654321', 'gildong@example.com', '010-0000-0000', '가짜상사'];
  const SENDERS = [GUEST, INSTA, TIKTOK, GYG, 'x <gildong@kakao.com>', 'x <noreply@kakaocorp.com>', 'x <skopenapi@skopenapi.com>', 'x <sc-noreply@google.com>', 'x <no-reply@accounts.google.com>', 'x <service@intl.paypal.com>',
    'x <noreply@fakeforms.example>', 'x <abc@reply.getyourguide.com>', 'x <mailer-daemon@googlemail.com>', 'x <hometaxadmin@hometax.go.kr>', 'x <service@tosspayments.com>'];
  const FRAMES = ['%s 공항 픽업 장소', '%s 일회용 번호 확인', '%s 종료 안내', '%s 청구 안내', '%s new login', 'New booking %s', 'New message from %s', '%s paid your invoice', 'Action required %s', '%s 비밀번호 변경', 'payment failed %s', '%s'];
  it('이름, 링크, 번호, 메일 주소가 저장하는 문장과 폰에 뜨는 글에 나오지 않는다', () => {
    for (const sender of SENDERS) for (const frame of FRAMES) for (const secret of SECRET) for (const labels of [INBOX, PROMO]) {
      const words = frame.replace('%s', secret);
      expect(JSON.stringify([sort(sender, words, words, labels), shown(sender, words, words, labels)]), `${sender} ${words}`).not.toContain(secret);
    }
  });
  it('생년월일을 투어 날짜나 기한으로 말하지 않는다', () => {
    const births = ['Date of birth: March 1, 2024', 'Birth Date: March 1, 2024', 'Child 2024년 3월 1일생', 'Passport expiry Date: March 1, 2031', '2024-03-01', 'DOB March 1, 2027'];
    for (const birth of births) for (const sender of ['x <abc@reply.getyourguide.com>', GUEST, 'x <noreply@fakeforms.example>']) for (const subject of ['Booking - S1 - GYGFAKE1', 'Reminder', birth]) {
      expect(JSON.stringify([sort(sender, subject, birth), shown(sender, subject, birth)]), `${sender} ${subject}`).not.toMatch(/\d월 \d/);
    }
    for (const birth of births.slice(0, 5)) for (const subject of ['Booking - S1 - GYGFAKE1', 'Reminder']) expect(JSON.stringify(sort(GYG, subject, birth))).not.toMatch(/\d월 \d/);
  });
});

// 2026-12-28 PC 2차 검사: 취소되지 않은 예약을 "예약 취소"라고 하면 살아 있는 예약에서 기사님을 뺀다.
// 3차 검사: 항공권 취소, "취소 확인 필요"도 같은 말로 떴다. 그래서 어떤 제목에도 취소됐다고 단정하지 않고 기사님 이야기를 하지 않는다.
describe('취소됐다고 단정하지 않는다', () => {
  const SHOPS = [GYG, 'x <no-reply@klook.com>', 'x <noreply@kkday.com>', 'x <bookings@viator.com>', 'x <noreply@trip.com>', 'x <noreply@booking.com>'];
  it.each([
    'New message from traveler: My flight was cancelled', '고객 문의: 예약 취소되나요?', 'Traveler: booking was cancelled by mistake', 'You have a new message: Booking canceled', 'Customer question about booking cancellation',
    '새 메시지: 예약이 취소됐나요', '손님: 예약 취소', 'Message about order 123: cancelled flight', 'Kim asked: is the reservation cancelled', '문의가 왔어요: 예약 변경', 'New inquiry: booking changed',
  ])('손님이 쓴 글: %s', (subject) => {
    for (const shop of SHOPS) for (const labels of [INBOX, PROMO]) expect(shown(shop, subject, '', labels), shop).toMatchObject({ title: expect.stringMatching(/ · 답할 글이 왔어요$/), body: expect.not.stringContaining('기사님') });
  });
  const CANCELS = [
    '항공권 예약 취소 안내', 'Cancellation confirmation required', 'Flight booking cancelled', '호텔 예약 취소 완료', 'Your hotel reservation has been cancelled', '열차 승차권 취소 안내', 'Cancel anytime: your booking options', '무료 취소 기한 안내',
    'Booking cancellation request', 'Booking cancellation requested by customer', 'Request to cancel booking GYGFAKE1', 'Can this booking be cancelled?', 'Your booking was not cancelled', 'Your booking will be cancelled if you do not confirm',
    'Booking GYGFAKE1 cannot be cancelled', "Booking wasn't cancelled", 'How to cancel a booking', 'Please cancel booking GYGFAKE1', '예약 취소 요청', '예약 취소 부탁드립니다', '예약이 취소되지 않았습니다', '예약 취소 가능 여부', '예약 취소 예정 안내',
    'Booking cancellation failed', 'Avoid booking cancellations', 'Booking cancellation pending', 'Booking cancellation policy update', 'My flight was cancelled', '予約キャンセルのお知らせ', '订单取消通知',
    'A booking has been canceled - S1 - GYGFAKE1', 'GYGFAKE1 was cancelled', 'Booking canceled - GYGFAKE1', 'Booking cancelled', 'Your booking has been cancelled', 'Reservation cancelled: 12345', 'Canceled Booking: Tue (#FAKE-1)',
    'Booking cancellation confirmation', 'Cancellation of booking GYGFAKE1', '[Klook] Booking cancelled', '예약이 취소되었습니다', '[KKday] 예약 취소 안내', '예약 취소 완료', '예약 취소',
  ];
  it.each(CANCELS)('%s', (subject) => {
    for (const shop of SHOPS) for (const labels of [INBOX, PROMO]) {
      const view = shown(shop, subject, '', labels);
      expect(view, shop).toMatchObject({ title: expect.stringMatching(/ · 취소 관련 메일이 왔어요$/), body: '우리 예약이 정말 취소됐는지 판매 사이트에서 먼저 확인해 주세요.' });
    }
  });
  it('어디서 온 무슨 메일이든 취소·변경이면 기사님을 빼라거나 정하라고 하지 않는다', () => {
    const CHANGES = ['Amended Booking: Tue (#FAKE-1)', 'Booking detail change: - S1 - GYGFAKE1', 'Your booking has been changed', '예약이 변경되었습니다', 'Reservation change request', '일정 변경 요청', '예약 변경 요청', '항공권 예약 변경 안내'];
    for (const subject of CHANGES) for (const shop of SHOPS) expect(shown(shop, subject), subject).toMatchObject({ title: expect.stringMatching(/ · 변경 관련 메일이 왔어요$/) });
    for (const subject of [...CANCELS, ...CHANGES]) for (const sender of [...SHOPS, GUEST, 'x <abc@reply.getyourguide.com>', 'x <noreply@fakeforms.example>', 'x <service@intl.paypal.com>', 'x <info@city.go.kr>']) {
      expect(JSON.stringify(shown(sender, subject, 'booking cancelled')), `${sender} ${subject}`).not.toMatch(/기사님(?:과|을)|빼 주세요|예약 취소"/);
    }
  });
  it('새 예약이라고 말하는 것은 겟유어가이드 새 예약 메일의 제목 전체가 맞을 때뿐이다', () => {
    expect(shown(GYG, 'Booking - S1 - GYGFAKE1')?.title).toBe('겟유어가이드 · 새 예약');
    for (const subject of ['New booking: GYGFAKE1', 'New booking request', '새 예약이 접수되었습니다', '항공권 예약 확정 안내']) for (const shop of SHOPS) {
      expect(shown(shop, subject), subject).toMatchObject({ title: expect.stringMatching(/ · 예약 관련 메일이 왔어요$/), body: '새 예약인지 판매 사이트에서 먼저 확인해 주세요.' });
    }
    expect(shown('x <noreply@trip.com>', 'Booking - S1 - GYGFAKE1')?.title).not.toContain('새 예약');
  });
});

describe('헷갈리면 조용히 두지 않는다 (3차 검사)', () => {
  it('관공서와 판매 사이트의 공용 주소에서 온 문의', () => {
    for (const words of ['단체 할인 문의', '행사 할인 문의드립니다', '직원 워크숍 버스 할인', '쿠폰 관련 문의', '설문 참여자 이동 차량', '세일 기간 단체 투어 되나요']) for (const labels of [INBOX, PROMO]) for (const sender of ['x <info@city.go.kr>', 'x <help@visit.go.kr>', 'x <info@klook.com>']) {
      expect(sort(sender, words, '', labels).ring, `${sender} ${words}`).toBe('now');
    }
    expect(sort('x <info@city.go.kr>', '단체 할인 문의', '', PROMO, { listHeader: true }).ring).toBe('now');
    // 조사도 보내는 주소: 문의면 울리고, 조사면 안 울린다.
    for (const labels of [INBOX, PROMO]) expect(sort('x <opendata@city.go.kr>', '단체 할인 문의', '', labels).ring).toBe('now');
    expect(sort('x <opendata@city.go.kr>', '공공데이터 활용 조사에 참여해 주세요', '설문 부탁드립니다', PROMO).ring).toBe('list');
  });
  it('판매 사이트 기계 주소로 온 손님 글은 광고함에 들어가도 울린다', () => {
    for (const words of ['My flight was cancelled', 'We are at gate 5', 'I left my bag in the van', '늦을 것 같아요', 'Where do we meet', '航班延误了', 'Running late']) for (const shop of [GYG, 'x <noreply@klook.com>', 'x <no-reply@kkday.com>']) for (const listHeader of [true, false]) {
      expect(sort(shop, words, '', PROMO, { listHeader }).ring, words).toBe('now');
      expect(sort(shop, 'x', words, PROMO, { listHeader }).ring, words).toBe('now');
    }
    expect(sort('x <news@sup.getyourguide.com>', 'Winter tips for hosts', '', PROMO).ring).toBe('list');
  });
  it('Survey 제목의 문의 양식', () => {
    for (const subject of ['Survey', 'survey results', '설문', 'Form']) for (const words of ['My flight was cancelled', 'we landed', '2시간 늦어요', 'Cancel please', '取消', 'We will be there at 9', '짐을 두고 내렸어요', 'x']) for (const listHeader of [true, false]) for (const labels of [INBOX, PROMO]) {
      expect(sort('x <noreply@fakeforms.example>', subject, words, labels, { listHeader }).ring, `${subject} ${words}`).toBe('now');
    }
  });
  it('지원사업 낱말이 든 행사 문의', () => {
    for (const words of ['정부지원사업 행사 셔틀', '정부지원사업 참가자 숙소 이동', '지원사업 견학 45인승', '정책자금 설명회 손님 모시기', '지원금 받은 단체 투어']) expect(sort('x <kim@fake-agency.example>', words).ring, words).toBe('now');
    for (const words of ['정책자금 상담 안내', '2027년 소상공인 지원사업 신청 공고', '제휴 제안 드립니다']) expect(sort('x <kim@fake.example>', words).ring, words).toBe('later');
  });
  it('PayPal 이 돈을 달라는 것은 들어왔다고 하지 않는다', () => {
    const asks = [['Money request from Fake Shop', 'Fake Shop sent you a money request for $50.00 USD'], ['Fake Guest requested $50.00 USD', ''], ['Invoice from Fake Shop', 'Fake Shop sent you an invoice for $20.00 USD'], ['Reminder: payment request', 'has sent you a payment request'],
      ['돈을 요청했습니다', 'Fake Shop 님이 $50.00 USD 송금을 요청했습니다'], ['Your payment is on hold', 'You received a payment of $10 USD. It is on hold'], ['Payment reversed', 'You received a payment that was reversed'], ['Refund', 'has sent you a refund of $5']];
    for (const [subject, text] of asks) for (const labels of [INBOX, PROMO]) {
      const one = sort('PayPal <service@intl.paypal.com>', subject, text, labels);
      expect(one.ring, subject).toBe('now');
      expect(JSON.stringify(one), subject).not.toContain('들어왔다');
    }
    expect(shown('PayPal <service@intl.paypal.com>', 'Money request from Fake Shop')).toMatchObject({ title: 'PayPal · 돈 이야기가 왔어요', body: '들어온 돈인지, 보내 달라는 돈인지 PayPal을 직접 열어 확인해 주세요.' });
  });
});

describe('기계나 공용 주소를 거쳐 온 손님 글', () => {
  const FORM = 'Form <noreply@fakeforms.example>';
  const LATE = ['비행기 지연으로 2시간 늦습니다', 'Flight delay: 2 hours', 'We just landed', '航班延误了', '飛行機が遅れています', 'キャンセルをお願いします', '取消预订', 'Please cancel my booking', '늦을 것 같아요', '공항에 짐을 두고 내렸어요', 'We will be there at 9', '연착됐어요'];
  it('문의 양식이 옮겨 준 지연·취소 연락은 뉴스레터 틀로 와도 울린다', () => {
    for (const words of LATE) for (const subject of ['New survey response', 'New form entry', 'Contact form submission', '새 문의가 접수되었습니다', 'New message']) for (const labels of [INBOX, PROMO]) for (const listHeader of [true, false]) {
      expect(sort(FORM, subject, words, labels, { listHeader }).ring, `${subject} ${words}`).toBe('now');
    }
    for (const words of LATE.filter((one) => !/landed|there at|늦을|두고/.test(one))) expect(sort(FORM, 'Survey', words, PROMO, { listHeader: true }).ring, words).toBe('now');
  });
  it('공용 주소에서 사람이 물은 글은 Gmail 이 광고로 나눠도 울린다', () => {
    for (const labels of [INBOX, PROMO]) {
      expect(sort('x <info@city.go.kr>', '행사 차량 견적 변경 안내', '오늘 버스 두 대 추가 가능할까요?', labels).ring).toBe('now');
      expect(sort('x <help@kocca.go.kr>', '45인승 2대 배차 요청', '', labels).ring).toBe('now');
      expect(sort('x <info@klook.com>', '공항 픽업 문의', '', labels).ring).toBe('now');
      expect(sort('x <support@tiktok.com>', 'Van and driver for our crew', '', labels).ring).toBe('now');
    }
    expect(sort('x <agents@b2.viator.com>', 'Tours your clients will love', 'Book tours', PROMO).ring).toBe('list');
    expect(sort('x <info@tiktok.com>', 'Introducing new ad tools', '', PROMO, { listHeader: true }).ring).toBe('list');
  });
  it('PayPal 입금은 Gmail 이 광고로 나눠도 울리고, 광고는 울리지 않는다', () => {
    for (const labels of [INBOX, PROMO]) for (const [subject, text] of [['Payment received', 'You received a payment of $254.00 USD'], ["You've got money", 'Fake Guest sent you $10.00 USD. You received a payment'], ['Fake Payout', 'view details of the money you received'], ['Fake Guest paid your invoice', ''], ['x', '님이 $42.00 USD의 금액을 보냈습니다']]) {
      expect(sort('PayPal <service@intl.paypal.com>', subject, text, labels), subject).toMatchObject({ ring: 'now', title: 'PayPal · 돈이 들어왔다고 해요' });
    }
    expect(sort('PayPal <noreply@news.paypal.com>', 'Send and receive money for free', 'Get paid in minutes', PROMO).ring).toBe('list');
  });
  it('영업 낱말이 있어도 배차 이야기면 울린다', () => {
    for (const words of ['정부지원사업 행사 45인승 2대 배차 요청', '정부지원사업 행사 버스 2대 요청', '정책자금 설명회 손님 이동 차량', '제휴 제안 말고 45인승 1대만요', '정부지원사업 참가자 내일 7시 출발', '입점 안내 행사 셔틀 운행']) {
      expect(sort('x <sales@fake-agency.example>', words, '내일 오전 7시 서울역 출발입니다.').ring, words).toBe('now');
      expect(sort('x <sales@fake-agency.example>', words).ring, words).toBe('now');
    }
    expect(sort('x <sales@fake.example>', '정책자금 안내', '마감이 다가옵니다').ring).toBe('later');
  });
  it('구글 권한 알림은 앱 이름을 말하지 않는다', () => {
    const view = shown('x <no-reply@accounts.google.com>', '보안 알림', 'Google 계정에 대한 가짜상사 홍길동의 액세스를 허용했습니다.');
    expect(view?.title).toBe('구글 계정 · 다른 앱과 이어졌어요');
    expect(JSON.stringify(view)).not.toMatch(/가짜상사|홍길동/);
  });
});

describe('헷갈리면 울린다 (4차 검사)', () => {
  const PERSONS = ['x <kim@fake-agency.example>', 'x <jane@gmail.com>', 'x <info@fake-agency.example>'];
  const MIXED: [string, string][] = [
    ['픽업 시간 변경', '쿠폰으로 예약했어요'], ['쿠폰 예약 픽업 시간 변경', ''], ['할인 쿠폰 쓴 예약 시간 변경', ''], ['Coupon booking: change pickup time', ''], ['영수증 재발급', '지원금 신청용'], ['지원금 신청용 영수증 재발급', ''],
    ['지원사업 증빙 서류', '지원사업 상담 때 냅니다'], ['제휴사를 찾습니다', '셔틀 문의'], ['Looking for partner agencies', 'shuttle hire for our event'], ['Partnership', 'shuttle for event'], ['세일 상품 픽업 장소 변경', ''], ['Newsletter', 'My pickup time changed'],
  ];
  it('사람이 보낸 글은 쿠폰·지원금·제휴 말이 섞여도 울리고, 단체 발송 표시가 하나 붙어도 울린다', () => {
    for (const sender of PERSONS) for (const [subject, text] of MIXED) for (const [labels, listHeader] of [[INBOX, false], [PROMO, false], [INBOX, true], [PROMO, true]] as [string[], boolean][]) {
      expect(sort(sender, subject, text, labels, { listHeader }).ring, `${subject} / ${text} ${labels} ${listHeader}`).toBe('now');
    }
  });
  it('구글 양식의 새 답', () => {
    for (const subject of ['New survey response', 'Survey: 1 new response', 'New response to Fake form', '문의 양식에 새 응답이 있습니다', 'New form submission', '설문지 응답 도착', 'New answers in your form']) {
      for (const sender of ['Google Forms <forms-receipts-noreply@google.com>', 'x <forms-noreply@google.com>', 'x <notify@fakeforms.example>']) for (const labels of [INBOX, PROMO]) for (const listHeader of [true, false]) {
        expect(sort(sender, subject, '', labels, { listHeader }).ring, `${sender} ${subject}`).toBe('now');
      }
    }
    expect(sort(TIKTOK, 'Survey: how satisfied are you').ring).toBe('list');
  });
  it('관공서가 단체 발송 꼴로 보낸 문의와, 제목이 엉뚱한 판매 사이트의 손님 글', () => {
    for (const listHeader of [true, false]) for (const labels of [INBOX, PROMO]) {
      expect(sort('x <info@city.go.kr>', '단체 할인', '30명이 이용할 때 요금 알려 주세요', labels, { listHeader }).ring).toBe('now');
      for (const text of ['My flight got cancelled', 'I can not find the driver', "We're waiting at gate 3", '비행기가 취소됐어요']) expect(sort('x <noreply@klook.com>', 'Customer feedback', text, labels, { listHeader }).ring, text).toBe('now');
    }
  });
  it('영업 글의 틀 그대로인 제목만 아침 모음으로 가고, 손님 같은 말이 있으면 울린다', () => {
    for (const subject of ['제휴 제안 드립니다', '[사업공고] 2027년 1분기 지원사업 활용 안내 공고', '입점 제안 드립니다']) {
      expect(sort('x <kim@fake.example>', subject).ring, subject).toBe('later');
      expect(sort('x <kim@fake.example>', subject, '45인승 버스 되나요').ring, subject).toBe('now');
    }
  });
});

describe('들어온 돈과 서비스 소식', () => {
  it.each([
    ['PayPal <service@intl.paypal.com>', 'Fake Guest paid your invoice', ''], ['PayPal <service@intl.paypal.com>', 'Fake Payout', 'view details of the money you received'],
    ['PayPal <service@intl.paypal.com>', 'Invoice paid', 'Your invoice (0001) has been paid'], ['PayPal <service@intl.paypal.com>', 'x', '님이 $42.00 USD의 금액을 보냈습니다. 받은 금액'],
  ])('%s %s 는 바로 울린다', (sender, subject, text) => expect(sort(sender, subject, text)).toMatchObject({ ring: 'now', title: 'PayPal · 돈이 들어왔다고 해요' }));
  it.each([
    ['later', 'PayPal <service@intl.paypal.com>', "We're transferring money to your bank", 'transferring money from PayPal to your bank', INBOX], ['list', 'PayPal <noreply@news.paypal.com>', 'Get paid fast with links', '', PROMO],
    ['now', 'x <service@intl.paypal.com>', '계정에 전화번호를 추가했습니다.', '', INBOX], ['now', 'x <mail@taxsave.go.kr>', '[답변완료] 문의가 처리되었습니다', '', INBOX], ['now', 'x <skopenapi@skopenapi.com>', '[SK open API] API 사용량  100% 알림', '', INBOX],
    ['now', 'x <do-not-reply@notification.getyourguide.com>', 'Deadline extended to fix your quality issues', '', INBOX], ['now', 'x <news@sup.getyourguide.com>', 'Action needed: reset your 2-factor authentication', '', INBOX],
  ])('%s %s %s', (ring, sender, subject, text, labels) => expect(sort(sender, subject, text, labels).ring).toBe(ring));
});

describe('2026-12-29 검사에서 나온, 조용해지던 손님 연락', () => {
  const LISTED = { listHeader: true };
  it.each([
    [GUEST, 'Airport transfer coupon', 'Please change the pick up time to 9 AM.', PROMO, LISTED],
    [GUEST, 'Coupon', 'Please cancel this reservation.', PROMO, LISTED],
    [GUEST, '지원금 신청용 카드 매출전표', '카드 매출전표를 메일로 보내 주시기 바랍니다.', PROMO, {}],
    [GUEST, 'Looking for partner agencies', 'We would like to rent a minibus in Seoul for two days.', PROMO, {}],
    ['가짜 주무관 <email@sample.go.kr>', '단체 할인', '단체 할인 되나요?', INBOX, {}],
    ['x <noreply@portal.example>', '도착 일정', '항공편이 취소됐습니다.', PROMO, LISTED],
    ['Google Forms <forms-receipts-noreply@google.com>', '新しい回答がありました', '飛行機が遅れています。', PROMO, {}],
  ])('%s %s', (sender, subject, text, labels, reply) => expect(sort(sender, subject, text, labels, reply).ring).toBe('now'));
  it('광고와 소식은 그대로 조용하다', () => {
    expect(sort('x <email@news.sample.go.kr>', '여름 축제 할인 소식', '방문해 보세요', PROMO, LISTED).ring).toBe('list');
    expect(sort('Fake Shop <hello@shop.example>', 'Coupon: 50% off', 'Get your receipts scanned today', PROMO, LISTED).ring).toBe('list');
    expect(sort('Fake Air <no-reply@air.example>', '특가 할인', '항공편 취소 수수료 안내', PROMO, LISTED).ring).toBe('list');
  });
});

describe('하루 한 번 모은 알림', () => {
  const later = (line: string) => ({ version: 1, ring: 'later', group: 'service', line });
  const ad = { version: 1, ring: 'list', group: 'ad', line: '광고' };
  it('볼 것이 없으면 없다', () => { expect(mailDigestView([])).toBeNull(); expect(mailDigestView([ad, ad, undefined])).toBeNull(); });
  it('같은 것은 묶고, 넘치면 몇 통인지 말하고, 문을 지난다', () => {
    const view = mailDigestView([later('가 · 청구'), later('가 · 청구'), ...['나', '다', '라', '마', '바', '사'].map(later), ad, { version: 1, ring: 'list', group: 'own', line: '우리가 보낸 메일' }, { version: 1, ring: 'now', group: 'guest' }]);
    expect(view).toEqual({ title: '급하지 않은 메일 8통', body: '가 · 청구 2통\n나\n다\n라\n마\n그 밖에 2통\n광고·소식 1통은 목록에만 있어요.', path: '/admin/ai-center?inbox=mail' });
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
