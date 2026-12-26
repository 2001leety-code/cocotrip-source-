// @vitest-environment jsdom
/** 기사님 배차 화면의 단추와 자동 확인 (2026-12-23). 진짜 화면 스크립트를 가짜 서버 답으로 돌린다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error — ESM .js (Vercel serverless 모듈)
import { driverOfferPage } from '../../api/_shared/driver-offer-page.js';

const OPEN = { state: 'open', driverName: '김가짜', payKrw: 80000, seen: 's1', msLeft: 1_700_000, summary: { date: '2027-01-15', lastDay: '', ask: [], time: '14:30', pax: 4, from: '인천국제공항', to: '서울 명동' } };
const ACCEPTED = { state: 'accepted', driverName: '김가짜', payKrw: 80000, changedAfter: false, closesInMs: 5 * 86_400_000, summary: OPEN.summary, details: { product: 'DMZ 파주 투어 (1일)', van: false, missing: [], guest: 'TEST', phone: '+82 10-0000-0000', tel: '+821000000000', messenger: '', pickup: '가짜공항', dropoff: '가짜호텔 1층', flight: '', notes: [] } };
type Json = Record<string, unknown>;
/** 서버처럼: 손님 정보는 guest 로 물은 답에만 있다. 단추(step)의 답은 시험이 적은 그대로다 */
const bare = (data: Json, action: unknown): Json => (data && data.state === 'accepted' && action !== 'guest' && action !== 'step' ? { state: 'accepted', driverName: data.driverName } : data);
let answers: Json[] = [];
let sent: Json[] = [];

/** 화면 스크립트가 단 귀는 시험이 끝나면 떼어, 앞 시험의 화면이 다음 시험에 끼어들지 않게 한다. */
const ears: (() => void)[] = [];
for (const target of [window, document]) {
  const add = target.addEventListener.bind(target) as (type: string, fn: EventListener) => void;
  target.addEventListener = ((type: string, fn: EventListener) => { add(type, fn); ears.push(() => target.removeEventListener(type, fn)); }) as typeof target.addEventListener;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  localStorage.clear();
  answers = []; sent = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    const action = sent[sent.length - 1].action;
    const next = bare(answers[0], action) === answers[0] ? answers.shift() : answers[0];
    if (!next) throw new Error('offline');
    return { json: async () => ({ ok: true, data: structuredClone(bare(next, action)) }) };
  }));
});
afterEach(() => { ears.splice(0).forEach((off) => off()); Object.defineProperty(document, 'hidden', { value: false, configurable: true }); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const settle = () => vi.advanceTimersByTimeAsync(5);
const view = () => document.getElementById('view')!;
const press = async (label: string) => { [...view().querySelectorAll('button')].find((b) => b.textContent === label)!.click(); await settle(); };
const type = (value: string) => { const box = document.getElementById('phone') as HTMLInputElement; box.value = value; box.dispatchEvent(new Event('input')); };
async function open(...list: Json[]) {
  answers = list;
  location.hash = `#t=${'A'.repeat(43)}`;
  await settle();
  const html = driverOfferPage('n');
  document.body.innerHTML = /<main>[\s\S]*<\/main>/.exec(html)![0];
  sent = [];
  new Function(/<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1])();
  await settle();
}

it('큰 글씨를 좁히지 않고 금액 아래를 띄운다 (쉼표 꼬리가 옆 숫자와 아랫줄에 닿지 않게)', () => {
  const css = driverOfferPage('n');
  expect(css).not.toMatch(/letter-spacing:-/);
  expect(css).toMatch(/\.pay b\{[^}]*line-height:1\.2;[^}]*margin:0 0 10px\}/);
});

it('열면 보기만 하고, 번호 없이 누르면 서버로 보내지 않는다', async () => {
  await open(OPEN);
  expect(sent.map((s) => s.action)).toEqual(['view']);
  expect(view().textContent).toContain('김가짜 기사님께 온 배차');
  expect(view().textContent).toContain('80,000원');
  await press('수락하기');
  expect(sent.length).toBe(1);
  expect(view().textContent).toContain('본인 휴대폰 번호를 적어 주세요');
});

it('번호를 적고 수락하면 확정 화면이 나오고, 다음 배차에는 번호가 채워져 있다', async () => {
  await open(OPEN, ACCEPTED);
  type('01000001111');
  await press('수락하기');
  expect(sent[1]).toMatchObject({ action: 'accept', phone: '01000001111', seen: 's1' });
  expect(view().textContent).toContain('배차가 확정됐어요');
  await open(OPEN);
  expect((document.getElementById('phone') as HTMLInputElement).value).toBe('01000001111');
  // 30일 동안 안 쓰면 폰에서 지운다
  vi.setSystemTime(Date.now() + 31 * 86_400_000);
  await open(OPEN);
  expect((document.getElementById('phone') as HTMLInputElement).value).toBe('');
  expect(localStorage.getItem('cocotrip_driver_phone')).toBe(null);
  localStorage.setItem('cocotrip_driver_phone', JSON.stringify({ name: '김가짜', phone: '01000001111', at: Date.now() }));
  // 다른 기사님께 온 링크에는 채우지 않는다
  await open({ ...OPEN, driverName: '이가짜' });
  expect((document.getElementById('phone') as HTMLInputElement).value).toBe('');
});

it('내리는 곳이 빈 투어는 가는 지역을, 그것도 없으면 물어보라고 보인다', async () => {
  const tour = { ...ACCEPTED, details: { ...ACCEPTED.details, dropoff: '' }, summary: { ...OPEN.summary, to: '파주 DMZ' } };
  await open(tour);
  expect(view().textContent).toContain('가는 지역파주 DMZ');
  await open({ ...tour, summary: { ...OPEN.summary, to: '' } });
  expect(view().textContent).toContain('가는 지역운영자에게 확인해 주세요');
});

it('틀린 번호는 폰에 남기지 않는다', async () => {
  await open(OPEN, { ...OPEN, notice: 'wrong_phone' });
  type('01099999999');
  await press('수락하기');
  expect(view().textContent).toContain('번호가 맞지 않아요');
  expect(localStorage.getItem('cocotrip_driver_phone')).toBe(null);
});

it('수락한 화면은 통신이 끊겨도 주소가 남고, 취소되면 1분 안에 손님 정보가 사라진다', async () => {
  await open(ACCEPTED);
  await vi.advanceTimersByTimeAsync(60_010); // 답 없음 = 통신 끊김
  expect(sent.map((one) => one.action)).toEqual(['view', 'guest', 'guest']); // 열기, 손님 정보, 5초 뒤 확인(그 뒤 1분마다)
  expect(view().textContent).toContain('가짜호텔 1층');
  answers = [{ state: 'cancelled' }];
  await vi.advanceTimersByTimeAsync(60_010);
  expect(view().textContent).toContain('취소된 배차예요');
  expect(document.body.textContent).not.toContain('가짜호텔');
});

it('10분 넘게 확인하지 못하면 손님 정보를 가리고, 연결되면 다시 보인다', async () => {
  await open(ACCEPTED);
  await vi.advanceTimersByTimeAsync(9 * 60_000);
  expect(view().textContent).toContain('가짜호텔 1층');
  await vi.advanceTimersByTimeAsync(61_000);
  expect(view().textContent).toContain('배차를 확인하고 있어요');
  expect(document.body.textContent).not.toContain('가짜호텔');
  await press('다시 확인하기'); // 아직 끊겨 있다
  expect(view().textContent).toContain('배차를 확인하고 있어요');
  answers = [ACCEPTED];
  await vi.advanceTimersByTimeAsync(61_000);
  expect(view().textContent).toContain('가짜호텔 1층');
});

it.each([false, true])('다른 폰에서 운행을 끝냈으면 앞서 열어 둔 폰의 주소는 1분 안에, 통신이 끊겼으면 10분 안에 사라진다 (끊김: %s)', async (cut) => {
  await open({ ...ACCEPTED, closesInMs: 11 * 3_600_000 }); // 그 폰이 받은 기한은 그날 밤까지였다
  await vi.advanceTimersByTimeAsync(6_000);
  expect(view().textContent).toContain('가짜호텔 1층');
  if (!cut) answers = [{ state: 'ended' }];
  await vi.advanceTimersByTimeAsync((cut ? 10 : 1) * 60_000 + 1_000);
  expect(document.body.textContent).not.toContain('가짜호텔');
});

/** 다음에 나가는 물음 하나를 붙잡아 두고, 부르면 "아직 이 기사님 배차"라는 옛 답을 준다. 그 뒤로 묻는 것은 다시 배차됐다고 답한다. */
function holdNext() {
  const held: { answer?: () => void; asked: number } = { asked: 0 };
  vi.stubGlobal('fetch', vi.fn(async () => {
    held.asked += 1;
    if (held.asked > 1) return { json: async () => ({ ok: true, data: { state: 'reassigned' } }) };
    await new Promise<void>((done) => { held.answer = done; });
    return { json: async () => ({ ok: true, data: structuredClone(ACCEPTED) }) };
  }));
  return held;
}
/** 옛 답을 주고, 그 순간부터 손님 정보가 한 번이라도 화면에 나왔는지 본다. */
async function lateAnswer(held: { answer?: () => void }) {
  let shown = false;
  const watch = new MutationObserver(() => { if (document.body.textContent!.includes('가짜호텔')) shown = true; });
  watch.observe(document.body, { childList: true, subtree: true });
  held.answer!();
  await settle();
  watch.disconnect();
  return shown || document.body.textContent!.includes('가짜호텔');
}
const offline = () => vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

it('10분이 지나 가린 뒤에 온, 가리기 전에 물은 답은 보이지 않고 다시 묻는다', async () => {
  await open(ACCEPTED);
  offline();
  await vi.advanceTimersByTimeAsync(599_000 - 5);
  expect(view().textContent).toContain('가짜호텔 1층');
  const held = holdNext();
  window.dispatchEvent(new Event('online')); // 9분 59초에 물은 것
  await vi.advanceTimersByTimeAsync(3_000);
  expect(held.asked).toBe(1);
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(await lateAnswer(held)).toBe(false); // 10분 2초에 온 답
  expect(held.asked).toBe(2);
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it('10분이 지난 순간과 1초마다 도는 확인 사이에 온 답도 보이던 손님 정보를 이어 가지 못한다', async () => {
  await open(ACCEPTED);
  await vi.advanceTimersByTimeAsync(10_400 - 5);
  answers = [ACCEPTED];
  window.dispatchEvent(new Event('online')); // 마지막으로 확인된 때 = 10.4초, 10분 = 610.4초, 다음 확인 = 611초
  await settle();
  offline();
  await vi.advanceTimersByTimeAsync(598_595);
  const held = holdNext();
  window.dispatchEvent(new Event('online')); // 609초
  await vi.advanceTimersByTimeAsync(1_700); // 610.7초
  expect(held.asked).toBe(1);
  held.answer!();
  await settle();
  expect(held.asked).toBe(2);
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it.each(['저절로', '눌러서'])('수락한 뒤 10분 동안 확인하지 못하면 확정됐다고 말하지 않고, 그 전에 %s 물은 늦은 답도 보이지 않는다', async (how) => {
  await open(OPEN, { state: 'accepted', driverName: '김가짜' });
  type('01000001111');
  const online = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action === 'guest') throw new Error('offline');
    return online(url, init as never);
  }));
  await press('수락하기');
  await vi.advanceTimersByTimeAsync(599_000 - 5);
  expect(view().textContent).toContain('배차가 확정됐어요');
  const held = holdNext();
  if (how === '저절로') window.dispatchEvent(new Event('online')); else await press('다시 확인하기');
  await vi.advanceTimersByTimeAsync(3_000);
  expect(held.asked).toBe(1);
  expect(view().textContent).toContain('배차를 확인하고 있어요');
  expect(view().textContent).not.toContain('확정됐어요');
  expect(await lateAnswer(held)).toBe(false);
  expect(held.asked).toBe(2);
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it('수락한 뒤 10분이 지난 순간과 다음 확인 사이에 처음 온 답도 보이지 않는다. 통신이 돌아와 새로 물은 답은 보인다', async () => {
  await open(OPEN, { state: 'accepted', driverName: '김가짜' });
  type('01000001111');
  await vi.advanceTimersByTimeAsync(400); // 수락한 때를 1초마다 도는 확인과 어긋나게
  const online = globalThis.fetch;
  let down = true;
  let slow: (() => void) | undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action !== 'guest') return online(url, init as never);
    if (down) throw new Error('offline');
    if (!slow) await new Promise<void>((done) => { slow = done; });
    return { json: async () => ({ ok: true, data: structuredClone(ACCEPTED) }) };
  }));
  await press('수락하기');
  await vi.advanceTimersByTimeAsync(598_600);
  down = false;
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(1_600);
  const seen: string[] = [];
  const watch = new MutationObserver(() => { seen.push(view().querySelector('h1')!.textContent!); });
  watch.observe(document.body, { childList: true, subtree: true });
  slow!();
  await settle();
  watch.disconnect();
  expect(seen.join()).toContain('배차를 확인하고 있어요'); // 옛 답은 버리고 다시 물었다
  expect(view().textContent).toContain('가짜호텔 1층');
});

it.each(['저절로', '저절로 묻고 또 눌러서'])('이미 가려진 화면에서도, 마지막 확인에서 10분이 지나기 전에 %s 물은 답은 10분이 지난 뒤에 오면 버린다', async (how) => {
  await open(ACCEPTED);
  const hide = (hidden: boolean) => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
  const hotel = (dropoff: string) => ({ json: async () => ({ ok: true, data: { ...structuredClone(ACCEPTED), details: { ...ACCEPTED.details, dropoff } } }) });
  hide(true); // 지도 앱으로
  offline();
  await vi.advanceTimersByTimeAsync(599_000 - 5);
  const held: (() => void)[] = [];
  let asked = 0;
  vi.stubGlobal('fetch', vi.fn(async () => {
    asked += 1;
    if (asked > (how === '저절로' ? 1 : 2)) return hotel('새 가짜여관');
    await new Promise<void>((done) => { held.push(done); });
    return hotel('옛 가짜호텔');
  }));
  hide(false); // 9분 59초에 돌아와 저절로 묻는다
  await settle();
  if (how !== '저절로') await press('다시 확인하기');
  expect(asked).toBe(held.length);
  await vi.advanceTimersByTimeAsync(2_000); // 10분 1초
  const seen: string[] = [];
  const watch = new MutationObserver(() => { seen.push(document.body.textContent!); });
  watch.observe(document.body, { childList: true, subtree: true });
  held.forEach((answer) => answer());
  await settle();
  watch.disconnect();
  expect(seen.join()).not.toContain('옛 가짜호텔');
  expect(view().textContent).toContain('새 가짜여관');
});

it('서버의 답을 기다리는 동안에도 제때 가린다', async () => {
  await open(ACCEPTED);
  await vi.advanceTimersByTimeAsync(9 * 60_000 - 5_000);
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); // 답이 오지 않는 요청
  await vi.advanceTimersByTimeAsync(60_000 + 6_000);
  expect(document.body.textContent).not.toContain('가짜호텔');
});

it('통신이 끊긴 채로도 열람 기한이 지나면 손님 정보가 사라진다', async () => {
  await open({ ...ACCEPTED, closesInMs: 90_000 });
  await vi.advanceTimersByTimeAsync(80_000);
  expect(view().textContent).toContain('가짜호텔 1층');
  await vi.advanceTimersByTimeAsync(11_000);
  expect(view().textContent).toContain('끝난 운행이에요');
  expect(document.body.textContent).not.toContain('가짜호텔');
});

/** 답이 ms 뒤에 오는 서버 */
const slow = (data: Json, ms: number) => vi.stubGlobal('fetch', vi.fn((_url: string, init: { body: string }) => new Promise((done) => { setTimeout(() => done({ json: async () => ({ ok: true, data: structuredClone(bare(data, JSON.parse(init.body).action)) }) }), ms); })));

it('열람 기한이 지난 뒤 늦게 온 답은 손님 정보를 다시 보이지 않는다', async () => {
  await open({ ...ACCEPTED, closesInMs: 65_000 });
  slow({ ...ACCEPTED, changedAfter: true, closesInMs: 5_000 }, 10_000); // 60초에 묻고 70초에 온다. 기한은 65초
  await vi.advanceTimersByTimeAsync(66_000);
  expect(view().textContent).toContain('끝난 운행이에요');
  await vi.advanceTimersByTimeAsync(5_000); // 답이 막 왔다
  expect(view().textContent).toContain('끝난 운행이에요');
  expect(document.body.textContent).not.toContain('가짜호텔');
});

it('가려 둔 화면에 기한이 지난 답이 늦게 와도 손님 정보가 나오지 않는다', async () => {
  await open(ACCEPTED);
  await vi.advanceTimersByTimeAsync(10 * 60_000 + 1_000);
  expect(view().textContent).toContain('배차를 확인하고 있어요');
  slow({ ...ACCEPTED, closesInMs: 5_000 }, 10_000);
  await press('다시 확인하기');
  await vi.advanceTimersByTimeAsync(11_000);
  expect(document.body.textContent).not.toContain('가짜호텔');
});

const hide = (value: boolean) => { Object.defineProperty(document, 'hidden', { value, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };

it('화면을 덮으면 바로 가리고, 다시 열면 아직 이 기사님 배차일 때만 보던 자리로 돌아온다', async () => {
  await open(ACCEPTED);
  window.scrollY = 420;
  hide(true);
  expect(view().textContent).toContain('배차를 확인하고 있어요');
  window.scrollY = 0;
  answers = [ACCEPTED];
  hide(false);
  expect(document.body.textContent).not.toContain('가짜호텔'); // 답이 오기 전
  await settle();
  expect(view().textContent).toContain('가짜호텔 1층');
  expect(window.scrollTo).toHaveBeenCalledWith(0, 420);
});

it.each<[string, Json[], string]>([
  ['통신이 끊겨 있다', [], '배차를 확인하고 있어요'],
  ['다른 기사님께 다시 배차했다', [{ state: 'reassigned' }], '배차가 바뀌었어요'],
])('덮었다 다시 연 앞 기사님 폰에 손님 정보가 나오지 않는다: %s', async (_why, next, text) => {
  await open(ACCEPTED);
  hide(true);
  answers = next;
  hide(false);
  await settle();
  expect(view().textContent).toContain(text);
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(document.querySelector('a')).toBe(null);
});

it('묻는 사이 화면을 덮으면 늦게 온 답도 가린 채로 두고, 자다 깬 폰이 받은 옛 답은 다시 묻는다', async () => {
  await open(ACCEPTED);
  slow(ACCEPTED, 5_000);
  await vi.advanceTimersByTimeAsync(60_010);
  hide(true);
  await vi.advanceTimersByTimeAsync(6_000);
  expect(document.body.textContent).not.toContain('가짜호텔');
  hide(false);
  vi.setSystemTime(Date.now() + 60_000); // 묻고 나서 폰이 1분 잤다
  await vi.advanceTimersByTimeAsync(5_010);
  expect(document.body.textContent).not.toContain('가짜호텔');
  await vi.advanceTimersByTimeAsync(5_010);
  expect(view().textContent).toContain('가짜호텔 1층');
});

/** 물음마다 정한 때에 정한 답이 오는 서버. 마지막 답은 계속 준다. */
function timed(...plan: [Json, number][]) {
  const asked: number[] = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, init: { body: string }) => new Promise((done) => {
    const [data, ms] = plan[Math.min(asked.length, plan.length - 1)];
    asked.push(Date.now());
    setTimeout(() => done({ json: async () => ({ ok: true, data: structuredClone(bare(data, JSON.parse(init.body).action)) }) }), ms);
  })));
  return asked;
}
/** 답을 기다리는 채로 화면을 연다 */
function start() {
  location.hash = `#t=${'A'.repeat(43)}`;
  const html = driverOfferPage('n');
  document.body.innerHTML = /<main>[\s\S]*<\/main>/.exec(html)![0];
  new Function(/<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1])();
}

it('처음 불러온 답이 늦게 오면 보이지 않고 다시 묻는다. 그 사이 다시 배차됐으면 손님 정보가 한 번도 나오지 않는다', async () => {
  const asked = timed([ACCEPTED, 9_000], [{ state: 'reassigned' }, 500]); // 다시 배차하기 전에 만든 답이 9초 뒤에 온다
  start();
  await vi.advanceTimersByTimeAsync(9_010);
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(asked.length).toBe(2);
  await vi.advanceTimersByTimeAsync(600);
  expect(view().textContent).toContain('배차가 바뀌었어요');
  expect(document.body.textContent).not.toContain('가짜호텔');
});

it('처음 답을 기다리는 사이 화면을 덮었다 열면 빨리 온 답도 믿지 않고 다시 묻는다', async () => {
  const asked = timed([ACCEPTED, 2_000], [{ state: 'reassigned' }, 500]);
  start();
  await vi.advanceTimersByTimeAsync(500);
  hide(true); hide(false);
  await vi.advanceTimersByTimeAsync(1_510);
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(asked.length).toBe(2);
  await vi.advanceTimersByTimeAsync(600);
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it('다시 물은 답까지 늦어도 믿지 않는다. 수락을 누른 답도 같다', async () => {
  let asked = timed([ACCEPTED, 9_000], [ACCEPTED, 14_000], [ACCEPTED, 6_000], [{ state: 'reassigned' }, 500]); // 두 답 모두 다시 배차하기 전에 만들어졌다
  start();
  for (let i = 0; i < 29; i++) { await vi.advanceTimersByTimeAsync(1_000); expect(document.body.textContent).not.toContain('가짜호텔'); }
  await vi.advanceTimersByTimeAsync(1_000);
  expect(asked.length).toBe(4);
  expect(view().textContent).toContain('배차가 바뀌었어요');
  asked = timed([OPEN, 1], [ACCEPTED, 9_000], [{ state: 'reassigned' }, 500]);
  start(); await settle();
  type('01000001111');
  await press('수락하기');
  await vi.advanceTimersByTimeAsync(9_010);
  expect(view().textContent).toContain('배차가 확정됐어요'); // 수락은 됐다고 바로 알리고, 손님 정보는 새로 묻는다
  for (let i = 0; i < 2; i++) { await vi.advanceTimersByTimeAsync(1_000); expect(document.body.textContent).not.toContain('가짜호텔'); }
  expect(asked.length).toBe(3);
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it('답이 매번 5초 넘게 걸리면 몇 번째 답이든 보이지 않고, 통신이 좋은 곳에서 열라고 안내한다', async () => {
  const asked = timed([ACCEPTED, 1], [ACCEPTED, 8_000]); // 24초에 물은 답은 30초에 다시 배차돼도 32초에 온다
  start();
  for (let i = 0; i < 60; i++) { await vi.advanceTimersByTimeAsync(1_000); expect(document.body.textContent).not.toContain('가짜호텔'); }
  expect(asked.length).toBeGreaterThan(6);
  expect(view().textContent).toContain('통신이 잘 되는 곳에서 다시 열거나');
});

it('같은 창에서 다른 배차 링크를 열면 앞 배차의 10분도 보던 자리도 이어지지 않고, 늦은 답은 똑같이 버린다', async () => {
  const other = { ...ACCEPTED, details: { ...ACCEPTED.details, dropoff: '다른호텔 2층', phone: '+82 10-1111-1111', tel: '+821011111111' } };
  const openB = (...waits: number[]) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { action } = JSON.parse(init.body);
      asked.push(action);
      if (action === 'guest') await new Promise((done) => { setTimeout(done, waits.length > 1 ? waits.shift() : waits[0]); });
      return { json: async () => ({ ok: true, data: structuredClone(bare(other, action)) }) };
    }));
    history.replaceState(null, '', `#t=${'B'.repeat(43)}`); // location.hash 는 진짜 hashchange 도 늦게 따로 보내 두 번 열린다
    window.dispatchEvent(new Event('hashchange'));
    return () => asked.filter((action) => action === 'guest').length;
  };
  await open(ACCEPTED);
  Object.defineProperty(window, 'scrollY', { value: 300, configurable: true });
  hide(true); hide(false); // 앞 배차에서 300 만큼 내려 보던 자리가 남는다
  await settle();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
  await vi.advanceTimersByTimeAsync(599_000);
  let guests = openB(2_000); // 앞 배차의 10분을 1초 앞두고
  await vi.advanceTimersByTimeAsync(2_010);
  expect(view().textContent).toContain('다른호텔 2층');
  expect(guests()).toBe(1); // 버리고 다시 묻지 않았다
  expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);

  timed([ACCEPTED, 1], [ACCEPTED, 8_000]);
  start();
  await vi.advanceTimersByTimeAsync(24_100); // 앞 배차에서 늦은 답이 세 번 이어진 뒤
  guests = openB(8_000, 60_000);
  await vi.advanceTimersByTimeAsync(8_010);
  expect(document.body.textContent).not.toContain('다른호텔');
  expect(document.body.textContent).not.toContain('가짜호텔');
  history.replaceState(null, '', `#t=${'A'.repeat(43)}`);
  delete (window as unknown as { scrollY?: number }).scrollY;
});

it('막 보인 손님 정보는 5초 뒤 한 번 더 확인하고, 보던 화면은 느린 확인 때문에 가려지지 않는다', async () => {
  const asked = timed([ACCEPTED, 1], [ACCEPTED, 1_000], [ACCEPTED, 9_000]);
  start();
  await vi.advanceTimersByTimeAsync(1_020);
  expect(view().textContent).toContain('가짜호텔 1층');
  await vi.advanceTimersByTimeAsync(5_000);
  expect(asked.length).toBe(3);
  for (let i = 0; i < 80; i++) { await vi.advanceTimersByTimeAsync(1_000); expect(view().textContent).toContain('가짜호텔 1층'); }
  expect(asked.length).toBe(4); // 그 뒤로는 1분에 한 번
  timed([ACCEPTED, 1], [ACCEPTED, 1], [{ state: 'reassigned' }, 1_000]);
  start();
  await vi.advanceTimersByTimeAsync(6_100);
  expect(view().textContent).toContain('배차가 바뀌었어요');
});

it('다른 배차 링크를 열면 앞 배차의 손님 정보가 답을 기다리는 동안에도 남지 않는다', async () => {
  await open(ACCEPTED);
  expect(view().textContent).toContain('가짜호텔 1층');
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); // 답이 오지 않는 요청
  location.hash = `#t=${'B'.repeat(43)}`;
  window.dispatchEvent(new Event('hashchange'));
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(view().textContent).toContain('불러오는 중이에요');
});

it('저절로 다시 확인해도 적던 번호가 지워지지 않는다', async () => {
  await open(OPEN, { ...OPEN, msLeft: 1_600_000 });
  type('12');
  const box = document.getElementById('phone');
  await vi.advanceTimersByTimeAsync(60_010);
  expect(sent.length).toBe(2);
  expect(document.getElementById('phone')).toBe(box);
  expect((box as HTMLInputElement).value).toBe('12');
});

it('수락 도중 끊기면 됐다고 하지 않고 다시 확인하게 한다', async () => {
  await open(OPEN);
  type('01000001111');
  await press('수락하기');
  expect(view().textContent).toContain('수락이 됐는지 아직 몰라요');
  answers = [ACCEPTED];
  await press('다시 확인하기');
  expect(view().textContent).toContain('배차가 확정됐어요');
});

/** 움직임을 아는 폰 흉내. reduce = 움직임 줄이기를 켠 폰 */
function phoneWithMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reduce })));
  const ink = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ink as never);
}

it('금액과 단추는 움직임을 기다리지 않고 처음부터 있다', async () => {
  phoneWithMotion(false);
  await open(OPEN);
  expect(view().querySelector('.scene')!.className).toContain('near-by');
  expect(view().querySelector('.pay')!.textContent).toContain('80,000원');
  expect([...view().querySelectorAll('button')].map((b) => b.disabled)).toEqual([false, false]);
  expect(view().querySelector('.near-by button, .near-by .pay')).toBe(null);
});

it('수락하면 길을 달리는 동안에도 다시 확인할 수 있고, 지나가는 표지판에는 손님 정보가 없으며, 확정되면 길이 걷힌다', async () => {
  phoneWithMotion(false);
  await open(OPEN, ACCEPTED);
  type('01000001111');
  let answer: (() => void) | undefined;
  const now = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action === 'guest') await new Promise<void>((done) => { answer = done; });
    return now(url, init as never);
  }));
  await press('수락하기');
  expect(document.querySelector('.drive')!.getAttribute('aria-hidden')).toBe('true');
  expect(document.querySelector('.over')!.textContent).toContain('서울 명동');
  expect(document.body.textContent).not.toContain('가짜호텔');
  expect(view().textContent).toContain('다시 확인하기');
  await vi.advanceTimersByTimeAsync(500);
  expect(document.querySelector('.over')).toBe(null);
  answer!();
  await settle();
  expect(view().textContent).toContain('가짜호텔 1층');
  expect(view().querySelector('.scene')!.className).toContain('arrive');
  await vi.advanceTimersByTimeAsync(1_200);
  expect(document.querySelector('.drive')).toBe(null);
});

it('길을 달리다 화면을 덮거나 배차가 취소되면 길 그림이 남지 않는다', async () => {
  phoneWithMotion(false);
  await open(OPEN, ACCEPTED);
  type('01000001111');
  await press('수락하기');
  expect(document.querySelector('.drive')).not.toBe(null);
  answers = [{ state: 'cancelled' }];
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(view().textContent).toContain('취소된 배차예요');
  expect(document.querySelector('.drive, .over')).toBe(null);
  expect(document.body.textContent).not.toContain('가짜호텔');
});

it('수락한 직후 통신이 끊기면 길 그림은 9초 뒤 걷히고 다시 확인하기가 남는다', async () => {
  phoneWithMotion(false);
  await open(OPEN, { state: 'accepted', driverName: '김가짜' });
  type('01000001111');
  const online = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (JSON.parse(init.body).action === 'guest') throw new Error('offline');
    return online(url, init as never);
  }));
  await press('수락하기');
  expect(document.querySelector('.drive')).not.toBe(null);
  await vi.advanceTimersByTimeAsync(9_500);
  expect(document.querySelector('.drive')).toBe(null);
  expect(view().textContent).toContain('다시 확인하기');
});

it('움직임 줄이기를 켠 폰과 움직임을 모르는 창에서는 길도 지나가는 표지판도 없다', async () => {
  for (const reduce of [true, null]) {
    if (reduce) phoneWithMotion(true); else vi.stubGlobal('matchMedia', undefined);
    await open(OPEN, ACCEPTED);
    type('01000001111');
    await press('수락하기');
    expect(document.querySelector('.drive, .over')).toBe(null);
    expect(view().textContent).toContain('배차가 확정됐어요');
    expect(view().querySelector('.scene')!.className).not.toContain('arrive');
  }
  // 저절로 도는 움직임은 전부 '움직임 줄이기를 켜지 않은 폰' 안에만 적는다
  const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(driverOfferPage('n'))![1];
  const inside = /@media \(prefers-reduced-motion:no-preference\)\{([\s\S]*?)\n\}/.exec(css)![1];
  expect(css.split('animation:').length).toBe(inside.split('animation:').length);
});

it('가는 곳 안내는 곳마다 접혀 있고, 펼친 곳은 화면을 가렸다 다시 그려도 펼쳐 있으며, 다른 링크에는 이어지지 않는다', async () => {
  const stops = [{ name: '경복궁', warn: '', lines: [['주차', '경복궁 주차장']] }, { name: '북촌한옥마을', warn: '큰 차 주의', lines: [['큰 차', '전세버스는 못 들어감']] }];
  const boxes = () => [...view().querySelectorAll('details')];
  await open(OPEN);
  expect(view().textContent).not.toContain('가는 곳 주차와 주의할 점');
  await open({ ...ACCEPTED, stops }, { ...ACCEPTED, stops });
  expect(view().textContent).toContain('가는 곳 주차와 주의할 점');
  expect(boxes().map((box) => [box.querySelector('summary')!.textContent, box.open])).toEqual([['경복궁', false], ['북촌한옥마을큰 차 주의', false]]);
  boxes()[1].open = true;
  boxes()[1].dispatchEvent(new Event('toggle'));
  Object.defineProperty(document, 'hidden', { value: true, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(boxes()).toEqual([]);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(boxes().map((box) => box.open)).toEqual([false, true]);
  answers = Array.from({ length: 4 }, () => ({ ...ACCEPTED, stops }));
  location.hash = `#t=${'B'.repeat(43)}`;
  await settle(); await settle();
  expect(boxes().map((box) => box.open)).toEqual([false, false]);
  answers = Array.from({ length: 4 }, () => ({ ...ACCEPTED, stops: [] }));
  await vi.advanceTimersByTimeAsync(5_100);
  expect(view().textContent).not.toContain('가는 곳 주차와 주의할 점');
});

it('배차 바로가기로 열면 번호 칸이 없고, 번호 없이 바로 수락한다. 이 폰의 번호로 적어 두지도 않는다', async () => {
  await open({ ...OPEN, known: true }, { ...ACCEPTED, known: true });
  expect(document.getElementById('phone')).toBeNull();
  await press('수락하기');
  expect(sent.find((s) => s.action === 'accept')).toMatchObject({ action: 'accept', seen: 's1' });
  expect(view().textContent).toContain('가짜호텔');
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/010|undefined/);
  expect(view().textContent).toContain('배차 바로가기에서 다시 볼 수');
  expect([...view().querySelectorAll('a')].find((a) => a.textContent === '내 배차 보기')!.getAttribute('href')).toBe('/driver');
});

it('임시 열쇠가 지났으면 바로가기에서 다시 열라고 한다', async () => {
  await open({ state: 'reopen' });
  expect(view().textContent).toContain('배차 바로가기에서 다시 열어 주세요');
  expect(view().querySelector('button')).toBeNull();
  expect(view().querySelector('a')!.getAttribute('href')).toBe('/driver');
});

it('카카오톡 링크로 연 화면에는 바로가기 이야기가 없다', async () => {
  await open(OPEN);
  expect(view().innerHTML).not.toMatch(/바로가기|\/driver"/);
});

it('다른 회사가 보낸 배차는 누가 보냈고 누가 돈을 주는지 보이고, 운영자 대신 그 회사에 물어보라고 한다', async () => {
  const from = { sender: '가짜관광$&', payNote: '기름값·통행료 포함. 운행한 날 가짜관광$&에서 드려요.' };
  await open({ ...OPEN, ...from }, { ...ACCEPTED, ...from, stops: [] });
  expect(view().querySelector('.from')!.textContent).toBe('가짜관광$&에서 보낸 배차');
  expect(view().textContent).toContain('운행한 날 가짜관광$&에서 드려요.');
  expect(view().textContent).not.toMatch(/운영자|먼저 수락한/);
  type('01000000000'); await press('수락하기');
  expect(view().textContent).toContain('가짜호텔');
  expect(view().textContent).not.toContain('운영자');
});

it('볼 사장님이 없는 운행은 끝났다고 누른 답만으로 바로 주소를 거둔다', async () => {
  await open({ ...ACCEPTED, known: true, day: { open: true, steps: { aboard: 1 }, map: { pickup: '', dropoff: '' } } });
  expect(view().textContent).toContain('가짜호텔');
  answers = [{ state: 'ended', driverName: ACCEPTED.driverName }];
  const done = () => [...view().querySelectorAll('.steps button')].at(-1) as HTMLButtonElement;
  done().click(); vi.setSystemTime(Date.now() + 1_000); done().click();
  await vi.advanceTimersByTimeAsync(10);
  expect(view().textContent).toContain('끝난 운행이에요');
  expect(view().textContent).not.toContain('가짜호텔');
});

it('끝났어요는 한 번 더 누를 때만 간다. 연달아 톡톡 친 것과 한참 뒤에 누른 것은 다시 묻는다', async () => {
  await open({ ...ACCEPTED, known: true, day: { open: true, steps: { aboard: 1 }, map: { pickup: '', dropoff: '' } } });
  const done = () => [...view().querySelectorAll('.steps button')].at(-1) as HTMLButtonElement;
  const steps = () => sent.filter((one) => one.action === 'step');
  sent = [];
  done().click(); done().click();
  expect([done().textContent, steps()]).toEqual(['한 번 더 누르면 끝나요', []]);
  expect(view().textContent).toContain('손님이 모두 내리셨으면');
  vi.setSystemTime(Date.now() + 16_000); done().click();
  expect(steps()).toEqual([]);
  vi.setSystemTime(Date.now() + 1_000); done().click();
  expect(steps()).toMatchObject([{ step: 'done' }]);
});

it('운행하는 날: 길찾기가 타는 곳에서 내리는 곳으로 바뀌고, 누른 단추가 서버로 간다. 통신이 끊겨도 주소는 남는다', async () => {
  const ride = (steps: Json, more = {}) => ({ ...ACCEPTED, known: true, day: { open: true, steps, map: { pickup: '가짜공항', dropoff: '가짜호텔' } }, ...more });
  /** 단추의 답: 손님 정보도 주소도 없다 */
  const pressed = (steps: Json) => ({ state: 'accepted', driverName: ACCEPTED.driverName, known: true, day: { open: true, steps } });
  await open(ride({}));
  const map = () => [...view().querySelectorAll('.map a')].map((a) => decodeURIComponent(a.getAttribute('href')!));
  expect(map()).toEqual(['https://map.kakao.com/link/search/가짜공항', 'https://map.naver.com/p/search/가짜공항']);
  answers = [pressed({ go: Date.parse('2027-01-15T04:05:00Z') })]; sent = [];
  await press('출발했어요');
  expect(view().textContent).toContain('가짜호텔 1층'); // 보던 주소는 그대로다
  expect(sent[0]).toMatchObject({ action: 'step', step: 'go' });
  const buttons = () => [...view().querySelectorAll('.steps button')] as HTMLButtonElement[];
  expect(buttons().map((b) => [b.textContent, b.className, b.disabled])).toEqual([['출발했어요오후 1시 5분', 'done', true], ['타는 곳에 왔어요', 'next', false], ['손님 태웠어요', '', false], ['끝났어요', '', false]]);
  answers = [];
  await press('타는 곳에 왔어요');
  expect(view().textContent).toContain('알리지 못했어요');
  expect(view().textContent).toContain('가짜호텔');
  // 그 사이 내리는 곳이 바뀌었다: 누른 답만으로는 길찾기가 나오지 않고, 바로 다시 물은 지금의 주소로 나온다
  answers = [pressed({ aboard: 1 })]; sent = [];
  await press('손님 태웠어요');
  expect(map()).toEqual([]);
  expect(view().textContent).toContain('지금 주소를 확인하고 있어요');
  expect(sent.map((one) => one.action)).toEqual(['step', 'guest']);
  const now = ride({ aboard: 1 }, { details: { ...ACCEPTED.details, dropoff: '새가짜호텔 3층' } });
  answers = [{ ...now, day: { open: true, steps: { aboard: 1 }, map: { pickup: '가짜공항', dropoff: '새가짜호텔' } } }];
  await vi.advanceTimersByTimeAsync(5100);
  expect(map()[0]).toBe('https://map.kakao.com/link/search/새가짜호텔'); // 층과 호수는 넘기지 않는다
  expect(view().textContent).toContain('새가짜호텔 3층');
});

it('지도 앱에는 칸에 보이는 글만 넘어간다. 모르는 주소면 비어 있고, 고친 말은 다시 그려도 남는다', async () => {
  const ride = (dropoff: string, steps: Json = {}) => ({ ...ACCEPTED, known: true, details: { ...ACCEPTED.details, dropoff }, day: { open: true, steps, map: { pickup: '', dropoff: '' } } });
  await open(ride('가짜빌라 703 비번 1234'));
  const box = () => view().querySelector('.find') as HTMLInputElement;
  const links = () => [...view().querySelectorAll('.map a')] as HTMLAnchorElement[];
  expect([view().querySelector('label[for=find]')!.textContent, box().value]).toEqual(['타는 곳, 지도에서 찾을 말', '']);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true }); links()[0].dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true); // 빈칸으로는 열리지 않는다
  box().value = ' 새견본역 '; box().dispatchEvent(new Event('input'));
  expect(links().map((a) => decodeURIComponent(a.href))).toEqual(['https://map.kakao.com/link/search/새견본역', 'https://map.naver.com/p/search/새견본역']);
  answers = []; await press('출발했어요');
  expect(box().value).toBe(' 새견본역 ');
  answers = [{ state: 'accepted', driverName: ACCEPTED.driverName, known: true, day: { open: true, steps: { aboard: 1 } } }, ride('가짜빌라 703 비번 1234', { aboard: 1 })];
  await press('손님 태웠어요'); await vi.advanceTimersByTimeAsync(5100);
  expect([view().querySelector('label[for=find]')!.textContent, box().value]).toEqual(['내리는 곳, 지도에서 찾을 말', '']); // 주소가 바뀌면 고친 말도 새로
});

it('주소를 통째로 붙이거나 호수, 비밀번호, 전화번호가 보이면 지도 앱을 열지 않는다. 고친 말은 다른 배차로 넘어가지 않는다', async () => {
  const address = '가짜빌라 703 비번 1234';
  const ride = (state = 'accepted') => ({ ...ACCEPTED, state, known: true, details: { ...ACCEPTED.details, guest: '박손님이 Jonathan Li', pickup: address, dropoff: '가짜빌라 김가짜 (2층 옆문 2468)' }, day: { open: true, steps: {}, map: { pickup: '', dropoff: '' } } });
  await open(ride());
  const box = () => view().querySelector('.find') as HTMLInputElement;
  const go = (text: string) => { box().value = text; box().dispatchEvent(new Event('input')); const click = new MouseEvent('click', { bubbles: true, cancelable: true }); click.preventDefault = vi.fn(click.preventDefault.bind(click)); view().querySelector('.map a')!.dispatchEvent(click); return !click.defaultPrevented; };
  expect([address, '가짜빌라 302호', '가짜아파트 101동', '김가짜 01000001111', '공동현관 #12', '가짜빌라/PIN2468', '서울역 앞 김가짜님', '가짜빌라 김가짜 (2층 옆문 2468)', '가짜빌라 공동문 번호 2468', '가짜빌라 jonathan', '가짜빌라 박손님이'].map(go)).toEqual(Array(11).fill(false));
  expect(view().querySelector('.map a')!.hasAttribute('href')).toBe(false); // 길게 눌러 새 탭으로 여는 길도 없다
  expect(view().querySelector('.tip')!.textContent).toContain('도로명이나 건물 이름만 남겨 주세요');
  expect(['가짜빌라', '서울 중구 퇴계로 77', '2호선 강남역', '역삼1동 새견본빌딩'].map(go)).toEqual([false, true, true, true]); // 예약에 있던 말은 한 번 더 묻는다
  answers = [ride(), ride(), ride()]; history.replaceState(null, '', `#t=${'B'.repeat(43)}`); window.dispatchEvent(new Event('hashchange'));
  await vi.advanceTimersByTimeAsync(50);
  expect(box().value).toBe('');
});

it('주소의 일부만 붙여도 거기 있던 숫자는 지도로 넘기지 않고, 나머지 옮긴 말은 한 번 더 묻는다', async () => {
  const pickup = '12, Example-ro 34beon-gil, Mapo-gu, Seoul (Amy Li, gate code 2468, call when you are in front)';
  const ride = { ...ACCEPTED, known: true, details: { ...ACCEPTED.details, guest: '', pickup, dropoff: '가짜시 견본로 15 가짜빌라 Amy Li 옆문 2468 (302호) 김영길 1357' }, day: { open: true, steps: {}, map: { pickup: '', dropoff: '' } } };
  await open(ride);
  const box = view().querySelector('.find') as HTMLInputElement;
  const link = view().querySelector('.map a') as HTMLAnchorElement;
  /** 칸에 적었을 때: 바로 열리면 open, 한 번 더 물으면 again, 막으면 no */
  const tryText = (text: string) => {
    box.value = text; box.dispatchEvent(new Event('input'));
    if (link.hasAttribute('href')) return 'open';
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return link.hasAttribute('href') ? 'again' : 'no';
  };
  expect(box.maxLength).toBeGreaterThan(240); // 긴 주소가 칸에서 잘려 견주지 못하는 일이 없게
  for (const text of [pickup, pickup.slice(0, 80), pickup.slice(-60), 'Amy Li, gate 2468', '가짜빌라 Amy Li 옆문 2468', '가짜빌라 옆문으로 2468', '견본로 15 가짜빌라 2468', 'apt 2468', 'bistro 2468']) expect([text, tryText(text)]).toEqual([text, 'no']);
  // 도로명과 번호처럼 보여도 예약에서 옮긴 숫자는 기사님이 한 번 더 본다. "김영길 1357"은 이름과 비밀번호일 수 있다
  for (const text of ['Seoul (Amy Li', '가짜빌라 Amy Li 옆문', '가짜시 견본로 15 가짜빌라', '견본로 15', '12, Example-ro', '가짜빌라 김영길 1357', '가짜빌라', '새견본로 77']) expect([text, tryText(text)]).toEqual([text, 'again']);
  for (const text of ['가상대로 77', '인천공항 제2터미널', '가상역 3번 출구']) expect([text, tryText(text)]).toEqual([text, 'open']);
});

it('이름과 번호 한 마디만 옮겨도 한 번 더 묻는다. 다른 주소의 글과 이어 붙여 읽지 않는다', async () => {
  await open({ ...ACCEPTED, known: true, details: { ...ACCEPTED.details, guest: '', pickup: '가짜빌라 김영길 1357', dropoff: '여객터미널 3층' }, day: { open: true, steps: {}, map: { pickup: '', dropoff: '' } } });
  const box = view().querySelector('.find') as HTMLInputElement;
  const link = view().querySelector('.map a') as HTMLAnchorElement;
  for (const text of ['김영길 1357', '영길 1357', '새길 1357']) {
    box.value = text; box.dispatchEvent(new Event('input'));
    expect([text, link.hasAttribute('href')]).toEqual([text, false]);
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(view().querySelector('.tip')!.textContent).toContain('비밀번호가 없으면 한 번 더');
  }
});

it('예약에서 옮긴 말은 터미널이나 출구가 붙어 있어도, 이름만이어도, 다른 글자여도 그냥 넘어가지 않는다', async () => {
  const pickup = '한빛빌라 김영길 1357 터미널 맞은편 (王小明, 정 가 람, 7번 출구 옆 88)';
  await open({ ...ACCEPTED, known: true, details: { ...ACCEPTED.details, guest: '', pickup, dropoff: '2호선 가상역 9번 출구 이도령' }, day: { open: true, steps: {}, map: { pickup: '', dropoff: '' } } });
  const box = view().querySelector('.find') as HTMLInputElement;
  const link = view().querySelector('.map a') as HTMLAnchorElement;
  const opens = (text: string) => { box.value = text; box.dispatchEvent(new Event('input')); return link.hasAttribute('href'); };
  for (const text of ['김영길 1357', '김영길 1357 터미널', '1357 터미널', '김영길', '영길', '김.영.길', '王小明', '정가람', '가람', '이도령 9번 출구', '7번 출구', '88']) expect([text, opens(text)]).toEqual([text, false]);
  for (const text of ['서울 중구 퇴계로 22', '인천공항 제1여객터미널']) expect([text, opens(text)]).toEqual([text, text.includes('퇴계로')]);
});

it('숫자 없는 주소를 통째로 적으면 한 번 더 물은 뒤에 연다', async () => {
  await open({ ...ACCEPTED, known: true, details: { ...ACCEPTED.details, pickup: 'Pine Fake 게스트하우스' }, day: { open: true, steps: {}, map: { pickup: '', dropoff: '' } } });
  const box = view().querySelector('.find') as HTMLInputElement;
  const link = view().querySelector('.map a') as HTMLAnchorElement;
  const click = () => { const event = new MouseEvent('click', { bubbles: true, cancelable: true }); link.dispatchEvent(event); return event.defaultPrevented; };
  box.value = 'Pine Fake 게스트하우스'; box.dispatchEvent(new Event('input'));
  expect([link.hasAttribute('href'), click(), view().querySelector('.tip')!.textContent]).toEqual([false, true, expect.stringContaining('한 번 더 눌러')]);
  expect([decodeURIComponent(link.href), click()]).toEqual(['https://map.kakao.com/link/search/Pine Fake 게스트하우스', false]);
  box.value = 'Pine Fake 게스트하우스 '; box.dispatchEvent(new Event('input'));
  expect(link.hasAttribute('href')).toBe(false); // 글을 바꾸면 다시 묻는다
});

it('카카오톡 링크로 연 확정 화면에는 길찾기와 상황 단추가 없다', async () => {
  await open(ACCEPTED);
  expect(view().querySelector('.map, .steps')).toBeNull();
});
