/**
 * 오두산만 쉬는 날 DMZ 투어의 마장호수 길 (운영자 2026-12-28 "이렇게 루틴으로 가도 될까요? 이런 식으로 물어봐도 되잖아").
 * 길은 예약의 상품과 날짜로 정한다: 확인 메일·바우처·예약 관리의 이름, 전날 안내, 수락 전 기사 글을 잠근다.
 */
import { describe, expect, it } from 'vitest';
import { courseSwap, isClosedDay } from '../../api/_shared/closed-days.js';
import { customerServiceLabel } from '../../api/_shared/customer-labels.js';
import { memoForDriverOffer } from '../../api/_shared/booking-details.js';
import { rideNotes } from '../../api/_shared/driver-ride-notes.js';
import { tripFacts } from '../../api/_shared/guest-trip-mails.js';

const MEMO = 'Tour: DMZ & Paju Day Tour | 2 pax | EN driver | Phone: +82 1000000000 | Pickup: Test Hotel | Add-ons: none | Hanbok: 0 pax | Notes:  | Terms agreed: yes | Marketing: no | Child under 14: no';
const booking = (tourDate: string) => ({ productType: 'charter_dmz', memo: MEMO, tourDate });

describe('오두산만 쉬는 날', () => {
  it('손님이 보는 이름에 길이 붙고, 여는 날과 다른 상품에는 안 붙는다', () => {
    const words = { ko: '오두산 대신 마장호수', en: 'Majang Lake instead of Odusan', ja: '烏頭山の代わりに馬場湖', zh: '改去马场湖，不去乌头山' };
    for (const [lang, word] of Object.entries(words)) {
      expect(customerServiceLabel(booking('2027-01-04'), lang)).toBe(`${customerServiceLabel(booking('2027-01-05'), lang)} · ${word}`);
      expect(tripFacts(booking('2027-01-04'), lang).product).toContain(word);
      expect(tripFacts(booking('2027-01-05'), lang).product).not.toContain(word);
    }
    expect(customerServiceLabel({ product: 'charter_dmz', tourDate: '2027-01-04' }, 'en')).toContain('Majang Lake');
    expect(customerServiceLabel({ productType: 'charter_seoul_city', tourDate: '2027-01-04' }, 'en')).not.toContain('Majang');
    expect(customerServiceLabel({ productType: 'charter_dmz' }, 'en')).not.toContain('Majang'); // 날짜를 모르면 말하지 않는다
  });
  it('공항 콤보는 묻지 않고 그대로 쉰다. 월요일 공휴일 다음 날도', () => {
    for (const day of ['2027-01-04', '2027-03-02', '2027-12-28']) {
      expect(courseSwap('combo_airport_dmz', day), day).toBeNull();
      expect(isClosedDay('combo_airport_dmz', day, { swapAgreed: true }), day).toBe(true);
      expect(courseSwap('charter-dmz', day)?.id, day).toBe('majang');
    }
    expect(isClosedDay('combo_airport_dmz', '2027-01-05')).toBe(false);
  });
  it('예약창이 적은 동의 줄을 손님 요청 글로 읽지 않는다', () => {
    const memo = `${MEMO} | Course on 2027-01-04: ${courseSwap('charter_dmz', '2027-01-04')!.memo}`;
    expect(memoForDriverOffer(memo)).toBe(memoForDriverOffer(MEMO));
    expect(rideNotes({ ...booking('2027-01-04'), memo }, { hotel: '', hidden: [] })).toEqual(rideNotes(booking('2027-01-04'), { hotel: '', hidden: [] }));
    // 꾸민 줄은 요청으로 본다
    expect(memoForDriverOffer(`${MEMO} | Course: call me`)).toContain('손님 요청 글 있음');
  });
});
