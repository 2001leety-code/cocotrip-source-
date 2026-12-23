/* eslint-disable @typescript-eslint/no-explicit-any -- 텔레그램·Firestore 모킹 스캐폴딩. */
/**
 * 관리자 봇 "빠른예약" — 양식만 받기(AI 0) + 웹 가격 그대로 (운영자 2026-12-15).
 * 손님 이름·전화는 모두 지어낸 값이다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFakeFirestore, makeBarrier, FieldValue as FakeFieldValue } from '../helpers/fake-firestore.js';
import spec from '../../src/data/pricing_spec.json';
import { resolveProductType } from '../../src/components/charter/resolveProductType';
import { vehiclePassengerCap } from '../../src/components/charter/vehicleInfo';
import { AIRPORT_PRODUCT_ORIGIN, DAY_TOUR_ORIGINS } from '../../src/components/charter/destinationOrigins';

const m = vi.hoisted(() => ({
  callBot: vi.fn(async () => ({ result: { message_id: 9 } })) as any,
  sendBotMessage: vi.fn(async () => ({ ok: true })) as any,
  relay: vi.fn(async () => ({ relayed: true, sessionId: 's1', targetLang: 'ja', translated: true })) as any,
  ai: vi.fn(() => { throw new Error('AI must not be called'); }),
}));
let db: any;
vi.mock('../../api/_shared/telegram-bot.js', async (importActual) => ({
  ...(await importActual<any>()), callBot: m.callBot, sendBotMessage: m.sendBotMessage, verifyWebhookSecret: () => true,
}));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => db }));
vi.mock('../../api/_shared/chat-relay.js', () => ({ relayAdminReply: m.relay }));
vi.mock('../../api/_shared/dispatch-sweep.js', () => ({ sweepExpiredDispatches: async () => ({}), computeExpiryDate: () => new Date() }));
vi.mock('../../api/_shared/llm/index.js', () => ({ createLlmModel: m.ai, resolveLlmApiKey: m.ai }));
vi.mock('../../api/_shared/translator.js', () => ({ translate: m.ai, detectLanguage: m.ai }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: FakeFieldValue,
  Timestamp: { now: () => ({ toMillis: () => 0 }), fromDate: (d: Date) => d, fromMillis: (n: number) => n },
}));

const { default: handler } = await import('../../api/telegram-webhook-admin.js');
const form = await import('../../api/_shared/quick-book-form.js');
const { parseQuickBookForm, quoteQuickBook, QUICK_BOOK_TEMPLATE, AIRPORT_ZONES, SAME_FARE_ZONES, TOUR_ZONES, PASSENGER_CAP } = form as any;

const NOW = new Date('2026-12-15T03:00:00Z'); // 12:00 KST
const FILL: Record<string, string> = {
  서비스: '공항이동', 차종: '스타리아 9인승', 출발: '명동 롯데호텔', 도착: '인천공항', 날짜: '2027-01-03', 시각: '14:00',
  성인: '2', 손님: 'Nguyễn Thị Ánh', 아동: '1', 연락처: '+84 90 000 0000', 터미널: 'T1', 편명: 'KE085',
  짐: 'S2 M1 L0', 옵션: '피켓, 카시트', 숙소: '테스트 호텔', 메모: '알레르기: 땅콩',
};
const fill = (over: Record<string, string> = {}) => {
  const v = { ...FILL, ...over };
  return QUICK_BOOK_TEMPLATE.split('\n').map((l: string) => {
    const k = l.replace(/:.*/, '');
    return k in v ? `${k}: ${v[k]}` : l;
  }).join('\n');
};
const parse = (over: Record<string, string> = {}, now = NOW) => parseQuickBookForm(fill(over), now);

describe('양식 읽기', () => {
  it('봇이 보낸 빈 양식을 채우면 그대로 읽힌다 — 외국어 이름·국제전화·메모는 친 그대로', () => {
    expect(parse()).toEqual({
      problems: [], soon: false,
      data: {
        service: 'airport_transfer', vehicle: 'staria_9', from: '명동 롯데호텔', to: '인천공항', date: '2027-01-03', time: '14:00',
        adultCount: 2, childCount: 1, customerName: 'Nguyễn Thị Ánh', customerPhone: '+84 90 000 0000', terminal: 'T1',
        flightNumber: 'KE085', luggage: { small: 2, medium: 1, large: 0 }, options: ['picket', 'childseat'],
        hotelAddress: '테스트 호텔', notes: '알레르기: 땅콩',
      },
    });
  });

  it('줄 순서·빈칸은 자유, 선택 칸은 비워도 되고 메모만 여러 줄을 받는다', () => {
    const r = parseQuickBookForm('예약：\n\n손 님 : 가나다\n시각:18:00\n날짜: 2027-01-03\n성인: 2명\n도착: 명동\n출발: 인천공항\n차종: 스프린터\n서비스: 공항 이동\n연락처:\n메모: 첫 줄\n픽업 10:30 로비', NOW);
    expect(r.problems).toEqual([]);
    expect(r.data).toMatchObject({ customerName: '가나다', time: '18:00', adultCount: 2, childCount: 0, customerPhone: '', options: [], notes: '첫 줄\n픽업 10:30 로비' });
  });

  it('빠진 필수 칸마다 그 칸을 알려 주고 예약 칸을 내주지 않는다', () => {
    for (const label of ['서비스', '차종', '출발', '도착', '날짜', '시각', '성인', '손님']) {
      const r = parse({ [label]: '' });
      expect(r.data).toBeNull();
      expect(r.problems).toHaveLength(1);
      expect(r.problems[0]).toContain(`${label}: 비어 있습니다`);
    }
    expect(parseQuickBookForm(QUICK_BOOK_TEMPLATE, NOW).problems).toHaveLength(8);
  });

  it('두 번 적은 칸·모르는 줄·한 줄 입력·애매한 값은 추측하지 않는다', () => {
    const bad = (over: Record<string, string>) => parse(over).problems.join('\n');
    for (const extra of ['손님: 다른이름', '손님:']) expect(parseQuickBookForm(fill().replace('손님: ', `${extra}\n손님: `), NOW).problems).toEqual(['손님: 두 번 적혀 있습니다']);
    for (const lost of ['아동수: 2', '아동=1', '아동 인원 : 2', '아동(6세): 1', '아동1: 10세', '소아: 1', '아동 6세: 1명', '아동 만 6세 : 1']) expect(parseQuickBookForm(`${fill()}\n${lost}`, NOW).problems).toEqual([`읽지 못한 줄: ${lost.split(/[:=]/)[0].replace(/\s/g, '')}`]); // 메모 속으로 사라지지 않게
    expect(bad({ 손님: '가나다 / 아동: 1', 아동: '' })).toContain('손님: 안에 "아동" 칸이 섞여');
    expect(bad({ 메모: '아동=1' })).toContain('메모: 안에 "아동"');
    expect(parse({ 손님: '가나다 / 아동 1명', 아동: '' }).problems).toEqual([expect.stringContaining('아동 칸에')]);
    for (const 손님 of ['가나다 / 아동 1인', '가나다 / 아동 1', '가나다 / 아동(6세) 1명', '가나다, 아이 6살 1명']) expect(parse({ 손님, 아동: '' }).problems).toHaveLength(1);
    expect(parse({ 아동: '', 메모: '아동 10세 이하 없음' }).problems).toEqual([]);
    expect(parse({ 아동: '0', 메모: '아동(6세) 1명은 따로 이동' }).problems).toEqual([]); // 0 이라고 적으면 넘어간다
    expect(parseQuickBookForm(`${fill().replace(/메모:.*/, '')}\n연락처=010-0000-0000`, NOW).problems.join()).not.toContain('010');
    expect(parse({ 아동: '1', 메모: '아동 1명 견과류 알레르기' }).problems).toEqual([]);
    for (const 메모 of ['도착 10:30 로비, 손님 짐 많음', '손님 요청: 유모차 접어서 보관', '도착 예정: 10:30', '아동 알레르기: 땅콩']) expect(parse({ 메모 }).problems, 메모).toEqual([]);
    expect(parseQuickBookForm(`예약:\n[필수]\n${fill().slice(4)}`, NOW).problems).toEqual(['읽지 못한 줄: [필수]']);
    expect(parseQuickBookForm('예약: 7월 8일 18시 가나다 명동→인천공항 성인 2', NOW)).toMatchObject({ data: null, problems: [expect.stringContaining('한 줄로 쓴')] });
    expect(bad({ 차종: '스타리아' })).toContain('차종:'); // 7·9인승 값이 다르다
    expect(bad({ 성인: '0' })).toContain('성인:');
    expect(bad({ 성인: '둘' })).toContain('성인:');
    expect(bad({ 짐: 'S2 S1' })).toContain('짐:');
    expect(bad({ 짐: 'S123' })).toContain('짐:');
    expect(bad({ 짐: 'S4 M4' })).toContain('최대 7개');
    for (const 옵션 of ['야간', '///', '카시트 / 카시트']) expect(bad({ 옵션 })).toContain('옵션:');
    expect(bad({ 손님: '\u200b' })).toContain('손님: 비어 있습니다');
    expect(bad({ 출발: '명동'.repeat(101) })).toContain('출발:');
    expect(bad({ 메모: 'a'.repeat(1001) })).toContain('메모:');
  });

  it('차에 다 못 타는 인원은 예약 칸을 내주지 않는다(아동 포함, 정원까지는 된다)', () => {
    for (const [차종, cap] of [['스타리아 7인승', 6], ['스타리아 9인승', 7], ['스프린터', 15]] as const) {
      expect(parse({ 차종, 성인: String(cap - 1), 아동: '1' }).problems, 차종).toEqual([]);
      const over = parse({ 차종, 성인: String(cap), 아동: '1' });
      expect(over.data, 차종).toBeNull();
      expect(over.problems.join()).toContain(`${차종}에는 손님 ${cap}명까지`);
    }
    expect(parse({ 차종: '버스', 성인: '40' }).problems).toEqual([]);
  });

  it('날짜는 연도까지, 달력에 있는 날짜만. 한국 시각으로 지난 때는 막고 12시간 안은 경고만', () => {
    for (const 날짜 of ['1월 3일', '01-03', '2027-1-3', '2027-02-29', '2027-13-01']) expect(parse({ 날짜 }).problems).toEqual([expect.stringContaining('날짜:')]);
    for (const 시각 of ['24:00', '9:00', '오후 6시', '18:60']) expect(parse({ 시각 }).problems).toEqual([expect.stringContaining('시각:')]);
    expect(parse({ 날짜: '2026-12-15', 시각: '12:00' }).problems).toEqual([expect.stringContaining('이미 지난 때')]);
    expect(parse({ 날짜: '2026-12-15', 시각: '12:01' })).toMatchObject({ problems: [], soon: true });
    expect(parse({ 날짜: '2026-12-15', 시각: '23:59' }).soon).toBe(true);
    expect(parse({ 날짜: '2026-12-16', 시각: '00:00' }).soon).toBe(false);
    const newYearEve = new Date('2026-12-31T14:59:00Z'); // 한국 23:59
    expect(parse({ 날짜: '2026-12-31', 시각: '23:58' }, newYearEve).data).toBeNull();
    expect(parse({ 날짜: '2027-01-01', 시각: '00:00' }, newYearEve).data).not.toBeNull();
    expect(parse({ 날짜: '2026-12-31', 시각: '23:59' }, new Date('2026-12-31T15:00:00Z')).data).toBeNull();
  });
});

const krw = (over: Record<string, string>) => {
  const cityTour = over.서비스 === '당일투어' && !/공항/.test(over.출발 || '');
  const incheon = !/김포|김해|제주/.test(`${over.출발} ${over.도착}`); // 'T1'은 인천공항에만 있다
  const r = parse({ 아동: '', 옵션: '', 메모: '', ...(incheon ? {} : { 터미널: '' }), ...(cityTour ? { 터미널: '', 편명: '' } : {}), ...over });
  expect(r.problems).toEqual([]);
  const q = quoteQuickBook(r.data);
  return q ? q.krw : null;
};
const VEHICLE: Record<string, string> = { staria: '스타리아 7인승', staria_9: '스타리아 9인승', sprinter: '스프린터' };
const AIRPORT_KO: Record<string, string> = { ICN: '인천공항', GMP: '김포국제공항', PUS: '김해공항', CJU: '제주공항' };
const web = (state: any) => {
  const r = resolveProductType({ paxCount: 2, options: {}, ...state } as any);
  expect(r.payable).toBe(true);
  return r.priceKRW;
};

describe('견적 = 웹 손님 화면 총액', () => {
  it('인천공항 ↔ 명동·강남: 낮과 야간(18:00~05:59 +20%)', () => {
    expect(krw({})).toBe(131_000);
    expect(krw({ 출발: '인천공항', 도착: '강남역' })).toBe(145_600);
    for (const 도착 of ['인천공항 T2', '인천 국제공항 제1여객터미널', '인천공항 2터미널', 'ICN']) expect(krw({ 도착, 터미널: '' }), 도착).toBe(131_000);
    expect(krw({ 시각: '17:59' })).toBe(131_000);
    expect(krw({ 시각: '18:00' })).toBe(157_200);
    expect(krw({ 시각: '05:59' })).toBe(157_200);
    expect(krw({ 시각: '06:00' })).toBe(131_000);
  });

  it('공항 구역 전부 × 차종 × 낮·밤 × 옵션이 웹 화면 함수(resolveProductType)와 같다', () => {
    let n = 0;
    for (const [airport, zones] of Object.entries<any>(AIRPORT_ZONES)) for (const [key, zone] of Object.entries<any>(zones)) for (const word of zone.words) {
      for (const vehicle of Object.keys(VEHICLE)) for (const pickupTime of ['10:00', '23:30']) for (const guide of [false, true]) {
        const got = krw({ 출발: word, 도착: AIRPORT_KO[airport], 차종: VEHICLE[vehicle], 시각: pickupTime, 옵션: guide ? '가이드 피켓 카시트' : '' });
        expect(got, `${airport} ${key} ${word} ${vehicle}`).toBe(web({ service: 'airport_transfer', destinationKey: key, vehicle, pickupTime,
          options: guide ? { licensedGuide: true, airportPicket: true, childSeat: true } : {} }));
        n += 1;
      }
    }
    expect(n).toBeGreaterThan(100);
  });

  it('공항 칸이 딱 한 곳일 때만 값을 낸다 — 터미널 둘, 공항 둘, 다른 말이 있으면 출발·도착 어느 쪽이든 운영자가 정한다', () => {
    const both = (공항: string, 시내: string, over = {}) => [krw({ 출발: 공항, 도착: 시내, 터미널: '', ...over }), krw({ 출발: 시내, 도착: 공항, 터미널: '', ...over })];
    for (const 공항 of ['인천공항', '인천공항 T1', '인천공항 1터미널', '인천공항 터미널 2', '인천공항 제1여객터미널', 'ICN t2', ' 인천공항 T2 ', '인천 국제공항 T2']) {
      expect(both(공항, '명동'), 공항).toEqual([131_000, 131_000]);
      expect(both(공항, '강릉'), 공항).toEqual([410_000, 410_000]);
    }
    for (const 공항 of [
      '인천공항 T1, T2', '인천공항 T1 T2', '인천공항 T1/T2', '인천공항 T1T2', '인천공항 T1 & T2', '인천공항 T1와 T2', '인천공항 T1 및 2터미널', '인천공항 1, 2터미널', '인천공항 1·2 터미널', '인천공항 1터미널 2터미널', '인천공항 1-2터미널',
      '인천공항 제1터미널 제2터미널', '인천공항 제1여객터미널, 제2여객터미널', '인천공항 T1(1명) T2(1명)', '인천공항 T1 1명 T2 1명', '인천공항 T1 인천공항 T2', '인천공항 양쪽 터미널', '인천공항 두 터미널', '인천공항 T1 후 T2', '인천공항 T3',
      '인천공항 제1여객터미널 3층 5번 출구', '인천공항 도착', '인천공항(T1)', '인천 국제공항 T2 출발층', '인천공항 T1 1층 10번 출구', '인천공항 T1 도착층 10번 출구', '인천공항 T1 3층', '인천공항 3층', '인천공항 국내선', 'Incheon Airport', '인천공항 T1.', '인천공항 T1 앞',
      '인천공항 T1 도착층 3층', '인천공항 T1 도착 3층', '인천공항 출발층 1층', '인천공항 T1 입국장 1층', '인천공항 3층 도착층', 'ICN T1, ICN T2', '인천공항 T1 / 2번 터미널', '인천공항 T1 도착층 / 인천공항 T1 출발층', '인천공항 T1 도착층 출발층', '인천공항 T1 인천공항 T1', '인천공항 T1 1터미널', '인천공항 T1 2번 터미널', '인천공항 T1 / 3층', '인천공항 T1,', '인천공항 T1 1층, 3층', '인천공항 T1 5번 6번 출구', '인천공항 1 2', '인천공항 T12', '인천공항 T1.T2', '인천공항 T1|T2', '인천공항 T1 또는 T2', 'T1 인천공항 T2', '인천공항 T１ T２', '인천공항 T２', '인천공항 T1;T2', '인천공항 10번, 14번 출구', '인천공항 1층 3층', '인천공항 입국장 출국장', '인천공항 김포공항', '인천공항, 김포공항', '인천공항 / GMP', '인천공항 경유 수원', '인천공항 파라다이스',
    ]) for (const 시내 of ['명동', '강릉', '부산 시내']) expect(both(공항, 시내), `${공항} ${시내}`).toEqual([null, null]);
    expect(both('김포공항 국내선', '강남')).toEqual([117_000, 117_000]);
    for (const 공항 of ['김포공항 국내선 국제선', '김포공항 국내선, 국제선', '김포공항 국제선/국내선']) for (const 시내 of ['명동', '수원']) expect(both(공항, 시내), 공항).toEqual([null, null]);
    expect(krw({ 서비스: '당일투어', 출발: '인천공항 T1, T2', 도착: '서울 시내', 터미널: '' })).toBeNull();
    // 터미널·편명·숙소 칸이 공항 칸이나 구역과 어긋나도 값을 내지 않는다
    for (const 터미널 of ['', 'T1', '1터미널', '제1여객터미널', ' t1 ']) expect(both('인천공항', '명동', { 터미널 }), 터미널).toEqual([131_000, 131_000]);
    for (const 터미널 of ['1', 'T1 3층', '도착층', '3층', '10번 출구', '국제선', 'T1, T2', '1, 2', '1 2', 'T1 / 2번 터미널', '김포공항', 'T1 도착층 / T1 출발층', 'T1 1명 T2 1명', '둘 다', '국내선 국제선']) expect(both('인천공항', '명동', { 터미널 }), 터미널).toEqual([null, null]);
    expect(both('인천공항 T1', '명동', { 터미널: 'T2' })).toEqual([null, null]);
    for (const [공항, 터미널] of [['인천공항 T1 도착층', 'T1 3층'], ['인천공항 3층', '도착층'], ['인천공항 도착층', '출발층'], ['인천공항 1층', 'T1 3층'], ['인천공항 T1 5번 출구', '6번 출구'], ['김포공항 국내선', 'T1']]) expect(both(공항, '명동', { 터미널 }), `${공항} ${터미널}`).toEqual([null, null]);
    expect(both('인천공항 1터미널', '명동', { 터미널: 'T1' })).toEqual([131_000, 131_000]);
    for (const 편명 of ['', 'KE085', 'KE 085', '7C1234', 'KE085편']) expect(both('인천공항', '명동', { 편명 }), 편명).toEqual([131_000, 131_000]);
    for (const 편명 of ['KE085, OZ201', 'KE085 OZ201', 'KE085(1명) OZ201(1명)']) expect(both('인천공항', '명동', { 편명 }), 편명).toEqual([null, null]);
    for (const 숙소 of ['', '롯데호텔', '명동 신라스테이', '서울 중구 롯데호텔 본점', '테스트 호텔']) expect(both('인천공항', '명동', { 숙소 }), 숙소).toEqual([131_000, 131_000]);
    for (const 숙소 of ['강릉 세인트존스호텔', '경기 안양시', '강남구 테헤란로', '수원 노보텔', '서울 중구 명동길 1', '테스트 호텔 <3층>', '국내선 롯데호텔', '롯데호텔 1층 3층']) expect(both('인천공항', '명동', { 숙소 }), 숙소).toEqual([null, null]);
    expect(both('인천공항', '명동 롯데호텔')).toEqual([131_000, 131_000]);
    // 시내 칸도 한 곳일 때만
    for (const 시내 of ['명동', '서울 명동', '서울시 중구 명동', '명동역', '명동역 3번 출구', '명동 롯데호텔 본점', '홍대입구역', '서울 마포구 홍대', '서울도심']) expect(both('인천공항', 시내), 시내).toEqual([131_000, 131_000]);
    for (const [시내, 값] of [['용인 에버랜드', 150_000], ['경기도 용인시', 150_000], ['강원도 평창 알펜시아', 340_000], ['강원 속초시', 380_000], ['강릉역', 410_000], ['강남역 성형외과 앞', 145_600], ['부산 시내', 660_000]] as const) expect(both('인천공항', 시내), 시내).toEqual([값, 값]);
    for (const 시내 of [
      '명동 롯데호텔 신라호텔', '명동 롯데호텔 본관 신관', '명동역 3번 출구 5번 출구', '명동역 3번 5번 출구', '명동 롯데호텔 앞 명동', '롯데호텔 명동', '명동 앞 정문', '명동 여의도', '명동 이태원', '명동 서울역', '서울역 명동', '명동역 명동성당', '명동 동대문', '명동 마포구', '가평 남이섬', '가평역 남이섬', '에버랜드 민속촌', '용평 알펜시아', '에버랜드 용인', '강릉 정동진', '강릉역 주문진', '속초 설악산', '속초 양양', '부산 시내 해운대',
      '강남 롯데호텔 삼성병원', '명동 1명', '명동 두 군데', '명동 Lotte Hotel L7 Hotel', '명동 등', '명동 외', '명동 근처', '춘천 레고랜드', '강남역 선릉역', '수원 화성', '명동→', '명동 여의도 콘래드호텔',
    ]) expect(both('인천공항', 시내), 시내).toEqual([null, null]);
  });
  it('공항 이동은 메모가 비었을 때만 값을 낸다 — 어떤 말로 적든(들르는 곳, 다른 터미널, 알레르기) 운영자가 정한다', () => {
    const at = (출발: string, 도착: string, 메모: string) => krw({ 출발, 도착, 메모 });
    for (const [from, to] of [['인천공항 T1', '속초'], ['김포공항', '명동'], ['인천공항 T1', '명동'], ['명동', '인천공항'], ['김포공항', '수원'], ['김해공항', '부산 시내']]) {
      for (const 메모 of ['', '없음', '-', '  ']) expect(at(from, to, 메모), `${from} ${to} "${메모}"`).toBeGreaterThan(0);
      for (const 메모 of ['강릉역앞 1명, 속초 1명', '안양역 1명, 명동 1명', '인천공항 T1 1명, T2 1명 → 명동', '중간 정차:강릉역에서 일행 1명 태움', '정동진 1', 'stop at Gangneung', '두 군데', 'ㄱㄹ역', '1명', '알레르기: 땅콩', '명동 롯데호텔', 'KE085', '없음 강릉', '- 안양역', '.', '？']) {
        expect(at(from, to, 메모), `${from} ${to} "${메모}"`).toBeNull();
      }
    }
  });
  it('당일 투어도 한 곳에서 태울 때만 값을 낸다 — 터미널 둘, 층 둘, 편명 둘, 시내 두 곳, 메모는 운영자가 정한다', () => {
    const tour = (over: Record<string, string>) => krw({ 서비스: '당일투어', 출발: '인천공항 T1', 도착: '서울 시내', 터미널: '', ...over });
    const day = spec.daily_tour_prices['seoul-city'].priceKRW;
    for (const over of [{}, { 터미널: 'T1' }, { 출발: '인천공항', 터미널: 'T2' }, { 출발: '인천공항', 터미널: '제2여객터미널' }, { 숙소: '명동 롯데호텔' }, { 숙소: '강남 신라스테이' }, { 숙소: '' }]) expect(tour(over), JSON.stringify(over)).toBe(day);
    for (const over of [
      { 터미널: 'T2' }, { 출발: '인천공항 T1 3층' }, { 출발: '인천공항', 터미널: '도착층' }, { 터미널: 'T1, T2' }, { 터미널: 'T1 / T2' }, { 출발: '인천공항', 터미널: 'T1 T2' }, { 출발: '인천공항', 터미널: '둘 다' }, { 출발: '인천공항 T1 도착층', 터미널: '3층' },
      { 편명: 'KE085, OZ201' }, { 메모: 'T2에서 1명 더 태움' }, { 메모: '제2터미널 1명' }, { 메모: '땅콩 알레르기' }, { 숙소: '강릉 세인트존스호텔' }, { 숙소: '수원 노보텔' }, { 숙소: '부산 롯데호텔' },
    ]) expect(tour(over), JSON.stringify(over)).toBeNull();
    for (const 출발 of ['명동', '서울역', '서울 중구 명동', '홍대입구역 3번 출구', '명동 롯데호텔', '강남구 신라호텔 앞', '서울 콘래드호텔']) expect(tour({ 출발, 편명: '' }), 출발).toBe(day);
    for (const 출발 of ['명동 여의도', '명동 서울역', '홍대입구역 명동역', '명동 롯데호텔 신라호텔', '명동역 3번 출구 5번 출구', '강남역 선릉역', '강남구 중구 명동']) expect(tour({ 출발, 편명: '' }), 출발).toBeNull();
    for (const over of [{ 터미널: 'T1' }, { 편명: 'KE085' }]) expect(krw({ 서비스: '당일투어', 출발: '명동', 도착: '서울 시내', ...over }), JSON.stringify(over)).toBeNull();
  });
  it('국내선·국제선이나 층을 나눠 적으면 어느 칸에 적든 값을 내지 않는다(공항 이동, 공항·시내 출발 투어)', () => {
    const split = ['국내선 국제선', '국내선, 국제선', '국내선국제선', '민지 국내선 수지 국제선', '1층 3층', '1층, 3층', '1F 3F', '민지 1층 / 수지 3층', '도착층 출발층', 'T1 T2', '제1터미널 제2터미널'];
    const trips: Array<Record<string, string>> = [
      { 출발: '김포공항', 도착: '명동' }, { 출발: '명동', 도착: '김포공항' }, { 출발: '인천공항', 도착: '강릉' },
      { 서비스: '당일투어', 출발: '김포공항', 도착: '서울 시내' }, { 서비스: '당일투어', 출발: '인천공항', 도착: '경복궁, 북촌' }, { 서비스: '당일투어', 출발: '명동', 도착: '서울 시내' },
      { 서비스: '당일투어', 출발: '김해공항', 도착: '부산 해운대' }, { 서비스: '당일투어', 출발: '부산 서면', 도착: '부산 해운대' },
    ];
    for (const trip of trips) {
      const base = { 터미널: '', 편명: '', 숙소: '', 연락처: '', ...trip };
      expect(krw(base), JSON.stringify(trip)).toBeGreaterThan(0);
      for (const word of split) {
        for (const 칸 of ['터미널', '편명', '숙소', '메모', '손님', '연락처'].filter((k) => !(k === '손님' && /[:]/.test(word)))) expect(krw({ ...base, [칸]: word }), `${칸} ${word}`).toBeNull();
        for (const 칸 of ['출발', '도착'] as const) for (const text of [`${trip[칸]} ${word}`, `${trip[칸]}(${word})`, `${word} ${trip[칸]}`, `${trip[칸]}${word}`]) {
          expect(krw({ ...base, [칸]: text }), `${칸} ${text}`).toBeNull();
        }
      }
    }
  });
  it('다른 곳이나 나눠 태울 사람을 손님·연락처·숙소 칸에 적어도 값을 내지 않는다', () => {
    const over: Array<Record<string, string>> = [
      { 손님: '민지(T1), 수지(T2)' }, { 손님: '민지 외 2명 강릉' }, { 손님: '가나다 (홍대)' }, { 손님: '가나다 제2터미널' }, { 연락처: '010-0000-0000 (T2 일행)' }, { 연락처: '010-0000-0000 강남역' },
      { 숙소: '명동 롯데호텔, 신라호텔' }, { 숙소: '롯데호텔 / 신라호텔' }, { 숙소: '롯데호텔 신라호텔' }, { 숙소: '명동 롯데호텔 하차 후 홍대' }, { 숙소: '롯데호텔 2명' },
    ];
    for (const v of over) for (const trip of [{ 출발: '인천공항 T1', 도착: '명동' }, { 출발: '명동', 도착: '인천공항 T1' }, { 서비스: '당일투어', 출발: '인천공항 T1', 도착: '서울 시내' }, { 서비스: '당일투어', 출발: '명동', 도착: '서울 시내' }]) {
      expect(krw({ ...trip, ...v }), JSON.stringify([trip, v])).toBeNull();
    }
    for (const 손님 of ['Nguyễn Thị Ánh', '김민지', 'John T. Smith', '山田 太郎', 'Tan, Mei Ling']) expect(krw({ 손님 }), 손님).toBe(131_000);
    for (const 연락처 of ['+84 90 000 0000', '010-0000-0000', 'WhatsApp +1 (555) 000-0000']) expect(krw({ 연락처 }), 연락처).toBe(131_000);
  });
  it('김포 ↔ 수원은 강남과 같은 값이고, 거리표 값과도 같다(차종·밤 포함)', () => {
    for (const [airport, zones] of Object.entries<any>(SAME_FARE_ZONES)) for (const [key, zone] of Object.entries<any>(zones)) {
      expect(spec.airport_transfer_prices[zone.fare].priceKRW).toBe(spec.distance_matrix[`${airport}→${key.toUpperCase()}`].priceKRW);
      for (const word of [...zone.words, '수원역']) for (const vehicle of Object.keys(VEHICLE)) for (const pickupTime of ['10:00', '23:30']) {
        const want = web({ service: 'airport_transfer', destinationKey: zone.fare, vehicle, pickupTime });
        expect(krw({ 출발: AIRPORT_KO[airport], 도착: word, 차종: VEHICLE[vehicle], 시각: pickupTime, 메모: '' }), `${word} ${vehicle}`).toBe(want);
        expect(krw({ 출발: word, 도착: AIRPORT_KO[airport], 차종: VEHICLE[vehicle], 시각: pickupTime, 메모: '' })).toBe(want);
      }
    }
    for (const 도착 of ['수원역', '경기 수원', '경기도 수원시']) expect(krw({ 출발: '김포공항', 도착, 메모: '' }), 도착).toBe(117_000);
    for (const 도착 of ['수원 용인', '강남 수원', '용인', '에버랜드', '수원역 에버랜드', '수원 민속촌', '수원역 가평', '수원 화성 남이섬', '수원 화성', '수원 노보텔', '수원역 광교호수공원 동탄']) expect(krw({ 출발: '김포공항', 도착, 메모: '' }), 도착).toBeNull();
    for (const 메모 of ['화성행궁 먼저', '광교호수공원 잠깐 구경']) expect(krw({ 출발: '김포공항', 도착: '수원', 메모 }), 메모).toBeNull();
    expect(krw({ 출발: '김해공항', 도착: '수원' })).toBeNull();
  });

  it('당일 투어 전부 × 차종이 웹 화면 함수와 같다(서울 시내 스프린터 = 가격표 고정값)', () => {
    const place: Record<string, [string, string]> = {
      'seoul-city': ['명동', '서울 시내'], 'seoul-suburb': ['명동', '남이섬'], dmz: ['홍대', 'DMZ'], 
      'danyang-day': ['명동', '충북 단양'], 'chuncheon-day': ['명동', '춘천'], 'sokcho-day': ['명동', '강원 속초'], 'gangneung-day': ['홍대', '강릉'],
      'yongpyong-day': ['인천공항', '용평'], 'high1-day': ['명동', '정선 하이원'], 'vivaldi-day': ['명동', '홍천 비발디파크'],
      'gyeongju-day': ['명동', '경주 불국사'], 'jeonju-day': ['명동', '전주 한옥마을'], 'gyeongju-jeonju': ['부산', '경주 불국사'], 'busan-day': ['부산 서면', '해운대'],
    };
    expect(Object.keys(place).sort()).toEqual(Object.keys(spec.daily_tour_prices).filter((k) => k !== 'comment').sort());
    for (const [destinationKey, [from, to]] of Object.entries(place)) for (const vehicle of Object.keys(VEHICLE)) for (const pickupTime of ['09:00', '05:00']) {
      expect(krw({ 서비스: '당일투어', 출발: from, 도착: to, 차종: VEHICLE[vehicle], 시각: pickupTime }), destinationKey)
        .toBe(web({ service: 'day_tour', destinationKey, vehicle, pickupTime }));
    }
  });

  it('K팝 셔틀 = 값 없음 (2026-12-20: 웹은 공연·날짜로 고르는 전용 밴만 판다 — 이 양식에는 공연이 없다)', () => {
    for (const 서비스 of ['K팝셔틀 왕복', 'K팝셔틀 편도']) for (const 시각 of ['14:00', '22:00']) {
      for (const 도착 of ['고척 스카이돔', 'KSPO돔 (체조경기장)', '고양종합운동장']) expect(krw({ 서비스, 출발: '홍대', 도착, 시각 }), `${서비스} ${도착}`).toBeNull();
    }
  });

  it('웹에 고정 값이 없거나 하나로 정해지지 않으면 값 없음(추측 안 함)', () => {
    const none: Array<Record<string, string>> = [
      { 차종: '버스' }, { 서비스: '다일투어' }, { 서비스: 'K팝셔틀 왕복', 차종: '버스', 도착: '고척스카이돔' },
      { 출발: '여의도' }, { 출발: '서울' }, { 출발: '광명동' }, { 출발: '서울 평창동' }, { 출발: '대구 종로' }, { 출발: '춘천 명동' }, { 출발: '청주 강남' },
      { 도착: '인천공항 경유 수원' }, { 도착: '인천공항 (강남 들렀다)' }, { 도착: '인천공항 T1 후 강릉 이동' },
      { 출발: '명동 강남' }, { 출발: '명동', 도착: '홍대' }, { 출발: '김포공항' }, { 출발: '인천공항' }, { 도착: '대구공항' },
      { 출발: '용인', 도착: '김포공항' }, { 출발: '부산 해운대', 도착: '김해공항' }, { 출발: '제주 서귀포', 도착: '제주공항' },
      { 서비스: '당일투어', 출발: '명동', 도착: '부산' }, { 서비스: '당일투어', 출발: '부산', 도착: '남이섬' },
      { 서비스: '당일투어', 출발: '파라다이스호텔', 도착: '부산' }, { 서비스: '당일투어', 출발: '명동', 도착: '경복궁, 남이섬' },
      { 서비스: '당일투어', 출발: '명동', 도착: '여수' }, { 서비스: '당일투어', 출발: '명동', 도착: '용인 명동' },
      { 서비스: '당일투어', 출발: '대구공항', 도착: '서울 시내' }, { 서비스: '당일투어', 출발: '파라다이스호텔', 도착: '서울 시내' },
      { 출발: '김포공항', 도착: '춘천 명동' }, { 출발: '김포공항', 도착: '송파 명동' }, { 출발: '제주공항', 도착: '제주 시내 춘천' },
      { 서비스: 'K팝셔틀 왕복', 출발: '홍대', 도착: '고양종합운동장(고척 스카이돔 아님)' },
      ...['고척스카이돔 / KSPO돔', '고척스카이돔 아님, 고양종합운동장', '고척스카이돔 근처'].map((도착) => ({ 서비스: 'K팝셔틀 왕복', 출발: '홍대', 도착 })),
      { 서비스: 'K팝셔틀 왕복', 출발: '홍대', 도착: '고척스카이돔', 차종: '스프린터', 성인: '9' },
      ...['가는 길에 수원 경유', '명동 1명 하차, 나머지 2명 강남역 하차', '강남역 픽업 추가'].map((메모) => ({ 메모 })), { 출발: '인천공항', 도착: '[춘천] 명동' }, { 서비스: '당일투어', 출발: '춘천시청 앞 명동', 도착: '서울 시내' },
      ...['부산역', '부산 명동', '여의도', '홍대 / 여의도', '홍대·명동', '홍대(2명) 명동(1명)', '홍대 명동', '홍대 및 동대문', '서울 동대문구 청량리역'].map((출발) => ({ 서비스: 'K팝셔틀 왕복', 출발, 도착: '고척스카이돔' })), { 서비스: 'K팝셔틀 왕복', 출발: '홍대', 도착: '부산 체조경기장' }, { 서비스: 'K팝셔틀 왕복', 출발: '홍대', 도착: '인천 체조경기장' },
      ...['춘천시청 앞 명동', '명동 / 여의도 2곳 하차', '강릉 속초 두 곳 하차', '명동, 여의도', '명동 롯데호텔(1차) 홍대 L7(2차)', '강릉(2명) 속초(1명)', '강릉 속초', '명동 - 여의도', '명동~여의도', '명동 L7 - 여의도 콘래드', '명동 롯데호텔 픽업 후 여의도 콘래드 픽업'].map((도착) => ({ 출발: '인천공항', 도착 })),
      { 출발: '인천공항', 도착: '춘천시내 명동' },
      ...['명동 롯데호텔과 여의도 콘래드호텔', '명동성당와 여의도', '명동 롯데호텔이랑 여의도', '명동 L7호텔하고 여의도 호텔', '명동 L7이랑 여의도 콘래드', '명동 롯데호텔(본관)과 여의도 콘래드호텔'].map((도착) => ({ 출발: '인천공항', 도착 })),
      { 출발: '인천공항', 도착: '명동 경유 전주' }, { 출발: '인천공항', 도착: '명동 전주' }, { 서비스: '당일투어', 출발: '대구공항(인천공항 아님)', 도착: '서울 시내' },
      ...['서울 시내 (12시간)', '경복궁 + 에버랜드', '경복궁 에버랜드', '경복궁, 모르는곳', '경복궁 - 한국민속촌', '경복궁 한국민속촌'].map((도착) => ({ 서비스: '당일투어', 도착 })), { 서비스: '당일투어', 출발: '서울 명동 / 부산 해운대', 도착: '경주' }, { 서비스: '당일투어', 도착: '서울 시내', 메모: '12시간 이용' },
      { 서비스: '당일투어', 출발: '대구공항 인천공항', 도착: '서울 시내' }, { 서비스: 'K팝셔틀 왕복', 출발: '고척스카이돔', 도착: 'KSPO돔' },
    ];
    for (const over of none) expect(krw(over), JSON.stringify(over)).toBeNull();
  });

  it('"경복궁과 북촌"처럼 한 상품 안의 두 곳은 "경복궁, 북촌"과 같은 값', () => {
    const tour = { 서비스: '당일투어', 출발: '명동' };
    expect(krw({ ...tour, 도착: '경복궁과 북촌' })).toBe(krw({ ...tour, 도착: '경복궁, 북촌' }));
    expect(krw({ ...tour, 도착: '경복궁과 북촌' })).toBe(spec.daily_tour_prices['seoul-city'].priceKRW);
    expect(krw({ ...tour, 도착: '경복궁과 모르는곳' })).toBeNull();
    // "과"로 끝나거나 이름 안에 "과"가 있는 한 곳은 두 곳이 아니다
    expect(krw({ 출발: '강남역 성형외과 앞' })).toBe(krw({ 출발: '강남역' }));
    expect(krw({ ...tour, 도착: '경주 동궁과 월지' })).toBe(krw({ ...tour, 도착: '경주' }));
  });

  it('구역 표가 가격표·웹 공항 표·투어 출발지 표와 어긋나지 않는다', () => {
    expect(PASSENGER_CAP).toEqual(Object.fromEntries((['staria', 'staria_9', 'sprinter'] as const).map((v) => [v, vehiclePassengerCap(v)])));

    expect(krw({ 서비스: '당일투어', 출발: '인천 공항 T1', 도착: '서울 시내' })).toBe(web({ service: 'day_tour', destinationKey: 'seoul-city', vehicle: 'staria_9', pickupTime: '14:00' }));

    for (const 도착 of ['파주 임진각', '전주 한옥마을', '수원 화성', '서울 근교']) expect(krw({ 서비스: '당일투어', 출발: '명동', 도착 }), 도착).not.toBeNull();
    const mine = Object.entries<any>(AIRPORT_ZONES).flatMap(([airport, zones]) => Object.keys(zones).map((key) => [key, airport]));
    const theirs = Object.keys(spec.airport_transfer_prices).filter((k) => k !== 'comment').map((key) => [key, AIRPORT_PRODUCT_ORIGIN[key] || 'ICN']);
    expect(mine.sort()).toEqual(theirs.sort());
    const region: Record<string, string> = { ICN: '서울', GMP: '서울', SEL_METRO: '서울', PUS: '부산', BUS_METRO: '부산' };
    for (const [key, zone] of Object.entries<any>(TOUR_ZONES)) {
      expect([...new Set(DAY_TOUR_ORIGINS[key].map((o) => region[o]))].sort()).toEqual([...zone.origins].sort());
    }
  });
});

// ── 봇 전체 길 ───────────────────────────────────────────────────────────────
const post = async (update: any) => {
  const res: any = { status: (c: number) => { res.code = c; return res; }, json: (b: any) => { res.body = b; return res; } };
  await handler({ method: 'POST', headers: {}, body: update }, res);
  return res;
};
const say = (text: string, extra: any = {}) => post({ message: { message_id: 5, date: Math.floor(Date.now() / 1000), chat: { id: 77 }, from: { id: 1, first_name: '관리자' }, text, ...extra } });
const tap = (data: string) => post({ callback_query: { id: 'cb', data, from: { id: 1 }, message: { message_id: 8, chat: { id: 77 } } } });
const said = () => m.sendBotMessage.mock.calls.map((c) => String(c[2])).join('\n---\n');
const bot = (method: string) => m.callBot.mock.calls.filter((c) => c[1] === method).map((c) => c[2] as any);
const docs = (col: string) => Object.entries<any>(db.__dump()).filter(([p]) => p.startsWith(`${col}/`));
const buttons = () => bot('sendMessage').at(-1).reply_markup.inline_keyboard[0].map((b: any) => b.callback_data);
const fetchSpy = vi.fn(async () => { throw new Error('network blocked'); });
let logs: string[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('TELEGRAM_ADMIN_BOT_TOKEN', 'admin-token');
  vi.stubEnv('TELEGRAM_CHAT_ID', '77');
  vi.stubGlobal('fetch', fetchSpy);
  db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
  for (const f of [m.callBot, m.sendBotMessage, m.relay, m.ai, fetchSpy]) f.mockClear();
  logs = [];
  for (const k of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, k).mockImplementation((...a: any[]) => { logs.push(a.map(String).join(' ')); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const noLeak = () => { for (const v of [FILL.손님, '90 000 0000', '땅콩', '명동']) expect(logs.join('\n')).not.toContain(v); };
/** 대기 문서가 없거나, 손님 정보 없이 "끝남" 표시만 남았나 */
const expectCleared = () => { for (const [, d] of docs('quick_book_pending')) expect(Object.keys(d).sort()).toEqual(['closed', 'createdAt']); };
const openForm = async (over: Record<string, string> = {}) => { await say(fill(over)); expect(docs('quick_book_pending')).toHaveLength(1); return buttons(); };

describe('빠른예약 — 봇 길', () => {
  it('"빠른예약" → 안내 글과 따로 온 빈 양식. 그 양식을 채워 보내면 확인 글이 나오고 AI·네트워크 0', async () => {
    await say('빠른예약');
    expect(m.sendBotMessage).toHaveBeenCalledTimes(2);
    expect(m.sendBotMessage.mock.calls[1][2]).toBe(`<pre>${QUICK_BOOK_TEMPLATE}</pre>`);
    await openForm({ 메모: '' });
    const text = bot('sendMessage')[0].text;
    expect(text).toContain(`👤 ${FILL.손님}  ${FILL.연락처}`);
    expect(text).toContain('테스트 호텔');
    expect(text).toContain('₩171,000 (서울 도심 (명동·홍대·종로·용산))'); // 131,000 + 피켓·카시트 20,000씩
    expect(m.ai).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    noLeak();
  });

  it('숙소에 꺾쇠를 적어도 글자 그대로 나가고, 값은 운영자가 정한다', async () => {
    await openForm({ 메모: '', 숙소: '테스트 호텔 <3층>' });
    expect(bot('sendMessage')[0].text).toContain('테스트 호텔 &lt;3층&gt;');
    expect(bot('sendMessage')[0].text).toContain('가격 확인 필요');
  });

  it('메모가 있는 공항 이동은 값 대신 "가격 확인 필요"로 나가고, 확정해도 금액을 지어내지 않는다', async () => {
    const [confirm] = await openForm({ 메모: '강릉역앞 1명, 명동 1명' });
    expect(bot('sendMessage')[0].text).toContain('가격 확인 필요');
    expect(bot('sendMessage')[0].text).not.toContain('₩');
    await tap(confirm);
    const [, booking] = docs('bookings')[0];
    expect(booking.memo).toBe('강릉역앞 1명, 명동 1명');
    expect(booking.estimateKRW || 0).toBe(0);
    expect(Number(booking.amountUSD || 0)).toBe(0);
  });

  it('임시 문서에 친 글 원문·번역 이름이 없다', async () => {
    await openForm();
    const [, doc] = docs('quick_book_pending')[0];
    expect(Object.keys(doc).sort()).toEqual(['bookingRef', 'chatId', 'createdAt', 'estimate', 'parsedData', 'v']);
    expect(JSON.stringify(doc)).not.toContain('예약:');
  });

  it('칸이 빠지면 알려 주고 멈춘다 — 문서도 확인 단추도 요금도 없음', async () => {
    await say(fill({ 서비스: '', 성인: '' }));
    expect(said()).toContain('• 서비스: 비어 있습니다');
    expect(said()).toContain('• 성인: 비어 있습니다');
    expect(said()).not.toContain('₩');
    expectCleared();
    expect(m.callBot).not.toHaveBeenCalled();
  });

  it('웹에 값이 없으면 "가격 확인 필요", 확정하면 금액 칸은 비어 있다', async () => {
    await say(fill({ 출발: '여의도' }));
    expect(bot('sendMessage')[0].text).toContain('가격 확인 필요');
    await tap(buttons()[0]);
    const [path, booking] = docs('bookings')[0];
    expect(booking).toMatchObject({ estimateKRW: null, amountUSD: null });
    m.sendBotMessage.mockClear();
    for (const ask of [`/booking ${path.split('/')[1]}`, '/bookings 2027-01-03']) {
      m.sendBotMessage.mockClear();
      await say(ask);
      expect(said(), ask).toContain('가격 확인 필요');
    }
  });

  it('답장을 건 채 보낸 예약 양식 → 손님 전달 0, AI 0, 예약 0, 안내 1', async () => {
    const spread = fill().normalize('NFD');
    for (const text of [fill(), '  예약 ： \n손님: 가나다', '예약\u3000：\n손님: 가나다', '\u200b예약:\n손님: 가나다', spread, fill().slice(4), `확인해 주세요\n${fill()}`,
      '📋 예약: 1월 3일 가나다 명동 출발', '손 님: 가나다\n연 락 처 : +84 90 000 0000', '확인 부탁해요. 예약: 손님: 가나다', '참고 손님: 가나다 / 연락처: +84 90 000 0000', '확인 부탁해요\n예약:\n손님: 가나다', '손님: 가나다\n연락처: +84 90 000 0000', '📋 예약 확인\n\n👤 가나다', '예약 확인\n📅 2027-01-03 (일) 14:00\n👤 가나다  +84 90 000 0000', '👤 가나다', '손님: 가나다\n전화번호: 010-0000-0000', '전화번호: 010-0000-0000', '손님 이름: 가나다 / 연락처: 010-0000-0000', '📝 메모: 가나다 010-0000-0000', '손님 연락처: 010-0000-0000', '🏨 숙소: 모모호텔 502호 가나다', '손님=가나다\n연락처=010-0000-0000', '• 읽지 못한 줄: 전화번호', '2027-01-03 예약 (2건)\n● CT-1\n  day_tour · 2명 | 기사\n  가나다 · $100.00', '고객 전화번호: 010-0000-0000',
      // 공연 전용 밴 예약 상세(concertVanDriverLines) 일부만 복사한 것 (Astra 전체 검토)
      '호텔: 모모호텔, 서울 중구 1', '🏨 호텔 픽업: 2027-01-03 18:00 (한국 시간)', '공연장: KSPO DOME / 호텔: 모모호텔', '공연 시작: 2027-01-03 19:00 (한국 시간)\n공연장: KSPO DOME\n호텔: 모모호텔',
      '⚠️ 고객 이메일 발송 실패\n받는 사람: a@example.test\n예약번호: CT-1', '검색 결과\nADMIN-QUICK-1 · 2027-01-03\n  가나다', '고객: 가나다\n연락처: +84 90 000 0000\n이메일: a@example.test']) {
      m.sendBotMessage.mockClear();
      const res = await say(text, { reply_to_message: { message_id: 3 } });
      expect(res.body).toEqual({ ok: true });
      expect(m.sendBotMessage).toHaveBeenCalledTimes(1);
      expect(said()).toContain('답장을 풀고');
    }
    expect(m.relay).not.toHaveBeenCalled();
    expect(m.ai).not.toHaveBeenCalled();
    expect(Object.keys(db.__dump())).toHaveLength(0);
    noLeak();
  });

  it('보통 답장은 그대로 전달되고, 서버 기록에는 글 대신 글자 수만 남는다', async () => {
    await say('혜성님 010-0000-0000 으로 연락드릴게요', { reply_to_message: { message_id: 3 } });
    expect(m.relay).toHaveBeenCalledTimes(1);
    await say('/홍길동010 메모');
    await say('/Jane_Doe@example.test');
    expect(logs.join('\n')).not.toMatch(/혜성|010|홍길동|jane/i);
    expect(logs.join('\n')).toContain('length:');
    await say('/help');
    expect(logs.join('\n')).toContain('cmd: /help');
  });

  it('답장을 건 채 친 "검색 이름"은 손님에게 가지 않는다. "예약 확인되었습니다" 같은 답장은 간다', async () => {
    for (const text of ['검색 가나다', '찾기 010-0000-0000', '검색 가나다\n010-0000-0000', '검색: 가나다', '\u200b검색 가나다', '검색 가나다'.normalize('NFD'), '\u200b/search 가나다',
      '이슈추가 CT-20260502-123 high 가나다 010-0000-0000 픽업 변경', '이슈 추가 CT-1 high 가나다', '이슈  추가 CT-1 high 가나다', 'CS추가 CT-1 high 가나다']) await say(text, { reply_to_message: { message_id: 3 } });
    expect(m.relay).not.toHaveBeenCalled();
    for (const text of ['예약 확인되었습니다', '환불 처리해 드리겠습니다', '기사 연락처: 010-0000-0000', '고객센터: 010-0000-0000', '고객님, 10:30에 뵙겠습니다', '고객님, 픽업 시간: 10:30', '이슈 확인했습니다', '공연장: KSPO DOME, 공연 시작: 19:00']) await say(text, { reply_to_message: { message_id: 3 } });
    expect(m.relay).toHaveBeenCalledTimes(8);
  });

  it('확정 → 예약 1건(친 이름 그대로, 영문 이름 칸 없음) + 임시 문서 지움', async () => {
    const [confirm] = await openForm({ 메모: '' });
    await tap(confirm);
    const all = docs('bookings');
    expect(all).toHaveLength(1);
    expect(all[0][0]).toMatch(/^bookings\/ADMIN-QUICK-\d+$/);
    expect(all[0][1]).toMatchObject({
      status: 'confirmed', productType: 'airport_transfer', vehicleType: 'staria_9', tourDate: '2027-01-03', pickupTime: '14:00',
      customerName: FILL.손님, customerPhone: FILL.연락처, paxCount: 3, luggageTotal: 3, estimateKRW: 171_000, amountUSD: 127,
    });
    expect(all[0][1]).not.toHaveProperty('customerNameEn');
    expectCleared();
    noLeak();
  });

  it('확정을 두 번 동시에 눌러도 예약 1건, 확정·취소가 겹치면 하나만', async () => {
    for (const second of [0, 2]) {
      db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
      m.callBot.mockClear();
      const all = await openForm();
      const gate = makeBarrier(2);
      db.__beforeCommit = ({ attempt }: any) => (attempt === 1 ? gate.wait() : undefined);
      await Promise.all([tap(all[0]), tap(all[second])]);
      const booked = docs('bookings').length;
      const gone = bot('answerCallbackQuery').filter((c) => /이미 처리한/.test(c.text));
      const cancelled = bot('editMessageText').filter((c) => /예약 취소됨/.test(c.text));
      expect(gone).toHaveLength(1);
      expect(booked + cancelled.length).toBe(1);
      expectCleared();
    }
  });

  it('텔레그램이 같은 글을 다시 보내도: 확인 글·30분은 처음 것 그대로, 예약은 1건', async () => {
    const resendAfter = async (ms: number) => {
      vi.setSystemTime(NOW.getTime() + ms);
      m.sendBotMessage.mockClear();
      await say(fill(), { date: NOW.getTime() / 1000 });
      return said();
    };
    const [confirm] = await openForm();
    expect(await resendAfter(60_000)).toContain('이미 받은 양식');
    expect(bot('sendMessage')).toHaveLength(1);
    // 30분 뒤에 다시 와도 처음 단추가 살아나지 않는다
    expect(await resendAfter(31 * 60_000)).toContain('30분 전에 보낸 양식');
    await tap(confirm);
    expect(docs('bookings')).toHaveLength(0);
    expectCleared();
    // 취소한 글이 다시 오고 늦은 확인이 와도 예약하지 않는다
    vi.setSystemTime(NOW);
    db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
    await tap((await openForm())[2]);
    expect(await resendAfter(60_000)).toContain('이미 받은 양식');
    await tap(confirm);
    expect(docs('bookings')).toHaveLength(0);
    expectCleared();
    db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
    // 이미 예약한 글이 다시 오고 단추까지 다시 와도 1건
    vi.setSystemTime(NOW);
    await openForm();
    await tap(confirm);
    await resendAfter(5 * 60_000);
    await tap(confirm);
    expect(docs('bookings')).toHaveLength(1);
    expectCleared();
  });

  it('보낸 양식을 텔레그램에서 편집하면: 말없이 넘기지 않고, 앞 확인 글이 고치기 전 값이라고 알린다', async () => {
    const edit = (text: string, chatId = 77) => post({ edited_message: { message_id: 5, date: Math.floor(Date.now() / 1000), chat: { id: chatId }, from: { id: 1 }, text } });
    await openForm();
    const before = JSON.stringify(docs('quick_book_pending'));
    m.sendBotMessage.mockClear();
    await edit(fill({ 시각: '18:00' }));
    expect(m.sendBotMessage).toHaveBeenCalledTimes(1);
    expect(said()).toContain('고치기 전 값');
    expect(said()).not.toContain(FILL.손님);
    expect(JSON.stringify(docs('quick_book_pending'))).toBe(before);
    await edit('예약 확인되었습니다'); // 보통 글 편집은 전처럼 조용히
    await edit(fill(), 78); // 다른 방
    expect(m.sendBotMessage).toHaveBeenCalledTimes(1);
    expect(m.relay).not.toHaveBeenCalled();
    noLeak();
  });

  it('29분 59초는 되고 30분은 안 된다', async () => {
    for (const [ms, n] of [[30 * 60_000 - 1000, 1], [30 * 60_000, 0]]) {
      vi.setSystemTime(NOW);
      db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
      const [confirm] = await openForm();
      const id = docs('quick_book_pending')[0][0];
      db.__patch(id, { createdAt: new Date(NOW) });
      vi.setSystemTime(NOW.getTime() + ms);
      await tap(confirm);
      expect(docs('bookings')).toHaveLength(n);
      expectCleared();
    }
  });

  it('청소가 실패해도 확정 쪽 30분 검사가 혼자 막는다 (29:59 됨, 30:00 안 됨)', async () => {
    for (const [ms, n] of [[30 * 60_000 - 1000, 1], [30 * 60_000, 0]]) {
      vi.setSystemTime(NOW);
      db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
      const [confirm] = await openForm();
      db.__patch(docs('quick_book_pending')[0][0], { createdAt: new Date(NOW) });
      const real = db.collection;
      db.collection = (name: string) => ({ ...real(name), where: () => { throw new Error('index missing'); } });
      vi.setSystemTime(NOW.getTime() + ms);
      await tap(confirm);
      expect(docs('bookings')).toHaveLength(n);
      expectCleared();
    }
  });

  it('확인을 누르는 사이 출발 시각이 지나면 예약하지 않는다 (12/31 23:59 → 1/1 00:00)', async () => {
    for (const [press, n] of [['2026-12-31T14:59:59Z', 1], ['2026-12-31T15:00:00Z', 0]] as const) {
      const sent = Date.parse('2026-12-31T14:50:00Z');
      vi.setSystemTime(sent);
      db = createFakeFirestore({}, { startMs: sent });
      await say(fill({ 날짜: '2027-01-01', 시각: '00:00' }));
      vi.setSystemTime(new Date(press));
      await tap(buttons()[0]);
      expect(docs('bookings')).toHaveLength(n);
    }
  });

  it('확인 글에 금액이 무엇을 뜻하는지 나온다. 12시간 경고는 확정하는 때로 다시 잰다', async () => {
    await say(fill({ 서비스: '당일투어', 도착: '서울 시내', 터미널: '', 편명: '', 메모: '', 날짜: '2026-12-16', 시각: '00:05' })); // 12시간 5분 전
    expect(said()).not.toContain('마감 경고');
    expect(bot('sendMessage').at(-1).text).toContain('8시간');
    expect(bot('sendMessage').at(-1).text).toContain('메모의 요청');
    vi.setSystemTime(NOW.getTime() + 10 * 60_000);
    await tap(buttons()[0]);
    expect(bot('sendMessage').at(-1).text).toContain('12시간이 안 남았습니다');
    db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
    vi.setSystemTime(NOW);
    await tap((await openForm())[0]);
    expect(bot('sendMessage').at(-1).text).not.toContain('12시간');
  });

  it('단추 응답이 실패해도 예약 1건이고 배차 질문이 나간다', async () => {
    const [confirm] = await openForm();
    const before = bot('sendMessage').length;
    const real = m.callBot.getMockImplementation();
    m.callBot.mockImplementation(async (...args: any[]) => { if (args[1] === 'answerCallbackQuery') throw new Error('query is too old'); return real(...args); });
    await tap(confirm);
    m.callBot.mockImplementation(real);
    expect(docs('bookings')).toHaveLength(1);
    expect(bot('sendMessage')).toHaveLength(before + 1);
    expect(bot('sendMessage').at(-1).text).toContain('배차할까요');
  });

  it('고치기 전 봇이 만든 확인 대기 문서는 옛 요금이라 확정하지 않는다', async () => {
    db.__set('quick_book_pending/old', { createdAt: new Date(NOW), parsedData: { date: '2027-01-03', time: '14:00' }, estimate: 150_000 });
    await tap('qb_confirm:old');
    expect(docs('bookings')).toHaveLength(0);
    expect(bot('answerCallbackQuery').at(-1).text).toContain('양식을 다시 보내 주세요');
  });

  it('아주 길게 적어도 확인 글·오류 글이 텔레그램 한도(4096자)를 안 넘는다', async () => {
    const long = '가'.repeat(200);
    await say(fill({ 출발: long, 도착: long, 손님: long, 연락처: long, 터미널: long, 편명: long, 숙소: long, 메모: '가'.repeat(1000) }));
    expect(bot('sendMessage')[0].text.length).toBeLessThan(4096);
    m.sendBotMessage.mockClear();
    await say(`예약:\n${'가나다라마바사\n'.repeat(500)}`);
    expect(said()).toContain('그 밖에');
    expect(said().length).toBeLessThan(4096);
  });

  it('수정·취소를 누르면 임시 문서가 바로 없어지고, 번호 없는 예전 단추도 오류가 없다', async () => {
    for (const i of [1, 2]) {
      db = createFakeFirestore({}, { startMs: NOW.getTime() - 1 });
      const all = await openForm();
      await tap(all[i]);
      expect(docs('quick_book_pending')).toHaveLength(1);
      expectCleared();
    }
    for (const old of ['qb_cancel:edit', 'qb_cancel:abort']) expect((await tap(old)).body).toEqual({ ok: true });
    expect(bot('editMessageText').map((c) => c.text.split('\n')[0])).toEqual(['✏️ 수정 요청', '❌ 예약 취소됨', '✏️ 수정 요청', '❌ 예약 취소됨']);
  });

  it('아무것도 안 누른 31분 된 문서는 다음에 봇을 쓸 때 지워지고, 29분 된 것은 남는다', async () => {
    for (let i = 0; i < 25; i += 1) db.__set(`quick_book_pending/old${i}`, { createdAt: new Date(NOW.getTime() - 31 * 60_000) });
    db.__set('quick_book_pending/new', { createdAt: new Date(NOW.getTime() - 29 * 60_000) });
    await say('아이디');
    expect(docs('quick_book_pending').map(([p]) => p)).toEqual(['quick_book_pending/new']);
  });

  it('빠른예약 코드는 LLM·번역 모듈을 부르지 않는다', () => {
    for (const f of ['api/telegram-webhook-admin.js', 'api/_shared/quick-book-form.js']) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8');
      expect(src).not.toMatch(/(from|import\()\s*['"][^'"]*(llm\/|translator|gemini|anthropic)/i);
      expect(src).not.toContain('customerNameEn');
      expect(src).not.toContain('rawText');
    }
  });
});
