/** 예약 손님이 담당자의 답장을 안 봤을 때 메일 한 통 (2026-12-29, 5분마다). 규칙은 guest-reply-alert.js. 🔒 guest_messenger_enabled 가 꺼져 있으면 스위치만 읽고 끝난다. */
import { FieldValue } from 'firebase-admin/firestore';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { sendReplyMails } from '../_shared/guest-reply-alert.js';

export default async function handler(req, res) {
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
  const db = initAdminDb('guest-reply-mail');
  if (!db) return res.status(503).json({ ok: false, error: 'DB_UNAVAILABLE' });
  const done = await sendReplyMails({ db, FieldValue });
  return res.status(200).json({ ok: true, done });
}
