/**
 * AI 챗 SYSTEM_PROMPT ↔ 코드 SSOT 팩트체크 잠금 (2026-08-19).
 *
 * 배경: 팩트체크에서 SYSTEM_PROMPT 의 13개 항목이 실제 코드(가격/차량/정책)와
 * 어긋나 있었다 (예: 존재한 적 없는 "Carnival/Mini Bus" 차량, 옛 K-pop 셔틀가
 * ₩26,000/₩52,000, "24시간 마감" 등). 본 테스트는 ①옛 오답 문구가 다시 섞여
 * 들어오지 않는지 ②프롬프트의 숫자가 pricing_spec.json 같은 SSOT 파일과
 * 항상 일치하는지 잠근다 — SSOT 값이 바뀌면 이 테스트부터 빨강이 되어
 * 프롬프트를 따라 고치게 강제한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pricingSpec from '../../src/data/pricing_spec.json';
import { CONCERT_VAN_CUTOFF_HOURS } from '../../api/_shared/booking-cutoff.js';

const chatSrc = readFileSync(join(process.cwd(), 'api', 'chat.js'), 'utf8');

function krw(n: number): string {
  return `₩${n.toLocaleString('en-US')}`;
}

describe('chat SYSTEM_PROMPT — 실존한 적 없는 옛 오답 문구 부재', () => {
  const bannedStrings = [
    'Carnival',
    'Mini Bus',
    '26,000',
    '52,000',
    'Refund within 24h',
    '24/7 service',
    'KT 30-day',
    'up to 8 pax',
    'Minimum 24 hours advance',
    'Child seats free',
    '00:00-06:00',
    'K-pop shuttle', // 2026-12-20: 1인 요금 셔틀은 없어지고 차 1대 값 공연 전용 밴이 됐다
    '35,000/person',
    '65,000/person',
  ];

  for (const banned of bannedStrings) {
    it(`"${banned}" 가 프롬프트에 없다`, () => {
      expect(chatSrc).not.toContain(banned);
    });
  }
});

describe('chat SYSTEM_PROMPT — 가격은 pricing_spec.json SSOT 와 항상 일치', () => {
  it('공연 전용 밴: 차 1대 값·공연 시작(왕복은 픽업) 24시간 전 마감이라 말하고 금액은 적지 않는다(값표는 한 곳)', () => {
    const lines = chatSrc.split('\n').filter((line) => line.includes('Concert Private Van'));
    expect(lines.join('\n')).toMatch(/PER VAN/);
    expect(lines.join('\n')).toMatch(new RegExp(`closes ${CONCERT_VAN_CUTOFF_HOURS} hours before the hotel pickup \\(round trip\\) or the show start`));
    expect(lines.join('\n')).not.toMatch(/₩|\$\d/);
  });

  it('카시트 추가요금이 SSOT extra_charges.child_seat_per_trip 와 일치', () => {
    const childSeat = krw(pricingSpec.extra_charges.child_seat_per_trip);
    expect(chatSrc).toContain(childSeat);
  });

  it('스타리아 캡틴시트 프리미엄이 SSOT vehicles.staria.captain_premium_krw 와 일치', () => {
    // 다른 줄의 overtime 숫자와 매칭되던 정규식 대신 정확한 7인승 추가금 문장을 확인.
    const premium = krw(pricingSpec.vehicles.staria.captain_premium_krw);
    expect(chatSrc.split('\n')).toContainEqual(expect.stringContaining(`- Staria (7-pax) charter/transfer bookings add a fixed ${premium} captain-seat premium`));
  });

  it('기본요금 안내가 별도 캡틴시트 추가금 안내와 모순되지 않는다', () => {
    const baseLine = chatSrc.split('\n').find(line => line.startsWith('- Base:')) || '';
    const premiumLine = chatSrc.split('\n').find(line => line.startsWith('- Staria (7-pax) charter/transfer')) || '';
    expect(baseLine).toContain('before applicable extras');
    expect(baseLine).toContain('premium below applies in addition to this base rate');
    expect(premiumLine).toContain(`fixed ${krw(pricingSpec.vehicles.staria.captain_premium_krw)} captain-seat premium`);
    expect(premiumLine).toContain('already included in the Charter page quote');
    expect(chatSrc).not.toMatch(/no captain premium|captain.{0,30}(?:free|no extra|no additional)/i);
  });
});

describe('chat SYSTEM_PROMPT — 정정된 정책/차량 문구 존재', () => {
  it('AI 플래너 환불불가 고지가 있다', () => {
    expect(chatSrc).toMatch(/non-refundable/);
  });

  it('변경 마감 24시간 문구가 있다 (SSOT api/_refund-policy.js canModify, 2026-10-23 ②b 통일)', () => {
    // 정책 문맥("24 hours before")까지 확인 — 취소 정책 줄("24+ hours before")과 구분해
    // 날짜 변경 줄 자체를 고정한다. 옛 12시간 문구는 되살아나면 안 된다.
    expect(chatSrc).toContain('Free date changes up to 24 hours before');
    expect(chatSrc).not.toContain('12 hours before');
  });

  it('상담 운영시간(평일)이 안내된다', () => {
    expect(chatSrc).toMatch(/weekdays.*10:00.*18:00/i);
  });

  it('Sprinter 차량이 안내된다', () => {
    expect(chatSrc).toContain('Sprinter');
  });

  it('Staria 9 (9인승)이 안내된다', () => {
    expect(chatSrc).toContain('Staria 9');
  });
});
