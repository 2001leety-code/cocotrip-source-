// 올인원 패스 6일 — 짜여진 코스의 일정과 값(운영자 2026-12-23).
// 값은 pricing_spec.json 의 all_in_one_pass 에서만 바꾼다(운영자 2026-12-24: 6명이면 한 사람 790달러).
// 합계 = 이 코스의 찻값(차터 계산식과 별개) + 가이드 하루 값 × 6일 + 입장권 한 사람 20달러.
// 자유 코스는 여기 값이 없다 — 손님이 고른 거리로 /charter 가 계산한다.
import spec from './pricing_spec.json';
import type { I18nString } from './tours';
import { vehiclePassengerCap } from '@/components/charter/vehicleInfo';
import { charterUsdFromKrw } from '@/lib/charterUsd';
import { placeFeeKrw } from '../../api/_shared/place-facts.js';

export const PASS_PATH = '/tours/all-in-one-pass';

export const PASS_PRICING = {
  days: spec.all_in_one_pass.days,
  /** 6일 동안의 차와 기사님, 기름값, 통행료, 주차비(달러). */
  vehicleUsd: spec.all_in_one_pass.vehicle_usd,
  guideKrwPerDay: spec.extra_charges.licensed_guide_per_day,
  ticketsUsdPerGuest: spec.all_in_one_pass.tickets_usd_per_guest,
  /** 한 사람 값을 말할 때의 기준 인원. */
  exampleGuests: spec.all_in_one_pass.example_guests,
  /** 가이드가 차에서 쓰는 자리. */
  guideSeats: 1,
  /** 9인승에 싣는 28인치 캐리어. 넘으면 쏠라티 리무진. */
  vanSuitcases: 6,
} as const;

/** 쏠라티 리무진 11인승: 기사와 가이드를 빼면 손님 9명. 이보다 많은 손님이나 캐리어는 견적으로 보낸다. */
export const PASS_MAX_GUESTS = spec.all_in_one_pass.solati_max_guests;
export const PASS_MAX_BAGS = spec.all_in_one_pass.solati_max_large_suitcases;

export interface PassQuote {
  /** 쏠라티 리무진은 이 코스에만 있다. 차터의 차 목록(스프린터)과 섞지 않는다. */
  vehicle: 'staria_9' | 'solati';
  carUsd: number;
  guideUsd: number;
  ticketsUsd: number;
  totalUsd: number;
  perGuestUsd: number;
}

export function passQuote(guests: number, suitcases: number): PassQuote {
  const van = guests + PASS_PRICING.guideSeats <= vehiclePassengerCap('staria_9') && suitcases <= PASS_PRICING.vanSuitcases;
  const vehicle = van ? 'staria_9' : 'solati';
  const carUsd = PASS_PRICING.vehicleUsd[vehicle];
  const guideUsd = charterUsdFromKrw(PASS_PRICING.guideKrwPerDay * PASS_PRICING.days);
  const ticketsUsd = PASS_PRICING.ticketsUsdPerGuest * guests;
  const totalUsd = carUsd + guideUsd + ticketsUsd;
  return { vehicle, carUsd, guideUsd, ticketsUsd, totalUsd, perGuestUsd: Math.ceil(totalUsd / guests) };
}

/** 입장권 값은 입장료 한 목록(place-facts.js)에서 읽는다. 목록에 없으면 0 이 되고 테스트가 잡는다. */
const ticket = (place: string): number => placeFeeKrw(place) || 0;

export interface PassStop {
  time: string;
  name: I18nString;
  /** 머무는 시간(분). 출발·호텔 도착은 없다. */
  stay?: number;
  /** 어른 입장료(원). 있으면 "입장권 포함"으로 보인다. */
  ticketKrw?: number;
  /** 밥값은 손님이 낸다. */
  meal?: true;
  /** 공식 안내에 나온 공사·휴무. 끝나면 지운다. */
  note?: I18nString;
}

export interface PassDay {
  city: I18nString;
  /** 그날 밤 묵는 도시. 마지막 날은 없다. */
  stay?: 'seoul' | 'danyang' | 'jeonju' | 'gyeongju';
  stops: PassStop[];
}

const n = (ko: string, en: string, ja: string, zh: string): I18nString => ({ ko, en, ja, zh });

export const PASS_CITIES = {
  seoul: n('서울', 'Seoul', 'ソウル', '首尔'),
  danyang: n('단양', 'Danyang', '丹陽', '丹阳'),
  jeonju: n('전주', 'Jeonju', '全州', '全州'),
  gyeongju: n('경주', 'Gyeongju', '慶州', '庆州'),
  busan: n('부산', 'Busan', '釜山', '釜山'),
  incheon: n('인천', 'Incheon', '仁川', '仁川'),
  chuncheon: n('춘천', 'Chuncheon', '春川', '春川'),
} as const;
export type PassCity = keyof typeof PASS_CITIES;

/** 묵는 도시 순서와 밤 수. 부산은 여행이 끝난 뒤 더 묵는 손님만. */
export const PASS_NIGHTS: ReadonlyArray<{ city: PassCity; nights: number }> = [
  { city: 'seoul', nights: 2 }, { city: 'danyang', nights: 1 }, { city: 'jeonju', nights: 1 },
  { city: 'gyeongju', nights: 1 }, { city: 'busan', nights: 0 },
];

/** 자유 코스의 호텔 바로가기. 묵는 도시는 손님이 정하므로 밤 수를 말하지 않는다. */
export const FREE_HOTEL_CITIES: readonly PassCity[] = ['seoul', 'incheon', 'chuncheon', 'danyang', 'jeonju', 'gyeongju', 'busan'];

const hotel = (time: string, city: PassCity): PassStop => ({
  time,
  name: n(`${PASS_CITIES[city].ko} 호텔 도착`, `Arrive at your hotel in ${PASS_CITIES[city].en}`, `${PASS_CITIES[city].ja}のホテルに到着`, `抵达${PASS_CITIES[city].zh}的酒店`),
});

export const PASS_DAYS: readonly PassDay[] = [
  {
    city: PASS_CITIES.seoul, stay: 'seoul',
    stops: [
      { time: '09:30', stay: 90, ticketKrw: ticket('경복궁'), name: n('경복궁과 수문장 교대식', 'Gyeongbokgung Palace and the guard-changing ceremony', '景福宮と守門将交代式', '景福宫与守门将换岗仪式') },
      { time: '11:15', stay: 60, name: n('북촌한옥마을', 'Bukchon Hanok Village', '北村韓屋村', '北村韩屋村') },
      { time: '12:30', stay: 120, meal: true, name: n('인사동에서 점심', 'Lunch in Insadong', '仁寺洞でランチ', '仁寺洞午餐') },
      { time: '15:00', stay: 120, name: n('명동 쇼핑', 'Myeongdong shopping', '明洞ショッピング', '明洞购物') },
      hotel('17:30', 'seoul'),
    ],
  },
  {
    city: PASS_CITIES.seoul, stay: 'seoul',
    stops: [
      { time: '11:00', stay: 120, meal: true, name: n('홍대·연남동에서 점심', 'Hongdae and Yeonnam, with lunch', '弘大・延南洞とランチ', '弘大、延南洞与午餐') },
      { time: '13:45', stay: 120, name: n('성수동 골목', 'Seongsu neighborhood', '聖水洞', '圣水洞') },
      { time: '16:00', stay: 60, name: n('서울숲과 한강', 'Seoul Forest and the Han River', 'ソウルの森と漢江', '首尔林与汉江') },
      { time: '17:45', stay: 75, meal: true, name: n('광장시장에서 저녁', 'Dinner at Gwangjang Market', '広蔵市場で夕食', '广藏市场晚餐') },
      { time: '19:30', stay: 40, name: n('반포한강공원 야경', 'Night view at Banpo Hangang Park', '盤浦漢江公園の夜景', '盘浦汉江公园夜景') },
      hotel('20:30', 'seoul'),
    ],
  },
  {
    city: PASS_CITIES.danyang, stay: 'danyang',
    stops: [
      { time: '08:30', name: n('서울 출발', 'Leave Seoul', 'ソウルを出発', '从首尔出发') },
      { time: '11:45', stay: 45, name: n('도담삼봉', 'Dodamsambong Peaks', '島潭三峰', '岛潭三峰') },
      { time: '12:45', stay: 60, meal: true, name: n('단양 마늘정식 점심', 'Lunch: Danyang garlic set meal', '丹陽名物にんにく定食のランチ', '丹阳大蒜套餐午餐') },
      { time: '14:00', stay: 80, ticketKrw: ticket('만천하스카이워크'), name: n('만천하스카이워크', 'Mancheonha Skywalk', '満天下スカイウォーク', '满天下天空步道') },
      { time: '15:45', stay: 60, ticketKrw: ticket('고수동굴'), name: n('고수동굴', 'Gosu Cave', '古藪洞窟', '古薮洞窟') },
      hotel('17:00', 'danyang'),
    ],
  },
  {
    city: PASS_CITIES.jeonju, stay: 'jeonju',
    stops: [
      { time: '09:00', name: n('단양 출발', 'Leave Danyang', '丹陽を出発', '从丹阳出发') },
      { time: '12:30', stay: 75, meal: true, name: n('전주비빔밥 점심', 'Lunch: Jeonju bibimbap', '全州ビビンバのランチ', '全州拌饭午餐') },
      { time: '14:00', stay: 75, ticketKrw: ticket('경기전'), name: n('경기전과 전동성당', 'Gyeonggijeon Shrine and Jeondong Cathedral', '慶基殿と殿洞聖堂', '庆基殿与殿洞圣堂'),
        // 전주시 어진박물관 공지(2026-12-23 확인): 정전 공사 "26.03.26. ~ 27년(세부일정 추후 안내)".
        note: n('본전은 2027년까지 공사 중이고 나머지는 볼 수 있어요', 'The main hall is under repair into 2027; the rest is open', '本殿は2027年まで補修中、ほかは見学できます', '正殿维修至2027年，其他区域开放') },
      { time: '15:25', stay: 80, name: n('전주한옥마을', 'Jeonju Hanok Village', '全州韓屋村', '全州韩屋村') },
      { time: '16:55', stay: 25, name: n('오목대 전망', 'Omokdae viewpoint', '梧木台の眺め', '梧木台观景') },
      hotel('17:30', 'jeonju'),
    ],
  },
  {
    city: PASS_CITIES.gyeongju, stay: 'gyeongju',
    stops: [
      { time: '09:00', name: n('전주 출발', 'Leave Jeonju', '全州を出発', '从全州出发') },
      { time: '12:30', stay: 50, meal: true, name: n('불국사 근처에서 점심', 'Lunch near Bulguksa Temple', '仏国寺の近くでランチ', '佛国寺附近午餐') },
      { time: '13:30', stay: 90, name: n('불국사', 'Bulguksa Temple', '仏国寺', '佛国寺') },
      { time: '15:30', stay: 80, ticketKrw: ticket('대릉원·천마총'), name: n('대릉원 천마총과 첨성대', 'Daereungwon, Cheonmachong Tomb and Cheomseongdae', '大陵苑の天馬塚と瞻星台', '大陵苑天马冢与瞻星台') },
      { time: '17:00', stay: 45, name: n('황리단길', 'Hwangnidan-gil street', '皇理団キル', '皇理团街') },
      { time: '18:00', stay: 45, ticketKrw: ticket('동궁과 월지 (안압지)'), name: n('동궁과 월지', 'Donggung Palace and Wolji Pond', '東宮と月池', '东宫与月池') },
      hotel('19:00', 'gyeongju'),
    ],
  },
  {
    city: PASS_CITIES.busan,
    stops: [
      { time: '09:30', name: n('경주 출발', 'Leave Gyeongju', '慶州を出発', '从庆州出发') },
      { time: '10:45', stay: 60, name: n('해동용궁사', 'Haedong Yonggungsa Temple', '海東龍宮寺', '海东龙宫寺') },
      { time: '12:15', stay: 90, meal: true, name: n('해운대에서 점심', 'Haeundae Beach, with lunch', '海雲台とランチ', '海云台与午餐') },
      { time: '14:45', stay: 75, name: n('감천문화마을', 'Gamcheon Culture Village', '甘川文化村', '甘川文化村') },
      { time: '16:15', stay: 75, name: n('자갈치시장과 국제시장', 'Jagalchi and Gukje Markets', 'チャガルチ市場と国際市場', '札嘎其市场与国际市场') },
      // 셋 가운데 가장 먼 김해공항까지 40분(pricing_spec 의 부산 공항 이동 시간).
      { time: '18:10', name: n('부산 호텔, 부산역, 김해공항 중 한 곳에 내려 드려요', 'Drop-off at one place: a Busan hotel, Busan Station or Gimhae Airport', '釜山のホテル、釜山駅、金海空港のいずれか1か所で解散', '在釜山酒店、釜山站或金海机场中的一处下车') },
    ],
  },
];
