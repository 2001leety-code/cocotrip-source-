/**
 * 서울 나이트투어 집합 장소 — 손님 화면 사본(src/lib/meetingPoint.ts)이 정본(api/_shared/booking-details.js)과
 * 같은지 잠근다 (2026-12-14, PR #1585). src 는 api/ 를 import 하지 않아 사본을 두기 때문에, 한쪽만 고치면 여기서 깨진다.
 */
import { describe, expect, it } from 'vitest';
import { MEETING_POINT, isMeetingPointBooking } from '../../api/_shared/booking-details.js';
import { MEETING_POINT_UI, isMeetingPointProduct, meetingPointFor } from '../../src/lib/meetingPoint';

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
