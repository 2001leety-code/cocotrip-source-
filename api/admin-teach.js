/**
 * 봇 가르치기 (운영자 2026-12-29 "응대 학습은 무조건있어야해"). 관리자 전용.
 *
 *   GET                         → { enabled, more, questions, taught }
 *   GET ?chat=세션 | ?inbox=문서 → { enabled, question }     방금 답한 글에 가르칠 질문이 있으면 그 하나, 없으면 null
 *   POST { action: 'make', key?, question?, said, confirmed: {question, said}, inputTicks? } → 확인한 글만 AI에 보낸다. 저장하지 않는다
 *   POST { action: 'save', draftId, key?, item, ticks, use, replacements?: [{id, revision}] } → 태윤 님이 확인한 글을 저장한다. 검사를 처음부터 다시 한다
 *   POST { action: 'switch', id, on, revision } · { action: 'edit', id, revision, item, ticks, replacements?: [{id, revision}] } · { action: 'delete', id, revision } · { action: 'skip', key } · { action: 'try', question, confirmed: {question} }
 *
 * 손님께 아무것도 보내지 않는다. 봇이 쓰는지는 스위치 learned_answers_enabled 가 정하고, 꺼져 있어도 미리 가르쳐 둘 수 있다.
 */
import { createHash } from 'node:crypto';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { decideAnswer } from './_shared/auto-reply-center.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { LEARNED_ANSWERS, LEARNED_FLAG, LEARNED_ID, LEARNED_LIMIT, loadLearned, withLearned } from './_shared/learned-answers.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { loadChatEntries } from './_shared/support-chat.js';
import { TEACH_LANGUAGES, checkInput, checkTaught, inputBlocks } from './_shared/teach-checks.js';
import { hasOpenGap, listTeachQuestions, publicQuestion, teachRef, teachSource } from './_shared/teach-questions.js';
import { compareWithAll, koreanMeaning, prepareTeachInput, writeForEveryone } from './_shared/teach-writer.js';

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
const publicTaught = (id, data, uid) => ({ id, revision: data.revision || 0, ask: data.ask, askEn: data.askEn || '', answer: data.answer, meaning: data.meaning, on: data.on === true, kind: data.kind, mine: data.taughtBy?.uid === uid,
  taughtAtMs: data.taughtAtMs, updatedAtMs: data.updatedAtMs, used: Number(data.used) || 0, lastUsedAtMs: data.lastUsedAtMs || null,
  log: (Array.isArray(data.log) ? data.log : []).map(({ atMs, what }) => ({ atMs, what })) });

async function readTaught(db) {
  const snapshot = await db.collection(LEARNED_ANSWERS).get();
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
const unticked = (checks, ticks) => checks.ticks.filter(tick => !Array.isArray(ticks) || !ticks.includes(tick.key || tick.code));

export function createAdminTeachHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, createModel = defaultCreateModel, now = Date.now, list = listTeachQuestions } = {}) {
  const actions = {
    /** 저장하지 않는다. AI 에 세 번 묻는다: 쓰기 한 번, 그다음 뜻 되짚기와 견주기를 함께. */
    async make({ db, body }) {
      const { said, question: typed = '', key = '', id = '' } = body;
      if (!filled(said, 4000) || (typed && !filled(typed, 1000)) || (!key && !typed)) return [400, { code: 'INVALID_REQUEST' }];
      const source = key ? (await list(db)).items.find(item => item.key === key) : null;
      if (key && !source) return [404, { code: 'QUESTION_GONE' }];
      const question = typed || source.original || source.question;
      const checks = checkInput([question, said], source?.names || []);
      const { blocks } = checks;
      if (source?.closed) blocks.push({ code: 'TOPIC', say: source.closed });
      if (blocks.length) return [200, { data: { blocks, ticks: [], item: null } }];
      if (body.confirmed?.question !== question || body.confirmed?.said !== said) return notConfirmed;
      const prepared = prepareTeachInput(question, said);
      if (prepared.question !== question || prepared.said !== said) {
        return [200, { data: { blocks: [], ticks: [], item: null, prepared } }];
      }
      if (unticked(checks, body.inputTicks).length) return [200, { data: { ...checks, item: null } }];
      const made = await writeForEveryone({ question, said, createModel });
      if (!made) return [503, { code: 'MAKE_FAILED' }];
      if (made.empty) return [200, { data: { blocks: [{ code: 'NO_ANSWER', say: '이 글에는 다른 손님께도 드릴 답이 없어요. 답을 직접 적어 주세요' }], ticks: [], item: null } }];
      const context = { names: source ? source.names : [], originalQuestion: question, said, oneGuest: made.oneGuest };
      const first = checkTaught(made, context);
      const draft = { ask: made.ask, askEn: made.askEn, answer: made.answer, meaning: null };
      // 이미 막힌 글은 뜻을 되짚지 않는다: 고쳐서 다시 만들 글이다.
      if (first.blocks.length) return [200, { data: { ...first, item: draft, against: [], same: [] } }];
      // 초안에 처음 생긴 표현도 뜻과 비교를 맡기기 전에 확인한다.
      const nameTicks = first.ticks.filter(tick => tick.code === 'NAME_CHECK');
      if (unticked({ ticks: nameTicks }, body.inputTicks).length) {
        const ticks = [...new Map([...checks.ticks, ...nameTicks].map(tick => [tick.key, tick])).values()];
        return [200, { data: { blocks: [], ticks, item: null } }];
      }
      const taught = (await loadLearned(db, source?.names)).filter(other => other.id !== id)
        .map(other => ({ id: other.id, revision: other.revision || 0, ask: other.ask, ko: other.answer.ko }));
      const [meaning, compared] = await Promise.all([koreanMeaning(made.answer, createModel),
        compareWithAll({ ask: made.ask, answer: made.answer.ko, others: [...loadChatEntries().map(entry => ({ id: entry.id, ko: entry.ko })), ...taught], createModel }).catch(() => null)]);
      if (!meaning) return [503, { code: 'MAKE_FAILED' }];
      const item = { ...draft, meaning };
      return [200, { data: { ...checkTaught(item, context), item, compared: compared !== null, against: compared ? compared.against : [], same: compared ? compared.same : [] } }];
    },

    async save(input) { return saveAnswer(input, false, now(), list); },
    async edit(input) { return saveAnswer(input, true, now(), list); },

    async switch({ db, body, auth }) {
      if (typeof body.on !== 'boolean' || !LEARNED_ID.test(body.id)) return invalid;
      const ref = db.collection(LEARNED_ANSWERS).doc(body.id);
      return db.runTransaction(async tx => {
        const row = await tx.get(ref);
        if (!row.exists) return [404, { code: 'ANSWER_GONE' }];
        const data = row.data();
        if (data.kind !== 'answer') return invalid;
        if (body.on && body.revision !== (data.revision || 0)) return conflict;
        if (body.on === data.on) return success(body.id, data, auth);
        if (body.on) {
          const item = readItem(data);
          if (!item || checkTaught(item).blocks.length) return [422, { code: 'BLOCKED' }];
          if (await full(tx, db)) return tooMany;
        }
        const patch = changed(data, auth, now(), body.on ? '켬' : '끔', { on: body.on });
        tx.update(ref, patch);
        return success(body.id, { ...data, ...patch }, auth);
      });
    },

    /** 컨트롤의 "꾹 눌러 지우기"가 부른다. 되돌릴 수 없다. */
    async delete({ db, body }) {
      if (!LEARNED_ID.test(String(body.id || ''))) return [400, { code: 'INVALID_REQUEST' }];
      const ref = db.collection(LEARNED_ANSWERS).doc(body.id);
      return db.runTransaction(async tx => {
        const row = await tx.get(ref);
        if (!row.exists || body.revision !== (row.data().revision || 0)) return conflict;
        tx.delete(ref);
        return [200, { data: { deleted: true } }];
      });
    },

    async skip({ db, body }) {
      const source = teachSource(body.key);
      if (!source) return [400, { code: 'INVALID_REQUEST' }];
      return db.runTransaction(async tx => {
        const row = await tx.get(teachRef(db, source));
        if (!row.exists || row.data().teach) return conflict;
        tx.update(teachRef(db, source), { teach: { state: 'skipped', atMs: now() } });
        return [200, { data: { skipped: true } }];
      });
    },

    /** 지어낸 질문에 봇이 무엇이라 답할지. 스위치가 꺼져 있어도 켜 둔 배운 답까지 넣어 본다. 저장도 발송도 없다. */
    async try({ db, body }) {
      if (!filled(body.question, 1000)) return [400, { code: 'INVALID_REQUEST' }];
      const blocks = inputBlocks([body.question]);
      if (blocks.length) return [422, { code: 'BLOCKED', data: { blocks } }];
      if (body.confirmed?.question !== body.question) return notConfirmed;
      const { question } = prepareTeachInput(body.question, '');
      if (question !== body.question) return [422, { code: 'NOT_CONFIRMED', data: { prepared: { question } } }];
      const turn = { question, personal: false, earlier: [], earlierForAi: [] };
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

const invalid = [400, { code: 'INVALID_REQUEST' }];
const notConfirmed = [422, { code: 'NOT_CONFIRMED' }];
const conflict = [409, { code: 'CHANGED' }];
const tooMany = [409, { code: 'TOO_MANY' }];
const success = (id, data, auth) => [200, { data: { taught: publicTaught(id, data, auth.uid) } }];

function changed(data, auth, atMs, what, patch) {
  // 예전 기록에 원문이 남아 있어도 다음 변경 때 함께 걷어 낸다.
  const history = (data.log || []).map(({ atMs, by, what }) => ({ atMs, by: by || '', what }));
  return { ...patch, revision: (data.revision || 0) + 1, updatedAtMs: atMs,
    log: [...history, { atMs, by: auth.uid, what }].slice(-LOG_LIMIT) };
}

// 서로 다른 새 문서를 동시에 켜는 경우도 같은 문서를 읽고 써서 한도 검사부터 다시 하게 한다.
async function full(tx, db) {
  const ref = db.collection('admin_config').doc('learned_answer_capacity');
  const lock = await tx.get(ref);
  const active = await tx.get(db.collection(LEARNED_ANSWERS).where('on', '==', true).limit(LEARNED_LIMIT));
  if (active.docs.length >= LEARNED_LIMIT) return true;
  tx.set(ref, { revision: (lock.data()?.revision || 0) + 1 });
  return false;
}

async function saveAnswer({ db, body, auth }, editing, nowMs, list) {
  const item = readItem(body.item);
  const source = body.key ? teachSource(body.key) : null;
  if (!item || (body.key && !source)) return invalid;
  if (editing ? (!LEARNED_ID.test(body.id) || source) : (!UUID.test(String(body.draftId || '')) || !['answer', 'manual'].includes(body.use))) return invalid;
  const id = editing ? body.id : idOf(body.draftId);
  // 예전 화면은 한 건만 보낸다. 두 형식을 섞거나 같은 문서를 두 번 지정할 수 없다.
  if (body.replace && body.replacements !== undefined) return invalid;
  const replacements = body.replace ? [{ id: body.replace, revision: body.replaceRevision }]
    : body.replacements === undefined ? [] : body.replacements;
  if (!Array.isArray(replacements) || replacements.length > LEARNED_LIMIT
    || replacements.some(other => typeof other?.id !== 'string' || !LEARNED_ID.test(other.id) || other.id === id)
    || new Set(replacements.map(other => other.id)).size !== replacements.length
    || (replacements.length && body.use === 'manual')) return invalid;
  const row = source ? (await list(db)).items.find(one => one.key === body.key) : null;
  const checks = checkTaught(item, { names: row?.names || [] });
  if (checks.blocks.length || row?.closed) return [422, { code: 'BLOCKED', data: checks }];
  if (unticked(checks, body.ticks).length) return [422, { code: 'NOT_CONFIRMED', data: checks }];
  const refs = db.collection(LEARNED_ANSWERS);
  return db.runTransaction(async tx => {
    const mine = await tx.get(refs.doc(id));
    if (!editing && mine.exists) return success(id, mine.data(), auth);
    if (editing && (!mine.exists || body.revision !== (mine.data().revision || 0))) return conflict;
    if (source) {
      const asked = await tx.get(teachRef(db, source));
      if (!row || !asked.exists || asked.data().teach) return conflict;
    }
    const old = await Promise.all(replacements.map(other => tx.get(refs.doc(other.id))));
    if (old.some((doc, index) => !doc.exists || !doc.data().on || doc.data().kind !== 'answer'
      || (doc.data().revision || 0) !== replacements[index].revision)) return conflict;
    const before = mine.data();
    const kind = editing ? before.kind : body.use;
    if (old.length && kind !== 'answer') return invalid;
    const on = kind === 'answer' && (!editing || before.on || old.length > 0);
    if (on && !before?.on && !old.length && await full(tx, db)) return tooMany;
    const what = editing ? '고침' : on ? '가르침' : '매뉴얼을 고쳐 달라고 남김';
    const patch = changed(before || {}, auth, nowMs, what, { ...item, on });
    const data = editing ? { ...before, ...patch } : { schemaVersion: 1, kind, ...patch, taughtBy: { uid: auth.uid }, taughtAtMs: nowMs, used: 0, lastUsedAtMs: null };
    tx.set(refs.doc(id), data);
    for (const doc of old) tx.update(doc.ref, changed(doc.data(), auth, nowMs, '새 답으로 바꿔서 끔', { on: false }));
    if (source) tx.update(teachRef(db, source), { teach: { state: 'taught', atMs: nowMs } });
    return success(id, data, auth);
  });
}

export default createAdminTeachHandler();
