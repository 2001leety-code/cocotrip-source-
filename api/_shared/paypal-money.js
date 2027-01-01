/**
 * PayPal 로 들어온 돈 읽기 (2026-12-29, 스위치 paypal_money_enabled). 읽기만 한다: 저장하지 않고, 돈을 움직이지 않는다.
 *
 * PayPal 의 거래 목록(GET /v1/reporting/transactions)에서 받은 돈(T00..)과 돌려준 돈(T11..)만 고른다. 인출과 환전은 뺀다.
 * PayPal 이 정한 것(2026-12-29 문서 확인): 한 번에 31일까지, 3년 전까지, 결제하고 목록에 뜨기까지 길면 3시간.
 * PayPal 앱에서 "Transaction Search" 를 켜 두지 않으면 권한이 없다고 답한다. 켠 뒤 길면 9시간 걸린다.
 */
export const PAYPAL_MONEY_FLAG = 'paypal_money_enabled';
const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 30;
const PAGE_SIZE = 200;
const MAX_PAGES = 5;

const centsOf = (money) => { const n = Math.round(Number(money && money.value) * 100); return Number.isFinite(n) ? n : 0; };
const line = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 80) : '');

function nameOf(payer) {
  const name = (payer && payer.payer_name) || {};
  return line(name.alternate_full_name) || line(name.full_name) || line(`${line(name.given_name)} ${line(name.surname)}`);
}

/** 거래 하나를 화면에 보일 줄로. 우리가 보일 것이 아니면 null. 메일과 전화는 옮기지 않는다. */
export function moneyRow(detail) {
  const info = (detail && detail.transaction_info) || {};
  const code = String(info.transaction_event_code || '');
  const cents = centsOf(info.transaction_amount);
  const back = /^T11/.test(code) && cents < 0;
  if (!back && !(/^T00/.test(code) && cents > 0)) return null;
  const atMs = Date.parse(info.transaction_initiation_date);
  if (!info.transaction_id || !Number.isFinite(atMs)) return null;
  const status = { S: back ? 'back' : 'in', P: 'wait', D: 'refused', V: 'reversed' }[info.transaction_status] || 'wait';
  return { id: String(info.transaction_id), atMs, name: nameOf(detail.payer_info), currency: line(info.transaction_amount.currency_code), cents, feeCents: Math.abs(centsOf(info.fee_amount)), status };
}

/** 통화마다 받은 돈, 수수료, 돌려준 돈. 기다리는 돈과 거절된 돈은 세지 않는다. */
export function moneyTotals(rows) {
  const all = new Map();
  for (const row of rows) {
    if (row.status !== 'in' && row.status !== 'back') continue;
    const sum = all.get(row.currency) || { currency: row.currency, inCents: 0, feeCents: 0, backCents: 0, count: 0 };
    if (row.status === 'in') { sum.inCents += row.cents; sum.feeCents += row.feeCents; sum.count += 1; } else sum.backCents -= row.cents;
    all.set(row.currency, sum);
  }
  return [...all.values()].sort((a, b) => b.inCents - a.inCents);
}

/** 30일 한 묶음. back = 몇 묶음 전인가(0 = 요즘). */
export function moneyWindow(nowMs, back = 0) {
  const toMs = nowMs - back * WINDOW_DAYS * DAY_MS;
  return { fromMs: toMs - WINDOW_DAYS * DAY_MS, toMs };
}

export class PaypalMoneyError extends Error {
  constructor(code) { super(code); this.code = code; }
}

/**
 * @param {{ getToken: () => Promise<{ accessToken: string, baseUrl: string }>, fetchImpl?: typeof fetch }} deps
 * @param {{ fromMs: number, toMs: number }} range
 */
export async function readPaypalMoney({ getToken, fetchImpl = fetch }, { fromMs, toMs }) {
  const { accessToken, baseUrl } = await getToken();
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const rows = [];
  let pages = 1;
  let seen = null;
  for (let page = 1; page <= pages && page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ start_date: iso(fromMs), end_date: iso(toMs), fields: 'transaction_info,payer_info', page_size: String(PAGE_SIZE), page: String(page) });
    const res = await fetchImpl(`${baseUrl}/v1/reporting/transactions?${query}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
    const body = await res.json().catch(() => null);
    if (res.status === 403) throw new PaypalMoneyError('PERMISSION');
    if (!res.ok || !body || !Array.isArray(body.transaction_details)) throw new PaypalMoneyError('PAYPAL');
    rows.push(...body.transaction_details.map(moneyRow).filter(Boolean));
    pages = Number(body.total_pages) || 1;
    seen = Date.parse(body.last_refreshed_datetime) || seen;
  }
  const unique = [...new Map(rows.map((row) => [row.id, row])).values()].sort((a, b) => b.atMs - a.atMs);
  return { rows: unique, totals: moneyTotals(unique), refreshedAtMs: seen, more: pages > MAX_PAGES };
}
