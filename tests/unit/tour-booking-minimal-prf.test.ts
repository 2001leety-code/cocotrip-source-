/**
 * PR-F: 투어 예약 필수입력 축소 — isTourStep2Complete 순수 헬퍼 테스트.
 *
 * 검증 항목:
 *   2026-12-29: 화면에 * 표가 붙은 이름·전화·이메일·타는 곳은 두 모드 모두 필수(비워도 결제까지 가던 것). 모이는 곳이 정해진 투어는 타는 곳 선택.
 *   minimal=true  (VITE_FEATURE_TOUR_BOOKING_MINIMAL=true):
 *     1. * 표 칸만 있으면 통과.
 *     2. phone 없으면 차단 (다른 필드 모두 채워져 있어도).
 *     3. phone 공백만이면 차단.
 *     4. 메신저·메모는 비어 있어도 통과 (선택 필드).
 *   minimal=false (기본/OFF) [2026-06-06: 전화 형식검증 + 메신저 WhatsApp/LINE one-of]:
 *     5. 전화(형식)+픽업+메신저(둘 중 하나)+메모 채우면 통과.
 *     6. 메신저·메모가 비어있으면 차단.
 *     7. 메신저는 둘 중 하나만 있어도 통과 / 둘 다 없으면 차단.
 *     8. 공백만인 필드는 미입력 취급.
 *   기능 플래그 독립성:
 *     9. FEATURE_TOUR_BOOKING_MINIMAL export 값은 boolean 타입.
 *   트립닷컴식 예약정보 (2026-06-30, SMS 본인인증 제거 운영자):
 *     11. 약관 미동의이면 차단 (두 모드 공통).
 *     12. 약관 동의 + 전화형식 OK 면 통과 (SMS 인증 없이).
 */
import { describe, it, expect } from 'vitest';
import { isTourStep2Complete, tourStep2Missing, FEATURE_TOUR_BOOKING_MINIMAL } from '../../src/components/tours/tourBookingValidation';

// --- 테스트용 보조 헬퍼 ---
// 2026-06-30 (SMS 본인인증 제거 운영자): 트립닷컴식 예약정보 게이트 = 약관 동의 + 전화형식검증.
//   SMS 인증(phoneSmsVerified) 게이트 제거. 기본 fixture 는 termsAgreed=true.
const booker = { lastName: 'HONG', firstName: 'GILDONG', email: 'guest@example.com' };

const allFilled = {
  ...booker,
  phone: '+82 10 1234 5678',
  pickupAddress: '명동 롯데호텔',
  messenger: 'WhatsApp: +82 10 1234 5678',
  memoText: '알레르기 없음',
  termsAgreed: true,
};

/** 화면에 * 표가 붙은 칸만 채운 것 */
const onlyStarred = {
  ...booker,
  phone: '+82 10 1234 5678',
  pickupAddress: '명동 롯데호텔',
  messenger: '',
  memoText: '',
  termsAgreed: true,
};

const noPhone = {
  ...booker,
  phone: '',
  pickupAddress: '명동 롯데호텔',
  messenger: 'WhatsApp: +82 10 1234 5678',
  memoText: '알레르기 없음',
  termsAgreed: true,
};

const whitespacePhone = {
  ...booker,
  phone: '   ',
  pickupAddress: '명동 롯데호텔',
  messenger: 'WhatsApp: +82 10 1234 5678',
  memoText: '알레르기 없음',
  termsAgreed: true,
};

// --- minimal=true (플래그 ON) ---
describe('isTourStep2Complete — minimal=true (플래그 ON)', () => {
  it('1. * 표 칸만 있으면 통과', () => {
    expect(isTourStep2Complete(onlyStarred, true)).toBe(true);
  });

  it('2. phone 없으면 차단 (다른 필드 모두 채워도)', () => {
    expect(isTourStep2Complete(noPhone, true)).toBe(false);
  });

  it('3. phone 공백만이면 차단', () => {
    expect(isTourStep2Complete(whitespacePhone, true)).toBe(false);
  });

  it('4. * 표 칸이 하나라도 비면 차단 (2026-12-29)', () => {
    for (const field of ['lastName', 'firstName', 'email', 'pickupAddress'] as const) {
      expect(isTourStep2Complete({ ...onlyStarred, [field]: ' ' }, true), field).toBe(false);
    }
  });

  it('4b. 5개 전부 채워도 통과 (역방향 확인)', () => {
    expect(isTourStep2Complete(allFilled, true)).toBe(true);
  });

  it('4c. 오타 전화(글자/너무 짧음)면 차단 (형식 검증 — 2026-06-06)', () => {
    expect(isTourStep2Complete({ ...onlyStarred, phone: 'abc123' }, true)).toBe(false);
    expect(isTourStep2Complete({ ...onlyStarred, phone: '123' }, true)).toBe(false);
  });
});

// --- minimal=false (기본/OFF) ---
describe('isTourStep2Complete — minimal=false (기본/OFF)', () => {
  it('5. 5개 전부 채우면 통과', () => {
    expect(isTourStep2Complete(allFilled, false)).toBe(true);
  });

  it('6. * 표 칸만 있고 메신저·메모가 비면 차단', () => {
    expect(isTourStep2Complete(onlyStarred, false)).toBe(false);
  });

  it('7a. pickupAddress 누락 시 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, pickupAddress: '' }, false)).toBe(false);
  });

  // CRITICAL-1 fix (2026-06-29): WhatsApp/LINE 2필드 → 단일 messenger ("WhatsApp: id" 등,
  //   KakaoTalk/WeChat 포함). 7b/7c (둘 중 하나) 케이스는 단일 모델로 통합.
  it('7b. messenger 있으면 통과', () => {
    expect(isTourStep2Complete({ ...allFilled, messenger: 'LINE: cocotrip_user' }, false)).toBe(true);
  });

  it('7c. messenger(KakaoTalk/WeChat 등 임의 타입)도 통과', () => {
    expect(isTourStep2Complete({ ...allFilled, messenger: 'KakaoTalk: cocotrip' }, false)).toBe(true);
  });

  it('7c-2. messenger 누락이면 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, messenger: '' }, false)).toBe(false);
  });

  it('7d. memoText 누락 시 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, memoText: '' }, false)).toBe(false);
  });

  it('8a. phone 공백만이면 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, phone: '   ' }, false)).toBe(false);
  });

  it('8b. pickupAddress 공백만이면 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, pickupAddress: '  ' }, false)).toBe(false);
  });

  it('8c. memoText 공백만이면 차단', () => {
    expect(isTourStep2Complete({ ...allFilled, memoText: '\t\n' }, false)).toBe(false);
  });
});

// --- 무엇이 빠졌는지 이름을 돌려준다 (2026-12-27: 회색 단추만 있어 손님이 틀린 칸을 못 찾았다) ---
describe('tourStep2Missing', () => {
  it('다 채우면 빈 목록 — 단추가 열리는 조건과 같다', () => {
    expect(tourStep2Missing(allFilled, false)).toEqual([]);
    expect(tourStep2Missing(onlyStarred, true)).toEqual([]);
  });

  it('빈 전화와 잘못 적은 전화를 나눠 알려 준다', () => {
    expect(tourStep2Missing(noPhone, true)).toEqual(['phone']);
    expect(tourStep2Missing({ ...onlyStarred, phone: '+82' }, true)).toEqual(['phone']); // 국가번호만 고른 상태
    expect(tourStep2Missing({ ...onlyStarred, phone: '+82 1234' }, true)).toEqual(['phoneWrong']);
    // 번호를 두 번 붙여 적은 것(시험 결제 때 실제로 있던 일)
    expect(tourStep2Missing({ ...onlyStarred, phone: '+8210123456781012345678' }, true)).toEqual(['phoneWrong']);
  });

  it('약관만 남으면 약관만', () => {
    expect(tourStep2Missing({ ...onlyStarred, termsAgreed: false }, true)).toEqual(['terms']);
  });

  it('칸이 여럿 비면 화면 순서대로 모두', () => {
    const blank = { lastName: '', firstName: '', phone: '', email: '', pickupAddress: ' ', messenger: '', memoText: '', termsAgreed: false };
    expect(tourStep2Missing(blank, false)).toEqual(['name', 'phone', 'email', 'messenger', 'address', 'notes', 'terms']);
    expect(tourStep2Missing(blank, true)).toEqual(['name', 'phone', 'email', 'address', 'terms']);
  });

  it('메일 꼴이 아니면 고치라고 따로 알린다 (확인 메일이 못 가는 주소)', () => {
    for (const email of ['guest', 'guest@gmail', 'john..doe@gmail.com']) {
      expect(tourStep2Missing({ ...onlyStarred, email }, true), email).toEqual(['emailWrong']);
    }
  });

  it('모이는 곳이 정해진 투어는 타는 곳을 안 적어도 된다', () => {
    expect(tourStep2Missing({ ...onlyStarred, pickupAddress: '', addressOptional: true }, true)).toEqual([]);
  });
});

// --- 기능 플래그 독립성 ---
describe('FEATURE_TOUR_BOOKING_MINIMAL export 타입', () => {
  it('9. boolean 타입으로 export 됨 (firebase-free 순수 모듈)', () => {
    expect(typeof FEATURE_TOUR_BOOKING_MINIMAL).toBe('boolean');
  });
});

// --- 트립닷컴식 예약정보: 약관 동의 게이트 (2026-06-30, SMS 본인인증 제거 운영자) ---
describe('isTourStep2Complete — 약관 동의 (두 모드 공통, SMS 인증 제거)', () => {
  it('11a. 약관 미동의이면 차단 (minimal=true)', () => {
    expect(isTourStep2Complete({ ...onlyStarred, termsAgreed: false }, true)).toBe(false);
  });
  it('11b. 약관 미동의이면 차단 (minimal=false)', () => {
    expect(isTourStep2Complete({ ...allFilled, termsAgreed: false }, false)).toBe(false);
  });
  it('12. 약관 동의 + 전화형식 OK 면 통과 (SMS 인증 없이 — minimal=true)', () => {
    expect(isTourStep2Complete({ ...onlyStarred, termsAgreed: true }, true)).toBe(true);
  });
});
