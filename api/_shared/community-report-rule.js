/**
 * 신고된 커뮤니티 글·댓글을 먼저 숨긴다 (2026-12-25, 운영자 결정 "5종류로 줄여").
 *
 * 규칙:
 *  1. 공개 중인 글이 신고되면 바로 숨긴다. 지우지 않는다 — 관리 › 커뮤니티에서 한 번에 되돌린다.
 *  2. 운영자가 한 번 보고 그대로 두기로 한 글(moderatedAt 있음)은 다시 신고돼도 숨기지 않는다.
 *  3. 저절로 숨기는 것은 24시간에 10건까지. 넘으면 숨기지 않고 신고를 열어 둔다(누가 한꺼번에 신고하는 경우).
 *  4. 무엇을 왜 숨겼는지 신고 문서와 글 문서에 남긴다. 신고한 사람은 적지 않는다.
 *
 * 스위치 `community_report_autohide_enabled` 가 꺼져 있거나 읽지 못하면 아무것도 하지 않는다(지금과 같음).
 */
import { FieldValue } from 'firebase-admin/firestore';
import { checkIpRateLimit } from './ip-rate-limit.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';

export const REPORT_RULE_DAILY_CAP = 10;
export const HIDDEN_BY_RULE = 'hidden_by_rule';

/**
 * @returns {Promise<'off'|'capped'|'already_off'|'kept'|'hidden_by_rule'>}
 *   off = 스위치 꺼짐, capped = 하루 상한(신고는 열린 채), already_off = 이미 안 보이는 글, kept = 운영자가 두기로 한 글
 */
export async function applyReportRule(db, { postId, replyId, reportId, reason }) {
  if (!(await getFailClosedRuntimeFlag(db, 'community_report_autohide_enabled'))) return 'off';

  const postRef = db.collection('community_posts').doc(postId);
  const targetRef = replyId ? postRef.collection('replies').doc(replyId) : postRef;
  const reportRef = db.collection('community_reports').doc(reportId);
  const settle = (outcome) => ({ status: 'actioned', outcome, reviewedAt: FieldValue.serverTimestamp() });
  const waiting = (data) => Boolean(data) && data.status === 'active' && !data.moderatedAt;

  // 상한은 정말 숨길 글에만 쓴다. 이미 숨은 글을 거듭 신고해 상한을 비우지 못하게.
  const seen = await targetRef.get();
  if (waiting(seen.exists ? seen.data() : null)) {
    const cap = await checkIpRateLimit({
      db, ip: 'report-rule', collection: 'community_rate_limits', windowMs: 24 * 60 * 60 * 1000, maxRequests: REPORT_RULE_DAILY_CAP,
    });
    // 셀 수 없으면 숨기지 않는다 — 상한 없이 도는 자동 숨김은 두지 않는다.
    if (!cap.ok || cap.degraded) return 'capped';
  }

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(targetRef);
    const target = snap.exists ? snap.data() : null;
    if (!target || target.status !== 'active') {
      tx.update(reportRef, settle('already_off'));
      return 'already_off';
    }
    if (target.moderatedAt) {
      tx.update(reportRef, settle('kept'));
      return 'kept';
    }
    tx.update(targetRef, { status: 'hidden', hiddenByRule: { reportId, reason, atMs: Date.now() } });
    if (replyId) tx.update(postRef, { replyCount: FieldValue.increment(-1) });
    tx.update(reportRef, settle(HIDDEN_BY_RULE));
    return HIDDEN_BY_RULE;
  });
}

/**
 * 운영자가 글을 숨기거나 두기로 하면 그 글의 열린 신고도 함께 닫는다. 같은 일을 두 번 누르지 않게.
 * 글을 정한 다음에 부르므로 실패해도 글은 정한 대로다. 스위치가 꺼져 있으면 지금처럼 신고는 따로 닫는다.
 */
export async function closeReportsFor(db, { postId, replyId, reportId, restored }) {
  if (reportId && restored) {
    await db.collection('community_reports').doc(reportId).update({ outcome: 'restored', reviewedAt: FieldValue.serverTimestamp() });
  }
  if (!(await getFailClosedRuntimeFlag(db, 'community_report_autohide_enabled'))) return;
  const open = await db.collection('community_reports')
    .where('postId', '==', postId).where('status', '==', 'open').limit(50).get();
  await Promise.all(open.docs
    .filter((doc) => (doc.data().replyId || null) === (replyId || null))
    .map((doc) => doc.ref.update({ status: 'reviewed', reviewedAt: FieldValue.serverTimestamp() })));
}
