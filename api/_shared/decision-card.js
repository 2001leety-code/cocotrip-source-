/**
 * '결정할 일' 카드 한 장을 화면에서 읽을 수 있는 말과 갈 곳으로 바꾼다 (2026-12-28).
 *
 * 감시 작업(_crons/ops-watchdog.js)이 카드마다 갈 곳을 '/admin/decisions', 곧 카드를 보고 있는 그 화면으로 적어 두어
 * '보러 가기'를 눌러도 아무 일이 없었다. 갈 곳은 적힌 주소를 믿지 않고 카드의 이름표(dedupeKey)로 정한다.
 * 이미 쌓인 카드도 기록을 고치지 않고 바로잡힌다. 갈 화면이 없으면 '' 이고, 그때는 단추를 두지 않고 무슨 일인지를 카드에 쓴다.
 * 순수 함수만 둔다: 서버와 화면이 함께 쓴다.
 */
import { surgeSay, surgeName } from './error-surge-names.js';

/** 카드가 가리켜도 되는 관리 화면. 없어진 화면이나 지금 보고 있는 이 화면(decisions)으로는 보내지 않는다. */
export const CARD_SCREENS = ['ai-center', 'all-bookings', 'analytics', 'availability', 'briefing', 'calendar', 'claims', 'community', 'coupons', 'intent-classifier', 'keys', 'ops', 'owner-app', 'payment-reviews', 'payments', 'plans', 'products', 'promo-stats', 'quality', 'reconciliation', 'reviews', 'sales', 'translations', 'zone-courses'];
const ID = /^[\w-]{1,120}$/;
const str = (value) => (typeof value === 'string' ? value : '');
/** 감시 작업이 텔레그램과 함께 쓰려고 &lt; 처럼 적어 둔 것을 되돌린다. */
const plain = (value) => str(value).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** 챙길 일의 묶음마다 처리하는 화면(api/_crons/operator-todo-reminder.js groupOperatorTodo 의 key). */
const TODO_SCREEN = {
  refundRequests: '/admin/all-bookings', couponWarnings: '/admin/payments', unprocessedBookings: '/admin/reconciliation', stale: '/admin/reconciliation',
  charterInquiries: '/admin/claims', cs_tickets: '/admin/ops?tab=review', plan_complaints: '/admin/plans', users: '/admin/coupons',
};

/** 번호 하나를 바로 여는 주소. 번호가 없거나 주소에 못 넣는 글자가 있으면 ''. 화면에 줄여 보이는 번호 말고 온 번호를 넣는다. */
export const bookingAt = (id) => (ID.test(str(id)) ? `/admin/all-bookings?focus=${id}` : '');
export const planAt = (id) => (ID.test(str(id)) ? `/admin/plans?find=${id}` : '');

/** 챙길 일 한 줄을 바로 여는 주소. 바로 못 열면 ''. */
export const todoLink = (group, i) => { const to = str(group.links && group.links[i]); return /^\/admin\/(?:all-bookings\?focus|plans\?find)=[\w-]{1,120}$/.test(to) ? to : ''; };
/** 묶음 전체를 보는 화면. 줄마다 바로 여는 단추가 다 있으면 두지 않는다: 빈 찾기 화면만 열려 어느 것을 보러 왔는지 잃는다. */
export const todoScreen = (group) => (group.lines.length > 0 && group.lines.every((_, i) => todoLink(group, i)) ? '' : TODO_SCREEN[group.key] || '');

/** 이 카드가 가리키는 것을 볼 수 있는 화면. 없으면 ''. */
export function decisionLink(card) {
  const key = str(card && card.dedupeKey);
  const order = /^(?:overcharge|integrity)-(.+)$/.exec(key);
  if (order && ID.test(order[1])) return bookingAt(order[1]);
  const plan = /^plan-stuck-(.+)$/.exec(key);
  if (plan && ID.test(plan[1])) return planAt(plan[1]);
  const link = str(card && card.link);
  const screen = /^\/admin\/([a-z-]+)(?:[?#].*)?$/.exec(link);
  return screen && CARD_SCREENS.includes(screen[1]) ? link : '';
}

/** 오류 카드의 오류 이름. '에러 폭증 — <이름>' 과 'error-surge-<이름>-<날짜>' 가운데 있는 쪽. */
export function surgeKeyOf(card) {
  const key = /^error-surge-(.+)-\d{4}-\d{2}-\d{2}$/.exec(str(card && card.dedupeKey));
  return key ? plain(key[1]) : plain(card && card.title).replace(/^에러 폭증 — /, '');
}

const won = (value) => `₩${value}`;
const when = (ms) => { const at = new Date(ms + 9 * 3_600_000); return `${at.getUTCMonth() + 1}월 ${at.getUTCDate()}일`; };

/**
 * @param {{ type?: string, title?: string, summary?: string, detail?: string, link?: string, dedupeKey?: string,
 *   recent?: { days: number, count: number, more?: boolean, lastAtMs: number } | null }} card
 * @returns {{ title: string, summary: string, says: string[], link: string, calm: boolean }} calm = 요즘은 안 나는 오류
 */
export function plainDecision(card) {
  const link = decisionLink(card);
  const title = plain(card.title).replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '');
  const summary = plain(card.summary);
  if (card.type === 'error-surge') {
    const times = /(\d+)회/.exec(summary);
    const recent = card.recent;
    const now = !recent ? '지금도 나는지는 못 읽었어요.'
      : recent.count === 0 ? `지난 ${recent.days}일 동안은 한 번도 안 났어요.`
        : `지난 ${recent.days}일 동안 ${recent.more ? '적어도 ' : ''}${recent.count}번 났어요. 마지막은 ${when(recent.lastAtMs)}이에요. 계속 나면 클로드에게 말해 주세요.`;
    return { title: surgeName(card.title), summary: `하루에 여러 번 났어요.${times ? ` 그날 ${times[1]}번` : ''}`, says: [surgeSay(surgeKeyOf(card)), now].filter(Boolean), link, calm: Boolean(recent) && recent.count === 0 };
  }
  if (/^overcharge-/.test(str(card.dedupeKey))) {
    const paid = /청구 ₩([\d,]+) > 정가 ₩([\d,]+) \(\+₩([\d,]+)\)/.exec(summary);
    return { title: '정가보다 크게 적힌 예약', summary: paid ? `예약에 적힌 돈 ${won(paid[1])}, 정가 ${won(paid[2])}. ${won(paid[3])} 커요.` : summary, says: ['예약에 적힌 돈을 가격표와 견준 것이에요. 실제로 받은 돈은 PayPal에서 먼저 봐 주세요.', '예약 화면의 환불은 예약을 취소하고 전부 돌려줘요. 더 받은 만큼만 돌려드릴 때는 누르지 마세요.'], link, calm: false };
  }
  if (/^integrity-/.test(str(card.dedupeKey))) {
    // 감시 작업은 달러 금액만 본다. 비었거나 글자인 것도 0 으로 적으므로 0 이라고 못 박지 않고, 돈을 안 낸 손님이라고도 하지 않는다.
    const usd = /\(\$(-?\d[\d.]*)\)/.exec(summary);
    return { title: '달러 금액을 확인할 예약', summary: !usd ? summary : Number(usd[1]) < 0 ? `확정된 예약인데 달러 금액이 -$${usd[1].slice(1)}로 적혀 있어요.` : '확정된 예약인데 달러 금액이 0이거나 제대로 안 적혀 있어요.', says: ['적힌 것이 잘못됐을 수 있어요. 돈을 안 내셨다는 뜻은 아니에요. 실제로 받은 돈은 PayPal에서 봐 주세요.'], link, calm: false };
  }
  if (card.type === 'plan-stuck') {
    const minutes = /(\d+)분/.exec(title);
    return { title: '플랜이 아직 안 나왔어요', summary: `만들기 시작하고 ${minutes ? `${minutes[1]}분이` : '오래'} 지났을 때 찾았어요.`, says: ['돈을 낸 손님일 수 있어요. 플랜을 열어 지금은 나왔는지, 결제했는지 봐 주세요.'], link, calm: false };
  }
  return { title, summary, says: [], link, calm: false };
}
