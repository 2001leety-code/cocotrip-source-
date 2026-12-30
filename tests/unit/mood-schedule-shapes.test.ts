import { describe, expect, it } from 'vitest';
import { readByShape } from '../../api/_shared/mood-schedule-shapes.js';
import { readScheduleTime, splitTimeRange, timeTokens } from '../../api/_shared/mood-schedule-read.js';
import { cleanPasteNote } from '../../src/lib/moodPasteReview';

const todayIso = '2026-12-30';
const places = [
  { key: 'shop', name: '하늘샵', aliases: ['하늘'], address: '서울 강남구 가온로78길 14' },
  { key: 'tree', name: '은행나무아파트', aliases: ['은행나무'], address: '서울 송파구 나래로 10' },
  { key: 'star', name: '별빛아파트', aliases: ['별빛'], address: '서울 송파구 나래로 20' },
  { key: 'director', name: '이사님댁', aliases: ['이사님'], address: '나래로 10', isDirector: true },
];
const book = places.flatMap(p => [p.name, ...p.aliases].map(nameNorm => ({
  key: p.key, name: p.name, nameNorm, address: p.address, isDirector: Boolean(p.isDirector),
})));
const read = (text: string) => readByShape(text, { todayIso, places: book });
function success(text: string) {
  const result = read(text);
  if (!result.ok) throw new Error(result.why);
  expect(result.stops.map(s => s.order)).toEqual(result.stops.map((_, i) => i + 1));
  for (const s of result.stops) {
    expect(s.lines.map((i: number) => text.split('\n')[i])).toContain(s.rawText);
    expect(s).toMatchObject({ kind: 'place', cancelled: false });
  }
  return result;
}

const first = `1월 8일 차량 요청
10:05 은행나무 픽업_이사님
10:30 하늘샵_하나, 이사님, 포토실장님
11:00 성동구 다솜로17길 4

11:30 행사 종료

>은행나무에서 종료, 당일 변동될 수 있음`;

describe('배차 글 전체를 한 번에 읽기', () => {
  it('1. 종료는 앞 장소에 붙고 마지막 하차에는 시각을 만들지 않는다', () => {
    const { stops, memos, missing } = success(first);
    expect(stops.map(s => s.timeHint)).toEqual(['10:05', '10:30', '11:00~11:30', '']);
    expect(stops.every(s => s.dateHint === '1월 8일')).toBe(true);
    expect(stops[0]).toMatchObject({ placeKey: 'tree', people: ['이사님'], action: 'pickup' });
    expect(stops[1]).toMatchObject({ placeKey: 'shop', people: ['하나', '이사님', '포토실장님'] });
    expect(stops[2]).toMatchObject({ lines: [3, 5], addressHint: '성동구 다솜로17길 4' });
    expect(stops[3]).toMatchObject({ action: 'dropoff', lines: [7], placeKey: 'tree' });
    expect(memos.join(' ')).toContain('당일 변동될 수 있음');
    expect(missing).toEqual([]);
  });

  it('2. 대략적인 종료와 두 하차', () => {
    const { stops } = success(first.slice(0, first.indexOf('11:30')) + `11:40 내외 행사 종료
>송파구 나래동 103-9 _ 하나 드랍
>은행나무에서 종료`);
    expect(stops).toHaveLength(5);
    expect(stops[2]).toMatchObject({ timeHint: '11:00~11:40', timeUnclear: true });
    expect(stops[3]).toMatchObject({ people: ['하나'], action: 'dropoff', addressHint: '송파구 나래동 103-9' });
    expect(stops[4].placeKey).toBe('tree');
  });

  it('3. 백화점에서 하나를 태우고 출발 방향은 메모에 남긴다', () => {
    const text = `1/9(토)
*은행나무아파트 7:20pm출발
★새봄백화점 8:00pm도착 (하나픽업-다솜동으로출발)
★다솜관 (서울 성동구 다솜로5길 20 1F)
*행사종료후 → 하나집(송파구 나래동 103-9)`;
    const { stops, memos } = success(text);
    expect(stops).toHaveLength(4);
    expect(readScheduleTime(stops[0].timeHint)).toBe('19:20');
    expect(stops[1]).toMatchObject({ personOrPlace: '새봄백화점', people: ['하나'], action: 'pickup' });
    expect(memos).toContain('다솜동으로출발');
    expect(stops[3].addressHint).toBe('송파구 나래동 103-9');
  });

  it('4. 종료 시각은 앞 장소에 붙이고 괄호는 메모에 남긴다', () => {
    const text = `1/9 (김하나)_체육대회 촬영
(매니저동행)
8:00 출발
주소 : 양천구 다온로 19길 30
9:30
도착장소 : 새봄공원 축구장3
송파구 나래동49-2(주차장)
14:00 일정 종료예정 (새봄공원 → 다온동)
도착지 : 양천구 다온로 19길 30`;
    const { stops, memos } = success(text);
    expect(stops.map(s => s.timeHint)).toEqual(['8:00', '9:30~14:00', '']);
    expect(stops[0]).toMatchObject({ lines: [2, 3], addressHint: '양천구 다온로19길 30' });
    expect(stops[1]).toMatchObject({ lines: [4, 5, 6, 7], addressHint: '송파구 나래동 49-2' });
    expect(memos).toContain('(매니저동행)');
    expect(memos).toContain('(새봄공원 → 다온동)');
  });

  it('5. 문 이름과 중간 공항', () => {
    const { stops, memos } = success(`1/10(일)
□ 9:20am 은행나무아파트 서문(이도윤픽업)
■ 9:50am 하늘샵(김하나 픽업)
■ 11:40am 바람관 도착 (인천 강화군 누리면 해안로 156-14)
■ 15:30pm 일정종료예정 - 이동
□ 김포공항(실장님 drop)
□ 은행나무아파트 서문(이도윤drop)`);
    expect(stops).toHaveLength(5);
    expect(stops[0].personOrPlace).toContain('서문');
    expect(stops[2].timeHint).toBe('11:40am~15:30pm');
    expect(stops[3]).toMatchObject({ action: 'dropoff', people: ['실장님'] });
    expect(stops[4].personOrPlace).toContain('서문');
    expect(memos.join(' ')).toContain('공항');
  });

  it('6. 오전 오후를 단정하지 않고 원문 시각을 넘긴다', () => {
    const { stops } = success(`1월11일 :
5:00 별빛 동문앞
5:20 하늘샵(하나 픽업해서)
6:00 종로구 다솜로8길 27 (장소도착)
9:30 종료예상
10:30 서초구 누리대로 72 (하나집 DROP)
11:00 별빛동문앞 최종종료`);
    expect(stops.map(s => s.timeHint)).toEqual(['5:00', '5:20', '6:00~9:30', '10:30', '11:00']);
    expect(stops[0].timeUnclear).toBe(true);
    expect(stops[4].placeKey).toBe('star');
  });

  it('7. 범위와 다음 줄 주소, 돌아오는 길', () => {
    const { stops } = success(`1월13일_하나커플
11:30 은행나무 서문
12:00 하늘샵청담
1:40pm ~ 2:00 새봄카페
📍픽업위치주소: 충남 당진시 누리면 바다로366-11
[돌아올때]
📍은행나무 서문`);
    expect(stops[1].placeKey).toBe('shop');
    expect(stops[1].searchGuessed).toBe(true);
    expect(splitTimeRange(stops[2].timeHint).map(readScheduleTime)).toEqual(['13:40', '14:00']);
    expect(stops[2]).toMatchObject({ lines: [3], addressHint: '', pickupUnclear: true });
    expect(stops[3].action).toBe('dropoff');
  });

  it('8. 하차 바로 위의 단독 시각은 종료', () => {
    const { stops } = success(`1월14일
오후2시 하늘샵 픽업 (김하나, 이도윤) / 포토
오후3시 새봄플라자 도착
오후4시
(하나드롭) 송파구 나래동 103-9
(도윤드롭) 서초구 누리대로 72`);
    expect(stops[0].people).toEqual(['김하나', '이도윤', '포토']);
    expect(stops[1].timeHint).toBe('오후3시~오후4시');
    expect(stops.slice(2).map(s => s.people)).toEqual([['하나'], ['도윤']]);
  });

  it('9. 장소 다음 시각과 사람, 연락처 제거', () => {
    const result = success(`[1월15일 (금)] 패션 행사
하늘샵
오후 2:00 out (도윤실장님 하늘샵에서 픽업)
: 김하나, 박작가
오후 2:30까지 새봄플라자 북문도착
박담당자 에게 연락 010-0000-0000
발렛 지원은 새봄플라자 지하주차장 진입 후 진행
오후5시 새봄타워 (하나를 대행사에 인계후 종료)`);
    expect(result.stops).toHaveLength(3);
    expect(result.stops[0]).toMatchObject({ lines: [1, 2, 3], people: ['도윤실장님', '김하나', '박작가'] });
    expect(JSON.stringify(result)).not.toContain('010');
    expect(result.memos.join(' ')).toContain('발렛');
  });

  it('10. 항공편과 차량 시각을 날짜별로 분리', () => {
    const { stops, flights, missing } = success(`1/16(토) 08:05 터미널2 출국
대한항공 KE1234
>05:00 은행나무에서 픽업

1/20(수) 06:55 터미널2 입국
대한항공 KE1235
>07:10 픽업 요청`);
    expect(stops.map(s => s.timeHint)).toEqual(['05:00', '', '07:10']);
    expect(stops[0].placeKey).toBe('tree');
    expect(stops[1]).toMatchObject({ personOrPlace: '인천공항 T2', action: 'dropoff' });
    expect(stops[2]).toMatchObject({ action: 'pickup', lines: [4, 6] });
    expect(flights).toEqual([
      { flightNo: 'KE1234', timeHint: '08:05', dateHint: '1/16(토)' },
      { flightNo: 'KE1235', timeHint: '06:55', dateHint: '1/20(수)' },
    ]);
    expect(missing).toEqual(['destination']);
  });

  it('11. 괄호 안 순서와 공항 도착', () => {
    const { stops } = success(`1/21(목)
오전 9시 30분 출발 (은행나무 > 별빛)
오전 10시 30분 도착 요망(인천공항 터미널2)`);
    expect(stops.map(s => s.placeKey || s.personOrPlace)).toEqual(['tree', 'star', '인천공항 T2']);
    expect(stops.map(s => s.timeHint)).toEqual(['오전 9시 30분', '', '오전 10시 30분']);
  });

  it('12. 도착과 같은 곳 재출발', () => {
    const { stops } = success(`1/22 하늘샵 11:00 out -> 11:30 새봄호텔 drop
새봄호텔 14:00 out -> 하늘샵(하나) drop -> 은행나무 drop(도윤)`);
    expect(stops.map(s => s.timeHint)).toEqual(['11:00', '11:30~14:00', '', '']);
    expect(stops[1].lines).toEqual([0, 1]);
    expect(stops.slice(2).map(s => s.people)).toEqual([['하나'], ['도윤']]);
  });

  it('13. 종료 범위의 늦은 시각', () => {
    const { stops } = success(`1/23(토)
10:20am 출발: 강남구 가온로146길 27-5
10:45am도착: 성동구 다솜로7길 22-5
11:20~30am 내외 종료
송파구 나래로 1109`);
    expect(stops).toHaveLength(3);
    expect(splitTimeRange(stops[1].timeHint).map(readScheduleTime)).toEqual(['10:45', '11:30']);
  });

  it('14. 행사 시작과 사람 미정은 메모', () => {
    const { stops, memos } = success(`1/24(일)
12:15 은행나무(이사님/도윤실장님 픽업)
12:40 하늘샵(하나 픽업+촬영팀1인 미정)
13:10 새봄백화점 (행사 13:30 시작)
14:10 종료
>은행나무
>서초구 누리대로 72`);
    expect(stops[0].people).toEqual(['이사님', '도윤실장님']);
    expect(stops[2].timeHint).toBe('13:10~14:10');
    expect(memos.join(' ')).toContain('13:30');
    expect(memos.join(' ')).toContain('미정');
  });

  it('15. 날짜 없는 일정과 한 줄의 종료 및 하차', () => {
    const { stops, missing } = success(`11:00 하늘샵 김하나, 이도윤실장 픽업
11:30 장소 : 다솜로 45-1 새봄스토어
12:00 종료후 하나집(영등포구 누리로 108-6)`);
    expect(missing).toEqual(['date']);
    expect(stops[0].people).toEqual(['김하나', '이도윤실장']);
    expect(stops[1].timeHint).toBe('11:30~12:00');
    expect(stops[2].addressHint).toBe('영등포구 누리로 108-6');
  });

  it('16. 상의, 가정, 모호한 이름, 취소, 역순', () => {
    for (const text of [
      '2시 20분 하늘샵에서 픽업하는걸로 잡을게요\n14:20 하늘샵 > 15:00 가온관',
      '하늘샵에서 10:00 출발한다고 가정하면',
      '1/8\n10:00 새봄홀 김하나 픽업',
      '1/8\n10:00 하늘샵 픽업 (취소)',
      '1/8\n15:00 은행나무\n14:20 하늘샵',
    ]) expect(read(text)).toMatchObject({ ok: false });
  });

  it('17. 어느 줄도 조용히 버리지 않는다', () => {
    const lines = first.split('\n');
    for (const i of lines.keys()) {
      const changed = lines.map((line, n) => i === n ? '알수없는글' : line);
      expect(read(changed.join('\n')), String(i)).toMatchObject({ ok: false });
    }
  });
});

describe('조금만 달라도 글 전체를 넘긴다', () => {
  it('전화번호 양쪽의 번지, 편명, 금액과 긴 숫자는 그대로 둔다', () => {
    const result = read('09:00 보라로 102 01000000000 픽업\nZZ102 01000000000');
    expect(result).toMatchObject({ ok: true, stops: [{ addressHint: '보라로 102' }], flights: [{ flightNo: 'ZZ102' }] });
    expect(cleanPasteNote('ZZ102 01000000000 12000원 010000000001')).toBe('ZZ102  12000원 010000000001');
    expect(cleanPasteNote('ZZ02 010-0000-0000')).toBe('ZZ02 ');
  });
  it('종료 괄호는 바로 앞에서 바로 다음 곳으로 가야 한다', () => {
    const line = '09:00 별빛 픽업\n10:00 하늘샵 도착\n13:00 일정 종료 (하늘샵 → 별빛)';
    expect(read(line).ok).toBe(false);
    expect(read(line + '\n>은행나무\n>별빛').ok).toBe(false);
    expect(read(line.replace('하늘샵 →', '은행나무 →') + '\n>별빛').ok).toBe(false);
    expect(read(line + '\n>별빛').ok).toBe(true);
  });
  it('앞에서 탄 곳이 괄호에 다시 나와도 귀가 정류장을 생략할 수 없다', () => {
    const trip = '1/8\n09:00 은행나무 픽업\n10:00 하늘샵 도착\n13:00 일정 종료 (하늘샵 → 은행나무)';
    expect(read(trip).ok).toBe(false);
    expect(read(trip + '\n>양천구 다온로 30').ok).toBe(false);
    expect(read(trip + '\n>은행나무').ok).toBe(true);
  });
  it('동네가 맞는지 모를 때만 바로 다음에 적힌 주소를 쓴다', () => {
    const trip = '10:00 하늘샵 도착\n13:00 일정 종료 (하늘샵 → 다온동)';
    expect(read(trip).ok).toBe(false);
    expect(read(trip + '\n>은행나무').ok).toBe(false);
    expect(read(trip + '\n>양천구 다온동 30').ok).toBe(true);
    for (const address of ['나래동 30', '가온읍 새봄로 30', '누리면 바다로 30', '모래리 30', '누리로1가 30']) {
      expect(read(trip + '\n>' + address).ok).toBe(false);
    }
    const road = trip + '\n>양천구 다온로 30';
    expect(read(road.replace('다온동', '양천구')).ok).toBe(true);
    expect(read(road.replace('하늘샵 →', '별빛 →')).ok).toBe(false);
    expect(read(road.replace('다온동', '김포공항')).ok).toBe(false);
    expect(read(road.replace('다온동', '새봄공원') + '\n>새봄공원').ok).toBe(false);
    expect(readByShape(road, { todayIso, places: [...places, { key: 'other', name: '다온동', address: '나래동 30' }] }).ok).toBe(false);
  });
  it('공항과 글에 적힌 시설은 바로 다음 곳과 일치해야 한다', () => {
    const trip = '10:00 하늘샵 도착\n13:00 일정 종료 (하늘샵 → 김포공항)';
    expect(read(trip + '\n>인천공항\n>김포공항').ok).toBe(false);
    expect(read(trip + '\n>김포공항').ok).toBe(true);
    expect(read(trip.replace('김포공항', '새봄공원') + '\n>새봄공원').ok).toBe(true);
  });
  it('점 없는 동네는 같은 단위의 주소와 대조하고, 판단할 수 없을 때만 묻는다', () => {
    const check = (label: string, address: string) => readByShape('09:00 ' + label + ' 픽업', {
      todayIso, places: [{ ...places[0], address }],
    });
    expect(check('하늘샵청담', '서울 강남구 역삼동 8').ok).toBe(false);
    expect(check('하늘샵청담', '서울 강남구 가온로 8 (역삼동)').ok).toBe(false);
    expect(check('하늘샵송파구', places[0].address).ok).toBe(false);
    const proven = check('하늘샵청담', '서울 강남구 청담동 8');
    expect(proven.ok && !proven.stops[0].searchGuessed).toBe(true);
    expect(check('하늘샵 성수동점', places[0].address).ok).toBe(false);
    expect(check('하늘샵청담점', places[0].address).ok).toBe(false);
  });
  it('주소에 있는 동네이거나 별명 전체가 맞아야 지점을 고른다', () => {
    const text = '09:00 구름샵 모래동점 픽업';
    const shop = { key: 'cloud', name: '구름샵', address: '자갈동 8' };
    const check = (extra = {}) => readByShape(text, { todayIso, places: [{ ...shop, ...extra }] }).ok;
    expect(check()).toBe(false);
    expect(check({ address: '모래동 8' })).toBe(true);
    expect(check({ aliases: ['구름샵 모래동점'] })).toBe(true);
  });
  it('장소 뒤 괄호는 지점·동네·문·건물도 괄호 없이 썼을 때처럼 확인한다', () => {
    for (const detail of ['모래동점', '모래동', '서문', '오피스텔', '달빛점', '빌딩', '누리빌라']) {
      const plain = read('09:00 하늘샵 ' + detail + ' 픽업');
      const bracket = read('09:00 하늘샵(' + detail + ') 픽업');
      expect(bracket.ok).toBe(plain.ok);
      if (bracket.ok) expect(bracket.stops[0]).toMatchObject({ personOrPlace: '하늘샵 ' + detail, people: [] });
    }
  });
  it('괄호까지 맞는 별명을 먼저 찾고, 지점을 사람으로 읽지 않는다', () => {
    const branch = { key: 'east', name: '하늘샵 동쪽점', aliases: ['하늘샵 성수'], address: '성수동 8' };
    const pick = (word: string) => readByShape('09:00 하늘샵(' + word + ') 픽업', { todayIso, places: [...places, branch] });
    expect(pick('성수')).toMatchObject({ ok: true, stops: [{ placeKey: 'east', people: [] }] });
    expect(pick('모래')).toMatchObject({ ok: true, stops: [{ unconfirmedPeople: ['모래'] }] });
    expect(success('09:00 하늘샵(잠실) 픽업').stops[0]).toMatchObject({ unconfirmedPeople: ['잠실'] });
    expect(success('09:00 하늘샵(하나) drop').stops[0].people).toEqual(['하나']);
  });
  it('끝 숫자가 시와 분 둘 다 될 수 있으면 분으로 늘리지 않는다', () => {
    for (const hint of ['9:00~11am', '9:00~01pm', '9:00~12pm']) {
      expect(timeTokens(hint)).toEqual(hint.split('~'));
      expect(read(hint + ' 하늘샵').ok).toBe(false);
    }
  });
  it('단독 종료 뒤에 다음 시각이 이어지면 넘긴다', () => {
    const trip = '09:00 별빛 픽업\n10:00 하늘샵 도착\n종료';
    expect(read(trip).ok).toBe(true);
    expect(read(trip + '\n18:00 은행나무 도착').ok).toBe(false);
  });
  it('업무 날짜를 운행일로 잡지 않는다', () => {
    for (const word of ['신청마감', '회신', '작성', '신청', '접수', '접수일']) {
      expect(read(word + ' 1월 5일\n09:00 별빛 픽업').ok).toBe(false);
    }
  });
  it.each([
    '12:30 새봄백화점 도착 (하나픽업-다솜동 12번지로 출발)',
    '14:00 일정 종료예정 (새봄공원 → 별빛)',
    '뜻 모를 한 줄', '12:30', '1/9 1/10 12:30 별빛', '12:30 미등록장소', '12:30 하늘샵 13:20',
    '12:30 하늘샵 (14:00)', '12:30 하늘샵 변경', '1/9', '12:30 하늘샵 >', '12:30 하늘샵, 별빛',
    '12:30 새봄홀', '12:30 하늘샵 (별빛 픽업)', '12:30 하늘샵 새봄 픽업', '12:30 하늘샵_내일',
    '9:00 하늘샵', '12:30 하늘샵\n11:00 별빛', '하늘샵\n11:00 별빛 out', '12:68 하늘샵',
    '1/9\n1/10\n12:30 별빛', '1/9 12:30 하늘샵 1/10', '1월9일 1월10일', '2/30 12:30 별빛',
    '12:30 새봄호텔 도착\n송파구 나래동 103-9', '11:30 종료\n>은행나무, 미등록장소 드랍',
    '12:30 출발 (은행나무 > 별빛 > )', '1/20(수) 06:55 터미널2 입국\n>05:00 픽업 요청',
  ])('%s', line => {
    const result = read('1/8\n10:05 은행나무\n' + line);
    expect(result).toEqual({ ok: false, why: expect.stringMatching(/^(line|time|order|change|none)$/) });
  });
  it('같은 별명이 서로 다른 두 장소에 있으면 선택하지 않는다', () => {
    const duplicate = { ...book[0], key: 'other' };
    expect(readByShape('1/8\n10:00 하늘샵', { todayIso, places: [...book, duplicate] })).toMatchObject({ ok: false });
    expect(readByShape('1/8\n10:00 하늘샵청담', { todayIso, places: [...book, duplicate] })).toMatchObject({ ok: false });
  });
});

describe('빠진 정보와 적힌 정보 구분', () => {
  it('출국 시각만 있으면 타는 곳과 시각이 빠진다', () => {
    const { stops, missing, memos } = success('1/16(토) 08:05 터미널2 출국');
    expect(stops[0].timeHint).toBe('');
    expect(missing).toEqual(['origin', 'start']);
    expect(memos.join(' ')).toContain('08:05');
  });
  it('공항 대기는 차량 시각이다', () => {
    const { stops, missing } = success('1/20(수)\n오전 10시 30분 내외 대기 요청(인천공항 터미널2)');
    expect(stops[0]).toMatchObject({ action: 'pickup', timeHint: '오전 10시 30분', timeUnclear: true });
    expect(missing).toEqual(['destination']);
  });
  it('원문 주소가 별명보다 우선이고 전화번호는 원문에서도 지운다', () => {
    const result = read('1/8\n10:05 은행나무(송파구 나래동 103-9) 010-0000-0000');
    expect(result.ok).toBe(true);
    expect(result.stops?.[0].addressHint).toBe('송파구 나래동 103-9');
    expect(result.stops?.[0]).not.toHaveProperty('placeKey');
    expect(JSON.stringify(result)).not.toContain('010');
  });
  it('쉼표 양쪽이 모두 확실하면 두 곳을 순서대로 남긴다', () => {
    const { stops } = success('1/8\n10:05 하늘샵\n11:30 종료\n>은행나무, 송파구 나래동 103-9 드랍');
    expect(stops.map(s => s.action)).toEqual(['via', 'dropoff', 'dropoff']);
    expect(stops[1].placeKey).toBe('tree');
    expect(stops[2].addressHint).toBe('송파구 나래동 103-9');
  });
  it('장소 없는 메모만으로는 일정을 만들지 않는다', () => {
    expect(read('(매니저동행)')).toEqual({ ok: false, why: 'none' });
  });
});
