/** 배차 글 전체가 맞을 때만 결과를 준다. 부분 결과나 원문을 오류에 담지 않는다. */
import {
  ADDRESS_DETAIL, dateMarks, expandPlaceShorthand, isAirportText, isExactAddress, isInText, lacksWhere, rangeDates,
  pickupRouteRange, readScheduleDate, readScheduleTime, saysCancelled, settleDayTimes, splitTimeRange, timeTokens, writtenAddress,
} from './mood-schedule-read.js';
import { withoutPhones } from './mood-schedule-phone.js';

class Unread extends Error {}
function requireShape(condition, why = 'line') {
  if (!condition) throw new Unread(why);
}

const tight = s => s.toLowerCase().replace(/\s/g, '');
const ARROW = /\s*(?:->|→|>)\s*/;
const LABEL = /^(픽업\s*위치\s*주소|주소|출발지?|도착(?:장소|지)?|장소)\s*[:)]\s*/;
export const PICKUP_ADDRESS = /픽업\s*위치\s*주소/;
export const pickupAddressLine = line => PICKUP_ADDRESS.test(line) && !timeTokens(line).length;
const HEADER = /^(?:차량\s*요청|(?:[가-힣]{2,6}\s+)?(?:행사|촬영|팝업|일정)|(?:\([가-힣]{2,4}\))?_[가-힣]{2,8}(?:\s+촬영)?)$/;
const MEMO = /^(?:안녕하세요[!.]?|감사합니다[!.]?|\(매니저\s*동행\)|[가-힣]{0,3}담당자\s*에게\s*연락|(?:발렛|주차|비표)\s*(?:지원|요청|필요)?)$/;
const CHANGE = /변경|보류|미루|미뤄|미룸|연기|가정|바꾸|바뀌|수정|조정|결정중|미확정|취소/;
export const RETURN_WORD = /왕복|복귀|귀가|돌아\s*(?:오|올|가|갈|와)|회차|회송|귀로|귀환|리턴|round\s*trip/i;
const VENUE = /^[가-힣]{2,10}(?:호텔|백화점|플라자|타워|스토어|카페|공원(?:\s+축구장\d)?|회관|관)(?:\s*(?:동|서|남|북|정)문)?$/;
const GATE = /^(?:아파트|오피스텔|([가-힣]{2,4}[동구]))?(?:점|[동서남북정]문)?(?:앞|집)?$/;
const ROAD = new RegExp('^((?:(?:서울|인천|경기|충남|[가-힣]{2,6}[시군구읍면])\\s+){0,4}[가-힣][가-힣\\d]*(?:로|길|동|리|가|읍|면)\\s*\\d+(?:-\\d+)?'
  + '(?:\\s+(?:' + ADDRESS_DETAIL.source + '|\\d+F)){0,3})(?:\\s+([가-힣]+))?$', 'i');

function address(s) {
  if (!isExactAddress(s)) return null;
  const cleaned = s.replace(/(로)\s+(\d+길)/, '$1$2')
    .replace(/([동리])(?=\d)/, '$1 ').replace(/\s*\(주차장\)$/, '');
  const m = cleaned.match(ROAD);
  if (!m || (m[2] && !VENUE.test(m[2]))) return null;
  return { personOrPlace: m[2] || m[1], addressHint: m[1] };
}

function airport(s) {
  const name = tight(expandPlaceShorthand(s));
  const m = name.match(/^(인천공항|김포공항)?(?:(?:터미널|t)([12])|([12])터미널)?$/);
  if (!m || !name) return '';
  const terminal = m[2] || m[3];
  return (m[1] || '인천공항') + (terminal ? ' T' + terminal : '');
}

function placeIndex(places) {
  return places.flatMap(p => [p.nameNorm || p.name, ...(p.aliases || [])]
    .filter(Boolean).map(name => ({
      name: tight(name).replace(/[()]/g, ''), key: p.key, address: p.address || '',
      primary: tight(p.name || name), isDirector: p.isDirector,
    })))
    .filter(p => p.name).sort((a, b) => b.name.length - a.name.length);
}

function addressAreas(address) {
  return address.split(/[\s(),]+/).map(word => word.replace(/\d+(?:-\d+)?$/, ''))
    .filter(word => /^[가-힣][가-힣\d]*[동구읍면리가]$/.test(word));
}

function lookup(s, book) {
  const label = tight(s);
  const matches = book.flatMap(({ name, address, key }) => {
    if (label === name) return [{ name, key }];
    if (name.length < 2 || !label.startsWith(name)) return [];
    const suffix = label.slice(name.length);
    // 붙여 쓴 지명은 목록으로 단정하지 않고 주소의 동과 대조한다.
    const gate = suffix.match(GATE) || (!/\s/.test(s) && suffix.match(/^([가-힣]{2,4}?)(?:점)?$/));
    if (!gate) return [];
    const area = gate[1];
    if (!area) return [{ name, key }];
    // 강남구만으로 청담동인지는 알 수 없다. 같은 단위의 지명이나 지점 표기가 있으면 근거가 필요하다.
    const district = /[동구]$/.test(area) ? area : area + '동';
    const areas = addressAreas(address);
    if (areas.includes(district)) return [{ name, key }];
    if (suffix !== area || !address || areas.some(word => word.endsWith(district.at(-1)))) return [];
    return [{ name, key, searchGuessed: true }];
  });
  if (!matches.length) return null;
  const best = matches[0];
  requireShape(best.key && matches.every(p => p.name.length < best.name.length || p.key === best.key));
  return { personOrPlace: s, placeKey: best.key, searchGuessed: Boolean(best.searchGuessed) };
}

function namedStop(word, stop) {
  return stop.personOrPlace !== stop.addressHint
    && (tight(stop.personOrPlace) === word || stop.personOrPlace.split(/\s+/)[0] === word);
}

function matchesDirection(word, stop, book, destinationRoute) {
  if (!stop) return false;
  const saved = lookup(word, book);
  if (saved) return saved.placeKey === stop.placeKey && (!saved.searchGuessed || tight(stop.personOrPlace) === word);
  const terminal = airport(word);
  if (terminal) return airport(stop.personOrPlace).split(' ')[0] === terminal;
  if (namedStop(word, stop)) return true;
  if (destinationRoute?.some(other => namedStop(word, other))) return false;
  if (stop.addressHint.split(/\s+/).includes(word)) return true;
  // 도착 방향에만 허용한다. 다음 장소에 글로 적힌 주소가 있고 동네가 서로 어긋나지 않아야 한다.
  if (!destinationRoute || !/^[가-힣][가-힣\d]*[동읍면리가]$/.test(word) || !isExactAddress(stop.addressHint)) return false;
  return addressAreas(stop.addressHint).every(area => area === word || area.endsWith('구'));
}

function place(s, book) {
  const exact = address(s);
  if (exact) return exact;
  const saved = lookup(s, book);
  if (saved) return saved;
  const terminal = airport(s);
  if (terminal) return { personOrPlace: terminal };
  // 검색 가능한 시설명만 남긴다. 모르는 단어를 전부 장소로 읽지 않는다.
  requireShape(VENUE.test(s) && !lacksWhere(s) && !book.some(p => tight(s).includes(p.name)));
  return { personOrPlace: s };
}

// 괄호는 장소와 사람을 가르는 근거가 아니다. 지점·동네·출입구는 장소에 붙여서 대조한다.
function placeDetail(s) {
  return GATE.test(s) || VENUE.test(s)
    || /(?:점|[동구읍면리]|(?<!작)가|문|입구|출구|주차장)(?:앞)?$/.test(s)
    || /(?:건물|빌딩|타워|상가|본관|별관|신관|센터|호텔|플라자|빌라|주택|맨션|단지|아파트|오피스텔)(?:앞)?$/.test(s);
}

function savedPerson(name, book) {
  const key = tight(name);
  return book.some(p => (p.name === key || p.name.replace(/(?:집|댁|자택)$/, '') === key)
    && (p.isDirector || /(?:집|댁|자택)$/.test(p.primary)));
}

function branch(base, detail, book, tail = '') {
  const name = base + tight(detail);
  // 출입문까지 등록한 곳이 있으면 지점 이름만 일치하는 곳보다 우선한다.
  const full = name + tight(tail);
  const best = book.find(p => p.name.startsWith(name) && full.startsWith(p.name));
  const exact = best ? book.filter(p => p.name === best.name) : [];
  return exact.length ? exact : book.filter(p => p.name === base && addressAreas(p.address).includes(detail + '동'));
}

// 다른 줄 때문에 AI로 넘어갔을 때에도 사람이란 근거는 주소록과 원문에서만 찾는다.
export function bracketPassengers(line, row, places) {
  if (!line?.includes('(')) return [];
  const book = placeIndex(places);
  const found = new Set();
  for (const match of line.matchAll(/\(([^()]+)\)/g)) {
    const before = tight(line.slice(0, match.index)).replace(/(?:픽업|도착|드랍|드롭|drop|out)$/, '');
    const after = tight(line.slice(match.index + match[0].length));
    const detail = match[1].replace(/\s*(?:픽업(?:해서)?|출발|드랍|드롭|drop|out)$/i, '').trim();
    // AI가 지점까지 이름에 넣어 보냈더라도 괄호 바깥의 상호부터 다시 대조한다.
    const base = [!isExactAddress(row.addressHint) && row.addressHint, row.personOrPlace].filter(Boolean)
      .flatMap(s => [tight(s), tight(s).replace(/[()]/g, '').split(tight(detail))[0]])
      .find(s => s && (before.endsWith(s) || after.startsWith(s)));
    const person = row.personOrPlace;
    if (person && (row.kind === 'person' || row.addressHint) && tight(detail) === tight(person)) {
      if (!savedPerson(person, book)) found.add(person);
      continue;
    }
    if (!base) continue;
    const branches = branch(base, detail, book, before.endsWith(base) ? after : after.slice(base.length));
    if (branches.length) {
      const keys = new Set(branches.map(p => p.key));
      if (keys.size > 1 || (row.branchKey && !keys.has(row.branchKey))) row.ambiguousAddress = true;
      else row.branchKey = branches[0].key;
      continue;
    }
    try {
      for (const name of people(detail, book)) if (!savedPerson(name, book)) found.add(name);
    } catch (error) {
      if (!(error instanceof Unread)) throw error;
    }
  }
  return [...found];
}

function people(s, book) {
  return s.split(/[,/&+]/).map(part => {
    const name = part.trim();
    requireShape(/^(?:[가-힣]{2,4}(?:실장님?|작가|대표님|매니저)?|촬영팀\s*\d인)$/.test(name));
    requireShape(!timeTokens(name).length && !/(?:픽업|도착|출발|종료|드랍|드롭|공항|호텔|아파트|학교|역|샵|집|홀|내일|오늘|오전|오후|미정|이동|대기|경유|[동구로길]$)/.test(name)
      && !placeDetail(name) && (name.endsWith('님') || savedPerson(name, book)
        || book.some(p => p.primary === tight(name)) || !lookup(name, book)));
    return name;
  });
}

const ACTIONS = [
  ['pickup', /(?:에서\s*)?(?:픽업(?:해서)?|출발|out)$/i],
  ['dropoff', /(?:드랍|드롭|하차|drop|(?:에서\s*|최종)종료)$/i],
  ['arrive', /도착$/],
];

// S/T/R 한 마디. 떼어 낸 조각은 각각 사람, 동작, 주소 중 하나여야 한다.
function stopAt(row, body, timeHint, day, forced = '') {
  const { book, memos } = day;
  const names = [];
  const unconfirmedPeople = [];
  let action = forced;
  let written;
  function setAction(value) {
    requireShape(!action || action === value);
    action = value;
  }
  function takeAction(piece) {
    for (const [value, pattern] of ACTIONS) {
      if (!pattern.test(piece)) continue;
      setAction(value);
      return piece.replace(pattern, '').trim();
    }
    return piece;
  }
  const label = body.match(LABEL);
  if (label) {
    if (/^(출발|픽업)/.test(label[1])) setAction('pickup');
    if (label[1].startsWith('도착') && forced !== 'dropoff') setAction('arrive');
    body = body.slice(label[0].length);
  }
  if (body.endsWith('(주차장)') && address(body)) {
    memos.push(body);
    body = body.replace(/\s*\(주차장\)$/, '');
  }
  let branchKey;
  const prefix = body.match(/^\(([^()]+)\)\s*(.+)$/);
  if (prefix) {
    const base = ACTIONS.reduce((s, [, pattern]) => s.replace(pattern, ''), prefix[2]).trim();
    if (branch(tight(base), prefix[1], book).length) body = base + '(' + prefix[1] + ')' + prefix[2].slice(base.length);
  }
  body = body.replace(/\(([^()]+)\)/g, (whole, note, at) => {
    const detail = note.replace(/\s*(?:픽업|출발|도착|드랍|드롭|drop|out)$/i, '').trim();
    const base = tight(body.slice(0, at));
    if (!base || !detail || /[,/&+]/.test(detail) || address(detail)) return whole;
    const branches = branch(base, detail, book, body.slice(at + whole.length));
    if (branches.length) {
      requireShape(branches.every(p => p.key === branches[0].key));
      branchKey = branches[0].key;
      return note.trim();
    }
    if (placeDetail(detail)) return ' ' + note.trim();
    return whole;
  });
  const group = body.match(/\(([^()]+)\)/);
  if (group) {
    const note = group[1].trim();
    const pickup = note.match(/^([가-힣]{2,4})\s*픽업\s*-\s*(([가-힣]+[시군구읍면동리])으?로\s*출발)$/);
    written = address(note);
    if (written) {
      const tail = body.slice(group.index + group[0].length).trim();
      requireShape(!tail || (group.index > 0 && ACTIONS.some(([, pattern]) => tail.search(pattern) === 0)));
    } else if (pickup) {
      requireShape(body.endsWith(group[0]) && row.raw.includes(group[0]));
      names.push(...people(pickup[1], book));
      setAction('pickup');
      memos.push(pickup[2]);
      day.directionWords.push(pickup[1], pickup[3]);
    } else if (note === '장소도착') setAction('arrive');
    else if (/^[가-힣]{2,4}를 대행사에 인계후 종료$/.test(note)) {
      names.push(...people(note.split('를')[0], book));
      setAction('dropoff');
      memos.push(note);
    } else {
      const [who, pending] = note.split(/\s*\+\s*(?=촬영팀\s*\d인 미정$)/);
      if (pending) memos.push(pending);
      const passenger = takeAction(who);
      if (passenger.endsWith('집')) requireShape(action === 'dropoff' && address(body.replace(group[0], '').trim()));
      names.push(...people(passenger.replace(/집$/, ''), book));
    }
    unconfirmedPeople.push(...names.filter(name => !savedPerson(name, book)));
    body = body.replace(group[0], ' ').trim();
  }
  const mark = body.search(/[_/]/);
  if (mark >= 0) {
    names.push(...people(takeAction(body.slice(mark + 1).trim()), book));
    body = body.slice(0, mark).trim();
  }
  // "... 도착 (사람 픽업)"은 그 자리에서 태우는 일정이다.
  if (action === 'pickup' && names.length) body = body.replace(/도착$/, '').trim();
  body = takeAction(body);
  requireShape(body && (!group || written || action));
  if (written) {
    requireShape(VENUE.test(body) || /^[가-힣]{2,4}집$/.test(body) || lookup(body, book));
    written.personOrPlace = body;
  } else if (action === 'pickup' && !lookup(body, book) && !address(body)) {
    // 사람 이름이 장소와 붙은 경우는 주소록 경계가 하나일 때만 나눈다.
    const parts = body.split(/\s+/);
    if (parts.length > 1 && !VENUE.test(body) && !airport(body)) {
      const left = lookup(parts[0], book), right = lookup(parts.at(-1), book);
      requireShape(Boolean(left) !== Boolean(right));
      written = left || right;
      const list = (left ? parts.slice(1) : parts.slice(0, -1)).join(' ');
      requireShape(/[,/&+]|(?:님|실장|대표|작가|매니저)$/.test(list));
      names.push(...people(list, book));
    }
  }
  const resolved = written || place(body, book);
  return {
    rawText: row.raw, lines: [row.i], kind: 'place', addressHint: '',
    ...resolved, people: names, action: action || 'via',
    ...(branchKey && { branchKey: resolved.placeKey || branchKey }),
    ...(unconfirmedPeople.length && { unconfirmedPeople }),
    timeHint, dateHint: day.dateHint, cancelled: false,
  };
}

// D. 날짜처럼 보이는 다른 글자는 뒤의 엄격한 장소/주소 검사에도 남겨 둔다.
function sections(text, todayIso, book, memos) {
  const days = [];
  let day;
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    const raw = withoutPhones(line);
    if (!line.trim()) continue;
    requireShape(raw.trim());
    let body = raw.trim().replace(/^(?:(?:[□■●★▶○※*>@•-]|📍)\s*)+/, '');
    body = body.replace(/^\d{1,2}\.\s+(?!\s|\d{1,2}\s*\.)/, '');
    requireShape(body && !/^\d+\.\s/.test(body));
    requireShape(!saysCancelled(body) && !CHANGE.test(body.replace(/\s/g, '')), 'change');
    const marks = dateMarks(body, todayIso);
    requireShape(marks.length <= 1);
    const mark = marks[0];
    if (mark) {
      requireShape(mark.head && !/^\d{4}$/.test(mark.token));
      const prefix = body.slice(0, mark.index).trim();
      requireShape(!prefix || prefix === '[' || (/^[가-힣]{2,4}$/.test(prefix) && !lookup(prefix, book)
        && !timeTokens(prefix).length && !VENUE.test(prefix) && !airport(prefix)));
      const tail = body.slice(mark.index + mark.token.length);
      const weekday = tail.match(/^\s*\([일월화수목금토](?:요일)?\)/)?.[0] || '';
      const dateHint = mark.token + weekday;
      const { date, unclear } = readScheduleDate(dateHint, todayIso);
      requireShape(date && !unclear && (!day || (day.iso && day.iso < date)));
      day = { dateHint, iso: date, rows: [], book, memos, start: i, prefix };
      days.push(day);
      body = tail.slice(weekday.length).trim();
      if (prefix === '[') {
        requireShape(body.startsWith(']'));
        body = body.slice(1).trim();
      } else if (prefix) {
        requireShape(!body);
        memos.push(prefix);
      }
      if (!body || body === ':') continue;
      if (HEADER.test(body)) {
        requireShape(!book.some(p => tight(body).includes(p.name)) && !timeTokens(body).length
          && !/픽업|출발|도착|종료|드[랍롭]|공항|호텔|내일|오늘|모레|다음날|익일/.test(body));
        memos.push(body);
        continue;
      }
      requireShape(timeTokens(body).length);
    }
    if (MEMO.test(body)) {
      memos.push(body);
      continue;
    }
    if (!day) {
      day = { dateHint: '', rows: [], book, memos, start: 0 };
      days.push(day);
    }
    day.rows.push({ i, raw, body, marked: /^\s*[>-]/.test(raw) });
  }
  return days;
}

// 시각 값은 공통 읽개가 정한다. 여기서는 원문에서 차지한 자리만 떼어 낸다.
function timed(body, memos) {
  body = body.replace(/\((?:행사\s+(.+?)\s+시작|요청\s*:\s*(.+?)까지)\)$/, (note, start, request) => {
    const value = start || request;
    requireShape(timeTokens(value).length === 1 && timeTokens(value)[0] === value && readScheduleTime(value), 'time');
    memos.push(note);
    return '';
  }).trim();
  const tokens = timeTokens(body);
  if (!tokens.length) return { body, hint: '', loose: false };
  requireShape(tokens.length <= 2 && tokens.every(t => readScheduleTime(t)
    && !/(?:오전|오후|아침|새벽|낮|점심|저녁|밤|정오|자정|am|pm).*(?:am|pm)|(?:정오|자정)\s*\d/i.test(t)), 'time');
  let hint = tokens[0];
  if (tokens.length === 2) {
    const [a, b] = tokens;
    // 11am처럼 끝에 시만 적힌 범위는 AI 경로에서 두 시각을 함께 확인한다.
    requireShape(!/^\d+\s*[ap]m$/i.test(b), 'time');
    const start = body.indexOf(a), end = body.indexOf(b, start + a.length);
    if (start >= 0 && end >= 0 && /^\s*(?:[~∼～–-]|부터)\s*$/.test(body.slice(start + a.length, end))) {
      hint = body.slice(start, end + b.length);
    } else {
      hint = body.match(/^(?:\d{1,2}:\d{2}\s*[~∼～–-]\s*\d{2}\s*[ap]m|\d{1,2}시\s*[~∼～–-]\s*\d{1,2}분)/i)?.[0];
    }
    requireShape(hint && splitTimeRange(hint)[1], 'time');
  }
  requireShape(body.includes(hint), 'time');
  const at = body.indexOf(hint);
  const before = body.slice(0, at), after = body.slice(at + hint.length);
  const loose = /^\s*(?:내외|쯤|이후|예정)/.test(after);
  const tail = after.replace(/^\s*(?:내외|쯤|이후|예정|까지)?\s*/, '');
  if (before === '(' && tail.startsWith(')')) body = tail.slice(1).trim();
  else if (!before) body = tail.replace(/^:\s*/, '');
  else {
    requireShape(!tail || /^(?:출발|도착|out|drop|픽업|드랍|드롭|착륙)/i.test(tail), 'time');
    body = (before.trim() + ' ' + tail).trim();
  }
  return { body, hint, loose };
}

function attachEnd(stop, hint, row, loose) {
  requireShape(stop && stop.timeHint && !splitTimeRange(stop.timeHint)[1] && hint, 'time');
  const [start, end] = splitTimeRange(hint);
  requireShape(!end || readScheduleTime(end) >= readScheduleTime(start), 'order');
  stop.timeHint += '~' + (end || start);
  stop.lines.push(row.i);
  if (loose) stop.timeUnclear = true;
}

function checkOrder(stops, flightStop, flight) {
  const slots = stops.flatMap(stop => splitTimeRange(stop.timeHint).filter(Boolean)
    .map(hint => ({ hint, rawText: hint, stop })));
  if (flightStop) {
    const slot = { hint: flight.timeHint, rawText: flight.timeHint, stop: flightStop };
    if (flightStop.action === 'pickup') slots.unshift(slot);
    else slots.push(slot);
  }
  const settled = settleDayTimes(slots);
  settled.forEach(({ time, nextDay, unclear }, i) => {
    requireShape(time && !nextDay && (!i || time >= settled[i - 1].time), 'order');
    // 역순인 시각을 오후로 옮겨야만 이어지는 글은 통째로 다시 읽는다.
    requireShape(!i || readScheduleTime(slots[i].hint) >= readScheduleTime(slots[i - 1].hint), 'order');
    if (unclear) slots[i].stop.timeUnclear = true;
  });
}

const SHAPES = [
  ['V', /^(?:[가-힣]+항공\s*)?((?:[A-Z]{2}|[0-9][A-Z])\d{1,4})$/],
  ['E', /^(?:행사|일정)?\s*종료(?:예정|예상)?(?:\s*-\s*이동)?(?:\s*\/\s*(.+)|\s*(\(([가-힣]+)\s*→\s*([가-힣]+)\)))?$/],
  ['R', /^(?:행사|일정)?\s*종료\s*후\s*(?:→|->|>)?\s*(.+)$/],
  ['W', /^(대기\s*요청|도착\s*요망)\s*\(([^()]+)\)$/],
  ['A', /^출발\s*\(([^()]+)\)$/],
  ['H', /^(출발|도착|픽업(?:\s*요청)?)?$/],
  ['P', /^out(?:\s*\((.+?)\s+(.+?)에서\s*픽업\))?$/i],
];

function shapeOf(body) {
  for (const [shape, pattern] of SHAPES) {
    const match = body.match(pattern);
    if (match) return { shape, match };
  }
  return {};
}

const lineOf = stop => stop.lines ? stop.lines[0] : stop.sourceLine;

// 별도 시각에 주소 자체가 정차인 경우를 제외하고 하루 전체에서 한 번만 배정한다.
export function attachPickupAddresses(route, source, indices, places) {
  const lines = stop => stop.lines || stop.sourceLines;
  const labels = indices.filter(i => pickupAddressLine(source[i]) && !route.some(s => lines(s).includes(i)));
  if (!labels.length) return;
  const book = placeIndex(places);
  const addresses = labels.map(i => source[i].split(PICKUP_ADDRESS)[1].replace(/^\s*[:)]?\s*/, '').trim());
  const candidates = route.map(stop => {
    const key = stop.branchKey || stop.placeKey;
    const name = tight((!isExactAddress(stop.addressHint) && stop.addressHint) || stop.personOrPlace);
    const found = book.filter(p => key ? p.key === key : name && (p.name === name || p.name.replace(/(?:댁|집|자택)$/, '') === name));
    const saved = found.every(p => p.key === found[0].key) && found[0];
    const text = lines(stop).map(i => i === stop.sourceLine && stop.sourcePiece || source[i]).join(' ');
    const own = isExactAddress(stop.addressHint) ? stop.addressHint : !stop.lines && writtenAddress(text);
    const pickup = /픽업|출발|탑승|승차|\bout\b/i.test(text);
    return { stop, saved, found, own, pickup };
  });
  const assigned = new Set();
  for (const [n, i] of labels.entries()) {
    const address = addresses[n];
    const same = s => tight(s) === tight(address);
    if (!writtenAddress(address) || addresses.filter(same).length !== 1) continue;
    const matches = candidates.filter(c => (c.own && same(c.own)) || c.found.some(p => same(p.address)));
    if (matches.length > 1 || (matches.length && !matches[0].saved)) continue;
    const between = route.length === 2 && labels.length === 1 && route[0].action === 'pickup' && candidates[0].pickup
      && lines(route[0]).at(-1) < i && i < lines(route[1])[0];
    const owner = matches[0] || (between && candidates[0]);
    if (!owner || owner.own || owner.found.some(p => p.address && !same(p.address))) continue;
    const { stop, saved } = owner;
    if (stop.action === 'dropoff' || (stop === route[0] && arrived(stop))) continue;
    assigned.add(stop);
    if (stop.action === 'via' && (stop.until || splitTimeRange(stop.timeHint)[1])) stop.picksUp = true;
    else stop.action = 'pickup';
    stop.addressHint = address;
    if (saved) stop.confirmedKey = saved.key;
    lines(stop).push(i);
  }
  if (assigned.size === labels.length) return;
  const pending = candidates.filter(({ stop, pickup }) => !assigned.has(stop)
    && (pickup || stop.action === 'pickup' || stop.picksUp || stop.until || splitTimeRange(stop.timeHint)[1]
      || (stop === route[0] && !arrived(stop))
      || (stop === route.at(-1) && indices.some(i => i > lineOf(stop) && timeTokens(source[i]).length))));
  if (!pending.length) route.at(-1).pickupUnclear = true;
  for (const { stop } of pending) stop.pickupUnclear = true;
}

function readDay(day, flights) {
  const { rows, book, memos, dateHint } = day;
  day.directionWords = [];
  const stops = [];
  let returnAt = 0, flight, flightStop, direction;
  function add(stop, loose = false) {
    const last = stops.at(-1);
    if (loose) stop.timeUnclear = true;
    if (last && last.action === 'dropoff' && stop.action === 'pickup'
      && last.personOrPlace === stop.personOrPlace && last.addressHint === stop.addressHint) {
      requireShape(!last.people.length && !stop.people.length && !splitTimeRange(stop.timeHint)[1]);
      attachEnd(last, stop.timeHint, { i: stop.lines[0] }, loose);
      last.picksUp = true;
    } else stops.push(stop);
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let text = row.body;
    const prior = stops.at(-1);
    if (text === '종료') {
      requireShape(i === rows.length - 1);
      continue;
    }
    if (text === '[돌아올때]') {
      requireShape(prior && rows[i - 1]?.body !== text);
      returnAt = stops.length;
      continue;
    }
    if (text.startsWith(':')) {
      requireShape(prior);
      prior.people.push(...people(text.slice(1), book));
      prior.lines.push(row.i);
      continue;
    }
    const parking = text.match(/^발렛 지원은 (.+) 지하주차장 진입 후 진행$/);
    if (parking) {
      requireShape(prior && prior.personOrPlace.replace(/\s*[동서남북정]문$/, '') === parking[1]);
      memos.push(text);
      continue;
    }
    const disclaimer = text.match(/,\s*당일 변동될 수 있음$/);
    if (disclaimer) {
      requireShape(returnAt);
      memos.push(disclaimer[0].slice(1).trim());
      text = text.slice(0, disclaimer.index);
    }
    // A. 괄호 속 화살표는 바깥 경로를 자르지 않는다.
    const pieces = /^(?:행사|일정)?\s*종료\s*후/.test(text) ? [text]
      : text.split(/\s*(?:->|→|>)(?![^()]*\))\s*/);
    requireShape(pieces.every(Boolean));
    for (const piece of pieces) {
      const previous = stops.at(-1);
      const parsed = timed(piece, memos);
      const { body, loose, hint } = parsed;
      const { shape, match } = shapeOf(body);
      const next = rows[i + 1];
      const border = body.match(/^(.+?)\s*(출국|입국)$/);
      if (border) {
        requireShape(!flight && !previous && hint && !splitTimeRange(hint)[1] && airport(border[1]));
        const inbound = border[2] === '입국';
        flightStop = stopAt(row, border[1], '', day, inbound ? 'pickup' : 'dropoff');
        flight = { timeHint: hint, dateHint };
        if (inbound) add(flightStop);
        continue;
      }
      if (shape === 'V') {
        requireShape(!hint && !flight?.flightNo);
        flight = { timeHint: '', dateHint, ...flight, flightNo: match[1] };
        flights.push(flight);
        continue;
      }
      if (/^[가-힣]+항공 도착$/.test(body) && hint) {
        memos.push(row.raw);
        continue;
      }
      if (shape === 'W') {
        requireShape(hint && airport(match[2]));
        add(stopAt(row, match[2], hint, day, body.startsWith('대기') ? 'pickup' : 'arrive'), loose);
        continue;
      }
      if (shape === 'A') {
        requireShape(hint);
        const labels = match[1].split(ARROW);
        labels.forEach((s, n) => add(stopAt(row, s, n ? '' : hint, day, 'pickup'), loose));
        continue;
      }
      requireShape(shape !== 'P'); // P는 바로 윗줄의 장소와 한 번에 읽는다.
      const beforeDrop = !body && next && !timeTokens(next.body).length
        && (next.marked || /^\([^()]+드[롭랍]\)/.test(next.body));
      if (shape === 'E' || shape === 'R' || beforeDrop) {
        requireShape(previous && !returnAt);
        if (hint) attachEnd(previous, hint, row, loose || /예정|예상/.test(body));
        else requireShape(shape === 'R', 'time');
        returnAt = stops.length;
        if (shape === 'R') add(stopAt(row, match[1], '', day, 'dropoff'));
        if (shape === 'E' && match[1]) previous.people.push(...people(match[1], book));
        if (shape === 'E' && match[2]) {
          memos.push(match[2]);
          direction = { index: stops.length - 1, from: match[3], to: match[4] };
        }
        continue;
      }
      if (shape === 'H') {
        requireShape(hint && pieces.length === 1, 'time');
        if (body.startsWith('픽업') && previous === flightStop && previous?.action === 'pickup' && !previous.timeHint) {
          previous.timeHint = hint;
          previous.lines.push(row.i);
          if (loose) previous.timeUnclear = true;
          continue;
        }
        requireShape(next && !timeTokens(next.body).length && (LABEL.test(next.body) || /^\s*@/.test(next.raw)), 'time');
        const action = !body ? '' : body === '도착' ? 'arrive' : 'pickup';
        const stop = stopAt(next, next.body, hint, day, action);
        stop.lines.unshift(row.i);
        add(stop, loose);
        i++;
        continue;
      }
      if (!hint && pickupAddressLine(body)) {
        const extra = address(body.replace(LABEL, ''));
        requireShape(extra && extra.personOrPlace === extra.addressHint);
        if (body.endsWith('(주차장)')) memos.push(body);
        continue;
      }
      if (!hint && /^주소\s*:/.test(body)) requireShape(previous);
      if (!hint && previous && !returnAt && (LABEL.test(body) || address(body))) {
        const labelled = /^주소\s*:\s*/;
        const extra = address(body.replace(labelled, ''));
        requireShape(extra && !previous.addressHint && extra.personOrPlace === extra.addressHint
          && (labelled.test(body) || LABEL.test(rows[i - 1]?.body || '')));
        delete previous.placeKey;
        delete previous.searchGuessed;
        previous.addressHint = extra.addressHint;
        previous.lines.push(row.i);
        if (body.endsWith('(주차장)')) memos.push(body);
        continue;
      }
      if (returnAt && !hint && body.includes(',') && !/[_/()]/.test(body)) {
        const pair = body.replace(/\s*(드랍|드롭|drop)$/i, '').split(/\s*,\s*/);
        requireShape(pair.length === 2 && pair.every(s => lookup(s, book) || address(s)));
        for (const label of pair) add(stopAt(row, label, '', day, 'dropoff'));
        continue;
      }
      const stop = stopAt(row, body, hint, day, returnAt ? 'dropoff' : '');
      if (!hint && stop.action === 'via' && !stop.addressHint) {
        requireShape(next && pieces.length === 1);
        const below = timed(next.body, memos);
        const p = shapeOf(below.body);
        requireShape(p.shape === 'P' && below.hint && (!p.match[2] || stop.personOrPlace === p.match[2]));
        stop.timeHint = below.hint;
        stop.action = 'pickup';
        if (p.match[1]) {
          stop.people.push(...people(p.match[1], book));
          stop.unconfirmedPeople = stop.people.filter(name => !savedPerson(name, book));
        }
        stop.lines.push(next.i);
        add(stop, below.loose);
        i++;
        continue;
      }
      if (!stop.placeKey && !stop.addressHint && stop.action === 'via' && VENUE.test(body)) {
        // 별도 동작이 없는 시설명은 경로, 행사 시각, 주소 중 하나로 뒷받침돼야 한다.
        requireShape(pieces.length > 1 || /\(행사\s/.test(piece)
          || (next && /^(?:픽업위치)?주소\s*:/.test(next.body)));
      }
      if (stop.action === 'via' && stop.people.length) stop.action = 'pickup';
      add(stop, loose);
    }
  }
  if (direction) {
    const { index, from, to } = direction;
    requireShape(matchesDirection(from, stops[index], book) && matchesDirection(to, stops[index + 1], book, stops));
  }
  if (flightStop?.action === 'dropoff') stops.push(flightStop);
  if (flightStop && !flight.flightNo) memos.push(flightStop.rawText);
  requireShape(stops.length, 'none');
  const range = stops[0].lines[0] === stops.at(-1).lines[0]
    && pickupRouteRange(stops[0].rawText, rows.map(row => row.raw), stops.length);
  if (range) [stops[0].timeHint, stops[1].timeHint] = range;
  // 뒤에 적힌 하차지도 포함해 그날 실제로 들르는 주소록 장소만 허용한다.
  for (const word of day.directionWords) {
    requireShape(!timeTokens(word).length && book.every(p =>
      !word.includes(p.name) || (p.key && stops.some(stop => stop.placeKey === p.key))));
  }
  checkOrder(stops, flightStop, flight);
  if (stops.slice(1, -1).some(s => isAirportText(s.personOrPlace))) {
    memos.push('공항은 들르는 곳 같아요. 서비스를 봐 주세요');
  }
  return stops;
}

const EVERY_DAY = /양일|모두|매일|공통|(?:이틀|두\s*날)\s*다/;

// 요청에 적힌 모든 날을 찾는다. 날짜가 없으면 동선 안의 표시는 그 동선에만,
// 일정 앞뒤의 공통 요청은 모든 날에 적용한다.
export function returnLineDays(lines, marks, routes) {
  const text = lines.join('\n');
  const scoped = new Map();
  const days = [...routes.keys()];
  lines.forEach((line, i) => {
    if (!RETURN_WORD.test(line)) return;
    const here = marks.filter(m => m.line === i);
    const named = new Set([...here.map(m => m.iso), ...rangeDates(text, here)]);
    const ordinals = [...line.matchAll(/(?<!\d)(\d{1,2})(?:\s*일\s*차|(?=(?:\s*[,，·&~∼～–-]\s*\d{1,2})+\s*일\s*차))/g)];
    for (const [n, mark] of ordinals.entries()) {
      const prev = ordinals[n - 1];
      const range = prev && /^\s*(?:[~∼～–-]|부터)\s*$/.test(line.slice(prev.index + prev[0].length, mark.index));
      const last = Number(mark[1]);
      const first = range ? Number(prev[1]) : last;
      days.forEach((key, index) => {
        const ordinal = Number(String(key).match(/(\d+)\s*일\s*차/)?.[1]) || index + 1;
        if (ordinal >= first && ordinal <= last) named.add(key);
      });
    }
    if (EVERY_DAY.test(line) && named.size < 2) scoped.set(i, days);
    else if (here.length || ordinals.length) scoped.set(i, [...named]);
    else {
      const inside = days.filter(key => {
        const route = routes.get(key);
        return route.some(s => lineOf(s) <= i) && route.some(s => lineOf(s) >= i);
      });
      scoped.set(i, inside.length ? inside : days);
    }
  });
  return scoped;
}

const off = /drop|드[랍롭]|하차|내려|도착|에서\s*종료/i;
export const mentionsDropoff = line => off.test(line) || /귀가|[>→]|(?<![가-힣])이동(?![가-힣]|\s*(?:산\s*)?\d)/.test(line.replace(/^[\s>•-]+/, ''));
const arrived = stop => stop.action === 'dropoff' || stop.action === 'arrive';

// 내린 곳 → 다시 태우거나 행사 종료 → 최종 하차. 같은 장소에 합친 재출발도 순서대로 본다.
export function needsReturnStop(source, indices, route) {
  if (!indices.some(i => RETURN_WORD.test(source[i]))) return false;
  const last = route.at(-1);
  if (!last || last.notInText || last.action === 'pickup' || last.picksUp) return true;
  const at = lineOf(last);
  const line = source[at];
  const place = last.personOrPlace || last.addressHint;
  if (!indices.includes(at) || !isInText(place, line)) return true;
  // 행사 전의 재승차는 행사 종료 뒤의 귀가를 대신하지 못한다.
  if (indices.some(i => i > at && /(?:행사|일정|촬영)\s*종료|^\s*(?:\d{1,2}:\d\d\s*)?종료/.test(source[i]))) return true;
  if (!off.test(line) && (/주차|발렛|메모/.test(line) || !arrived(last))) return true;

  const before = route.slice(0, -1).filter(s => !s.notInText && indices.includes(lineOf(s)) && lineOf(s) <= at);
  const hasRange = s => s.until || splitTimeRange(s.timeHint || s.hint)[1];
  const drop = before.findIndex(s => arrived(s) || (s.action === 'via' && (off.test(s.rawText) || hasRange(s))));
  if (drop < 0) return true;
  const start = lineOf(before[drop]);
  const pickup = before.slice(drop).some(s => s.picksUp || (s.action === 'pickup' && lineOf(s) >= start));
  const between = indices.filter(i => i > start && i < at);
  const ended = between.some(i => /(?<!에서\s*)종료/.test(source[i]))
    || isInText(place, line.split(/종료\s*후/)[1])
    || (hasRange(before[drop]) && between.some(i => /돌아올\s*때/.test(source[i])));
  return !pickup && !ended;
}

/** 한 곳뿐이어도 픽업이라고 적혀 있으면 타는 곳은 안다. */
export function missingEndpoints(route, ai = false) {
  const missing = [];
  const first = route[0];
  const last = route.at(-1);
  const needsOrigin = first.action === 'arrive' || first.action === 'dropoff' || (ai && route.length === 1 && first.action !== 'pickup');
  if (needsOrigin || first.pickupUnclear || first.ambiguousAddress) missing.push('origin');
  if (needsOrigin || !first.timeHint) missing.push('start');
  if ((!needsOrigin && route.length === 1) || last.action === 'pickup' || last.picksUp) missing.push('destination');
  return missing;
}

export function readByShape(text, { todayIso, places = [] } = {}) {
  try {
    requireShape(typeof text === 'string' && text.length <= 8000);
    const stops = [], memos = [], flights = [], missing = new Set();
    const days = sections(text, todayIso, placeIndex(places), memos);
    requireShape(days.length, 'none');
    const lines = text.split(/\r?\n/);
    const routes = days.map(day => readDay(day, flights));
    const returns = returnLineDays(lines, dateMarks(text, todayIso), new Map(days.map((day, i) => [day.iso, routes[i]])));
    for (const [i, day] of days.entries()) {
      const route = routes[i];
      const indices = lines.flatMap((_, n) => {
        const own = returns.has(n) ? returns.get(n).includes(day.iso) : n >= day.start && (!days[i + 1] || n < days[i + 1].start);
        return own ? [n] : [];
      });
      attachPickupAddresses(route, lines, indices, places);
      if (route.some(s => s.pickupUnclear)) missing.add('destination');
      requireShape(!needsReturnStop(lines, indices, route));
      if (!day.dateHint) missing.add('date');
      for (const field of missingEndpoints(route)) missing.add(field);
      for (const stop of route) stops.push({ order: stops.length + 1, ...stop });
    }
    return { ok: true, stops, flights, memos, missing: [...missing] };
  } catch (error) {
    if (error instanceof Unread) return { ok: false, why: error.message };
    throw error;
  }
}
