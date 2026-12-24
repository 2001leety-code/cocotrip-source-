/**
 * 기사 텔레그램 글에서 예약 정보 지우기 (2026-12-23).
 *
 * "배차가 닫혔다"(status)와 "글을 지웠다"(wipePending)는 다른 일이다. 앞의 것만 적고 텔레그램이 한 번 실패하면 손님 정보가 기사 폰에 남는다.
 * 그래서 닫을 때 지울 글 번호를 wipeIds 에 적어 두고, 점검(dispatch-sweep)이 실제로 지워질 때까지 다시 한다.
 *   telegramMessageId = 지금 요청의 글(단추가 있는 글)   extraMessageIds = 수락한 운행의 손님 정보가 든 글(배차를 풀 때까지 남긴다)
 *   wipePending · wipeIds · wipeSinceMs = 지워야 할 글
 */
import { callBot } from './telegram-bot.js';

/** 기사가 봇을 막으면 영영 못 지운다. 이만큼 해 보고 운영자에게 한 번 알린다. */
const GIVE_UP_MS = 3 * 24 * 60 * 60 * 1000;
const idList = (...values) => [...new Set(values.flat().filter((id) => Number.isInteger(id)))];

/** 닫히는 요청의 글. 수락한 운행의 글(extraMessageIds)은 넣지 않는다 — 같은 기사에게 다시 보낸 요청이 만료돼도 운행 정보는 남아야 한다. */
export const requestMessageIds = (d) => idList(d.telegramMessageId, d.wipeIds || []);
/** 배차를 풀 때: 이 문서로 기사에게 간 글을 모두 지운다. */
export const releasePatch = (d, nowMs) => ({ status: 'expired', closedReason: 'REPLACED', extraMessageIds: [], ...wipePatch([requestMessageIds(d), d.extraMessageIds || []].flat(), nowMs) });
/** 배차를 풀 때 닫을 것이 남은 문서인가 */
export const needsRelease = (d) => d.status === 'sent' || d.status === 'accepted' || (d.extraMessageIds || []).length > 0;

/** 문서에 함께 적을 칸. 지울 글이 없으면 빈 값. */
export function wipePatch(messageIds, nowMs = Date.now()) {
  const wipeIds = idList(messageIds);
  return wipeIds.length ? { wipePending: true, wipeIds, wipeSinceMs: nowMs } : {};
}

/** 누른 글이 지금 요청의 글인가. 같은 기사에게 다시 보내면 문서는 하나라, 옛 글의 단추를 눌러도 새 요청이 수락된다. */
export const isStaleButton = (d, messageId) => !!messageId && !!d.telegramMessageId && Number(messageId) !== Number(d.telegramMessageId);

/**
 * 배차 글을 보낸 뒤 기록한다. 같은 예약·기사의 앞 기록을 덮어쓰므로, 앞 글은 지울 목록으로 옮긴다.
 * 앞 요청이 수락된 채면 그 글은 지금 운행 정보일 수 있어 지우지 않고 들고 있는다(배차를 풀 때 함께 지운다).
 */
export async function recordDispatchSent(db, { orderID, driverChatId, record }) {
  const ref = db.collection('dispatch_messages').doc(`${orderID}_${driverChatId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const old = snap.exists ? snap.data() : {};
    const running = old.status === 'accepted';
    const keep = idList(old.extraMessageIds || [], running ? old.telegramMessageId : []);
    tx.set(ref, { ...record, ...(keep.length ? { extraMessageIds: keep } : {}), ...wipePatch(running ? old.wipeIds || [] : requestMessageIds(old)) });
  });
}

/** 이 글 하나를 지울 목록에 더한다. 그 사이 새로 보낸 요청이나 지금 운행의 글은 건드리지 않는다. */
const addWipe = (tx, ref, d, messageId) => tx.update(ref, wipePatch([d.wipeIds || [], messageId].flat()));

/**
 * 수락한 기사에게 손님 정보가 간 뒤. messageId = 그 정보가 실제로 든 글.
 * 보내는 사이 배차가 풀렸으면 그 글만 지울 목록에 넣는다 — 같은 기사에게 새로 보낸 요청이 같은 문서에 있을 수 있다.
 */
export async function recordAcceptedDelivery(db, ref, messageId) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !Number.isInteger(messageId)) return;
    const d = snap.data();
    const running = d.status === 'accepted' || (d.extraMessageIds || []).length > 0;
    if (!running) addWipe(tx, ref, d, messageId);
    else if (messageId !== d.telegramMessageId) tx.update(ref, { extraMessageIds: idList(d.extraMessageIds || [], messageId) });
  });
}

/** 글을 바로 못 지웠다 — 다음 점검이 지운다. */
export async function wipeLater(db, ref, messageId) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && Number.isInteger(messageId)) addWipe(tx, ref, snap.data(), messageId);
  });
}

/** 글 하나를 지운다. 삭제가 안 되면(48시간이 지남) 내용을 바꾼다. @returns {Promise<boolean>} 손님 정보가 이제 없는가 */
async function eraseMessage(token, chatId, messageId, text) {
  const gone = (err) => /message to (delete|edit) not found|not modified/i.test(err.message);
  try {
    await callBot(token, 'deleteMessage', { chat_id: chatId, message_id: messageId });
    return true;
  } catch (err) { if (gone(err)) return true; }
  try {
    await callBot(token, 'editMessageText', { chat_id: chatId, message_id: messageId, text });
    return true;
  } catch (err) {
    if (gone(err)) return true;
    console.warn('[dispatch-wipe] 글을 지우지 못함, 다음에 다시:', err.message);
    return false;
  }
}

/** 지울 글이 남은 배차 문서를 처리한다. onGiveUp(d) = 끝내 못 지웠을 때 한 번. @returns {Promise<{ wiped: number, left: number }>} */
export async function wipeDispatchMessages({ db, token, onGiveUp, limit, nowMs = Date.now() }) {
  const due = await db.collection('dispatch_messages').where('wipePending', '==', true).limit(limit).get();
  let wiped = 0;
  let left = 0;
  for (const doc of due.docs) {
    const d = doc.data();
    const done = [];
    for (const id of d.wipeIds || []) {
      if (await eraseMessage(token, d.driverChatId, id, `닫힌 배차 요청입니다.\n예약번호: ${d.orderID}\n\n고객 정보는 파기되었습니다.`)) done.push(id);
    }
    let gaveUp = false;
    let remains = false;
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref); // 그 사이 다시 보내 새 글이 늘었을 수 있다
      if (!fresh.exists) return;
      const wipeIds = idList(fresh.data().wipeIds || []).filter((id) => !done.includes(id));
      remains = wipeIds.length > 0;
      gaveUp = remains && nowMs - (fresh.data().wipeSinceMs || nowMs) > GIVE_UP_MS;
      tx.update(doc.ref, { wipeIds, wipePending: remains && !gaveUp });
    });
    if (remains) left++; else wiped++;
    if (gaveUp) await Promise.resolve(onGiveUp(d)).catch((err) => console.warn('[dispatch-wipe] 알림 실패:', err.message));
  }
  return { wiped, left };
}
