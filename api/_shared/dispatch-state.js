/**
 * 배차가 지금 어떤 상태인지. 예약 문서 하나만 보고 정한다. 화면과 서버가 같은 답을 내도록 한 벌만 둔다(2026-12-25).
 *
 * 관리 화면에서 배차를 보내면 기사 이름이 **보내는 순간** 예약에 적힌다(api/admin-update-booking.js). 그래서 이름만 보면
 * 거절했거나, 답이 없거나, 글이 아예 안 나간 기사도 '배정됨' 으로 보였다. 이름이 있다는 것과 수락했다는 것을 가른다.
 *
 * 이 파일은 읽어서 말하기만 한다. 배차를 보내거나 풀거나 예약을 고치지 않는다.
 */

/** 기사가 답해야 하는 시간. 배차 요청 글의 "10분 내 응답" 과 dispatch-sweep 의 만료와 같다. */
export const DISPATCH_ANSWER_MS = 10 * 60 * 1000;

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** 서버 Timestamp, 웹 Timestamp, 숫자, ISO 글자. 모르면 0. */
function millis(at) {
  if (!at) return 0;
  if (typeof at === 'number') return at;
  if (typeof at.toMillis === 'function') return at.toMillis();
  if (at instanceof Date) return at.getTime() || 0;
  if (typeof at === 'string') return Date.parse(at) || 0;
  const seconds = at.seconds === undefined ? at._seconds : at.seconds;
  return typeof seconds === 'number' ? seconds * 1000 : 0;
}

/**
 * @typedef {'none'|'by_hand'|'waiting'|'no_answer'|'rejected'|'mismatch'|'accepted'} DispatchState
 *  - none: 기사도 요청도 없다.
 *  - by_hand: 운영자가 이름을 직접 적었다(손으로 넣은 예약). 보낸 요청이 없어 답을 기다릴 일도 없다.
 *  - waiting: 요청을 보냈고 아직 10분이 안 됐다.
 *  - no_answer: 10분이 지났는데 수락이 없다. 글이 안 나간 경우도 여기로 온다.
 *  - rejected: 거절한 기사가 있고 수락한 기사는 없다. 누가 거절했는지는 예약에 안 적혀서 이름을 대지 않는다(다른 기사가 아직 답할 수도 있다).
 *  - mismatch: 앞 기사가 수락한 뒤에 다른 기사에게 다시 보냈다. 새 기사는 수락할 수 없어 적힌 이름과 수락한 사람이 다르다.
 *  - accepted: 적힌 기사가 수락했다.
 */

/** 바꾼 때를 적고 나서 저장이 끝날 때까지 걸리는 시간(api/modifyBooking.js). 보통 몇 초라 넉넉히 1분으로 본다. */
const SAVE_GAP_MS = 60 * 1000;

/** 손님이 바꿀 수 있는 칸(api/modifyBooking.js)과 화면에 쓸 말. */
const CHANGED_WORDS = Object.freeze({ tourDate: '날짜', airport: '항공편·터미널', memo: '요청 글' });

/**
 * 기사가 수락한 **뒤에** 손님이 바꾼 것. 수락한 기사는 옛 날짜로 알고 있을 수 있다. 바꿨다가 되돌린 것은 뺀다.
 * 바꾼 기록은 예약의 modifications 에 [바꾼 때, 전, 뒤] 로 쌓인다. 바꾼 때는 저장하기 조금 전의 시각이라 그 사이에
 * 수락한 기사도 옛 내용을 받았다. 그래서 수락하기 1분 전에 바꾼 것까지 넣는다(놓치는 것보다 한 번 더 보는 것이 낫다).
 * @returns {string[]}
 */
function changedSinceAccept(b) {
  const acceptedMs = millis(b.acceptedAt);
  if (!acceptedMs || !Array.isArray(b.modifications)) return [];
  const same = (x, y) => JSON.stringify(x === undefined ? null : x) === JSON.stringify(y === undefined ? null : y);
  const later = b.modifications
    .filter((m) => m && m.changes && typeof m.changes === 'object' && millis(m.at) > acceptedMs - SAVE_GAP_MS)
    .sort((x, y) => millis(x.at) - millis(y.at));
  return Object.keys(CHANGED_WORDS).filter((key) => {
    const own = later.filter((m) => m.changes[key]).map((m) => ({ ...m.changes[key], at: millis(m.at) }));
    if (!own.length) return false;
    // 기사가 받았을 수 있는 값 전부. 수락과 엇갈린 1분 안의 것은 바꾸기 전 값과 바꾼 값 어느 쪽을 받았는지 모른다.
    // 하나라도 지금 값과 다르면 알린다. 처음 값과만 견주면 30일로 받은 기사가 28일로 되돌린 것을 모른다.
    const known = [own[0].from, ...own.filter((c) => c.at <= acceptedMs).map((c) => c.to)];
    return known.some((value) => !same(value, b[key]));
  }).map((key) => CHANGED_WORDS[key]);
}

/**
 * @param {Record<string, any>|null|undefined} booking bookings 문서
 * @param {number} [nowMs]
 * @returns {{ state: DispatchState, driver: string, assigned: boolean, changed: string[] }}
 *   assigned = 이 기사가 간다고 봐도 되는가. changed = 수락한 뒤 바뀐 것(기사에게 다시 알려야 한다)
 */
export function dispatchState(booking, nowMs = Date.now()) {
  const b = booking || {};
  const asked = b.dispatchedTo && typeof b.dispatchedTo === 'object' ? text(b.dispatchedTo.name) : '';
  const driver = text(b.driverName) || text(b.driver);
  // 전 기사에게 한꺼번에 보낸 요청은 이름이 없다. 이때 예약에 남은 이름은 앞 배차의 것이다.
  const toAll = b.dispatchBroadcast && typeof b.dispatchBroadcast === 'object' && millis(b.dispatchBroadcast.attemptedAt) > 0
    && millis(b.dispatchBroadcast.attemptedAt) >= millis(b.dispatchedAt);
  const askedMs = millis(b.dispatchedAt);
  const releasedMs = Number(b.dispatchReleasedAtMs) || 0;
  const status = text(b.dispatchStatus).toLowerCase();
  /** @param {DispatchState} state */
  const say = (state, name = driver) => ({ state, driver: name, assigned: state === 'accepted' || state === 'by_hand', changed: state === 'accepted' ? changedSinceAccept(b) : [] });

  if (status === 'accepted') {
    const wrote = b.driverChatId == null ? '' : String(b.driverChatId);
    const took = b.dispatchedDriverId == null ? '' : String(b.dispatchedDriverId);
    // 링크로 수락한 기사는 텔레그램 번호가 없을 수 있다. 그때는 수락한 뒤에 새로 보낸 요청이 있는지로 가린다.
    const askedAgain = askedMs > 0 && millis(b.acceptedAt) > 0 && askedMs > millis(b.acceptedAt);
    if (wrote && wrote !== took && (took || askedAgain)) return say('mismatch');
    // 텔레그램 수락은 driver 칸만 고친다(telegram-webhook-driver.js). driverName 에는 앞서 보낸 다른 기사가 남을 수 있다.
    return say('accepted', text(b.driver) || driver);
  }
  // 배차를 푼 뒤에 남은 옛 요청 시각은 지금 배차가 아니다.
  const open = askedMs > 0 && askedMs > releasedMs;
  if (status === 'rejected') {
    // 거절한 뒤 다시 보내면 요청 시각과 고친 시각이 같은 순간에 적힌다. 그러면 새 요청의 답을 기다리는 중이다.
    const askedAfter = open && askedMs >= millis(b.updatedAt);
    if (!askedAfter) return say('rejected', '');
  }
  if (open) return say(nowMs - askedMs < DISPATCH_ANSWER_MS ? 'waiting' : 'no_answer', toAll ? '' : asked || driver);
  if (driver || b.driverChatId || b.driverAssigned === true || b.acceptedAt) return say('by_hand');
  return say('none');
}

/** 더 확인할 것이 없는 배차. 기사가 가고, 수락한 뒤 바뀐 것도 없다. */
export function dispatchSettled(booking, nowMs = Date.now()) {
  const { assigned, changed } = dispatchState(booking, nowMs);
  return assigned && !changed.length;
}

/** 관리 화면에 보일 한 줄. 배정으로 봐도 되면 이름만, 아니면 왜 아닌지까지. */
export function dispatchLine(booking, nowMs = Date.now()) {
  const { state, driver, changed } = dispatchState(booking, nowMs);
  const who = driver || '기사들';
  switch (state) {
    case 'waiting': return `${who} 답 기다리는 중`;
    case 'no_answer': return `기사 미배정 · ${who} 답 없음`;
    case 'rejected': return '기사 미배정 · 거절한 기사 있음';
    case 'mismatch': return `확인 필요 · 다른 기사가 이미 수락했는데 ${who}에게 다시 보냄`;
    case 'none': return '기사 미배정';
    default: return `${driver || '기사 배정됨'}${changed.length ? ` · 수락한 뒤 ${changed.join(', ')} 바뀜` : ''}`;
  }
}
