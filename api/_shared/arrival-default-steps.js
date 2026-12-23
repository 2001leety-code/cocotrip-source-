/**
 * 공항 도착 안내의 정해진 다섯 단계(네 언어). 식이 손님에게는 모델이 쓴 단계 글 대신 이것을 보인다(diet-dishes.js).
 * 순수 함수, 화면과 서버가 같이 쓴다. 숫자(걸리는 시간, 충전 금액)와 서버가 붙인 교통편은 원래 단계의 것을 그대로 쓴다.
 */
const TEXT = Object.freeze({
  ko: [
    ['입국 심사와 짐 찾기', '입국 심사를 받고 수하물 찾는 곳에서 짐을 찾으세요.'],
    ['유심 또는 와이파이', '공항 통신사 창구에서 유심이나 휴대용 와이파이를 받으세요.'],
    ['티머니 카드 사기', '공항 안 편의점에서 교통카드를 사서 충전하세요.'],
    ['현금과 카드', '공항 ATM 에서 쓸 만큼만 원화를 찾으세요. 가게는 대부분 카드를 받습니다.'],
    ['숙소로 이동', '인원과 짐에 맞는 교통편으로 숙소까지 가세요.'],
  ],
  en: [
    ['Immigration & Baggage', 'Go through immigration, then collect your bags at the carousel.'],
    ['Get Connected (SIM / Wi-Fi)', 'Pick up a SIM card or portable Wi-Fi at an airport kiosk.'],
    ['Get a T-money Card', 'Buy a transit card at a convenience store in the airport and load it.'],
    ['Cash & Cards', 'Withdraw a little Korean won from an airport ATM. Most stores accept cards.'],
    ['Get to Your Hotel', 'Take the transport that suits your group size and luggage.'],
  ],
  ja: [
    ['入国審査と荷物の受け取り', '入国審査を受けてから、手荷物受取所で荷物を受け取ってください。'],
    ['SIMまたはWi-Fi', '空港の通信会社カウンターでSIMカードかポケットWi-Fiを受け取ってください。'],
    ['T-moneyカードの購入', '空港内のコンビニで交通カードを買ってチャージしてください。'],
    ['現金とカード', '空港のATMで必要な分だけウォンを引き出してください。ほとんどの店でカードが使えます。'],
    ['宿泊先へ移動', '人数と荷物に合った交通手段で宿泊先へ向かってください。'],
  ],
  zh: [
    ['入境检查和取行李', '通过入境检查后，在行李转盘领取行李。'],
    ['SIM卡或Wi-Fi', '在机场的通信柜台领取SIM卡或随身Wi-Fi。'],
    ['购买T-money交通卡', '在机场内的便利店购买交通卡并充值。'],
    ['现金和银行卡', '在机场ATM取少量韩元即可，大多数商店可以刷卡。'],
    ['前往住宿', '根据人数和行李选择合适的交通方式前往住宿。'],
  ],
});
// 인천과 김포는 공항철도가 있다. 어느 편을 타는지 적힌 곳이 단계 글뿐일 때도 갈 길이 남게 한다.
const SEOUL_AIRPORT = Object.freeze({
  ko: '공항철도(AREX), 공항버스, 택시 가운데 인원과 짐에 맞는 것으로 숙소까지 가세요.',
  en: 'Take the airport railroad (AREX), an airport bus or a taxi, whichever suits your group size and luggage.',
  ja: '空港鉄道（AREX）、空港バス、タクシーの中から、人数と荷物に合ったもので宿泊先へ向かってください。',
  zh: '可乘坐机场铁路（AREX）、机场巴士或出租车，根据人数和行李选择合适的方式前往住宿。',
});
const EST_MIN = [35, 10, 5, 5, 0];
const NUMBERS = ['t_money_card_cost_krw', 't_money_recommended_load_krw', 'recommended_cash_krw'];

/** @param {any[]} written 저장된 단계(숫자와 서버 교통편만 가져온다) @param {string} [language]
 * @param {{airport?: string, hotelMin?: number}} [known] 일정에 따로 저장된 공항 이름과 숙소까지 걸리는 시간 @returns {any[]} */
export function defaultArrivalSteps(written, language = 'en', known = {}) {
  const steps = Array.isArray(written) ? written.filter((step) => step && typeof step === 'object') : [];
  return (TEXT[language] || TEXT.en).map(([title, description], i) => {
    /** @type {any} */
    const out = { step: i + 1, title, description, est_min: EST_MIN[i] };
    if (i === 4 && /ICN|GMP|인천|김포|Incheon|Gimpo/i.test(String(known.airport || ''))) out.description = SEOUL_AIRPORT[language] || SEOUL_AIRPORT.en;
    if (i === 4 && Number.isFinite(known.hotelMin)) out.est_min = known.hotelMin;
    if (i === 2 || i === 3) {
      for (const field of i === 2 ? NUMBERS.slice(0, 2) : NUMBERS.slice(2)) {
        const value = steps.map((step) => step[field]).find((v) => Number.isFinite(v));
        if (value !== undefined) out[field] = value;
      }
    }
    const transport = i === 4 && steps.map((step) => step.transport_to_hotel).find((v) => v && typeof v === 'object');
    if (transport) {
      out.transport_to_hotel = Object.fromEntries(Object.entries(transport).map(([key, option]) => (
        [key, option && typeof option === 'object' ? { ...option, instruction: '' } : option])));
    }
    return out;
  });
}

/** 도착 안내 한 벌에서 정해진 다섯 단계를 만든다. 숙소까지 걸리는 시간은 저장된 이동 칸의 값이고, 모르면 적지 않는다(0분이라고 하지 않는다).
 * @param {any} guide @param {string} [language] @param {any[]} [written] 숫자를 가져올 저장된 단계 @returns {any[]} */
export function arrivalStepsForGuide(guide, language = 'en', written = []) {
  const last = guide.steps[guide.steps.length - 1];
  const hotelMin = [guide.route_to_hotel?.est_min, guide.transport_to_hotel?.est_min, guide.transport_to_hotel?.duration_min, last?.est_min].find(Number.isFinite);
  const steps = defaultArrivalSteps(written, language, { airport: guide.airport, hotelMin });
  if (hotelMin === undefined) delete steps[4].est_min;
  return steps;
}
