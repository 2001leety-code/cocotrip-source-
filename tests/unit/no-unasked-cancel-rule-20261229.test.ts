/**
 * 운영자 2026-12-29 15:59: "취소안내 왜 특별한 경우아닌이상 절대 나오면안돼".
 * 손님이 취소, 환불, 날짜 바꾸기를 묻거나 못 온다고 할 때만 취소 규칙이 나간다. AI 가 무엇을 골랐든 코드가 막는다. 글은 모두 지어낸 것이다.
 */
import { describe, expect, it } from 'vitest';
import { chatFailureReply, composeChatReply, loadChatEntries, mayReadCancelRule } from '../../api/_shared/support-chat.js';
import { mayWaitForTheDriver, waitsForTheDriver, inTrouble } from '../../api/_shared/auto-reply-center.js';

const entries = loadChatEntries() as Array<Record<string, string>>;
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
type Lang = typeof LANGS[number];
/** Any word of cancelling or a refund, in the language of the reply and in the Korean copy for the operator. */
const CANCEL = /취소|환불|cancel|refund|キャンセル|取り消|返金|取消|退款/i;

// [고를 만한 번호, 네 언어의 물음]
const UNASKED: Array<[string, Record<Lang, string>]> = [
  ['TOUR-47', { ko: '비가 와도 투어를 하나요?', en: 'Does the tour run in the rain?', ja: '雨でもツアーはありますか？', zh: '下雨也出发吗？' }],
  ['TOUR-47', { ko: '내일 비가 온다는데 우리 투어 괜찮을까요?', en: 'It may rain tomorrow. Is our tour still ok?', ja: '明日は雨の予報ですが、私たちのツアーは大丈夫ですか？', zh: '明天可能下雨，我们的行程没问题吗？' }],
  ['TOUR-2,FOOD-1', { ko: '투어에 점심이 포함되나요?', en: 'Is lunch included in the tour?', ja: 'ツアーに昼食は含まれますか？', zh: '行程包含午餐吗？' }],
  ['TOUR-62', { ko: '점심은 어디서 먹고 얼마쯤 해요?', en: 'Where do we have lunch and how much is it?', ja: 'お昼はどこで食べますか？いくらくらいですか？', zh: '午餐在哪里吃，大概多少钱？' }],
  ['PAY-8', { ko: '예약금만 먼저 내도 되나요?', en: 'Can I pay only a deposit first?', ja: '先に予約金だけ払えますか？', zh: '可以先只付定金吗？' }],
  ['CAR-14', { ko: '큰 가방을 하루 종일 차에 둬도 되나요?', en: 'Can I leave my big suitcase in the car all day?', ja: '大きなスーツケースを一日中車に置いておけますか？', zh: '大行李箱可以一整天放在车上吗？' }],
  ['AIR-3', { ko: '비행기가 늦으면 기사님이 기다리나요? 추가 요금이 있나요?', en: 'If my flight is late, does the driver wait? Is there an extra charge?', ja: '飛行機が遅れたらドライバーは待ってくれますか？追加料金はありますか？', zh: '飞机晚点司机会等吗？要加钱吗？' }],
  ['AIR-1', { ko: '새벽 2시에 인천공항에 도착해요. 마중 나오시나요?', en: 'I arrive at Incheon at 2 AM. Can you pick me up?', ja: '深夜2時に仁川空港に着きます。お迎えは可能ですか？', zh: '我凌晨2点到仁川机场，可以接机吗？' }],
  ['CAR-4,CAR-11', { ko: '두 살 아이 카시트가 있나요? 점심도 포함인가요?', en: 'Do you have a car seat for a 2 year old, and is lunch included?', ja: '2歳児用のチャイルドシートはありますか？昼食も付きますか？', zh: '有两岁孩子的安全座椅吗？含午餐吗？' }],
  ['CAR-9', { ko: '차 보험 되나요?', en: 'Are your vehicles insured?', ja: '車は保険に入っていますか？', zh: '你们的车有保险吗？' }],
  ['CAR-19', { ko: '보험은 얼마까지 보상되나요?', en: 'How much does the insurance cover?', ja: '保険はいくらまで補償されますか？', zh: '保险最多赔多少？' }],
  ['QUOTE-1', { ko: '부산에서 하루 차를 빌리면 얼마예요?', en: 'How much is a van for a day in Busan?', ja: '釜山で1日車を借りるといくらですか？', zh: '在釜山包车一天多少钱？' }],
  ['TOUR-60', { ko: '입장료는 얼마예요?', en: 'How much are the entrance fees?', ja: '入場料はいくらですか？', zh: '门票多少钱？' }],
  ['none', { ko: '태국어 하는 가이드가 있나요?', en: 'Is there a guide who speaks Thai?', ja: 'タイ語を話すガイドはいますか？', zh: '有会说泰语的导游吗？' }],
  ['none', { ko: '어디서 환전할 수 있나요?', en: 'Where can I change money?', ja: 'どこで両替できますか？', zh: '哪里可以换钱？' }],
  ['none', { ko: '픽업 장소를 바꿀 수 있나요?', en: 'Can we change the pickup place?', ja: 'お迎えの場所を変更できますか？', zh: '可以更改接车地点吗？' }],
  ['MEET-1', { ko: '호텔 로비에서 몇 시에 만나요?', en: 'What time do we meet in the hotel lobby?', ja: 'ホテルのロビーに何時集合ですか？', zh: '几点在酒店大堂见面？' }],
  ['MEET-5', { ko: '기사님이 아직 안 오셨어요', en: 'Our driver is not here yet', ja: 'ドライバーがまだ来ません', zh: '司机还没来' }],
  ['HELP-3', { ko: '눈 때문에 길이 막혀서 10분 늦을 것 같아요', en: 'We will be 10 minutes late because of the snow', ja: '雪で渋滞していて10分遅れそうです', zh: '下雪堵车，我们会晚到10分钟' }],
  ['CAR-12', { ko: '차에 가방을 두고 내렸어요. 돌려받을 수 있나요?', en: 'I left my bag in the van. Can I get my bag back?', ja: '車にカバンを忘れました。返してもらえますか？', zh: '我把包落在车上了，可以还给我吗？' }],
  ['HELP-7', { ko: '카드에서 두 번 결제됐어요', en: 'My card was charged twice', ja: '二重に決済されました', zh: '我的卡被扣了两次款' }],
  ['TOUR-8', { ko: '제3땅굴은 왜 못 가나요?', en: 'Why can we not go to the Third Tunnel?', ja: '第3トンネルはなぜ行けないのですか？', zh: '为什么不能去第三地道？' }],
  ['TOUR-19', { ko: '예약했어요. 몇 시에 출발해요?', en: 'I booked a tour. What time does it leave?', ja: '予約しました。何時に出発しますか？', zh: '我已经预订了，几点出发？' }],
  ['INFO-6', { ko: '투어 중에 사고가 나면 어떻게 되나요?', en: 'What happens if there is an accident during the tour?', ja: 'もしツアー中に事故があったらどうなりますか？', zh: '如果路上出了事故，你们怎么处理？' }],
  ['CAR-18', { ko: '멀미가 심한데 괜찮을까요?', en: 'I get car sick. Is that ok?', ja: '車酔いしやすいのですが大丈夫ですか？', zh: '我容易晕车，没关系吗？' }],
];
/** Right, half right, handed over, and wrong picks of our own rule: what a real AI has written, and an answer that cannot be read. */
const lines = (lang: string, ids: string) => [
  ...['answer', 'partial'].flatMap(status => ['yes', 'no'].map(money => `CHECK | status=${status} | lang=${lang} | money=${money} | urgent=no | entries=${ids}`)),
  ...['yes', 'no'].map(money => `CHECK | status=handoff | lang=${lang} | money=${money} | urgent=no | entries=none`),
  ...['CXL-1', 'CHG-1,CXL-2', `${ids === 'none' ? 'TOUR-2' : ids},CXL-1`].map(wrong => `CHECK | status=answer | lang=${lang} | money=yes | urgent=no | entries=${wrong}`), ''];

describe('묻지 않은 취소 안내는 0번', () => {
  it.each(LANGS)('%s: 묻지 않은 물음에는 AI 가 무엇을 골라도 취소, 환불이라는 말이 나가지 않는다', lang => {
    const bad: string[] = [];
    let count = 0;
    for (const [ids, questions] of UNASKED) for (const raw of lines(lang, ids)) for (const brief of [true, false]) for (const earlier of [[], [questions[lang]]]) {
      const text = questions[lang];
      const answer = composeChatReply({ raw, entries, customerText: text, earlier, brief, onTheSpot: waitsForTheDriver(text), maybeWaiting: mayWaitForTheDriver(text), maybeUrgent: inTrouble(text) });
      count += 1;
      for (const part of ['reply', 'korean', 'undelivered', 'undeliveredKorean'] as const) if (CANCEL.test(answer[part])) bad.push(`${text} | ${raw} | brief=${brief} | ${part}: ${answer[part].split('\n').filter(line => CANCEL.test(line)).join(' ').slice(0, 120)}`);
      const failed = chatFailureReply(lang, text, earlier, brief);
      if (CANCEL.test(failed.reply) || CANCEL.test(failed.undelivered)) bad.push(`${text} | AI 오류`);
    }
    expect(bad).toEqual([]);
    expect(count).toBe(UNASKED.length * 10 * 4);
  });

  it.each([['취소하고 싶어요', 'ko'], ['내일 투어에 못 갑니다', 'ko'], ['환불되나요?', 'ko'], ['예약 없던 걸로 해 주세요', 'ko'], ["I can't attend tomorrow's tour.", 'en'], ['We want to call off the tour', 'en'], ['Can I get my money back?', 'en'], ['We are not able to come tomorrow', 'en'],
    ['明日のツアーに参加できません', 'ja'], ['キャンセルしたいです', 'ja'], ['お金を返してください', 'ja'], ['明天去不了了', 'zh'], ['我想退款', 'zh'], ['我们不去了', 'zh'], ['비행기가 결항됐어요', 'ko'], ['Our flight was cancelled', 'en']])('물었거나 못 온다는 "%s"에는 전액 환불되는 때를 알린다', (text, lang) => {
    expect(mayReadCancelRule(text)).toBe(true);
    for (const raw of lines(lang, 'none').slice(4)) expect(composeChatReply({ raw, entries, customerText: text, brief: true }).korean, raw).toMatch(/24시간|취소하거나 바꾸는 일은 담당자/);
  });
  it('날짜를 바꾸겠다는 글은 바꾸는 규칙과 수수료부터 읽고, 돈과 세금 이야기는 읽지 않는다', () => {
    for (const [text, lang] of [['예약 날짜를 바꿀 수 있나요? 수수료가 있나요?', 'ko'], ['Can I change my date?', 'en'], ['Can we move our tour from May 3 to May 5?', 'en'], ['予約の日付を変更できますか？', 'ja'], ['可以改日期吗？', 'zh']] as const) {
      for (const status of ['answer', 'partial', 'handoff']) for (const ids of ['CHG-1', 'CHG-1,CXL-2']) {
        const answer = composeChatReply({ raw: `CHECK | status=${status} | lang=${lang} | money=yes | urgent=no | entries=${ids}`, entries, customerText: text, brief: true });
        expect(answer.reply.startsWith(entries.find(item => item.id === 'CHG-1')![lang]), `${text} ${status} ${ids}`).toBe(true);
        expect(answer.korean).not.toMatch(/세금|두 번 결제/);
      }
    }
  });
  it('네 언어가 아닌 글은 AI 가 고른 것을 믿는다', () => {
    expect(composeChatReply({ raw: 'CHECK | status=answer | lang=de | money=yes | urgent=no | entries=CXL-1', entries, customerText: 'Ich möchte stornieren', brief: true }).korean).toContain('24시간');
  });
});
