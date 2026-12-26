/**
 * 손님 글이 밤 9시부터 새벽 6시 전 사이의 시각이나 심야를 말하는가 (en ko ja zh).
 * 쓰는 곳 = support-chat.js: "새벽 2시에 데리러 오나요"에 AI 가 공항 목록(AIR-1)만 고르면 심야 답(AIR-11)을 앞에 넣는다.
 *
 * 시각이 적혀 있으면 시각만 본다. "early morning at 8 am" 은 심야가 아니다. 시각이 없을 때만 심야라는 낱말을 본다.
 * 오전인지 오후인지 모르는 시각("3:30", "3시")은 세지 않는다.
 */
const CJK = { 一: 1, 二: 2, 两: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12 };
const NUMBER = '\\d{1,2}|十[一二]?|[一二两兩三四五六七八九]|열[한두]?|한|두|세|네|다섯|여섯|일곱|여덟|아홉';

// "2am", "10:05 am", "11.12 p.m.", also right after a colon ("Arrival:2am"). Not the 05 of 10:05, not the 2 of "T2 am I" or "gate 2 am I able".
const ENGLISH = /(?<![\p{L}\p{N}]|\d[:.])(\d{1,2})(?:[:.]([0-5]\d))? ?([ap])\.?m\b(?! i\b)/giu;
// "02:10", "23:40". One digit before the colon can be the afternoon.
const CLOCK = /(?<![\p{L}\p{N}]|\d[:.])(\d\d):([0-5]\d)(?!\d|[:.]\d| ?[ap]\.?m\b)/giu;
const WITH_WORD = new RegExp(`(오전|오후|새벽|아침|저녁|한밤|밤|낮|午前|午後|深夜|未明|早朝|朝|夕方|夜|凌晨|半夜|清晨|早上|上午|中午|下午|傍晚|晚上) ?(?:的 ?)?(${NUMBER}) ?(?:시|時|时|点|點)`, 'gu');
const AFTERNOON = new Set(['오후', '저녁', '낮', '午後', '夕方', '中午', '下午', '傍晚', '晚上']);
const LATE = new Set(['밤', '한밤', '夜', '深夜', '半夜']);
const WORDS = /\bmidnight\b|\blate(?: at)? night\b|\bmiddle of the night\b|\bred[- ]?eye\b|\bovernight flight|새벽|심야|자정|한밤|밤늦|늦은 ?밤|深夜|夜中|未明|夜遅|凌晨|半夜|午夜|红眼|紅眼/iu;

const isNight = hour => hour >= 21 || hour < 6;

function hourOf(word, number) {
  const hour = CJK[number] || Number(number);
  if (hour > 12) return hour % 24;
  if (AFTERNOON.has(word)) return hour === 12 ? (word === '晚上' ? 0 : 12) : hour + 12;
  // 밤 12시, 밤 1시, 深夜11時: before six it is after midnight.
  if (LATE.has(word)) return hour === 12 ? 0 : hour < 6 ? hour : hour + 12;
  return hour % 12;
}

export function namesNight(value) {
  const text = String(value || '').normalize('NFKC');
  const hours = [
    ...[...text.matchAll(ENGLISH)].filter(([, hour]) => Number(hour) >= 1 && Number(hour) <= 12).map(([, hour, , half]) => (Number(hour) % 12) + (half.toLowerCase() === 'p' ? 12 : 0)),
    ...[...text.matchAll(CLOCK)].filter(([, hour, minute]) => Number(hour) < 24 || (hour === '24' && minute === '00')).filter(([, hour]) => hour[0] === '0' || Number(hour) > 12).map(([, hour]) => Number(hour) % 24),
    ...[...text.matchAll(WITH_WORD)].map(([, word, number]) => hourOf(word, number)),
  ];
  return hours.length ? hours.some(isNight) : WORDS.test(text);
}
