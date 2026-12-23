/**
 * 손님이 적은 칸에 섞인 결제금액이 기사님께 나가지 않는다 (2026-12-23 Astra 네 번째 검토).
 *   전화번호 뒤에 붙은 금액("+1 … / 92.00")이 번호로 읽혔고, 토씨가 붙은 금액("12만원에")이 돈으로 안 읽혔다. 합성 값만 쓴다.
 */
import { describe, expect, it } from 'vitest';
import { messengerId, noMoney, phoneText } from '../../api/_shared/driver-guest-text.js';
import { offerDetails, offerSummary } from '../../api/_shared/driver-offer.js';

const PAID = { amountKRW: 123_000, totalUSD: '92.00' };

const MONEY = ['92 US dollars', '92 US$', '92 (USD)', 'USD-92', '92 U.S. dollars', '92美元', '12万韩币', '92ドル', '12万ウォン', '92불에', '92불입니다', '92 미국달러', '92 결제', '총액 92', '123k won', 'payment 92', 'charged 92',
  '12만원에 결제', '12만원으로', '/ 92', '123,000', '123 000', '123.000', '１２３０００', '92 USD에', '5000 원을', '1만5천', '￦5000', 'paid92', '92엔', '십이만원', '예약금 50', '92.00', '92', '92 euros', '92 bucks', '페이팔로 92'];

describe('장소 칸은 주소로 읽히는 숫자만 보인다', () => {
  it.each(MONEY)('돈: %s', (money) => {
    for (const place of ['Fake Hotel Myeongdong', '서울 중구 명동길 74', 'Fake Hotel, 30 Eulji-ro', '30 Eulji-ro']) {
      const shown = noMoney(PAID, `${place} ${money}`).replace(/명동길 74|30 Eulji-ro/, '');
      expect(shown).not.toMatch(/\d|십이/);
    }
  });
  it.each(['서울 용산구 원효로 123', '서울 종로구 창경궁로 120 원남동', '서울 중구 퇴계로 123-45, 7층 1203호', '명동 2가 5', '강남대로 100길 5', '을지로3가역 5번 출구', '충북 단양군 단양읍 별곡리 12', '양화로 92', '노원 3단지 451동',
    '100 Namdaemunno 5-ga', '123 Won-ro', '97 Saemunan-ro, Jongno-gu, Seoul 03183', 'Hangang-daero 23-gil 7', 'L7 Hongdae', 'Myeongdong Station Exit 6', '인천공항 제2여객터미널', '1.5km from Hongdae', 'T1'])('주소는 그대로: %s', (typed) => {
    expect(noMoney(PAID, typed)).toBe(typed);
  });
  it('주소인지 알 수 없는 숫자만 가리고 이름은 남긴다', () => {
    expect(noMoney({}, 'Hotel 28 Myeongdong')).toBe('Hotel … Myeongdong');
  });
});

it('메신저 아이디: 돈으로 읽히는 것은 안 보인다', () => {
  for (const id of ['92USdollars', '123kwon', 'hong92', 'paid451', '92usd', 'won92', 'jane92.00', '92']) expect(messengerId(PAID, id)).toBe('');
  for (const id of ['hong.id', 'hong451', '+65 9123 4567']) expect(messengerId(PAID, id)).toBe(id);
});

describe('전화번호는 그 나라 자릿수와 맞을 때만 보인다', () => {
  it.each([
    ['+1 202 555 0100 / 92.00 USD', '+1 202 555 0100'], ['+1-202-555-0100, 92 USD', '+1-202-555-0100'], ['+65 9123 4567 (WhatsApp)', '+65 9123 4567'],
    ['(+65) 9123 4567', '+65 9123 4567'], ['92 0912345678', ''], ['010-1234-5678 / 12만원에', '010-1234-5678'], ['+82 10-1234-5678 92', '+82 10-1234-5678'], ['+44 (0)20 7946 0958', '+44 (0)20 7946 0958'], ['+33 6.12.34.56.78', '+33 6.12.34.56.78'],
    ['+1 202 555 0100 92', ''], ['+1 202 555 0100 92.00 USD', ''], ['+65 9123 4567 92', ''], ['+49 151 1234567 92', ''], ['+673 712 3456 92', ''], ['92.00 USD', ''], ['12만원에', ''], ['654321', ''],
  ])('%s → "%s"', (typed, shown) => {
    expect(phoneText(PAID, typed)).toBe(shown);
  });
});

it('어느 칸에 어떤 꼴로 적어도 기사님 화면에 금액이 없고, 가린 것은 운영자에게 묻게 한다', () => {
  for (const money of ['92 US dollars', '/ 92.00', '12만원에', '12万ウォン', '123 000', '92불에', 'paid 92', '１２３,０００']) {
    for (const productType of ['charter_day', 'airport_icn_seoul', 'charter_transfer']) {
      const booking = {
        ...PAID, productType, tourDate: '2099-01-02', bookerName: `HONG ${money}`, customerPhone: `+1 202 555 0100 ${money}`, pickupLocation: `Fake Hotel ${money}`, dropoffLocation: `Fake Resort ${money}`, hotelAddress: `Fake ${money}`,
        memo: `Name: HONG ${money} | Phone: +1 202 555 0100 ${money} | Messenger: LINE: hong ${money} | Pickup address: Fake Hotel ${money} | Drop-off address: Fake ${money}`,
      };
      const details = offerDetails(booking);
      expect([money, productType, JSON.stringify([offerSummary(booking), details]).match(/92|12만|12万|123|１２/g)]).toEqual([money, productType, null]);
      expect(details.notes.at(-1)).toContain('운영자에게 확인');
    }
  }
});
