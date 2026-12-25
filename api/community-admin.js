/**
 * Vercel API Route: Community Admin Moderation (UIUX P9 실배선, 2026-07-13)
 *   GET  /api/community-admin              — 검토 대기 글(status='review') + 열린 신고 + 규칙이 숨긴 글 + 통계
 *   GET  /api/community-admin?hiddenAfter=  — 규칙이 숨긴 글의 다음 묶음
 *   POST /api/community-admin              — { action, postId, replyId?, reportId? }
 *     - approve       : 글/댓글 status review→active (댓글 승인 시 replyCount+1)
 *     - hide          : 글/댓글 status →hidden (공개 중이던 댓글이면 replyCount-1)
 *     - resolve_report: 신고 status open→reviewed
 *
 * 이전 상태: /admin/community(CommunityModerationPage)는 하드코딩 샘플 데모였고
 * community_reports 는 적재만 되고 읽는 API 가 없었음 — 이 endpoint 가 그 공백을 채움.
 *
 * 인증: verifyAdminToken (ADMIN_EMAIL / admin claim) — 일반 사용자 403.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { HIDDEN_BY_RULE, closeReportsFor } from './_shared/community-report-rule.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  return res.end(JSON.stringify(body));
}
const _ok = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR') => ({ ok: false, error: msg, code });

const toMillis = (ts) => (ts && ts.toMillis ? ts.toMillis() : null);

const HIDDEN_PAGE = 50;
const DELETED = Object.freeze({ error: 'DELETED_BY_AUTHOR', status: 409, message: '작성자가 지운 글이라 되돌리지 않았어요.' });

/**
 * 신고 규칙이 먼저 숨긴 글 가운데 지금도 숨어 있는 것. 되돌리거나 작성자가 지운 것은 빠진다.
 * 문서 이름 순으로 한 묶음씩 읽는다. next 가 있으면 그 뒤에 더 있다.
 */
async function hiddenByRulePage(db, after) {
  let query = db.collection('community_reports').where('outcome', '==', HIDDEN_BY_RULE).orderBy(FieldPath.documentId());
  if (after) query = query.startAfter(after);
  const snap = await query.limit(HIDDEN_PAGE).get();
  const items = (await Promise.all(snap.docs.map(async (doc) => {
    const d = doc.data();
    const postRef = db.collection('community_posts').doc(d.postId);
    const [postDoc, replyDoc] = await Promise.all([
      postRef.get(), d.replyId ? postRef.collection('replies').doc(d.replyId).get() : null,
    ]);
    const target = replyDoc || postDoc;
    if (!target.exists || target.data().status !== 'hidden') return null;
    return {
      reportId: doc.id,
      postId: d.postId,
      replyId: d.replyId || null,
      reason: d.reason,
      createdAt: toMillis(d.createdAt),
      title: postDoc.exists ? postDoc.data().title : '',
      body: String(target.data().body || '').slice(0, 300),
    };
  }))).filter(Boolean).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { items, next: snap.docs.length === HIDDEN_PAGE ? snap.docs[HIDDEN_PAGE - 1].id : null };
}

async function handleGet(req, res, db) {
  const after = new URL(req.url || '/', 'https://x').searchParams.get('hiddenAfter');
  if (after) {
    const page = await hiddenByRulePage(db, after);
    return json(res, 200, _ok({ autoHidden: page.items, autoHiddenNext: page.next }));
  }


  // 검토 대기 글 — 단일 필드 where 라 복합 인덱스 불필요.
  const reviewSnap = await db.collection('community_posts')
    .where('status', '==', 'review').limit(50).get();
  const queue = reviewSnap.docs.map((doc) => {
    const d = doc.data();
    return {
      postId: doc.id,
      title: d.title,
      body: d.body,
      lang: d.lang,
      category: d.category,
      authorName: d.authorName,
      authorEmail: d.authorEmail || null, // 어드민 전용 화면 — 반복 신고자 파악용
      images: Array.isArray(d.images) ? d.images : [],
      createdAt: toMillis(d.createdAt),
    };
  }).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  // 열린 신고 + 대상 글 스냅샷 join
  const reportSnap = await db.collection('community_reports')
    .where('status', '==', 'open').limit(50).get();
  const reports = await Promise.all(reportSnap.docs.map(async (doc) => {
    const d = doc.data();
    let post = null;
    try {
      const postDoc = await db.collection('community_posts').doc(d.postId).get();
      if (postDoc.exists) {
        const p = postDoc.data();
        post = { title: p.title, body: String(p.body || '').slice(0, 300), status: p.status, authorName: p.authorName };
      }
    } catch { /* join 실패 = post null 로 표기 */ }
    return {
      reportId: doc.id,
      postId: d.postId,
      replyId: d.replyId || null,
      reason: d.reason,
      createdAt: toMillis(d.createdAt),
      post,
    };
  }));
  reports.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const { items: autoHidden, next: autoHiddenNext } = await hiddenByRulePage(db, null);

  return json(res, 200, _ok({
    queue,
    reports,
    autoHidden,
    autoHiddenNext,
    stats: { pendingReview: queue.length, openReports: reports.length, autoHidden: autoHidden.length },
  }));
}

async function handlePost(req, res, db) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const action = String(body.action || '');

  if (action === 'resolve_report') {
    const reportId = String(body.reportId || '');
    if (!reportId) return json(res, 400, _err('reportId required', 'MISSING_REPORT_ID'));
    const ref = db.collection('community_reports').doc(reportId);
    const doc = await ref.get();
    if (!doc.exists) return json(res, 404, _err('Report not found', 'NOT_FOUND'));
    await ref.update({ status: 'reviewed', reviewedAt: FieldValue.serverTimestamp() });
    return json(res, 200, _ok({ reportId, status: 'reviewed' }));
  }

  if (action !== 'approve' && action !== 'hide') {
    return json(res, 400, _err('invalid action', 'INVALID_ACTION'));
  }

  const postId = String(body.postId || '');
  if (!postId) return json(res, 400, _err('postId required', 'MISSING_POST_ID'));
  const postRef = db.collection('community_posts').doc(postId);
  const replyId = typeof body.replyId === 'string' && body.replyId ? body.replyId : null;
  const nextStatus = action === 'approve' ? 'active' : 'hidden';
  // 글을 정한 다음에 부른다. 신고를 닫다 실패해도 글은 이미 정한 대로다.
  const closeReports = (error) => closeReportsFor(db, {
    postId, replyId, reportId: typeof body.reportId === 'string' ? body.reportId : '', restored: action === 'approve' && !error,
  }).catch((error) => { console.error('[community-admin] close reports:', error); });

  if (replyId) {
    const replyRef = postRef.collection('replies').doc(replyId);
    // 트랜잭션: 동시 approve/hide(더블클릭·재시도)로 replyCount 이중 증감·음수화 방지(리뷰 fix).
    // like/unlike 경로와 동일하게 read+status write+counter increment 를 원자화.
    const result = await db.runTransaction(async (tx) => {
      const replyDoc = await tx.get(replyRef);
      if (!replyDoc.exists) return { error: 'NOT_FOUND' };
      const prev = replyDoc.data().status;
      if (prev === 'deleted') return DELETED;
      if (prev === nextStatus) return { status: nextStatus }; // 멱등 — 카운트 무변
      tx.update(replyRef, { status: nextStatus, moderatedAt: FieldValue.serverTimestamp() });
      // 공개 카운트 정합: review/hidden→active = +1, active→hidden = -1
      if (nextStatus === 'active' && prev !== 'active') {
        tx.update(postRef, { replyCount: FieldValue.increment(1) });
      } else if (prev === 'active' && nextStatus !== 'active') {
        tx.update(postRef, { replyCount: FieldValue.increment(-1) });
      }
      return { status: nextStatus };
    });
    if (result.error === 'NOT_FOUND') return json(res, 404, _err('Reply not found', result.error));
    await closeReports(result.error);
    if (result.error) return json(res, result.status, _err(result.message, result.error));
    return json(res, 200, _ok({ postId, replyId, status: nextStatus }));
  }

  // 목록을 열어 둔 사이에 작성자가 지웠을 수 있다. 지운 글은 되돌리기로도 다시 공개하지 않는다.
  const result = await db.runTransaction(async (tx) => {
    const postDoc = await tx.get(postRef);
    if (!postDoc.exists) return { error: 'NOT_FOUND' };
    if (postDoc.data().status === 'deleted') return DELETED;
    tx.update(postRef, { status: nextStatus, moderatedAt: FieldValue.serverTimestamp() });
    return { status: nextStatus };
  });
  if (result.error === 'NOT_FOUND') return json(res, 404, _err('Post not found', result.error));
  await closeReports(result.error);
  if (result.error) return json(res, result.status, _err(result.message, result.error));
  return json(res, 200, _ok({ postId, status: nextStatus }));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  try {
    const auth = await verifyAdminToken(req);
    if (!auth.ok) return json(res, auth.status, _err(auth.error, 'ADMIN_AUTH_REQUIRED'));

    const db = initAdminDb('community-admin');
    if (!db) return json(res, 500, _err('Firestore unavailable', 'DB_UNAVAILABLE'));
    if (req.method === 'GET') return await handleGet(req, res, db);
    if (req.method === 'POST') return await handlePost(req, res, db);
    return json(res, 405, _err('Method Not Allowed', 'METHOD_NOT_ALLOWED'));
  } catch (err) {
    console.error('[community-admin]', err);
    return json(res, 500, _err(err.message, 'INTERNAL_ERROR'));
  }
}
