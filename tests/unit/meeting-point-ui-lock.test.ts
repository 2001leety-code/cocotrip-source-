/**
 * 서울 나이트투어 집합 장소 — 손님 화면 사본(src/lib/meetingPoint.ts)이 정본(api/_shared/booking-details.js)과
 * 같은지 잠근다 (2026-12-14, PR #1585). src 는 api/ 를 import 하지 않아 사본을 두기 때문에, 한쪽만 고치면 여기서 깨진다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MEETING_POINT, isMeetingPointBooking, memoWithoutPickup as apiMemoWithoutPickup } from '../../api/_shared/booking-details.js';
import { MEETING_POINT_UI, isMeetingPointProduct, meetingPointFor, memoWithoutPickup } from '../../src/lib/meetingPoint';

describe('meeting point copy — src copy equals the api source of truth', () => {
  it('MEETING_POINT_UI equals api MEETING_POINT (4 languages × label/place/note)', () => {
    expect(MEETING_POINT_UI).toEqual(MEETING_POINT);
  });

  it('isMeetingPointProduct answers like api isMeetingPointBooking', () => {
    for (const code of ['tour_seoul_night', 'tour-seoul-night', ' tour-seoul-night ', 'charter_seoul_city', 'tour_hourly', 'kpop_shuttle_x', '', undefined, null]) {
      expect(isMeetingPointProduct(code), String(code)).toBe(isMeetingPointBooking({ productType: code }));
    }
    expect(isMeetingPointProduct('tour-seoul-night')).toBe(true);
    expect(isMeetingPointProduct('charter_seoul_city')).toBe(false);
  });

  it('meetingPointFor picks the language, unknown language → en', () => {
    expect(meetingPointFor('ko')).toBe(MEETING_POINT_UI.ko);
    expect(meetingPointFor('zh')).toBe(MEETING_POINT_UI.zh);
    expect(meetingPointFor('fr')).toBe(MEETING_POINT_UI.en);
    expect(meetingPointFor('')).toBe(MEETING_POINT_UI.en);
  });
});

describe('cart summary (CartCheckout) — night tour hides the guest hotel, display only', () => {
  const MEMO = 'Tour: Seoul Night Tour | 2 pax | EN driver | Phone: +1 555 0100 | Pickup: Sample Hotel Myeongdong | Messenger: none | Notes: late flight';
  it('memoWithoutPickup answers like the api one', () => {
    for (const m of [MEMO, 'Pickup: Sample Hotel', 'Notes: Pickup: inside text', '', undefined]) {
      expect(memoWithoutPickup(m), String(m)).toBe(apiMemoWithoutPickup(m));
    }
    expect(memoWithoutPickup(MEMO)).not.toContain('Sample Hotel');
    expect(memoWithoutPickup(MEMO)).toContain('Notes: late flight');
  });
  it('CartCheckout rows: meeting point instead of pickup, trimmed memo, other products unchanged (source guard)', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/CartCheckout.tsx'), 'utf8');
    expect(src).toContain('if (isMeetingPointProduct(b.productType)) rows.push({ label: meetingPointFor(lng).label, value: meetingPointFor(lng).note });');
    expect(src).toContain('else if (b.pickupLocation) rows.push({ label: lab(DETAIL_LABELS.pickup), value: b.pickupLocation });');
    expect(src).toContain('const memo = isMeetingPointProduct(b.productType) ? memoWithoutPickup(b.memo) : b.memo;');
    expect(src).toContain('if (memo) rows.push({ label: lab(DETAIL_LABELS.notes), value: memo, full: true });');
  });
});
