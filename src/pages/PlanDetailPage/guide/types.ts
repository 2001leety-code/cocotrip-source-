// 하루 안내(손님 플랜의 새 화면)가 그리는 자료. 저장된 플랜을 그대로 그리지 않고, model.ts 가 이 모양으로 바꾼 것만 그린다.
// 모르는 값은 null — 화면은 그 자리를 비우고 지어내지 않는다.

export type GuideLang = 'en' | 'ko' | 'ja' | 'zh';

export interface GuidePhoto {
  /** 큰 화면용 주소와 크기(px). */
  src: string;
  width: number;
  height: number;
  /** 단추·수첩에 쓰는 작은 주소. */
  small: string;
  /** 사진에서 꼭 보여야 할 곳(0~1). */
  focus: [number, number];
  /** 출처 글. 사진을 크게 보여 주는 화면에 적는다. */
  credit: string;
  /** full = 화면 가득, print = 원본이 작아 인화 사진처럼. */
  fit: 'full' | 'print';
}

export type GuideKind = 'place' | 'eat' | 'cafe' | 'stay' | 'airport';
export type GuideAct = 'see' | 'walk' | 'shop' | 'eat' | 'rest';

export interface GuidePlace {
  /** 저장·되돌아오기에 쓰는 바뀌지 않는 이름. */
  key: string;
  kind: GuideKind;
  act: GuideAct;
  /** 손님 말 이름. 손님 말 이름이 없으면 한글 이름. */
  name: string;
  /** 단추와 수첩에 쓰는 짧은 이름. */
  short: string;
  /** 택시 카드와 지도 검색에 쓰는 한글 이름. 가린 곳(공유 플랜의 숙소, 정해지지 않은 식당)은 빈 글 = 카드 없음. */
  nameKo: string;
  /** 도착 시각("9:30 am" 처럼 손님 말로). */
  time: string | null;
  /** 떠나는 시각. */
  until: string | null;
  lat: number | null;
  lng: number | null;
  addressKo: string | null;
  photo: GuidePhoto | null;
  /** 화면에 바로 보이는 줄. 두 줄까지. */
  rows: { label: string; value: string }[];
  /** 더 보기 종이에 나오는 글(입장료, 예약, 긴 안내). 없으면 빈 배열. */
  more: { label: string; value: string }[];
  /** 주문하기 전에 꼭 봐야 할 말(가린 식당, 인증 아님, 알레르기 주의). 첫 화면에 그대로 보인다. */
  alert: string | null;
  /** 먹는 곳에서 가리키며 할 말. 가린 식당은 null. */
  say: { ko: string; sound: string; meaning: string } | null;
}

/** walk = 걷기, transit = 지하철·버스, ride = 택시(손님이 부름), driver = 우리 차(기사님이 옴), train = 도시 사이, none = 길 자료 없음 */
export type GuideMode = 'walk' | 'transit' | 'ride' | 'driver' | 'train' | 'none';

export interface GuideStep {
  kind: 'walk' | 'subway' | 'bus' | 'train';
  /** "3", "분당", "472" 처럼 노선 이름. */
  line: string | null;
  /** 노선 색(#rrggbb). */
  color: string | null;
  from: string | null;
  to: string | null;
  exit: string | null;
  minutes: number | null;
}

/** 지도에 그릴 길 한 조각. 좌표는 [경도, 위도]. path 를 모르면 null(화면이 거리 자료로 찾거나 곧은 점선으로 잇는다). */
export interface GuideWay {
  kind: 'walk' | 'subway' | 'bus';
  line: string | null;
  color: string | null;
  from: string | null;
  to: string | null;
  exit: string | null;
  path: [number, number][] | null;
  start: [number, number] | null;
  end: [number, number] | null;
}

export interface GuideLeg {
  mode: GuideMode;
  minutes: number | null;
  /** 짐작한 시간이면 true — 화면에 "약"을 붙인다. */
  estimated: boolean;
  steps: GuideStep[];
  /** 떠나는 곳(앞 장소나 숙소). 모르면 없음 = 지도를 그리지 않는다. */
  start?: [number, number];
  /** 지도에 그릴 길. steps 와 달리 줄이지 않는다. */
  ways?: GuideWay[];
  /** 걷기는 네이버가 먼저, 지하철·버스는 구글이 먼저. 좌표를 모르면 null. */
  naverUrl: string | null;
  googleUrl: string | null;
  /** 지금 있는 곳에서 찾는 링크. 순서를 건너뛰어 앞 장소를 모를 때 쓴다. */
  fromHere: { naverUrl: string | null; googleUrl: string | null };
  /** 기차·비행기·버스를 타러 가는 곳(역, 공항). 이름을 모르면 null = 단추 없음. */
  boarding?: { name: string; naverUrl: string | null; googleUrl: string | null } | null;
  /** 도시 사이 기차: 역과 시각. */
  train: { from: string; to: string; depart: string | null; arrive: string | null } | null;
  /** 도시 사이를 기차가 아닌 비행기·버스로 갈 때만. 이때 mode 는 none 이다. */
  move?: { by: 'plane' | 'bus'; from: string; to: string; depart: string | null; arrive: string | null };
}

export interface GuideDay {
  /** 0부터. */
  index: number;
  date: string | null;
  /** "Thursday in Seoul" 처럼 손님 말. */
  title: string;
  /** "Thu 15 Apr" 처럼. 날짜를 모르면 "Day 2". */
  label: string;
  places: GuidePlace[];
  /** legs[i] = places[i] 로 가는 길. */
  legs: GuideLeg[];
  /** 마지막 곳에서 숙소로 돌아가는 길. 숙소를 모르면 null. */
  home: { place: GuidePlace; leg: GuideLeg } | null;
}

export interface GuidePlan {
  planId: string;
  lang: GuideLang;
  /** 보는 기한의 짧은 글("2월 10일까지 보기"). 기한이 없는 플랜에는 없다. */
  until?: string;
  days: GuideDay[];
}
