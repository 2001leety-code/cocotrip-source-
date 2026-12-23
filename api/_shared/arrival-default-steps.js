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
const EST_MIN = [35, 10, 5, 5, 0];
const NUMBERS = ['t_money_card_cost_krw', 't_money_recommended_load_krw', 'recommended_cash_krw'];

/** @param {any[]} written 저장된 단계(숫자와 서버 교통편만 가져온다) @param {string} [language] @returns {any[]} */
export function defaultArrivalSteps(written, language = 'en') {
  const steps = Array.isArray(written) ? written.filter((step) => step && typeof step === 'object') : [];
  return (TEXT[language] || TEXT.en).map(([title, description], i) => {
    /** @type {any} */
    const out = { step: i + 1, title, description, est_min: EST_MIN[i] };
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
