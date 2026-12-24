// 서울 나이트투어 = 손님 호텔 픽업이 아니라 정해진 집합 장소에서 만난다(2026-12-14 운영자 문구 승인).
// 손님 화면(예약 관리 페이지·마이페이지 예약 상세·결제 전 장바구니 요약)이 "픽업: <손님 호텔>" 대신 이 글을 보여 준다.
// 정본 = api/_shared/booking-details.js MEETING_POINT·isMeetingPointBooking(메일·PDF 바우처·기사 배차 글).
// src 는 api/ 를 import 하지 않는다(서버 코드가 딸려 온다) — 그래서 사본을 두고, 시험이 정본과 같은지 잠근다
// (tests/unit/meeting-point-ui-lock.test.ts).
type Lang = 'en' | 'ko' | 'ja' | 'zh';
type MeetingPointCopy = { label: string; place: string; note: string };

export const MEETING_POINT_UI: Record<Lang, MeetingPointCopy> = {
  en: {
    label: 'Meeting point',
    place: 'Myeongdong Station Exit 3 Small Park',
    note: 'We meet at 6 PM at the small park beside Myeongdong Station Exit 3. Exit 3 is on the Namsan side, not the Myeongdong Cathedral side.',
  },
  ko: {
    label: '집합 장소',
    place: '명동역 3번 출구 작은 공원',
    note: '오후 6시, 명동역 3번 출구 옆 작은 공원에서 만나 출발합니다. 3번 출구는 명동성당 쪽이 아니라 남산 쪽입니다.',
  },
  ja: {
    label: '集合場所',
    place: '明洞駅3番出口の小さな公園',
    note: '18時に明洞駅3番出口横の小さな公園で合流して出発します。3番出口は明洞聖堂側ではなく、南山側です。',
  },
  zh: {
    label: '集合地点',
    place: '明洞站3号出口的小公园',
    note: '18:00在明洞站3号出口旁的小公园会合后出发。3号出口在南山一侧，不在明洞圣堂一侧。',
  },
};

// 집합 시각 — 정본 MEETING_POINT_TIME(시험이 같은지 잠금). 예약 마감(출발 8시간 전)을 이 시각부터 센다.
export const MEETING_POINT_UI_TIME = '18:00';

// 정본 productCode 와 같은 정규화(앞뒤 공백 제거, '-' → '_'): 'tour-seoul-night' 도 같은 상품.
export const isMeetingPointProduct = (code: unknown): boolean =>
  String(code || '').trim().replace(/-/g, '_') === 'tour_seoul_night';

export const meetingPointFor = (lang: string): MeetingPointCopy =>
  MEETING_POINT_UI[lang as Lang] || MEETING_POINT_UI.en;

// 예약 창 메모(' | ' 로 이은 조각) 중 'Pickup: <손님 호텔>' 조각만 화면에서 뺀다 — 정본 = api memoWithoutPickup(시험이 같은지 잠금).
// 표시용 — 저장·결제로 보내는 memo 는 그대로.
export const memoWithoutPickup = (memo: unknown): string =>
  String(memo || '').split(' | ').filter((part) => !/^Pickup: /.test(part)).join(' | ');
