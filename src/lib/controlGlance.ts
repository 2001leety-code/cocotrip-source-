import { bookingService } from '@/lib/bookingTravelLabel';
import { prettyProductLabel } from '@/lib/productLabel';

/** GET /api/admin-ai-ops-center?view=glance (api/_shared/control-glance.js) */
export type DecideKind = 'driver' | 'refund' | 'money' | 'answer' | 'quote';
export type CronState = 'ok' | 'late' | 'failing' | 'waiting';

export interface DriverChoice { id: string; name: string; vehicle: string; busy: boolean; /** 이 예약을 이미 물었다면 그 결과 */ asked: '' | 'rejected' | 'no_answer' | 'waiting' }

export interface DecideItem {
  id: string;
  kind: DecideKind;
  link: string;
  ageHours: number;
  urgent: boolean;
  source: string;
  recordId: string;
  title?: string;
  date?: string;
  time?: string;
  product?: string;
  pax?: number;
  usd?: number;
  dispatch?: { state: string; driver: string };
  drivers?: DriverChoice[] | null;
  /** 같은 화면에서 정하는 같은 일을 한 줄로 모은 수. decideRows 가 적는다. */
  together?: number;
}

/** unknown = 금액을 몰라 usd 에 못 넣은 예약 수, dueKRW = usd 가운데 만나는 날 받을 잔금 */
export interface DayAmount { usd: number; count: number; unknown?: number; dueKRW?: number }
export interface MonthSales { month: string; today: number; days: number; daily: DayAmount[]; last: DayAmount[] }
export interface GlanceLine { id: string; link: string; label: string; detail: string }
export interface RetryLine { id: string; link: string; label: string; count: number; tried: number; limit: number }
export interface CronJob { job: string; label: string; state: CronState; lastRunAtMs: number; lastOkAtMs: number; work: number }

export interface GlanceData {
  generatedAt: string;
  glanceHome: boolean;
  limited: boolean;
  decide: DecideItem[];
  troubles: GlanceLine[];
  retrying: RetryLine[];
  notices: GlanceLine[];
  cron: { status: 'ok' | 'trouble' | 'unknown' | 'off'; total: number; checked: number; waiting: number; troubles: CronJob[]; jobs: CronJob[] };
  done: { total: number; items: { key: string; label: string; count: number }[] };
  sales: MonthSales | null;
  counts: { today: number | null; week: number | null; waiting: number | null };
  trips: { id: string; link: string; time: string; source: string; product: string; driver: string; dispatch: string }[] | null;
  unread: string[];
}

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;

export const kstDate = (ms: number) => new Date(ms + KST_MS).toISOString().slice(0, 10);

/** '오늘', '내일', 그 밖에는 '1월 15일'. */
export function dayWord(date: string | undefined, nowMs: number): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '날짜 모름';
  const days = Math.round((Date.parse(date) - Date.parse(kstDate(nowMs))) / DAY_MS);
  if (days === 0) return '오늘';
  if (days === 1) return '내일';
  if (days === -1) return '어제';
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
}

/** 09:00 → 9시, 18:40 → 18시 40분 */
export function timeWord(time: string | undefined): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  if (!match) return '';
  return `${Number(match[1])}시${match[2] === '00' ? '' : ` ${Number(match[2])}분`}`;
}

export const money = (usd: number, digits = 0) => `$${usd.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: digits })}`;

/** 명단에 '김기사' 처럼 적힌 이름도 있어 '기사' 가 겹치지 않게 한다. */
export const driverName = (name: string) => (/기사$/.test(name) ? `${name}님` : `${name} 기사님`);

const waited = (hours: number) => (hours < 1 ? '방금 들어왔어요' : hours < 24 ? `${hours}시간 지났어요` : `${Math.floor(hours / 24)}일 지났어요`);
const MOOD: Record<string, string> = { vehicle: '무드 차량', manager: '무드 매니저', airport: '무드 공항 이동' };
export const productName = (value: string | undefined, source = '') => (!value ? '예약' : (source === 'mood_bookings' && MOOD[value]) || bookingService(value, 'ko', prettyProductLabel(value, 'ko')).replace(/ \([^()]*\)$/, ''));

/**
 * 같은 화면에서 정하는 같은 일은 한 줄로 모은다. 문의 여섯 건이 똑같은 여섯 줄이 되지 않게.
 * 기사님과 환불은 하나하나 다른 결정이라 모으지 않는다. 자리는 가장 급한 것이 있던 곳.
 */
export function decideRows(items: DecideItem[]): DecideItem[] {
  const rows = new Map<string, DecideItem>();
  for (const item of items) {
    const alone = item.kind === 'driver' || item.kind === 'refund';
    const key = alone ? item.id : `${item.kind}:${item.source}`;
    const row = rows.get(key);
    if (!row) rows.set(key, { ...item, id: key, together: 1 });
    else rows.set(key, { ...row, together: (row.together || 1) + 1, ageHours: Math.max(row.ageHours, item.ageHours) });
  }
  return [...rows.values()];
}

export interface DecideText {
  title: string; why: string; primary: string; to: string; secondary?: { label: string; to: string };
  /** 표지판에 나눠 크게 보이는 글. title 과 why 와 같은 내용이다. 없으면 title 과 why 를 그대로 쓴다. */
  sign?: { plate: string; big: string; small: string };
}

const CALENDAR = '달력에서 보기';

function driverText(item: DecideItem, when: string, guests: string): DecideText {
  const who = item.dispatch && item.dispatch.driver ? driverName(item.dispatch.driver) : '';
  const product = productName(item.product, item.source);
  const say = (big: string, why: string) => ({ title: `${when} ${product}, ${big}`, why: `${why}${guests}`, sign: { plate: when, big, small: `${product}${item.pax ? `, 손님 ${item.pax}명` : ''}. ${why}` } });
  const pick = { primary: '기사님 고르기', to: item.link, secondary: { label: CALENDAR, to: item.link } };
  switch (item.dispatch ? item.dispatch.state : 'none') {
    case 'mismatch': return { ...say('기사님이 겹쳤어요', `다른 기사님이 이미 수락했는데 ${who || '다른 분'}께 다시 보냈어요.`), primary: CALENDAR, to: item.link };
    case 'rejected': return { ...say('기사님이 없어요', '거절한 기사님이 있어요.'), ...pick };
    case 'no_answer': return { ...say('기사님이 없어요', `${who ? `${who}이` : '물어본 기사님이'} 답이 없어요.`), ...pick };
    default: return { ...say('기사님이 없어요', '아직 아무에게도 묻지 않았어요.'), ...pick };
  }
}

/** 못 읽은 원본(unread)에 있던 정할 것. 새 답에 없어도 끝난 것이 아니므로 그대로 둔다. */
export function keepUnread(before: DecideItem[], next: Pick<GlanceData, 'decide' | 'unread'>): DecideItem[] {
  const unread = new Set(next.unread.map((key) => ({ bookings_ahead: 'bookings', mood_ahead: 'mood_bookings' }[key] || key)));
  const here = new Set(next.decide.map((item) => item.id));
  return [...next.decide, ...before.filter((item) => unread.has(item.source) && !here.has(item.id))];
}

/** 정할 것 한 줄의 글. 무엇을, 왜, 어디서 정하는지. */
export function decideText(item: DecideItem, nowMs: number): DecideText {
  const day = dayWord(item.date, nowMs);
  const guests = item.pax ? ` 손님 ${item.pax}명.` : '';
  const amount = item.usd ? `, ${money(item.usd, 2)}` : '';
  if (item.kind === 'driver') return driverText(item, [day, timeWord(item.time)].filter(Boolean).join(' '), guests);
  const many = item.together || 1;
  const oldest = many > 1 ? `가장 오래된 것은 ${waited(item.ageHours)}.` : `${waited(item.ageHours)}.`;
  if (item.kind === 'refund') {
    return {
      title: `환불이나 취소 확인${amount}`, why: `${productName(item.product, item.source)}, ${day}.${guests}`,
      primary: '환불 보러 가기', to: '/admin/all-bookings', secondary: { label: CALENDAR, to: item.link },
    };
  }
  if (item.kind === 'money') {
    if (item.source === 'pending_bookings') {
      return many > 1 ? { title: `입금 확인 ${many}건`, why: oldest, primary: '입금 확인하러 가기', to: '/admin/payments' }
        : { title: `입금 확인${amount}`, why: `${productName(item.product)}, ${day}. ${oldest}`, primary: '입금 확인하러 가기', to: item.link };
    }
    if (item.source === 'decision_queue') return { title: many > 1 ? `맞지 않는 결제 ${many}건` : item.title ? item.title : '맞지 않는 결제', why: '어제 결제를 다시 세어 보니 맞지 않는 것이 있어요.', primary: '내용 보러 가기', to: item.link };
    return { title: many > 1 ? `받은 돈이 예약과 달라요, ${many}건` : '받은 돈이 예약과 달라요', why: `받아야 할 돈과 받은 돈이 맞지 않아요. ${oldest}`, primary: '맞춰 보러 가기', to: item.link };
  }
  if (item.kind === 'answer') return { title: many > 1 ? `예약 손님 ${many}분이 답을 기다려요` : '예약 손님이 답을 기다려요', why: oldest, primary: '답하러 가기', to: item.link };
  return many > 1 ? { title: `견적을 기다리는 문의 ${many}건`, why: oldest, primary: '견적 보러 가기', to: '/admin/claims?tab=inquiries' }
    : { title: '견적을 기다리는 문의', why: `${item.date ? `${day} 여행.` : ''}${guests} ${oldest}`.trim(), primary: '견적 보러 가기', to: item.link };
}

export interface SalesSummary { /** 이번 달 매출 가운데 만나는 날 받을 잔금 */ due: number; /** 이번 달에 금액을 몰라 뺀 예약 */ unknown: number; /** 이번 달 예약의 금액을 하나도 모른다 */ blank: boolean; total: number; lastTotal: number; today: DayAmount; diffText: string; up: boolean; note: string }

export function salesSummary(sales: MonthSales): SalesSummary {
  const sum = (days: DayAmount[]) => days.reduce((all, day) => all + day.usd, 0);
  const count = (days: DayAmount[], key: 'count' | 'unknown' | 'dueKRW') => days.reduce((all, day) => all + (day[key] || 0), 0);
  const before = sales.last.slice(0, sales.today);
  const unknown = count(sales.daily, 'unknown');
  /** 한쪽이라도 금액을 다 알지 못하면 늘었는지 줄었는지 말할 수 없다. */
  const partly = unknown > 0 || count(before, 'unknown') > 0;
  const total = sum(sales.daily);
  const diff = Math.round(total) - Math.round(sum(before));
  return {
    total,
    unknown,
    due: count(sales.daily, 'dueKRW'),
    blank: unknown > 0 && unknown >= count(sales.daily, 'count'),
    lastTotal: sum(sales.last),
    today: sales.daily[sales.daily.length - 1] || { usd: 0, count: 0 },
    up: diff > 0,
    diffText: partly || diff === 0 ? '' : `${diff > 0 ? '+' : '−'}${money(Math.abs(diff))}`,
    note: partly ? '지난달과는 비교 못 해요' : diff !== 0 ? '지난달 이맘때보다' : total === 0 ? '지난달 이맘때도 없었어요' : '지난달 이맘때와 같아요',
  };
}

export type StateTone = 'ok' | 'work' | 'warn' | 'quiet';

/**
 * 큰 글씨 아래 한 줄. 사실로 확인한 것만 말한다: '사이트가 알아서' 는 자동 작업 기록이 모두 정상이고,
 * 못 읽은 자료도 못 끝낸 일도 없을 때만 나온다.
 */
/** 정할 것이 나오는 자료. 이 가운데 못 읽은 것이 있으면 0건이어도 없다고 하지 않는다. */
const DECIDE_SOURCES = ['bookings', 'bookings_ahead', 'pending_bookings', 'mood_bookings', 'mood_ahead', 'charter_inquiries', 'cs_tickets', 'payment_reviews', 'decision_queue', 'dispatch_messages'];
export function headline(data: Pick<GlanceData, 'decide' | 'unread'>): string {
  if (data.decide.length) return `정할 것 ${data.decide.length}개`;
  return data.unread.some((key) => DECIDE_SOURCES.includes(key)) ? '다 읽지 못했어요' : '정할 것 없음';
}

export function stateLine(data: GlanceData): { tone: StateTone; text: string } {
  if (data.unread.length) return { tone: 'warn', text: `못 읽은 자료가 ${data.unread.length}가지 있어요. 빠진 것이 있을 수 있어요` };
  const stopped = data.troubles.length + data.cron.troubles.length;
  if (stopped) return { tone: 'warn', text: `사이트가 못 끝낸 일이 ${stopped}개 있어요` };
  if (data.retrying.length) return { tone: 'work', text: `사이트가 다시 해 보는 일이 ${data.retrying.length}가지 있어요` };
  if (data.cron.status === 'unknown') return { tone: 'quiet', text: '자동 작업이 잘 도는지 아직 확인하지 못했어요' };
  if (data.cron.status === 'off') return { tone: 'quiet', text: '자동 작업 기록은 아직 켜지 않았어요' };
  return { tone: 'ok', text: '나머지는 사이트가 알아서 하고 있어요' };
}

const eased = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
/** 차가 길의 y(0~1) 만큼 갔을 때는 전체 시간의 어디쯤인가. */
export const whenAt = (y: number) => (y < 0.5 ? Math.cbrt(y / 4) : 1 - Math.cbrt((1 - y) * 2) / 2);
/** 달리기 시작해 x(0~1) 만큼 지났을 때 보일 금액. 차가 지난 날까지만 더한다. */
export function amountAt(daily: DayAmount[], x: number): number {
  const passed = eased(Math.min(1, Math.max(0, x))) * daily.length;
  return daily.reduce((all, day, i) => all + day.usd * Math.min(1, Math.max(0, passed - i)), 0);
}
