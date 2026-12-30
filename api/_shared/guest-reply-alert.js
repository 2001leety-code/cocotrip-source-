/**
 * 예약 손님께 "답장이 왔어요" 알리기 (2026-12-29). 담당자가 답한 때만이다. AI 의 답은 손님이 보고 있을 때 바로 뜬다.
 *   1) tellGuest        답장 12초 뒤에도 안 봤으면 손님이 켠 폰으로 알림
 *   2) sendReplyMails   그래도 안 보면 메일 한 통 (_crons/guest-reply-mail.js, 5분마다)
 *   회원인데 메일 칸이 비었으면 그 계정의 확인된 메일로. 대신 결제한 사람에게는 보내지 않는다. 보낼 곳이 없으면 담당자에게 알린다.
 * 어느 쪽에도 이름, 답장의 글, 예약 번호를 넣지 않는다: 잠금 화면과 메일 미리 보기는 다른 사람도 본다.
 */
import { sendPushToPhones } from '../_send-push.js';
import { sendEmail } from '../_send-email.js';
import { isGuestManagedBooking } from './booking-access.js';
import { cleanContactEmail } from './booking-contact.js';
import { escapeHtml } from './escape.js';
import { MAIL_COLOR as C, MAIL_FONT } from './mail-theme.js';
import { notify } from './notify.js';
import { refundMailTo } from './refund-mail-to.js';
import { publicSiteOrigin } from './internal-base-url.js';
import { isAmbiguousSendError } from './processor-outcome.js';
import { captureError } from './sentry.js';
import { MAIL_AFTER_PUSH_MS, MAIL_GAP_MS, canChat, chatIdFor, createChatToken, hasUnseenReply, isBookingChat, messengerOpen } from './guest-messenger.js';

const LOOKING_MS = 12_000; // 화면은 8초마다 묻고, 답장을 받으면 바로 한 번 더 물어 봤다고 적는다
const MAX_MAILS_PER_RUN = 15;
const MAX_TRIES = 3;

export const ALERT_TEXT = {
  ko: { push: '새 메시지가 왔어요.', subject: '[CocoTrip] 담당자의 답장이 왔어요', title: '담당자의 답장이 왔어요', body: '예약하신 여행에 대해 새 답장이 있어요. 아래 단추를 누르면 대화가 열려요.', button: '답장 보기', login: '예약하신 계정으로 로그인하면 열려요.', own: '이 링크는 고객님만 쓰세요. 이 링크를 가진 사람은 대화를 볼 수 있어요.' },
  en: { push: 'You have a new message.', subject: '[CocoTrip] Our team replied to you', title: 'Our team replied to you', body: 'There is a new reply about your trip. Press the button to open the conversation.', button: 'Read the reply', login: 'Please sign in with the account you booked with.', own: 'Please keep this link to yourself. Anyone who has it can read the conversation.' },
  ja: { push: '新しいメッセージがあります。', subject: '[CocoTrip] 担当者から返信が届きました', title: '担当者から返信が届きました', body: 'ご予約の旅行について新しい返信があります。下のボタンを押すと会話が開きます。', button: '返信を見る', login: 'ご予約時のアカウントでログインしてください。', own: 'このリンクはお客様専用です。リンクを知っている方は会話を見ることができます。' },
  zh: { push: '您有一条新消息。', subject: '[CocoTrip] 工作人员回复了您', title: '工作人员回复了您', body: '关于您预订的行程，有一条新回复。点击下方按钮即可打开对话。', button: '查看回复', login: '请使用预订时的账号登录。', own: '此链接仅供您本人使用。拥有此链接的人可以查看对话内容。' },
};
const langOf = value => (Object.hasOwn(ALERT_TEXT, value) ? value : 'en');
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/** 답장 바로 뒤에 부른다. 손님이 대화를 보고 있으면(guestSeenAtMs) 아무것도 하지 않는다. */
export async function tellGuest(db, sessionId, { pause = wait, send = sendPushToPhones, now = Date.now } = {}) {
  if (!isBookingChat(sessionId) || !await messengerOpen(db, now())) return { sent: 0 };
  const ref = db.collection('chat_sessions').doc(sessionId);
  if (!(await ref.get()).data()?.guestPhones?.length) return { sent: 0 }; // 켠 폰이 없으면 메일이 맡는다
  await pause(LOOKING_MS);
  const talk = (await ref.get()).data();
  if (!hasUnseenReply(talk) || !talk.guestPhones?.length) return { sent: 0 };
  const { sent, gone = [] } = await send(talk.guestPhones, { title: 'CocoTrip', body: ALERT_TEXT[langOf(talk.language)].push, url: `/messages/${sessionId}`, tag: 'guest-messenger' });
  await db.runTransaction(async (tx) => {
    const fresh = (await tx.get(ref)).data();
    if (!fresh) return;
    const patch = {
      ...(gone.length ? { guestPhones: (fresh.guestPhones || []).filter(phone => !gone.includes(phone.id)) } : {}),
      // 폰에 갔으면 메일은 더 기다린다. 그 사이 봤으면 메일 표시는 이미 지워졌다.
      ...(sent && fresh.guestMailDueAtMs ? { guestMailDueAtMs: now() + MAIL_AFTER_PUSH_MS } : {}),
    };
    if (Object.keys(patch).length) tx.update(ref, patch);
  });
  return { sent };
}

/** 대화를 여는 주소. 로그인 없이 결제한 손님은 대화만 열리는 링크, 회원은 로그인해야 열리는 주소. */
export async function mailTarget(bookingID, booking, nowMs) {
  const guest = isGuestManagedBooking(booking);
  const to = cleanContactEmail(guest ? booking.payerEmail : booking.userEmail || await refundMailTo(booking));
  const path = guest ? `/messages#t=${createChatToken({ bookingID, booking, nowMs })}` : `/messages/${chatIdFor(bookingID)}`;
  return { to, guest, url: publicSiteOrigin() + path };
}

export function buildReplyMail({ language, url, guest }) {
  const lang = langOf(language);
  const t = ALERT_TEXT[lang];
  const note = guest ? t.own : t.login;
  const p = (text, size) => `<p style="margin:0 0 20px 0;font-size:${size}px;line-height:1.5;">${escapeHtml(text)}</p>`;
  const html = `<!DOCTYPE html>
<html lang="${lang}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(t.subject)}</title></head>
<body style="margin:0;padding:0;background:${C.paper100};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper100};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:${C.paper50};border:1px solid ${C.line400};border-radius:4px;"><tr><td style="padding:28px 20px;font-family:${MAIL_FONT[lang]};color:${C.ink900};text-align:left;">
<p style="margin:0 0 20px 0;font-size:14px;font-weight:700;letter-spacing:1px;">CocoTrip</p>
<h1 style="margin:0 0 16px 0;font-size:22px;line-height:30px;font-weight:700;">${escapeHtml(t.title)}</h1>
${p(t.body, 16)}
<p style="margin:0 0 20px 0;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 24px;background:${C.ink900};border:1px solid ${C.ink400};border-radius:4px;color:${C.paper50};font-size:16px;font-weight:700;text-decoration:none;">${escapeHtml(t.button)}</a></p>
${p(note, 14)}
</td></tr></table></td></tr></table></body></html>`;
  return { subject: t.subject, html, text: [t.title, '', t.body, '', `${t.button}: ${url}`, '', note, '', 'CocoTrip'].join('\n') };
}

/** 답장은 대화에 남았지만 손님께 알릴 길이 없다. 담당자가 다른 길로 연락하게 한다. */
const tellStaffNoAddress = trip => notify('inquiry', `✉️ <b>손님이 답장을 아직 안 봤어요</b>\n메일 주소가 없어 답장이 왔다고 알리지 못했어요. 급한 일이면 예약에 적힌 연락처로 알려 주세요.\n예약: ${escapeHtml([trip?.date, trip?.service].filter(Boolean).join(' · ') || '컨트롤의 웹 채팅에서 확인')}`).catch(() => {});

/**
 * 안 본 답장이 있는 손님께 메일. 먼저 선점하고(표시를 지우고) 보낸다: 겹쳐 돌아도 한 통이다.
 * 확실히 안 간 것만 세 번까지 다시 보낸다. 갔는지 모르면 다시 보내지 않는다.
 */
export async function sendReplyMails({ db, FieldValue, send = sendEmail, now = Date.now }) {
  const nowMs = now();
  const done = { due: 0, sent: 0, seen: 0, later: 0, noAddress: 0, failed: 0 };
  if (!await messengerOpen(db, nowMs)) return { ...done, off: true };
  const { docs } = await db.collection('chat_sessions').where('guestMailDueAtMs', '<=', nowMs).limit(MAX_MAILS_PER_RUN).get();
  for (const { id, ref } of docs) {
    done.due += 1;
    const claim = await db.runTransaction(async (tx) => {
      const talk = (await tx.get(ref)).data();
      if (!talk?.guestMailDueAtMs || talk.guestMailDueAtMs > nowMs) return { why: 'later' };
      const over = why => { tx.update(ref, { guestMailDueAtMs: FieldValue.delete() }); return { why, trip: talk.trip }; };
      if (!isBookingChat(id) || !hasUnseenReply(talk)) return over('seen');
      const next = (talk.guestMailedAtMs || 0) + MAIL_GAP_MS;
      if (next > nowMs) { tx.update(ref, { guestMailDueAtMs: next }); return { why: 'later' }; }
      const snap = await tx.get(db.collection('bookings').doc(String(talk.bookingID || '-')));
      const booking = snap.exists ? snap.data() : null;
      if (!booking || chatIdFor(snap.id) !== id || !canChat(booking, nowMs, talk)) return over('noAddress');
      tx.update(ref, { guestMailDueAtMs: FieldValue.delete(), guestMailedAtMs: nowMs });
      return { why: 'send', trip: talk.trip, bookingID: snap.id, booking, language: talk.language, before: talk.guestMailedAtMs || 0, tries: talk.guestMailTries || 0 };
    });
    if (claim.why === 'noAddress') await tellStaffNoAddress(claim.trip);
    if (claim.why !== 'send') { done[claim.why] += 1; continue; }
    try {
      let target;
      // 계정의 메일을 못 읽은 것은 아직 안 보낸 것이다: 아래에서 다시 한다.
      try { target = await mailTarget(claim.bookingID, claim.booking, nowMs); } catch (error) { throw Object.assign(new Error('guest mail address not read'), { preSend: true, cause: error }); }
      if (!target.to) {
        done.noAddress += 1;
        await ref.update({ guestMailTries: FieldValue.delete() });
        await tellStaffNoAddress(claim.trip);
        continue;
      }
      await send({ to: target.to, ...buildReplyMail({ language: claim.language, ...target }) });
      await ref.update({ guestMailTries: FieldValue.delete() });
      done.sent += 1;
    } catch (error) {
      done.failed += 1;
      const again = !isAmbiguousSendError(error) && claim.tries + 1 < MAX_TRIES;
      await ref.update(again ? { guestMailDueAtMs: nowMs + 10 * 60_000, guestMailedAtMs: claim.before, guestMailTries: claim.tries + 1 } : { guestMailTries: FieldValue.delete() });
      if (!again) await captureError(new Error('guest reply mail not sent'), { route: 'guest-reply-mail' }).catch(() => {});
    }
  }
  return done;
}
