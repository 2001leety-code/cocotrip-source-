/**
 * 봇 가르치기 (운영자 2026-12-29 "응대 학습은 무조건있어야해"). 관리자 전용.
 *
 *   GET                         → { enabled, more, questions, taught }
 *   GET ?chat=세션 | ?inbox=문서 → { enabled, question }     방금 답한 글에 가르칠 질문이 있으면 그 하나, 없으면 null
 *   POST { action: 'make', key?, question?, said }           → 네 언어 글과 한글 뜻, 막힌 까닭, 눌러야 할 확인, 어긋나는 답. 저장하지 않는다
 *   POST { action: 'save', draftId, key?, item, ticks, use, replace? } → 태윤 님이 확인한 글을 저장한다. 검사를 처음부터 다시 한다
 *   POST { action: 'switch', id, on } · { action: 'edit', id, item, ticks } · { action: 'delete', id } · { action: 'skip', key } · { action: 'try', question }
 *
 * 손님께 아무것도 보내지 않는다. 봇이 쓰는지는 스위치 learned_answers_enabled 가 정하고, 꺼져 있어도 미리 가르쳐 둘 수 있다.
 */
import { createHash } from 'node:crypto';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { decideAnswer } from './_shared/auto-reply-center.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { LEARNED_ANSWERS, LEARNED_FLAG, LEARNED_ID, LEARNED_LIMIT, withLearned } from './_shared/learned-answers.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { loadChatEntries } from './_shared/support-chat.js';
import { TEACH_LANGUAGES, checkTaught, protectedTopic } from './_shared/teach-checks.js';
import { hasOpenGap, listTeachQuestions, publicQuestion, teachRef, teachSource } from './_shared/teach-questions.js';
import { compareWithAll, koreanMeaning, writeForEveryone } from './_shared/teach-writer.js';

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

const METHODS = 'GET, POST, OPTIONS';
const HEADERS = 'Authorization, Content-Type';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOG_LIMIT = 20;
const MEANINGS = ['en', 'ja', 'zh'];

const filled = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const words = (value, langs) => (value && typeof value === 'object' && langs.every(lang => filled(value[lang], 2000)) ? Object.fromEntries(langs.map(lang => [lang, value[lang].trim()])) : null);
function readItem(value) {
  const answer = words(value?.answer, TEACH_LANGUAGES);
  const meaning = words(value?.meaning, MEANINGS);
  return answer && meaning && filled(value.ask, 300) ? { ask: value.ask.trim(), askEn: filled(value.askEn, 300) ? value.askEn.trim() : '', answer, meaning } : null;
}
function readBody(body) {
  try { const value = typeof body === 'string' || Buffer.isBuffer(body) ? JSON.parse(String(body)) : body; return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; }
}
/** 같은 확인을 두 번 눌러도 답은 하나다: 번호를 그 확인에서 만든다. */
const idOf = draftId => `LEARN-${createHash('sha256').update(draftId.toLowerCase()).digest('hex').slice(0, 8).toUpperCase()}`;
const publicTaught = (id, data, uid) => ({ id, ask: data.ask, askEn: data.askEn || '', answer: data.answer, meaning: data.meaning, on: data.on === true, kind: data.kind, mine: data.taughtBy?.uid === uid,
  taughtAtMs: data.taughtAtMs, updatedAtMs: data.updatedAtMs, used: Number(data.used) || 0, lastUsedAtMs: data.lastUsedAtMs || null,
  log: (Array.isArray(data.log) ? data.log : []).map(({ atMs, what, was }) => ({ atMs, what, was: was || '' })) });

async function readTaught(db) {
  const snapshot = await db.collection(LEARNED_ANSWERS).limit(LEARNED_LIMIT * 2).get();
  return snapshot.docs.filter(doc => LEARNED_ID.test(doc.id) && doc.data().ask && doc.data().answer);
}

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-teach');
}
async function defaultCreateModel(modelConfig, context = {}) {
  const { createLlmModel, resolveLlmApiKey } = await import('./_shared/llm/index.js');
  return createLlmModel(modelConfig, { role: 'chat', stage: 'teach', timeoutMs: 12_000, noThinking: true, ...context, ledger: 'teach', apiKey: resolveLlmApiKey(context.role || 'chat') });
}

/** 가르친 뒤의 검사 결과에서, 눌러야 하는데 누르지 않은 것 */
const unticked = (checks, ticks) => checks.ticks.filter(tick => !Array.isArray(ticks) || !ticks.includes(tick.code));

export function createAdminTeachHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, createModel = defaultCreateModel, now = Date.now, list = listTeachQuestions } = {}) {
  const actions = {
    /** 저장하지 않는다. AI 에 세 번 묻는다: 쓰기 한 번, 그다음 뜻 되짚기와 견주기를 함께. */
    async make({ db, body }) {
      const { said, question: typed = '', key = '', id = '' } = body;
      if (!filled(said, 4000) || (typed && !filled(typed, 1000)) || (!key && !typed)) return [400, { code: 'INVALID_REQUEST' }];
      const source = key ? (await list(db)).items.find(item => item.key === key) : null;
      if (key && !source) return [404, { code: 'QUESTION_GONE' }];
      const question = typed || source.original || source.question;
      const topic = protectedTopic(question);
      if (topic || source?.closed) return [200, { data: { blocks: [{ code: 'TOPIC', say: topic ? topic.say : source.closed }], ticks: [], item: null } }];
      const made = await writeForEveryone({ question, said, createModel });
      if (!made) return [503, { code: 'MAKE_FAILED' }];
      if (made.empty) return [200, { data: { blocks: [{ code: 'NO_ANSWER', say: '이 글에는 다른 손님께도 드릴 답이 없어요. 답을 직접 적어 주세요' }], ticks: [], item: null } }];
      const context = { names: source ? source.names : [], said, oneGuest: made.oneGuest };
      const first = checkTaught(made, context);
      const draft = { ask: made.ask, askEn: made.askEn, answer: made.answer, meaning: null };
      // 이미 막힌 글은 뜻을 되짚지 않는다: 고쳐서 다시 만들 글이다.
      if (first.blocks.length) return [200, { data: { ...first, item: draft, against: [], same: [] } }];
      const taught = (await readTaught(db)).filter(doc => doc.id !== id && doc.data().kind === 'answer').map(doc => ({ id: doc.id, ask: doc.data().ask, ko: doc.data().answer.ko }));
      const [meaning, compared] = await Promise.all([koreanMeaning(made.answer, createModel),
        compareWithAll({ ask: made.ask, answer: made.answer.ko, others: [...loadChatEntries().map(entry => ({ id: entry.id, ko: entry.ko })), ...taught], createModel }).catch(() => null)]);
      if (!meaning) return [503, { code: 'MAKE_FAILED' }];
      const item = { ...draft, meaning };
      return [200, { data: { ...checkTaught(item, context), item, compared: compared !== null, against: compared ? compared.against : [], same: compared ? compared.same : [] } }];
    },

    async save({ db, body, auth }) {
      const item = readItem(body.item);
      const source = body.key ? teachSource(body.key) : null;
      if (!item || !UUID.test(String(body.draftId || '')) || !['answer', 'manual'].includes(body.use) || (body.key && !source) || (body.replace && !LEARNED_ID.test(body.replace))) return [400, { code: 'INVALID_REQUEST' }];
      const row = source ? (await list(db)).items.find(one => one.key === body.key) : null;
      const checks = checkTaught(item, { names: row ? row.names : [] });
      if (checks.blocks.length) return [422, { code: 'BLOCKED', data: checks }];
      if (unticked(checks, body.ticks).length) return [422, { code: 'NOT_CONFIRMED', data: checks }];
      const nowMs = now();
      const id = idOf(body.draftId);
      const refs = db.collection(LEARNED_ANSWERS);
      const full = (await readTaught(db)).length >= LEARNED_LIMIT;
      return db.runTransaction(async tx => {
        const [mine, old, asked] = await Promise.all([tx.get(refs.doc(id)), body.replace ? tx.get(refs.doc(body.replace)) : null, source ? tx.get(teachRef(db, source)) : null]);
        if (mine.exists) return [200, { data: { taught: publicTaught(id, mine.data(), auth.uid) } }];
        if (full && !old?.exists) return [409, { code: 'TOO_MANY' }];
        const data = { schemaVersion: 1, kind: body.use, on: body.use === 'answer', ...item, taughtBy: { uid: auth.uid }, taughtAtMs: nowMs, updatedAtMs: nowMs, used: 0, lastUsedAtMs: null,
          log: [{ atMs: nowMs, by: auth.uid, what: body.use === 'answer' ? '가르침' : '매뉴얼을 고쳐 달라고 남김' }] };
        tx.set(refs.doc(id), data);
        if (old?.exists) tx.update(refs.doc(body.replace), { on: false, updatedAtMs: nowMs, log: [...(old.data().log || []), { atMs: nowMs, by: auth.uid, what: '새 답으로 바꿔서 끔' }].slice(-LOG_LIMIT) });
        if (asked?.exists) tx.update(teachRef(db, source), { teach: { state: 'taught', atMs: nowMs } });
        return [200, { data: { taught: publicTaught(id, data, auth.uid) } }];
      });
    },

    async switch({ db, body, auth }) {
      if (typeof body.on !== 'boolean') return [400, { code: 'INVALID_REQUEST' }];
      return changeOne(db, body.id, auth, data => (data.kind !== 'answer' ? null : data.on === body.on ? {} : { on: body.on, what: body.on ? '켬' : '끔' }), now());
    },

    async edit({ db, body, auth }) {
      const item = readItem(body.item);
      if (!item) return [400, { code: 'INVALID_REQUEST' }];
      const checks = checkTaught(item);
      if (checks.blocks.length) return [422, { code: 'BLOCKED', data: checks }];
      if (unticked(checks, body.ticks).length) return [422, { code: 'NOT_CONFIRMED', data: checks }];
      return changeOne(db, body.id, auth, data => ({ ...item, what: '고침', was: data.answer.ko }), now());
    },

    /** 컨트롤의 "꾹 눌러 지우기"가 부른다. 되돌릴 수 없다. */
    async delete({ db, body }) {
      if (!LEARNED_ID.test(String(body.id || ''))) return [400, { code: 'INVALID_REQUEST' }];
      await db.collection(LEARNED_ANSWERS).doc(body.id).delete();
      return [200, { data: { deleted: true } }];
    },

    async skip({ db, body }) {
      const source = teachSource(body.key);
      if (!source) return [400, { code: 'INVALID_REQUEST' }];
      return db.runTransaction(async tx => {
        const row = await tx.get(teachRef(db, source));
        if (!row.exists) return [404, { code: 'QUESTION_GONE' }];
        tx.update(teachRef(db, source), { teach: { state: 'skipped', atMs: now() } });
        return [200, { data: { skipped: true } }];
      });
    },

    /** 지어낸 질문에 봇이 무엇이라 답할지. 스위치가 꺼져 있어도 켜 둔 배운 답까지 넣어 본다. 저장도 발송도 없다. */
    async try({ db, body }) {
      if (!filled(body.question, 1000)) return [400, { code: 'INVALID_REQUEST' }];
      const turn = { question: body.question.trim(), personal: false, earlier: [], earlierForAi: [] };
      const manual = await decideAnswer(turn, { createModel, recordUsage: () => undefined, short: true });
      if (/AI 오류로 답하지 못함/.test(manual.note)) return [503, { code: 'AI_FAILED' }];
      const answer = await withLearned(manual, { db, question: turn.question, createModel, trying: true });
      return [200, { data: { from: answer.learned ? 'learned' : answer.escalate ? 'person' : 'manual', reply: answer.reply, korean: answer.korean } }];
    },
  };

  return async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...buildAdminJsonCors(req, { methods: METHODS, headers: HEADERS }) }); return res.end(JSON.stringify(body)); };
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: HEADERS })); return res.end(); }
    if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    let asking = '';
    try {
      const auth = await authenticate(req);
      if (!auth.ok || !auth.uid) return send(auth.status || 401, { ok: false, code: 'ADMIN_REQUIRED' });
      const db = await loadDb();
      if (!db) return send(503, { ok: false, code: 'UNAVAILABLE' });
      if (req.method === 'GET') {
        const query = new URL(req.url || '/', 'http://x').searchParams;
        const [chat, inbox] = [query.get('chat'), query.get('inbox')];
        const enabled = await getFailClosedRuntimeFlag(db, LEARNED_FLAG);
        if (chat || inbox) {
          // 답장 화면 아래의 한 줄: 스위치가 꺼져 있으면 찾지도 않는다.
          if (!enabled || !await hasOpenGap(db, { chat, inbox })) return send(200, { ok: true, data: { enabled, question: null } });
          const one = (await list(db)).items.find(item => item.reply && !item.closed && (chat ? item.sessionId === chat : item.inboxIds?.includes(inbox)));
          return send(200, { ok: true, data: { enabled, question: one ? publicQuestion(one) : null } });
        }
        const [{ items, more }, taught] = await Promise.all([list(db), readTaught(db)]);
        return send(200, { ok: true, data: { enabled, more, questions: items.map(publicQuestion),
          taught: taught.map(doc => publicTaught(doc.id, doc.data(), auth.uid)).sort((a, b) => b.updatedAtMs - a.updatedAtMs) } });
      }
      const body = readBody(req.body);
      if (!body || !Object.hasOwn(actions, String(body.action))) return send(400, { ok: false, code: 'INVALID_REQUEST' });
      asking = { make: 'MAKE_FAILED', try: 'AI_FAILED' }[body.action] || '';
      const [status, answer] = await actions[body.action]({ db, body, auth });
      return send(status, { ok: status === 200, ...answer });
    } catch (error) {
      // 번호만 답한다: AI 오류에는 손님 글이 들어 있을 수 있다.
      return send(503, { ok: false, code: ['LLM_DAILY_LIMIT', 'LLM_DISABLED'].includes(error?.code) ? error.code : asking || 'UNAVAILABLE' });
    }
  };
}

/** 배운 답 하나를 고친다. change 가 null 이면 할 수 없는 일, 빈 것이면 이미 그대로다. */
function changeOne(db, id, auth, change, nowMs) {
  if (!LEARNED_ID.test(String(id || ''))) return [400, { code: 'INVALID_REQUEST' }];
  const ref = db.collection(LEARNED_ANSWERS).doc(id);
  return db.runTransaction(async tx => {
    const row = await tx.get(ref);
    if (!row.exists) return [404, { code: 'ANSWER_GONE' }];
    const next = change(row.data());
    if (!next) return [400, { code: 'INVALID_REQUEST' }];
    const { what, was, ...patch } = next;
    if (!what) return [200, { data: { taught: publicTaught(id, row.data(), auth.uid) } }];
    const log = [...(row.data().log || []), { atMs: nowMs, by: auth.uid, what, ...(was ? { was } : {}) }].slice(-LOG_LIMIT);
    const data = { ...patch, updatedAtMs: nowMs, log };
    tx.update(ref, data);
    return [200, { data: { taught: publicTaught(id, { ...row.data(), ...data }, auth.uid) } }];
  });
}

export default createAdminTeachHandler();
