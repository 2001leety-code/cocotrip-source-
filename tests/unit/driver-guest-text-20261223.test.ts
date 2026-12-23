/**
 * 손님이 적은 칸에 섞인 결제금액이 기사님께 나가지 않는다 (2026-12-23 Astra 네 번째 검토).
 *   전화번호 뒤에 붙은 금액("+1 … / 92.00")이 번호로 읽혔고, 토씨가 붙은 금액("12만원에")이 돈으로 안 읽혔다. 합성 값만 쓴다.
 */
import { describe, expect, it } from 'vitest';
import { noMoney, phoneText } from '../../api/_shared/driver-guest-text.js';
import { offerDetails, offerSummary } from '../../api/_shared/driver-offer.js';

const PAID = { amountKRW: 123_000, totalUSD: '92.00' };

describe('돈으로 읽힐 글은 칸째 비운다', () => {
  it.each(['12만원에 결제', '호텔 12만원으로', '호텔 92.00', 'Hotel / 92', '호텔 123,000', '호텔 123 000', '호텔 123.000', '호텔 １２３０００', '92 USD에', '92달러로', '5000원에', '5000 원을',
    '5000 원으로', '1만5천', '￦5000', 'Hotel paid 92', 'paid92', '92엔', '십이만원', '예약금 50', 'total: 92', 'US$92', '5 만원'])('%s', (typed) => {
    expect(noMoney(PAID, typed)).toBe('');
  });
  it.each(['서울 용산구 원효로 123', '서울 종로구 창경궁로 120 원남동', '서울 3 원효로', '대공원 123', '서울 중구 퇴계로 123-45, 7층 1203호', '서울 강남구 테헤란로 152 (06236)', '100 Namdaemunno 5-ga', '123 Won-ro',
    'L7 Hongdae', '홍대입구역 9번 출구', '서울 중구 만리재로 5', '인천 요금소 3', 'Fake Hotel 92'])('주소는 그대로: %s', (typed) => {
    expect(noMoney(PAID, typed)).toBe(typed);
  });
});

describe('전화번호는 그 나라 자릿수와 맞을 때만 보인다', () => {
  it.each([
    ['+1 202 555 0100 / 92.00 USD', '+1 202 555 0100'], ['+1-202-555-0100, 92 USD', '+1-202-555-0100'], ['+65 9123 4567 (WhatsApp)', '+65 9123 4567'],
    ['010-1234-5678 / 12만원에', '010-1234-5678'], ['+82 10-1234-5678 92', '+82 10-1234-5678'], ['+44 (0)20 7946 0958', '+44 (0)20 7946 0958'], ['+33 6.12.34.56.78', '+33 6.12.34.56.78'],
    ['+1 202 555 0100 92', ''], ['+1 202 555 0100 92.00 USD', ''], ['+65 9123 4567 92', ''], ['+49 151 1234567 92', ''], ['+673 712 3456 92', ''], ['92.00 USD', ''], ['12만원에', ''], ['654321', ''],
  ])('%s → "%s"', (typed, shown) => {
    expect(phoneText(PAID, typed)).toBe(shown);
  });
});

it('어느 칸에 어떤 꼴로 적어도 기사님 화면에 금액이 없고, 가린 것은 운영자에게 묻게 한다', () => {
  for (const money of ['92.00 USD', '/ 92.00', '12만원에', '12만3천원', '123 000', '92달러에', 'paid 92', '１２３,０００']) {
    for (const productType of ['charter_day', 'airport_icn_seoul', 'charter_transfer']) {
      const booking = {
        ...PAID, productType, tourDate: '2099-01-02', bookerName: `HONG ${money}`, customerPhone: `+1 202 555 0100 ${money}`, pickupLocation: `Fake Hotel ${money}`, dropoffLocation: `Fake Resort ${money}`, hotelAddress: `Fake ${money}`,
        memo: `Name: HONG ${money} | Phone: +1 202 555 0100 ${money} | Messenger: LINE: hong ${money} | Pickup address: Fake Hotel ${money} | Drop-off address: Fake ${money}`,
      };
      const details = offerDetails(booking);
      expect([money, productType, JSON.stringify([offerSummary(booking), details]).match(/92|12만|123|１２|3천/g)]).toEqual([money, productType, null]);
      expect(details.notes.at(-1)).toContain('운영자에게 확인');
    }
  }
});
