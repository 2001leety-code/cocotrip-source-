/**
 * MOOD "일정 붙여넣기" — 마지막 그물 (2026-12-30).
 *
 * 사람이 쓰는 모양은 끝이 없어서 모두 맞게 읽을 수는 없다. 그래서 원문에 돈이나 날짜를 바꿀 말이 있는데
 * 읽은 결과에 드러나지 않으면, 뜻을 짐작하지 않고 그 줄을 그대로 보여 주며 사람에게 묻는다.
 * 여기서는 아무 값도 바꾸지 않는다. 묻기만 한다.
 */
import { dropOldTimes, minutesOfDay, readScheduleTime, saysCancelled, squash, timeTokens, unusedTimes } from './mood-schedule-read.js';

const MOVE_END = /(?:픽업|드랍|드롭|샌딩|도착|출발|귀가|복귀|퇴근)\s*(?:\([^)]*\))?\s*[.!~]*$/;
const MOVE = /픽업|드랍|드롭|샌딩|도착|출발|귀가|복귀|퇴근/;
const DROPPED = /안\s*(?:감(?![가-힣])|갑니다|가요|가기로)|빼\s*(?:주|고)|제외/;
const SHIFT = /당겨|앞당|늦춰|늦추|연장|딜레이|지연|밀렸|밀려/;
const FLIGHT = /(?:^|[^A-Za-z])(?!T\d)[A-Z][A-Z0-9]\s?\d{2,4}(?!\d)/;
const CHANGE = /변경|바뀌|바뀐|바꿔|바꿨|수정|조정|미뤄|미룬|당긴|연기/;
const SAME = /매일|매주|\d\/\d{1,2}(?:\/\d{1,2}){2,}|동일|양일|이틀|사흘|나흘|똑같|(?:같아요|같습니다|같은\s*(?:일정|스케줄|시간))|\d+\s*일간|\d+\s*일\s*연속|\d\s*박\s*\d|(?:익일|다음\s*날|이튿날|둘째\s*날|내일|모레|[월화수목금토일]요일|\d{1,2}\s*일)도(?![가-힣])/;
/** 날짜 바로 뒤에 "~10(일)", "-10", ",9,10", "부터", "및" 이 와서 여러 날을 말하는가. */
const MORE_DAYS = /^\s*(?:[([]?\s*[일월화수목금토](?:요일)?\s*[)\]]?)?\s*(?:[~∼～–&,-]|및|와|과|부터|to)\s*(?:\d{1,2}(?!\d|:|\s*(?:시|명|인|층|호))|(?:이틀|사흘))/;
const HOURS = /(\d{1,2})\s*(?:시간(?!\s*(?:전|이내|마다|씩|안에|간격))|h(?:rs?|ours?)?(?![a-z]))/gi;
/** 끝나는 시각이 아니라 시작하는 시각이라는 말. 마지막 곳이 이러면 언제 끝나는지 모른다. */
const STARTS = /촬영|미팅|행사|대기|진행|리허설|공연|부터|(?:시|:\d{2})\s*[~∼～](?!\s*\d)/;
/** "9시에서 11시로 변경"처럼 시각이 바뀐 것은 이미 바뀐 쪽으로 읽었다. */
const changesTime = (line) => timeTokens(dropOldTimes(line)).length < timeTokens(line).length;
const cut = (line) => { const s = String(line).replace(/\s+/g, ' ').trim(); return s.length > 40 ? `${s.slice(0, 40)}…` : s; };

/**
 * @param {string} text 원문
 * @param {{rows: Array, cancelled: Array<{piece: string}>, marks: Array, lineDays: string[][], days: number, extra?: string[], compact?: boolean}} read
 * @returns {Array<{kind: string, text: string, day: string|null, hours?: number}>}
 */
export function findSignals(text, { rows, cancelled, marks, lineDays, days, extra = [], compact = false }) {
  const lines = String(text || '').split('\n');
  const out = [];
  const add = (kind, i, extra = {}) => {
    const day = extra.day || marks.filter((mark) => mark.line <= i).pop()?.iso || null;
    if (!out.some((s) => s.kind === kind && s.text === cut(lines[i]) && s.day === day)) out.push({ kind, text: cut(lines[i]), day, ...extra });
  };
  const has = (i, piece) => squash(piece).length > 1 && squash(lines[i]).includes(squash(piece));
  /** 이 장소가 이 줄에서 나왔는가. 조각이 통째로 있거나, 장소와 시각이 함께 맞아야 한다. */
  const fits = (row, i) => {
    // 둘째 날의 픽업이 첫날에 빠진 픽업의 임자가 되지 않게 한다.
    const days = lineDays[i];
    if (row.writtenDate && days.length && !days.includes(row.writtenDate)) return false;
    if (has(i, row.rawText)) return true;
    const line = squash(lines[i]);
    if (line.length > 5 && squash(row.rawText).includes(line)) return true;
    const times = timeTokens(lines[i]).map(readScheduleTime);
    const time = readScheduleTime(row.hint);
    return (has(i, row.personOrPlace) || has(i, row.addressHint)) && (!times.length || !time || times.some((t) => (minutesOfDay(t) - minutesOfDay(time)) % 720 === 0));
  };
  const inLine = (row, i) => has(i, row.rawText) || has(i, row.personOrPlace) || has(i, row.addressHint);

  // 1. 장소를 말하는 줄마다 임자가 있는가. 이틀에 똑같은 줄이 있으면 장소도 둘이어야 한다.
  const free = new Set(rows);
  const timesByDay = new Map();
  for (const row of rows) {
    if (!timesByDay.has(row.writtenDate)) timesByDay.set(row.writtenDate, [...extra]);
    timesByDay.get(row.writtenDate).push(row.time, row.leave);
  }
  lines.forEach((line, i) => {
    const repeated = lineDays[i].length > 1;
    const dates = repeated ? lineDays[i].filter((day) => timesByDay.has(day)) : [null];
    // 같은 줄이라도 시각과 장소가 모두 들어갔는지 그날의 동선만 보고 묻는다.
    if (repeated) {
      for (const day of dates) {
        if (unusedTimes(line, timesByDay.get(day), { compact }).length) add('lost-line', i, { day });
      }
    }
    if (saysCancelled(line) || FLIGHT.test(line) || cancelled.some((c) => has(i, c.piece))) return;
    const move = MOVE_END.test(line.trim()) || (MOVE.test(line) && timeTokens(line).length > 0);
    if (!move && !(repeated && (/경유|→|->|=>/.test(line) || timeTokens(line).length) && rows.some((row) => fits(row, i)))) return;
    // "09:00 픽업" 다음 줄에 장소를 적는 사람도 있다.
    const times = timeTokens(line).map((t) => minutesOfDay(readScheduleTime(t)));
    const bare = !squash(timeTokens(line).reduce((rest, t) => rest.replace(t, ' '), line).replace(new RegExp(MOVE, 'g'), ' ')).replace(/[^a-z0-9가-힣]/g, '');
    const owners = [...free].filter((row) => fits(row, i));
    const expected = repeated ? Math.max(1, ...dates.map((day) => owners.filter((r) => r.writtenDate === day).length)) : 1;
    for (const day of dates) {
      const mine = (row) => !day || row.writtenDate === day;
      const found = owners.filter(mine);
      found.slice(0, expected).forEach((row) => free.delete(row));
      if (found.length >= expected) continue;
      const beside = bare && rows.some((row) => mine(row) && [i - 1, i + 1].some((k) => k >= 0 && k < lines.length && inLine(row, k)) && (!times.length || times.some((t) => (t - minutesOfDay(readScheduleTime(row.hint))) % 720 === 0)));
      if (!beside) add('lost-line', i, day ? { day } : {});
    }
  });

  lines.forEach((line, i) => {
    // 2. 취소라는 말이 있는데 어느 장소에도 닿지 않았다. "1/9 (취소)", "1/9 일정은 취소되었습니다"
    if (DROPPED.test(line) && !cancelled.some((c) => has(i, c.piece)) && !rows.some((row) => row.cancelWord && inLine(row, i))) add('cancel', i);
    if (saysCancelled(line) && !/취소\s*(?:시(?![켜켰킴킨])|수수료|규정|불가)/.test(line)
      && !cancelled.some((c) => has(i, c.piece)) && !rows.some((row) => row.cancelWord && inLine(row, i))) add('cancel', i);
    // 3. 바뀌었다는데 시각이 바뀐 것으로는 읽히지 않았다. "→ 1/9로 변경됐습니다"
    if (CHANGE.test(line) && /→|->|=>|로|에서/.test(line) && !changesTime(line)) add('change', i);
    if (SHIFT.test(line) && !changesTime(line)) add('change', i);
    // 4. 전날, 전일은 날짜가 하루 앞이다.
    if (/전날|전일(?!정)|하루\s*전/.test(line)) add('eve', i);
    // 5. 날짜는 하루만 읽혔는데 여러 날을 말한다.
    const mark = marks.find((m) => m.line === i);
    if (days < 2 && (SAME.test(line) || (mark && MORE_DAYS.test(line.slice(line.indexOf(mark.token) + mark.token.length))))) add('days', i);
    // 6. 적힌 시간이 있다. 이용 시간이 그보다 짧으면 화면이 묻는다.
    const hours = [...line.matchAll(HOURS)].map((m) => Number(m[1])).filter((n) => n >= 3 && n <= 15);
    if (hours.length) add('hours', i, { hours: Math.max(...hours) });
    else if (/종일|온종일/.test(line)) add('hours', i, { hours: 8 });
    // 7. 날짜와 요일이 서로 다르다. "토요일 1/8"인데 1/8 은 금요일.
    const lineMarks = marks.filter((m) => m.line === i);
    const weekday = line.match(/([일월화수목금토])요일|[([（]\s*([일월화수목금토])\s*[)\]）]/);
    if (lineMarks.length === 1 && weekday && '일월화수목금토'[new Date(`${lineMarks[0].iso}T00:00:00Z`).getUTCDay()] !== (weekday[1] || weekday[2])) add('weekday', i);
  });
  // 8. "신라호텔 → 코엑스 → 남산"에서 한 곳이 빠졌다.
  lines.forEach((line, i) => {
    const stops = line.split(/→|->|=>/).map((one) => one.trim());
    if (stops.length < 3 || CHANGE.test(line) || saysCancelled(line)) return;
    const lost = stops.find((one) => squash(one).length > 1 && !rows.some((row) => [row.rawText, row.personOrPlace, row.addressHint].map(squash).some((p) => p.length > 1 && (squash(one).includes(p) || p.includes(squash(one))))));
    if (lost && !out.some((s) => s.kind === 'lost-line')) add('lost-line', i);
  });
  // 9. 하루의 마지막이 "14:00부터 촬영"이면 그 시각은 끝나는 시각이 아니다.
  rows.forEach((row, k) => {
    if (rows[k + 1]?.dayKey === row.dayKey && rows[k + 1]) return;
    const i = lines.findIndex((line, n) => has(n, row.rawText) || (has(n, row.personOrPlace) && timeTokens(line).length > 0 && fits(row, n)));
    // 한 줄에 시각이 여럿이면("행사 끝나고 18시 픽업 19시 도착") 이 장소의 조각만 본다.
    const own = i >= 0 && timeTokens(lines[i]).length < 2 ? lines[i] : row.rawText;
    if (row.time && !row.leave && row.action !== 'dropoff' && STARTS.test(own)) out.push({ kind: 'open', text: cut(i >= 0 ? lines[i] : row.rawText), day: row.date });
  });
  return out.slice(0, 10);
}
