// 손님이 적은 편명을 읽고 견주는 곳은 여기 하나다(5단계 · 결제 화면 · 예약 메모).
//   적는 모양의 차이는 보지 않는다: 띄어쓰기·하이픈·대소문자·전각 글자, 앞자리 0(KE085 = KE85), 두 편을 나누는 기호(, 、 / & + 띄어쓰기 …).
//   글자와 숫자가 아닌 것은 모두 나누는 기호로 보고, 항공사 코드만 떨어져 있으면(KE 085 · 7C-101) 뒤 숫자와 붙인다.
//
// 이 판단이 틀려도 손님이 적은 도착 시각은 지우지 않는다(2026-12-23). 전에는 "다른 비행기"면 지웠는데, 편명을 적는 꼴은 끝이 없어
//   같은 비행기인데 지워지는 일이 거듭 나왔다. 이제 시각은 남기고 다시 확인해 달라고 보여 준다 → 잘못 봐도 안내 한 줄이 더 보일 뿐이다.
const CARRIER = '[A-Z]{3}|[A-Z][A-Z0-9]|[0-9][A-Z]'; // KAL · KE·B6 · 7C
const CARRIER_ONLY = new RegExp(`^(?:${CARRIER})$`);
const FLIGHT = new RegExp(`^(${CARRIER})0*(\\d{1,4}[A-Z]?)$`);

function read(typed?: string): { key: string; hasFlight: boolean } {
  const words = (typed || '').normalize('NFKC').toUpperCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const joined: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    if (CARRIER_ONLY.test(words[i]) && /^\d{1,5}[A-Z]?$/.test(words[i + 1] || '')) { joined.push(words[i] + words[i + 1]); i += 1; }
    else joined.push(words[i]);
  }
  let hasFlight = false;
  const key = joined.map((word) => {
    const m = FLIGHT.exec(word);
    if (!m) return word; // 읽을 수 없는 글자는 적은 그대로 견준다
    hasFlight = true;
    return ` ${m[1]} ${m[2]} `;
  }).join('');
  return { key, hasFlight };
}

export function sameFlight(a?: string, b?: string): boolean {
  return read(a).key === read(b).key;
}

/** 운항 번호까지 적었는가. 비었거나 항공사 코드만 적은 것(KE · 7C)은 아직 적는 중이다. */
export function hasFlightNumber(typed?: string): boolean {
  const { key, hasFlight } = read(typed);
  return hasFlight || /\d{3}/.test(key);
}

/** 도착 시각을 적은 뒤에 편명이 다른 비행기로 바뀌었는가 → 시각을 다시 확인해야 한다. */
export function arrivalNeedsCheck(state: { flightArrivalTime?: string; flightArrivalFor?: string; airport?: { flightNumber?: string } }): boolean {
  const now = state.airport && state.airport.flightNumber;
  return !!state.flightArrivalTime && hasFlightNumber(state.flightArrivalFor) && hasFlightNumber(now) && !sameFlight(state.flightArrivalFor, now);
}
