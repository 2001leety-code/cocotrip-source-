/* eslint-disable @typescript-eslint/no-explicit-any -- 처리기·Firestore 모킹 스캐폴딩. */
/**
 * 자주 묻는 질문은 AI 를 부르지 않는다 (운영자 2026-12-29 "프로그래밍 > ai > 나", "채팅으로 물어봐도 나가는걸").
 * 잠그는 것: 뻔한 질문은 단추든 글이든 AI 를 0번 부른다 · 급한 말, 취소, 날짜, 이름, 다른 물음이 섞이면 하나도 바로 답하지 않는다 ·
 *   사람이 답하는 중이거나 급한 일이 열려 있으면 끼어들지 않고 알림도 지우지 않는다 · 답 글은 매뉴얼 그대로다.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../helpers/fake-firestore.js';

const s = vi.hoisted(() => ({ db: null as any, generate: vi.fn(), notify: vi.fn(), translate: vi.fn() }));
s.db = createFakeFirestore({}) as any;
vi.mock('firebase-admin/firestore', async () => ({ FieldValue: (await import('../helpers/fake-firestore.js')).FieldValue }));
vi.mock('../../api/_shared/firebase-admin.js', () => ({ initAdminDb: () => s.db }));
vi.mock('../../api/_shared/sentry.js', () => ({ wrapHandler: (h: unknown) => h, captureError: vi.fn(async () => undefined) }));
vi.mock('../../api/_shared/llm/index.js', () => ({ resolveLlmApiKey: () => 'k', createLlmModel: () => ({ modelId: 'm', generateContent: s.generate }) }));
vi.mock('../../api/_shared/apiUsageRecorder.js', () => ({ recordUsageFromResponse: vi.fn() }));
vi.mock('@/lib/firebase-auth', () => ({ auth: { currentUser: null } }));
vi.mock('../../api/_shared/notify.js', () => ({ notify: s.notify }));
vi.mock('../../api/_shared/translator.js', () => ({ detectAndTranslate: s.translate, translate: s.translate }));

const { answerTurn } = await import('../../api/chat.js');
const { FAQ, faqAnswer, faqQuestion } = await import('../../api/_shared/support-faq.js');
const { loadChatEntries } = await import('../../api/_shared/support-chat.js');
const { FAQ_QUICK_REPLIES } = await import('../../src/hooks/useChatSession');
const { BOOKING_CHAT_COPY } = await import('../../src/pages/bookingChatCopy');

const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
const QUICK = ['meet', 'pickup', 'bring'];
/** 단추의 말 전부: 첫 화면 채팅 열두 개와 메신저 세 개, 네 언어. */
const BUTTONS = LANGS.flatMap((lang) => [...FAQ_QUICK_REPLIES[lang].map(({ id, q }) => ({ id, q, lang })), ...BOOKING_CHAT_COPY[lang].quick.map((q, i) => ({ id: QUICK[i], q, lang }))]);
/** 손님이 직접 쓰는 말투. 매주 모은 질문에서 자주 나온 말을 여기에 더한다. */
const TYPED: Record<string, string[]> = {
  price: ['안녕하세요! 투어 가격이 얼마예요?', '투어는 얼마인가요', '투어 비용 좀 알려 주실 수 있나요?', 'Hi, how much is the tour?', 'Hello! What are your tour prices?', 'how much does a day tour cost?!', 'ツアー料金はいくらですか', '你好，请问行程多少钱？'],
  airport: ['공항픽업 되나요', '공항 픽업 서비스도 있나요?', 'Can you arrange an airport pick-up?', 'do you do airport transfers', '空港送迎はありますか', '你们有机场接送服务吗？'],
  kpop: ['콘서트 밴 얼마예요?', 'How do I book the concert van?', 'コンサートバンの料金を教えてください', '演唱会包车多少钱'],
  refund: ['환불 규정 알려주세요', "What's the refund policy?", '返金ポリシーを教えてください', '退款规定是什么'],
  planner: ['AI 플래너가 뭐예요?', 'What is the AI trip planner?', 'AIプランナーとは何ですか', 'AI规划师多少钱'],
  food: ['비건 식당도 있나요?', '할랄이나 채식 메뉴 가능한가요?', 'Do you have vegetarian options?', 'ビーガンに対応していますか', '有素食吗？'],
  tip: ['팁은 꼭 줘야 해요?', '기사님께 팁 드려야 하나요?', 'Is tipping expected in Korea?', 'Do we have to tip the driver?', 'チップはいりますか', '需要给司机小费吗'],
  visa: ['비자 필요해요?', 'Do we need a K-ETA for Korea?', 'Is a visa required to enter Korea?', 'ビザは必要ですか', '去韩国需要签证吗'],
  esim: ['이심 추천해 주실 수 있나요?', 'Which eSIM should I buy?', 'eSIMのおすすめはありますか', '有eSIM吗'],
  group: ['단체 견적 받고 싶어요', '15명 단체 투어 견적 부탁드립니다', 'Can I get a quote for a group of 20 people?', '20名の団体見積もりをお願いします', '请给20人团体报价'],
  book: ['예약은 어떻게 하나요?', '투어 예약 방법 알려주세요', 'How can we book?', 'Where do I book a tour?', '予約方法を教えてください', '怎么预订'],
  safe: ['여행자 보험과 안전 알려주세요', 'Can you tell me about travel insurance and safety?', '保険と安全について教えてください', '想了解保险和安全'],
  meet: ['기사님 어디서 만나요', 'Where will our driver meet us?', '運転手さんとはどこで会えますか', '司机在哪里见面'],
  pickup: ['픽업 장소 변경할 수 있나요?', 'Can we change our pickup location?', 'お迎え場所を変更できますか', '可以更改接送地点吗'],
  bring: ['투어 때 뭘 챙겨가야 하나요?', '준비물 있나요?', 'What should we wear for the tour?', '持ち物は何ですか', '我们应该带什么'],
};
/** 뻔한 질문의 앞이나 뒤에 붙으면 AI 로 가야 하는 말. */
const MORE = {
  ko: ['아이가 없어졌어요', '사고가 났어요', '친구가 숨을 못 쉬어요', '기사님이 안 와요', '30분째 기다리고 있어요', '취소하고 싶어요', '환불해 주세요', '두 번 결제됐어요', '1월 5일이에요', '내일이요', '저는 김민수예요', '아기랑 가요', '휠체어를 타요', '그리고 투어는 몇 시에 끝나요?', '땅콩 알레르기가 있어요'],
  en: ['My son is missing', 'We had an accident', 'My wife cannot breathe', 'The driver is not here', 'We have been waiting for 40 minutes', 'I want to cancel', 'Please refund me', 'I was charged twice', 'on January 5', 'for tomorrow', 'My name is Jane', 'We have a baby', 'I use a wheelchair', 'and when does it end?', 'I have a peanut allergy'],
  ja: ['子どもがいなくなりました', '事故に遭いました', '妻が息ができません', 'ドライバーが来ません', '40分待っています', 'キャンセルしたいです', '返金してください', '二重に請求されました', '1月5日です', '明日です', '田中です', '赤ちゃんがいます', '車椅子です', '何時に終わりますか？', 'ピーナッツアレルギーがあります'],
  zh: ['孩子不见了', '我们出车祸了', '我妻子不能呼吸', '司机没来', '我们等了40分钟', '我想取消', '请退款', '被扣了两次款', '1月5日', '明天', '我叫王芳', '我们带婴儿', '我坐轮椅', '几点结束？', '我对花生过敏'],
};
const chatOf = (id = 'sess_' + 'a'.repeat(32)) => ({ sessionId: id, uid: null, ownerFields: {} });
const turn = (message: string, over: any = {}) => answerTurn({ message, messages: [], language: 'en', apiKey: 'k', chatSession: chatOf(), beforeTrip: true, ...over });
const talk = () => s.db.__get(`chat_sessions/${chatOf().sessionId}`);

beforeEach(() => {
  for (const path of Object.keys(s.db.__dump())) s.db.__delete(path);
  for (const mock of [s.generate, s.notify, s.translate]) mock.mockReset();
  const text = 'CHECK | status=handoff | lang=en | money=no | entries=none';
  s.generate.mockResolvedValue({ response: { text: () => text, candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] } });
  s.translate.mockResolvedValue({ sourceLang: 'en', isOriginal: false, translation: '번역' });
  s.notify.mockResolvedValue({ ok: true, messageId: 1 });
});

describe('a plain question is answered without the AI', () => {
  it.each(BUTTONS)('button $lang $id: $q', async ({ id, q, lang }) => {
    expect(faqQuestion(q)).toMatchObject({ language: lang, faq: { id } });
    const { reply } = await turn(q);
    expect(reply.length).toBeGreaterThan(10);
    expect(s.generate).not.toHaveBeenCalled();
    // 담당자가 볼 문의만 손님 글을 번역한다.
    const forStaff = faqAnswer({ text: q, beforeTrip: true })!.escalate && lang !== 'ko';
    expect(s.translate).toHaveBeenCalledTimes(forStaff ? 1 : 0);
    const alert = s.notify.mock.lastCall![1];
    expect(alert.includes('🇰🇷 번역:</b> 번역')).toBe(forStaff);
    expect(alert.includes('<b>문의 종류:</b>')).toBe(lang !== 'ko');
  });
  it.each(Object.entries(TYPED).flatMap(([id, list]) => list.map((q) => [id, q])))('typed, %s: %s', (id, q) => {
    expect(faqQuestion(q)?.faq.id).toBe(id);
  });
  it('the words are the manual, in the language of the question, with nothing about cancelling', () => {
    const manual = loadChatEntries() as any[];
    for (const { id, q, lang } of BUTTONS) {
      const answer = faqAnswer({ text: q, beforeTrip: true })!;
      const [first] = FAQ.find((one) => one.id === id)!.ids;
      expect(answer.reply, `${lang} ${id}`).toContain(manual.find((entry) => entry.id === first)[lang]);
      expect(answer.korean).toContain(manual.find((entry) => entry.id === first).ko);
      if (id !== 'refund') expect(answer.reply, `${lang} ${id}`).not.toMatch(/cancel|취소|キャンセル|取消/i);
    }
  });
  it.each(LANGS)('safe sends only CAR-9 without staff (%s)', (lang) => {
    const { q } = BUTTONS.find((one) => one.lang === lang && one.id === 'safe')!;
    const insured = loadChatEntries().find((entry) => entry.id === 'CAR-9')!;
    expect(faqAnswer({ text: q })).toMatchObject({ reply: insured[lang], escalate: false });
  });
  it('a person is still told of what a person has to see', async () => {
    const staff = [...new Set(BUTTONS.filter(({ q }) => faqAnswer({ text: q, beforeTrip: true })!.escalate).map(({ id }) => id))];
    expect(staff).toEqual(expect.arrayContaining(['group', 'food', 'refund', 'pickup']));
    expect(staff).not.toEqual(expect.arrayContaining(['price']));
    await turn('10명 단체 견적 부탁드려요', { language: 'ko' });
    expect(talk().staffNeededAtMs).toBeGreaterThan(0);
    expect(s.notify.mock.lastCall![1]).toContain('담당자가 볼 문의');
    expect(s.notify.mock.lastCall![1]).toContain('10명 단체 견적');
  });
  it('what staff reads is what the guest wrote, not the usual question', async () => {
    s.translate.mockResolvedValue({ sourceLang: 'zh', isOriginal: false, translation: '20명 단체 견적 부탁드립니다' });
    await turn('20名の団体見積もりをお願いします', { language: 'ja' });
    const alert = s.notify.mock.lastCall![1];
    expect(alert).toContain('<b>🇰🇷 번역:</b> 20명 단체 견적 부탁드립니다');
    expect(alert).toContain('<b>문의 종류:</b> 단체 견적 부탁드려요');
    expect(alert).toContain('🌐 언어: ja');
    await turn('可以送机吗？', { language: 'zh' });
    expect(s.notify.mock.lastCall![1]).toContain('<b>문의 종류:</b> 공항 이동 문의');
    expect(s.notify.mock.lastCall![1]).not.toMatch(/번역:<\/b> 공항 픽업/);
  });
  it('the staff label says only what the different questions have in common', () => {
    for (const [q, kind] of [
      ['可以送机吗？', '공항 이동 문의'], ['可以接机吗？', '공항 이동 문의'],
      ['How do I book the concert van?', '공연 차량 문의'], ['What is the AI trip planner?', 'AI 플래너 문의'],
      ['Do you have vegetarian options?', '식사 조건 문의'], ['Do we have to tip the driver?', '팁 문의'],
      ['Do we need a K-ETA for Korea?', '입국 요건 문의'], ['有eSIM吗', 'eSIM 문의'],
      ['How can we book?', '예약 방법 문의'], ['保険と安全について教えてください', '보험·안전 문의'],
      ['Can we change our meeting point?', '만나는 장소 변경 문의'], ['What should we wear?', '준비 사항 문의'],
    ]) expect(faqQuestion(q)?.faq.asks, q).toBe(kind);
  });
  it('a failed staff translation keeps the question language for the reply', async () => {
    s.translate.mockRejectedValueOnce(new Error('down'));
    await turn('20名の団体見積もりをお願いします', { language: 'ko' });
    expect(s.notify.mock.lastCall![1]).toContain('번역 실패');
    expect(s.notify.mock.lastCall![1]).toContain('🌐 언어: ja');
    expect(s.db.__get('inquiry_messages/1').language).toBe('ja');
  });
  it('when the hand-over did not arrive, nothing is promised', async () => {
    s.notify.mockResolvedValue({ ok: false });
    const { reply, escalated } = await turn('Quote for a group of 10 please');
    expect(escalated).toBe(false);
    expect(reply).toContain('WhatsApp');
  });
});

describe('one word more and the AI looks at it', () => {
  it.each(LANGS)('trouble, cancelling, dates, names and other questions in %s', (lang) => {
    const plain = BUTTONS.filter((one) => one.lang === lang).map(({ q }) => q);
    const passed = plain.flatMap((q) => MORE[lang].flatMap((more) => [`${q} ${more}`, `${more}. ${q}`, `${q}\n${more}`, `${q}${more}`])).filter((text) => faqAnswer({ text, beforeTrip: true }));
    expect(passed).toEqual([]);
    expect(MORE[lang].filter((text) => faqQuestion(text))).toEqual([]);
  });
  it.each(['How much is the DMZ tour?', 'How much are your tours for 10 people?', 'Can I cancel my tour?', 'What is your cancellation policy?', 'refund', 'refund policy', 'airport transfer', 'tour prices', 'Is the van insured?', 'Where is my driver?', 'DMZ 투어 가격 알려주세요',
    '공항 픽업 해주세요', '투어 취소 어떻게 하나요?', '환불', '공항 픽업', '투어 가격', '空港送迎', '机场接送', '退款政策', 'AIプランナー', 'AI规划师', 'AI 플래너', 'AI planner', '团体报价', '20人团体报价', 'グループ見積り', '단체 견적', 'group quote', 'a quote for a group of 10', '有素食', '支持清真餐厅', 'ビーガン', 'eSIM', 'ツアー料金', '보험 되나요?', '기사님 어디 계세요?', 'ツアーをキャンセルしたいです', '司机在哪里？', '取消政策是什么？', '', '? ? ?', 'x'.repeat(5000)])('left to the AI: %s', (text) => {
    expect(faqQuestion(text)).toBeNull();
  });
  it('the AI is asked as before', async () => {
    await turn('How much are your tours? My son is missing');
    expect(s.generate).toHaveBeenCalledTimes(1);
  });
});

describe('it never covers something that is still going on', () => {
  it.each(LANGS)('after trouble in the same conversation the AI reads it (%s)', async (lang) => {
    const { q } = BUTTONS.find((one) => one.lang === lang && one.id === 'tip')!;
    for (const text of MORE[lang].slice(0, 4)) expect(faqAnswer({ text: q, earlier: [text], beforeTrip: true }), text).toBeNull();
    expect(faqAnswer({ text: q, earlier: [q], beforeTrip: true })).not.toBeNull();
  });
  it('an urgent message that nobody has answered keeps its alert, however long ago it was', async () => {
    s.db.__set(`chat_sessions/${chatOf().sessionId}`, { staffUrgentAtMs: 1000, staffNeededAtMs: 1000 });
    await turn('Should I tip in Korea?');
    expect(s.generate).toHaveBeenCalledTimes(1);
    expect(talk().staffUrgentAtMs).toBeGreaterThanOrEqual(1000);
    s.db.__patch(`chat_sessions/${chatOf().sessionId}`, { staffReplyAtMs: Date.now() + 1 });
    await turn('Should I tip in Korea?');
    expect(s.generate).toHaveBeenCalledTimes(1);
  });
  it('a fixed answer does not take away a question that waits for a person', async () => {
    s.db.__set(`chat_sessions/${chatOf().sessionId}`, { staffNeededAtMs: 1000 });
    await turn('Should I tip in Korea?');
    expect(s.generate).not.toHaveBeenCalled();
    expect(talk().staffNeededAtMs).toBe(1000);
  });
  it('while a person answers, a button is only passed on', async () => {
    expect(await turn('Should I tip in Korea?', { staffAnswering: true })).toMatchObject({ reply: '', staffAnswering: true });
    expect(s.generate).not.toHaveBeenCalled();
    expect(talk().staffNeededAtMs).toBeGreaterThan(0);
  });
  it('"Where do I meet my driver?" on the day of the trip, or without a known booking, can be a guest who waits', () => {
    for (const { q } of BUTTONS.filter(({ id }) => id === 'meet')) {
      expect(faqAnswer({ text: q, beforeTrip: true })).not.toBeNull();
      expect(faqAnswer({ text: q })).toBeNull();
    }
  });
});
