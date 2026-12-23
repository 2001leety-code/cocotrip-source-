/**
 * 손님이 적은 칸에 섞인 결제금액이 기사님께 나가지 않는다 (2026-12-23 Astra 네 번째 검토).
 *   전화번호 뒤에 붙은 금액("+1 … / 92.00")이 번호로 읽혔고, 토씨가 붙은 금액("12만원에")이 돈으로 안 읽혔다. 합성 값만 쓴다.
 */
import { describe, expect, it } from 'vitest';
import { messengerId, phoneText, placeWords } from '../../api/_shared/driver-guest-text.js';
import { offerDetails, offerSummary } from '../../api/_shared/driver-offer.js';

const PAID = { amountKRW: 123_000, totalUSD: '92.00', depositUSD: '920.00' };

const MONEY = ['92 US dollars', '92 US$', '92 (USD)', 'USD-92', '92 U.S. dollars', '92美元', '12万韩币', '92ドル', '12万ウォン', '92불에', '92불입니다', '92 미국달러', '92 결제', '총액 92', '123k won', 'payment 92', 'charged 92',
  '12만원에 결제', '12만원으로', '/ 92', '123,000', '123 000', '123.000', '１２３０００', '92 USD에', '5000 원을', '1만5천', '￦5000', 'paid92', '92엔', '십이만원', '예약금 50', '92.00', '92', '92 euros', '92 bucks', '페이팔로 92'];

describe('장소 칸에서는 숫자가 하나도 안 나간다', () => {
  it.each([...MONEY, '구십이불에', 'ninety two dollars', '九十二美元', '오천원에', 'Ⅻ', '٩٢'])('돈: %s', (money) => {
    for (const place of ['Fake Hotel Myeongdong', '서울 중구 명동길 74', '을지로', '30 Eulji-ro,']) expect(placeWords(`${place} ${money}`)).not.toMatch(/\p{N}|십이|오천|九十|ninety/u);
  });
  it.each([['Fake Hotel, 30 Eulji-ro', 'Fake Hotel, … Eulji-ro'], ['서울 중구 을지로 92, 가짜호텔 7층 1203호', '서울 중구 을지로 …, 가짜호텔 …층 …호'], ['명동 2가 5', '명동 …가 …'], ['서울 5 만리재로', '서울 … 만리재로'], ['Incheon Airport T1 92 USD', '인천국제공항 1터미널']])('숫자 자리만 가리고 이름은 남긴다: %s', (typed, shown) => {
    expect(placeWords(typed)).toBe(shown);
  });
  it.each(['구만 이천', '구만이천', '십이만 삼천', '구백이십 달러', '백이십', '구이공공', 'nine two', 'noventa y dos dólares', 'quatre-vingt-douze euros'])('말로 적은 금액이 섞이면 칸을 비운다: %s', (money) => {
    expect(placeWords(`가짜호텔 ${money}`)).toBe('');
  });
  it.each(['순천만국가정원', '인천 만석동 가짜호텔', '서울 중구 만리재로 가짜호텔', '경기 이천 도자기마을', '왕십리역', '만리포해수욕장', '삼천포항', '사천 바다케이블카', '육백마지기', '오이도역', '구천동', '해변 백사장 앞', '팔만대장경', 'Nine Tree Hotel', 'Fake Hotel Myeongdong', '삼성호텔', '이원호텔', '서울역 앞', '공원 앞', '이만갈비 옆', 'Four Seasons', 'seoul-central', 'ICN'])('숫자가 없으면 그대로: %s', (typed) => {
    expect(placeWords(typed)).toBe(typed);
  });
});

it('메신저 아이디: 돈으로 읽히는 것은 안 보인다', () => {
  for (const id of ['92USdollars', '123kwon', 'hong92', 'paid451', '92usd', 'won92', 'jane92.00', '92', 'hong451', 'ninety.dollars']) expect(messengerId(PAID, id)).toBe('');
  for (const id of ['hong.id', 'hong_id', '+65 9123 4567']) expect(messengerId(PAID, id)).toBe(id);
});

describe('전화번호는 그 나라 자릿수와 맞을 때만 보인다', () => {
  it.each([
    ['+1 202 555 0100 / 92.00 USD', '+1 202 555 0100'], ['+1-202-555-0100, 92 USD', '+1-202-555-0100'], ['+65 9123 4567 (WhatsApp)', '+65 9123 4567'],
    ['(+65) 9123 4567', '+65 9123 4567'], ['92 0912345678', ''], ['010-1234-5678 / 12만원에', '010-1234-5678'], ['+82 10-1234-5678 92', '+82 10-1234-5678'], ['+44 (0)20 7946 0958', '+44 (0)20 7946 0958'], ['+33 6.12.34.56.78', '+33 6.12.34.56.78'],
    ['+1 202 555 0100 92', ''], ['+1 202 555 0100 92.00 USD', ''], ['+65 9123 4567 92', ''], ['+49 151 1234567 92', ''], ['+4930123456920', ''], ['+49 30 123456 920', ''], ['+49 15123456789', '+49 15123456789'], ['+62 812-3456-7890', '+62 812-3456-7890'], ['+49 1512 3456 45', ''], ['+62 81234567 1200', ''], ['0912 345 678 45', ''],
    ['02-1234-5678', '02-1234-5678'], ['02-123-4567 45', '02-123-4567'], ['+82 2-1234-5678 4500', '+82 2-1234-5678'], ['+82 51-123-4567', '+82 51-123-4567'], ['+673 712 3456 92', ''], ['92.00 USD', ''], ['12만원에', ''], ['654321', ''],
  ])('%s → "%s"', (typed, shown) => {
    expect(phoneText(PAID, typed)).toBe(shown);
  });
});

it('어느 칸에 어떤 꼴로 적어도 기사님 화면에 금액이 없고, 가린 것은 운영자에게 묻게 한다', () => {
  for (const money of ['92 US dollars', '/ 92.00', '12만원에', '12万ウォン', '123 000', '92불에', 'paid 92', '을지로 92', '92 Eulji-ro', '１２３,０００']) {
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
