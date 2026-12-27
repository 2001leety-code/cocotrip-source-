/**
 * 자동 작업이 제때 돌고 잘 끝났는지 적고 읽는다 (2026-12-25).
 *
 * 지금까지는 5분마다 도는 작업 하나가 조용히 멈춰도 아는 곳이 없었다. 관리 첫 화면이 "나머지는 사이트가
 * 알아서 하고 있어요" 라고 말하려면 그 말이 사실인지 볼 자료가 먼저 있어야 한다.
 *
 * '돌았다' 와 '잘 끝났다' 를 따로 적는다. 시간이 모자라 중간에 끊긴 작업은 아무것도 못 적으므로
 * '늦음' 으로 드러난다. 응답 본문에는 손님 메일 주소가 들 수 있어 본문은 저장하지 않는다 — 시각과 수만 적는다.
 *
 * 스위치 `cron_heartbeat_enabled` 가 꺼져 있으면 작업에 손대지 않고 그대로 부른다.
 * 적다가 실패하거나 늦어도 작업의 결과와 응답은 바뀌지 않는다.
 */
import { CRON_JOB_INFO } from './cron-jobs.js';
import { initAdminDb } from './firebase-admin.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';

export const CRON_HEARTBEAT_COLLECTION = 'cron_heartbeats';
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
/** 기록 때문에 작업이 늦어지지 않게, 읽기와 쓰기를 이만큼만 기다린다. */
const IO_LIMIT_MS = 2000;
/** 스위치가 켜졌는지 볼 때는 더 짧게. 꺼져 있을 때 작업이 쓸 시간을 줄이지 않는다. */
const FLAG_LIMIT_MS = 500;
/** 5분마다 도는 작업은 한 번쯤 삐끗해도 다음에 된다. 세 번 이어질 때만 문제로 본다. */
const FREQUENT_FAILS = 3;

const kstDay = (ms) => new Date(ms + 9 * HOUR).toISOString().slice(0, 10);

function within(promise, fallback, limitMs = IO_LIMIT_MS) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), limitMs); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

function parseBody(raw) {
  try {
    const body = JSON.parse(typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : '');
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
}

/** 응답을 보고 잘 끝났는지 가린다. 200 을 주면서 본문에만 실패를 적는 작업이 있다. */
export function cronOutcome(job, statusCode, body) {
  const info = CRON_JOB_INFO[job];
  const nothingButErrors = Number(body.errorCount) > 0 && !(Number(body.sentCount) > 0);
  const ok = Number(statusCode) < 400 && body.ok !== false && !body.error && !nothingButErrors;
  return { ok, work: ok && info && info.work ? info.work(body) : 0 };
}

/** 앞 기록 위에 이번 결과를 얹는다(순수). */
export function nextHeartbeat(before, { ok, work, startedAtMs, finishedAtMs }) {
  const prev = before || {};
  const day = kstDay(finishedAtMs);
  return {
    sinceMs: Number(prev.sinceMs) || finishedAtMs,
    lastRunAtMs: finishedAtMs,
    lastOkAtMs: ok ? finishedAtMs : Number(prev.lastOkAtMs) || 0,
    failStreak: ok ? 0 : (Number(prev.failStreak) || 0) + 1,
    tookMs: Math.max(0, finishedAtMs - startedAtMs),
    workDay: day,
    workCount: (prev.workDay === day ? Number(prev.workCount) || 0 : 0) + work,
  };
}

async function writeHeartbeat(db, job, result) {
  const ref = db.collection(CRON_HEARTBEAT_COLLECTION).doc(job);
  const snap = await ref.get();
  await ref.set(nextHeartbeat(snap.exists ? snap.data() : null, result));
}

/**
 * 작업을 돌리고 결과를 적는다. 서버는 응답이 나가면 멈출 수 있어서, 적은 다음에 응답을 내보낸다.
 * 응답은 작업이 끝나기를 기다리지 않는다. 응답이 나가기를 기다리는 작업이 있어도 서로 기다리다 멈추지 않게.
 * @param {{ job: string, handler: Function, req: object, res: object, db?: object, now?: () => number }} args
 */
export async function runWithHeartbeat({ job, handler, req, res, db = initAdminDb('cron-heartbeat'), now = Date.now }) {
  const on = await within(getFailClosedRuntimeFlag(db, 'cron_heartbeat_enabled'), false, FLAG_LIMIT_MS).catch(() => false);
  if (!on) return handler(req, res);

  const startedAtMs = now();
  const send = res.end;
  let sending = null;
  const note = async (outcome) => {
    try {
      await within(writeHeartbeat(db, job, { ...outcome, startedAtMs, finishedAtMs: now() }), null);
    } catch (error) {
      console.warn('[cron-heartbeat] 기록 실패:', job, error && error.code);
    }
  };
  res.end = (...args) => {
    if (!sending) {
      sending = note(cronOutcome(job, res.statusCode, parseBody(args[0]))).then(() => {
        res.end = send;
        res.end(...args);
      });
    }
    return res;
  };
  try {
    const value = await handler(req, res);
    if (sending) await sending;
    else await note(cronOutcome(job, res.statusCode, {}));
    return value;
  } catch (error) {
    if (sending) await sending;
    await note({ ok: false, work: 0 });
    throw error;
  } finally {
    res.end = send;
  }
}

/** 다음 차례를 이만큼 넘기면 '늦음'. 5분 작업은 20분, 하루 작업은 27시간. */
const lateAfterMs = (everyMin) => everyMin * MIN + Math.min(3 * HOUR, Math.max(15 * MIN, (everyMin * MIN) / 2));

/**
 * 화면이 읽을 한 덩어리. 확인하지 못한 것을 '잘 됨' 으로 말하지 않는다.
 *
 * status: off(적지 않는 중) · unknown(아직 기록이 없거나 못 읽음) · trouble(늦거나 실패) · ok
 * waiting: 기록을 시작한 뒤 아직 차례가 오지 않은 작업(한 달에 한 번 도는 것). 문제가 아니지만 확인한 수에는 넣지 않는다.
 * @param {Array<{ id: string, data: object }>|null} rows null = 읽기 실패
 */
export function cronHealth(rows, { enabled, nowMs }) {
  const total = Object.keys(CRON_JOB_INFO).length;
  const empty = { total, checked: 0, waiting: 0, work: 0, troubles: [], jobs: [] };
  if (!rows) return { status: 'unknown', ...empty };
  if (!enabled) return { status: 'off', ...empty };
  const byJob = new Map(rows.map((row) => [row.id, row.data || {}]));
  const since = Math.min(...rows.map((row) => Number(row.data && row.data.sinceMs) || nowMs));
  if (!byJob.size) return { status: 'unknown', ...empty };

  const today = kstDay(nowMs);
  const jobs = Object.entries(CRON_JOB_INFO).map(([job, info]) => {
    const data = byJob.get(job);
    const lastRunAtMs = data ? Number(data.lastRunAtMs) || 0 : 0;
    const failStreak = data ? Number(data.failStreak) || 0 : 0;
    const late = nowMs - (lastRunAtMs || since) > lateAfterMs(info.everyMin);
    const failing = failStreak >= (info.everyMin <= 5 ? FREQUENT_FAILS : 1);
    const lastOkAtMs = data ? Number(data.lastOkAtMs) || 0 : 0;
    // 한 번도 잘 끝난 적이 없는 작업은 '잘 됨' 으로 세지 않는다.
    const state = late ? 'late' : failing ? 'failing' : lastOkAtMs ? 'ok' : 'waiting';
    return {
      job,
      label: info.label,
      state,
      lastRunAtMs,
      lastOkAtMs,
      work: data && data.workDay === today ? Number(data.workCount) || 0 : 0,
    };
  });
  const troubles = jobs.filter((job) => job.state === 'late' || job.state === 'failing');
  return {
    status: troubles.length ? 'trouble' : 'ok',
    total,
    checked: jobs.filter((job) => job.state === 'ok').length,
    waiting: jobs.filter((job) => job.state === 'waiting').length,
    work: jobs.reduce((sum, job) => sum + job.work, 0),
    troubles,
    jobs,
  };
}
