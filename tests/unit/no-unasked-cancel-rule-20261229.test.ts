/**
 * 운영자 2026-12-29 15:59: "취소안내 왜 특별한 경우아닌이상 절대 나오면안돼".
 * 손님이 취소, 환불, 날짜 바꾸기를 묻거나 못 온다고 할 때만 취소 규칙이 나간다. AI 가 무엇을 골랐든 코드가 막는다. 글은 모두 지어낸 것이다.
 */
import { describe, expect, it } from 'vitest';
import { chatFailureReply, composeChatReply, loadChatEntries, mayReadCancelRule, personalMatterReply } from '../../api/_shared/support-chat.js';
import { onlyThanks } from '../../api/_shared/support-thanks.js';
import { decideAnswer, mayWaitForTheDriver, waitsForTheDriver, inTrouble } from '../../api/_shared/auto-reply-center.js';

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
  ...['answer', 'partial'].flatMap(status => ['yes', 'no'].map(money => `CHECK | status=${status} | lang=${lang} | money=${money} | urgent=no | cancel=no | entries=${ids}`)),
  ...['yes', 'no'].map(money => `CHECK | status=handoff | lang=${lang} | money=${money} | urgent=no | cancel=no | entries=none`),
  ...['CXL-1', 'CHG-1,CXL-2', `${ids === 'none' ? 'TOUR-2' : ids},CXL-1`].map(wrong => `CHECK | status=answer | lang=${lang} | money=yes | urgent=no | cancel=no | entries=${wrong}`), ''];

/**
 * "비가 많이 온다니 그냥 쉬려고요": 손님이 무언가를 알렸고 AI 가 취소로 들었으면 AI 를 믿는다 (PC 의 여섯 번째 검사). 진짜 AI 답 131개에서 취소나 날짜 번호를 잘못 고른 것은 0번이다.
 * 그래서 AI 가 잘못 골랐을 때도 0번인지는 물음만 있는 글과, 글만으로 분명한 세 가지(기사가 안 옴, 두고 내린 물건, 두 번 결제)에서 잰다.
 */
const tellsSomething = (ids: string, { en }: Record<Lang, string>) => !['MEET-5', 'CAR-12', 'HELP-7'].includes(ids) && (en.includes('. ') || !en.endsWith('?'));

describe('묻지 않은 취소 안내는 0번', () => {
  it.each(LANGS)('%s: 묻지 않은 물음에는 AI 가 무엇을 골라도 취소, 환불이라는 말이 나가지 않는다', lang => {
    const bad: string[] = [];
    let count = 0;
    for (const [ids, questions] of UNASKED) for (const raw of lines(lang, ids).filter(raw => !/CXL/.test(raw) || !tellsSomething(ids, questions))) for (const brief of [true, false]) for (const earlier of [[], [questions[lang]]]) {
      const text = questions[lang];
      const answer = composeChatReply({ raw, entries, customerText: text, earlier, brief, onTheSpot: waitsForTheDriver(text), maybeWaiting: mayWaitForTheDriver(text), maybeUrgent: inTrouble(text) });
      count += 1;
      for (const part of ['reply', 'korean', 'undelivered', 'undeliveredKorean'] as const) if (CANCEL.test(answer[part])) bad.push(`${text} | ${raw} | brief=${brief} | ${part}: ${answer[part].split('\n').filter(line => CANCEL.test(line)).join(' ').slice(0, 120)}`);
      const failed = chatFailureReply(lang, text, earlier, brief);
      if (CANCEL.test(failed.reply) || CANCEL.test(failed.undelivered)) bad.push(`${text} | AI 오류`);
    }
    expect(bad).toEqual([]);
    expect(count).toBeGreaterThan(UNASKED.length * 7 * 4);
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
  // 말투가 달라도: 취소나 날짜 바꾸기를 말한 글과, 비슷한 낱말이 있어도 묻지 않은 글.
  it('취소, 날짜 바꾸기, 못 온다는 말을 여러 말투로 알아듣는다', () => {
    const texts = ['못 갈 것 같습니다','내일 참여 못하게 됐어요','참가 못 할 것 같아요','못 가게 되었어요','안 가고 싶어요','예약 철회하고 싶어요','예약 파기할게요','투어 안 할래요','투어 안 하기로 했어요','여행을 접게 됐어요','한국에 못 들어가게 됐어요','비자가 안 나와서 못 가요','늦어서 못 탈 것 같아요','환급 받고 싶어요 투어비','돈 돌려받을 수 있나요','하루 미뤄도 되나요?','다음 주로 바꿀 수 있나요?','예약을 토요일로 옮겨 주세요','날짜 변경',
"We won't be joining tomorrow",'We have to call off tomorrow','Please drop my booking','I need to back out','My wife is ill and we will not be able to join','We decided not to go','We are not coming','I will not be there tomorrow','Can we skip the tour and get the money returned?','Could we do it next week instead?','Can I push the tour back one day?','Can we do Friday instead of Thursday?','Our flight got canceled','My visa was refused, we can\'t come','I dont want the tour anymore','I want to withdraw my reservation','reimbursement please',
'明日行けなくなりました','ツアーに行けません','予約をなしにしたい','参加を見送ります','明日のツアーは辞退します','別の日にできますか','来週に変更できますか','土曜日に変えられますか',
'明天来不了','我们去不成了','不想参加了','能不能改到周五','可以延期吗','想换一天','不去可以退吗','我不要这个订单了','行程作废吧','來不了了'];
    texts.push('취소할게요','취소하려는데요','캔슬 되나요?','켄슬할게요','내일 투어 못 갈 것 같아요','저희 못 가요','못갈거같아요 어떡하죠','아이가 아파서 내일 못 가겠어요','비행기가 결항됐어요','일정이 바뀌어서 안 갈래요','한국에 못 들어가게 됐어요','예약 없던 걸로 해 주세요','투어 안 할래요','돈 돌려받을 수 있나요?','다음 주로 옮길 수 있어요?','노쇼하면 어떻게 돼요?','예약 철회하고 싶어요','예약 물러 주세요','환뷸 가능한가요','I want to cancel','cancle my booking pls',"we can't make it tomorrow","We won't be able to join the tour","My wife is ill, we can't go tomorrow",'Our flight got cancelled','can i get my money back','We need to call off the tour','Can we do it another day instead?','Can we move it to Sunday?',"we're not coming",'We decided not to go','Please remove my booking','I booked the wrong date','What if I no show?',"we don't want the tour anymore",'Is the booking refundable?','If my plans change, do I lose my money?','I have covid, cannot come','キャンセルしたいです','明日行けなくなりました','参加できません','飛行機が欠航になりました','子供が熱を出して行けません','別の日にできますか','予約を取り消したい','返金できますか','予約をなしにしてください','我想取消','明天去不了了','我们不去了','航班取消了','孩子生病了,明天不能去','可以改到下周吗','可以退吗','能退钱吗','预订不要了','我想退订','도저히 갈 수가 없게 됐어요','갈 수 없을 것 같아요','투어 빼 주세요','예약 지워 주세요','날짜를 잘못 예약했어요','안 오면 돈 못 받나요','I need to cancle','cancelation fee?','We missed the tour, what now?','can not attend','予定が入ってしまいました','日にちを間違えて予約しました','行くのをやめます','订错日期了','不能来了','来不及了，去不了','想退掉'); // PC 검사 (2026-12-29)
    expect(texts.filter(text => !mayReadCancelRule(text))).toEqual([]);
  });
  it('비슷한 낱말만 있는 글은 취소 이야기로 듣지 않는다', () => {
    const texts = ['이 코스에서 못 가는 데가 있나요?','휠체어로 못 가나요?','기사님이 못 오시면 어떻게 하나요?','택시 기사님이 못 와요?','비 오면 케이블카 못 타나요?','늦게까지 놀아도 되나요?','환승 시간이 짧은데 괜찮나요?','일찍 끝낼 수 있나요?','좌석을 바꿀 수 있나요?','점심 메뉴를 바꿀 수 있나요?','다른 날도 출발하나요?','금요일에도 투어가 있나요?',
"My grandmother can't walk well","We can't come to the lobby, can the driver come up?","Kids can't go on the zipline?",'Can we go back to the hotel at 5?','When will we get back to Seoul?','Can you change the order of the stops on Friday?','Can we move to another seat?','Is the cable car running in May?','Do you run tours on Monday?','We may not eat lunch there, is that ok?','I cannot go up stairs. Is there an elevator?','We could not find the lobby',"I can't make a payment with my card",'Can we return to the airport after the tour?','What time do we come back?',
'車いすでも行けない場所はありますか','英語が話せないのですが参加できますか','何時に戻りますか','座席を変えられますか','月曜日もやっていますか','一人でも参加できますか','ホテルに戻れますか',
'哪些地方去不了？','几点回来？','可以换座位吗','周一有团吗','不能吃辣可以吗','老人走不了太远可以参加吗','可以改变路线吗','几点能回到酒店'];
    texts.push('사진 찍으면 안 되나요','No rain tomorrow?','I do not eat pork','不吃辣','可以退税吗','退房后可以存行李吗','退税在哪里','짐 빼 주세요','고수 빼 주세요','비가 와서 정상에 갈 수 없나요?','갈 수 있는 곳이 어디예요?','Can we remove a stop from the tour?','the wrong hotel is on my booking','退烧药哪里买','来不及吃早饭怎么办','차를 놓치면 어떻게 하나요?','We missed breakfast');
    expect(texts.filter(text => mayReadCancelRule(text, { ids: [], money: 'no', cancel: 'no' }))).toEqual([]);
  });
  it('목록이 모르는 말투는, 다른 물음이 보이지 않고 AI 가 취소로만 들었으면 AI 를 믿는다', () => {
    const heard = (customerText: string, ids: string, mark = '') => composeChatReply({ raw: `CHECK | status=answer | lang=en | money=yes | urgent=no | ${mark}entries=${ids}`, entries, customerText, brief: true }).korean;
    expect(heard('The tour will not work for us after all.', 'CXL-1')).toContain('24시간');
    expect(heard('The tour is nothing for us after all.', 'CXL-1,CAR-1')).toContain('24시간'); // 다른 번호를 함께 골라도 AI 를 믿는다 (PC 의 다섯 번째 검사)
    for (const [text, ids] of [['Why is the tunnel not open?', 'CXL-1'], ['Our driver is not here yet', 'CXL-1']]) expect(heard(text, ids, 'cancel=no | '), text).not.toMatch(CANCEL);
  });
  it('굽은 따옴표와 다른 나라 말도 알아듣는다', () => {
    const texts = ['We can’t make it tomorrow', 'I don’t want the tour anymore', 'Ich möchte meine Buchung stornieren', 'Quiero cancelar mi reserva', 'Je voudrais annuler', '내일 투어 못 가는데 어떡하죠?', '여권이 만료돼서 투어비 돌려받을 수 있나요?', 'May 13에서 15로 옮길 수 있나요?', '투어비를 쿠폰으로 돌려받을 수 있나요?', '예약 날짜를 내일로 옮겨 주세요.', "We can't travel with you tomorrow.", 'Can we do Friday instead? If not, please call it off.', '明日のツアーに行けないのですが、どうすればいいですか？', '明天不能参加怎么办？'];
    expect(texts.filter(text => !mayReadCancelRule(text))).toEqual([]);
  });
  it('픽업 장소와 시각, 좌석, 세금, 배웅, 카드 이야기에는 취소 규칙도 날짜 바꾸는 법도 나가지 않는다', () => {
    for (const [text, lang] of [['Can we change the pickup location for Friday to our hotel instead?', 'en'], ['可以把上车时间改到10点吗？', 'zh'], ['可以把车换成7座吗？', 'zh'], ['How do I get my tax money back at the airport?', 'en'], ['空港までの見送りはいくらですか？', 'ja'], ['我们不想去购物店，可以换个景点吗？', 'zh'], ['카드 결제를 못 할 것 같아요. 계좌이체 되나요?', 'ko']]) {
      const { korean } = composeChatReply({ raw: `CHECK | status=handoff | lang=${lang} | money=no | urgent=no | cancel=no | entries=none`, entries, customerText: text, brief: true });
      expect(korean, text).not.toMatch(/24시간|취소/);
    }
  });
  // 취소 안내를 막는 일은 급한 글과 담당자 알림을 바꾸지 않는다 (PC 검사, 2026-12-29).
  const answer = (customerText: string, lang: string, picked: string, earlier: string[] = []) => composeChatReply({ raw: `CHECK | status=answer | lang=${lang} | money=no | urgent=no | entries=${picked}`, entries, customerText, earlier, brief: true, onTheSpot: waitsForTheDriver(customerText), maybeWaiting: mayWaitForTheDriver(customerText), maybeUrgent: inTrouble(customerText) });
  it('급한 일 옆의 물음, 급한 일 뒤의 물음에도 담당자에게 알리고 119 나 112 를 알려 준다', () => {
    const TROUBLE = { ko: ['아이가 없어졌어요', '남편이 쓰러졌어요', '차 사고가 났어요', '누가 따라와요'], en: ['My son is missing', 'My wife fainted', 'We had an accident'], ja: ['子供がいなくなりました', '妻が倒れました'], zh: ['孩子不见了', '我妈妈晕倒了'] };
    const PLAIN = { ko: ['날짜를 바꿀 수 있나요?', '투어에 점심이 포함되나요?', '차 보험 되나요?', '비가 와도 투어를 하나요?'], en: ['Can I change the date?', 'Is lunch included?', 'Are your vehicles insured?'], ja: ['日付を変更できますか', '車は保険に入っていますか？'], zh: ['可以改日期吗', '你们的车有保险吗？'] };
    for (const lang of LANGS) for (const trouble of TROUBLE[lang]) for (const plain of PLAIN[lang]) for (const picked of ['none', 'CHG-1', 'CAR-9', 'TOUR-2']) {
      for (const text of [`${trouble}. ${plain}`, `${plain} ${trouble}`]) {
        const both = answer(text, lang, picked);
        expect([both.escalate, both.urgent], `${text} ${picked}`).toEqual([true, true]);
        if (['none', 'CHG-1'].includes(picked)) expect(both.reply, `${text} ${picked}`).toMatch(/119|112/);
      }
      expect(answer(plain, lang, picked, [trouble]).escalate, `${trouble} > ${plain} ${picked}`).toBe(true);
    }
  });
  it('땅콩 알레르기와 먹었다는 말 뒤에 보험을 물으면 119 를 먼저 알린다', () => {
    const { reply, escalate } = answer('차 보험 되나요?', 'ko', 'CAR-9', ['땅콩 알레르기가 있어요', '방금 땅콩을 먹었어요']);
    expect(reply).toMatch(/^[^\n]*119/);
    expect(escalate).toBe(true);
  });
  it('어제 택시를 탔고 오늘도 기사를 기다리는 손님은 기사 안내를 읽고, 태풍으로 못 오는 손님은 담당자에게 간다', () => {
    const waiting = answer('어제는 택시를 탔어요. 기사님이 또 안 와요. 아직 답장이 없어요.', 'ko', 'MEET-5');
    expect(waiting.urgent).toBe(true);
    expect(waiting.reply).toMatch(/^기다리고 계신데 죄송합니다/);
    const typhoon = answer('태풍 때문에 못 갑니다', 'ko', 'TOUR-47');
    expect(typhoon.escalate).toBe(true);
    expect(typhoon.reply).toContain('24시간');
  });
  // PC 의 세 번째 검사 (2026-12-29). [글, 언어, AI 가 고른 번호, 앞 글]
  const picked = (customerText: string, lang: string, ids: string, earlier: string[] = [], status = 'answer', money = 'yes', cancel = '') => composeChatReply({ raw: `CHECK | status=${status} | lang=${lang} | money=${money} | urgent=no | ${cancel && `cancel=${cancel} | `}entries=${ids}`, entries, customerText, earlier, brief: true });
  it('공항, 픽업, 기사, 비용이라는 낱말이 있어도 못 온다, 돌려 달라, 날짜를 옮긴다는 글에는 기한이 나가고 담당자에게 간다', () => {
    for (const [text, lang, ids] of [['내일 공항 픽업 예약했는데 이용 못 할 것 같아요.', 'ko', 'CXL-1'], ["We can't make the airport pickup tomorrow.", 'en', 'CXL-1'], ['My passport expired. Can I get my tour fee back?', 'en', 'CXL-1'], ['공항 픽업비를 쿠폰으로 돌려받을 수 있나요?', 'ko', 'CXL-1'],
      ['Can we move our tour to Friday instead? Same driver please.', 'en', 'CHG-1'], ['Can we move our tour to May 15?', 'en', 'CHG-1'], ['날짜를 바꿔 주세요. 안 되면 예약 없던 걸로 해 주세요.', 'ko', 'CHG-1,CXL-1']]) {
      const { korean, escalate } = picked(text, lang, ids);
      expect(korean, text).toMatch(/24시간/);
      expect(escalate, text).toBe(true);
    }
    expect(picked('My passport expired. Can I get my tour fee back?', 'en', 'CXL-1').reply).not.toMatch(/^Something you left/m);
    expect(picked('내일 투어 못 갑니다. 감사합니다.', 'ko', 'none', [], 'thanks', 'no')).toMatchObject({ escalate: true, korean: expect.stringContaining('24시간') });
  });
  it('나중에 내기, 로그인, 가방, 배웅, 방문지, 시각, 차량, 인원, 세금 물음에는 취소도 날짜 변경도 나가지 않는다', () => {
    for (const [text, lang, ids] of [['Can I pay later?', 'en', 'none'], ["I can't log in.", 'en', 'none'], ['明日釜山に行けますか？', 'ja', 'none'], ['큰 가방은 못 가져가나요?', 'ko', 'none'], ['ツアー後の見送りは空港までお願いできますか？', 'ja', 'none'], ['我们不想去景福宫，可以换成北村吗？', 'zh', 'none'],
      ['픽업 시간을 9시에서 10시로 바꿀 수 있나요?', 'ko', 'none'], ['차량을 9인승으로 변경해 주세요', 'ko', 'none'], ['픽업 장소를 바꿀 수 있나요?', 'ko', 'CHG-1'], ['Can I add two people to my booking?', 'en', 'CHG-3'], ['I want to book a tour.', 'en', 'none'], ['How do I get my VAT money back at the airport?', 'en', 'INFO-12']]) {
      for (const money of ['yes', 'no']) expect(picked(text, lang, ids, [], ids === 'none' ? 'handoff' : 'answer', money, 'no').korean, text).not.toMatch(/24시간 ?(?:이상|전)|취소|환불되/);
    }
    expect(picked('Can I add two people to my booking?', 'en', 'CHG-3', [], 'answer', 'yes', 'no').korean).toContain('인원과 타시는 곳');
  });
  it('보장 범위와 따로 받은 견적의 예약금은 담당자에게 가고, 차 보험이 있는지는 바로 답한다', () => {
    for (const [text, lang] of [['차 보험으로 다 보장되나요?', 'ko'], ['Do you have full insurance?', 'en'], ['你们的车有全险吗？', 'zh']]) expect(picked(text, lang, 'CAR-9', [], 'answer', 'no').escalate, text).toBe(true);
    expect(picked('차 보험 되나요?', 'ko', 'CAR-9', [], 'answer', 'no').escalate).toBe(false);
    expect(picked('예약금만 먼저 내도 되나요?', 'ko', 'none', ['어제 보내 주신 12인승 차량 견적 받았어요.'], 'handoff').escalate).toBe(true);
    expect(picked('예약금만 먼저 내도 되나요?', 'ko', 'PAY-8', [], 'answer', 'no').escalate).toBe(false);
  });
  it('아이가 없어졌다는 글에는 어떤 물음이 붙어도 112 가, 알레르기 뒤에는 119 가 답에 있다', () => {
    for (const [plain, ids] of [['투어에 점심이 포함되나요?', 'TOUR-2'], ['투어에 점심이 포함되나요?', 'FOOD-1'], ['비가 와도 투어를 하나요?', 'TOUR-47'], ['차 보험 되나요?', 'CAR-9'], ['날짜 변경 규정은 어떻게 되나요?', 'CXL-1'], ['날짜를 바꿀 수 있나요?', 'CHG-1'], ['현금으로 내도 되나요?', 'PAY-11']]) {
      expect(picked(`아이가 없어졌어요. ${plain}`, 'ko', ids, [], 'answer', 'no'), plain).toMatchObject({ urgent: true, escalate: true, reply: expect.stringMatching(/112/) });
      expect(picked(plain, 'ko', ids, ['땅콩 알레르기가 있어요.', '방금 땅콩을 먹었어요.'], 'answer', 'no'), plain).toMatchObject({ urgent: true, escalate: true, reply: expect.stringMatching(/119/) });
    }
  });
  it('네 언어에서, 급한 글에 어떤 물음이 붙고 AI 가 무엇을 골라도 담당자에게 급하게 가고 119 나 112 가 답에 있다', () => {
    const TROUBLE: Record<Lang, string[]> = {ko:['아이가 없어졌어요','남편이 쓰러졌어요','차 사고가 났어요','누가 따라와요','아내가 숨을 못 쉬어요'],en:['My son is missing','My wife fainted','We had an accident','Someone is following us','I cannot breathe'],ja:['子供がいなくなりました','妻が倒れました','事故に遭いました','息ができません'],zh:['孩子不见了','我妈妈晕倒了','我们出车祸了','我喘不过气']};
    const PLAIN: Record<Lang, string[]> = {ko:['투어에 점심이 포함되나요?','비가 와도 투어를 하나요?','날짜 변경 규정은 어떻게 되나요?','현금으로 내도 되나요?','날짜를 바꿀 수 있나요?','환불 규정이 뭐예요?','한 명 더 가도 되나요?'],en:['Is lunch included?','Does the tour run in the rain?','What is your refund policy?','Can I pay cash?','Can I change the date?','Can I add one more person?'],ja:['昼食は含まれますか？','雨でもツアーはありますか？','現金で払えますか？','日付を変更できますか？','キャンセル規定は？'],zh:['行程包含午餐吗？','下雨也出发吗？','可以付现金吗？','可以改日期吗？','退款政策是什么？']};
    const ALLERGY: Record<Lang, string[]> = {ko:['땅콩 알레르기가 있어요.','방금 땅콩을 먹었어요.'],en:['I have a peanut allergy.','I just ate peanuts.'],ja:['ピーナッツアレルギーがあります。','さっきピーナッツを食べました。'],zh:['我对花生过敏。','我刚刚吃了花生。']};
    const PICKS = [['answer', 'TOUR-2'], ['answer', 'FOOD-1'], ['answer', 'TOUR-47'], ['answer', 'CAR-9'], ['answer', 'CXL-1'], ['answer', 'CHG-1'], ['answer', 'CHG-3'], ['answer', 'PAY-11'], ['handoff', 'none']];
    const bad: string[] = [];
    for (const lang of LANGS) for (const plain of PLAIN[lang]) for (const [status, ids] of PICKS) for (const brief of [true, false]) {
      const see = (customerText: string, earlier: string[]) => {
        const one = composeChatReply({ raw: `CHECK | status=${status} | lang=${lang} | money=no | urgent=no | entries=${ids}`, entries, customerText, earlier, brief, onTheSpot: waitsForTheDriver(customerText), maybeWaiting: mayWaitForTheDriver(customerText), maybeUrgent: inTrouble(customerText) });
        if (!one.urgent || !one.escalate || !/119|112/.test(one.reply)) bad.push(`${earlier.join(' ')} ${customerText} | ${ids} | ${brief}`);
      };
      for (const trouble of TROUBLE[lang]) { see(`${trouble}. ${plain}`, []); see(`${plain} ${trouble}`, []); }
      see(plain, ALLERGY[lang]);
    }
    expect(bad).toEqual([]);
  }, 60_000);
  // PC 의 네 번째 검사 (2026-12-29)
  it('낱말이 섞여도 취소는 취소 기한을, 날짜 변경은 바꾸는 법을 읽고, 나머지는 둘 다 읽지 않는다', () => {
    const RULE = /24시간[^.]*(?:취소|환불)|취소[^.]*24시간/, DATE = /날짜를 무료로/;
    for (const [want, text, lang, ids, status = 'answer'] of [
      ['rule', 'We can’t make the airport pickup tomorrow. Thanks.', 'en', 'none', 'thanks'], ['rule', '내일 공항 픽업을 이용할 수 없어요.', 'ko', 'CXL-1'], ['rule', 'My passport expired. Can I get the cost of my tour back?', 'en', 'CXL-1'], ['rule', '날짜 변경이 안 되면 예약은 없던 것으로 해 주세요.', 'ko', 'CHG-1,CXL-1'],
      ['rule', "I can't make it to tomorrow's tour. What happens to my payment?", 'en', 'CXL-1'], ['rule', '我已经付了定金，但不想参加后天的行程了。', 'zh', 'CXL-1'],
      ['date', '공항 픽업 차량을 15일에서 16일로 변경해 주세요.', 'ko', 'CHG-1'], ['date', '같은 기사님으로 공항 픽업을 15일에서 16일로 변경해 주세요.', 'ko', 'CHG-1'], ['date', 'Can we move our booking to tomorrow and add one guest?', 'en', 'CHG-1,CHG-3'], ['date', '날짜를 바꾸고 한 명 더 추가해 주세요.', 'ko', 'CHG-3'],
      ['none', '공항 픽업을 10:30으로 바꿔 주세요.', 'ko', 'none', 'handoff'], ['none', '차량을 9인승으로 바꿔 주세요.', 'ko', 'CHG-1'], ['none', '예약 인원을 2명에서 3명으로 바꿔 주세요.', 'ko', 'CHG-3'], ['none', 'Can I settle the balance later?', 'en', 'none', 'handoff'], ['none', 'Can we visit the palace later in the day?', 'en', 'none', 'handoff'],
      ['none', 'I paid VAT at the shop, can I get it back?', 'en', 'INFO-12'], ['none', 'ツアー終了後の見送りは空港までお願いできますか？', 'ja', 'none', 'handoff'], ['none', '我们不想去这个景点，可以换一个吗？', 'zh', 'none', 'handoff'], ['none', 'Can I get my bag back? Is there a fee?', 'en', 'CAR-12'], ['none', '카드를 이용 못 할 것 같아요. 현금으로 내도 되나요?', 'ko', 'PAY-11']]) {
      const { korean, reply, escalate } = picked(text, lang, ids, [], status, 'yes', want === 'none' ? 'no' : 'yes');
      // 취소와 날짜를 함께 물으면 두 답이 모두 나간다 (여덟 번째 검사).
      expect([RULE.test(korean), DATE.test(korean)], text).toEqual([want === 'rule', want === 'date' || (want === 'rule' && ids.startsWith('CHG-1'))]);
      if (want === 'none' && ids !== 'INFO-12') expect(reply, text).not.toMatch(CANCEL);
      expect(escalate, text).toBe(true);
    }
  });
  it('보장 범위와 앞에서 값을 들은 예약금은 담당자에게 가고, 두 번 결제된 글에 아이가 없어졌으면 112 가 먼저 나온다', () => {
    for (const [text, lang] of [['차 보험으로 100% 보장되나요?', 'ko'], ['차 보험으로 전액 보상되나요?', 'ko'], ['車の保険は全額補償ですか？', 'ja'], ['Are all passengers insured?', 'en']]) expect(picked(text, lang, 'CAR-9', [], 'answer', 'no').escalate, text).toBe(true);
    expect(picked('예약금만 먼저 내도 되나요?', 'ko', 'none', ['어제 12인승 차량 하루 80만 원이라고 안내받았어요.'], 'handoff').escalate).toBe(true);
    expect(picked('아이가 없어졌어요. 카드에서 두 번 결제됐어요.', 'ko', 'HELP-7')).toMatchObject({ urgent: true, reply: expect.stringMatching(/^[^\n]*112/) });
    expect(picked('만약 사고가 나면 어떻게 되나요?', 'ko', 'INFO-6', ['땅콩 알레르기가 있어요.', '방금 땅콩을 먹었어요.'], 'answer', 'no')).toMatchObject({ urgent: true, reply: expect.stringMatching(/119/) });
  });
  // PC 의 다섯 번째 검사 (2026-12-29): 취소로 들은 AI 를 낱말로 막지 않는다. 손님 글에 비용, 기사, 결제가 섞여도 기한은 나간다.
  it('AI 가 취소나 날짜 변경을 들었으면 낯선 말투에서도 기한이 나가고, 아무것도 못 들었어도 여행이 흔들리는 말이면 나간다', () => {
    const DOUBT: Array<[string, Lang, string[]]> = [
      ['공항 픽업을 카드로 결제했는데 이용 못 할 것 같아요. 수수료는 얼마죠?', 'ko', ['CXL-1', 'none']], ['공항 픽업비를 부가세까지 포함해서 돌려받으려면 언제까지 신청해야 하나요?', 'ko', ['CXL-1']], ['기사님 배정 전인데 지금 그만두면 얼마 떼나요?', 'ko', ['CXL-1', 'none']],
      ['투어를 일주일 뒤로 옮길 수 있나요?', 'ko', ['CHG-1', 'none']], ['다음 주로 옮기고 두 명 더 갈게요', 'ko', ['CHG-1,CHG-3', 'none']], ['아이가 입원해서 내일 투어는 어렵겠어요. 비용은 어떻게 되죠?', 'ko', ['CXL-1', 'none']],
      ['I paid for the tour. Can I get the full price back because my passport expired?', 'en', ['CXL-1']], ['Can we do the tour a week later?', 'en', ['CHG-1', 'none']], ['Could we do Thursday rather than Wednesday, with the same driver and 5 seats?', 'en', ['CHG-1', 'none']], ['Can we move our booking to next week and add two more people?', 'en', ['CHG-1,CHG-3']],
      ['Can we move our airport pickup to May 15 with the same driver?', 'en', ['CHG-1']], ['We found another ride. How do the fees work for our pickup?', 'en', ['CXL-1']], ["Something urgent at work, need to pull out of Saturday's DMZ thing. Is there a penalty?", 'en', ['CXL-1', 'none']], ['내일 말고 모레로 될까요?', 'ko', ['CHG-1', 'none']], ['飛行機が遅れて送迎に間に合いません。支払った料金は戻りますか？', 'ja', ['CXL-1', 'none']], ['やっぱり今回は行かないことにしました。いくらかかりますか？', 'ja', ['CXL-1', 'none']],
      ['后天的行程我不参加了，要扣多少钱？', 'zh', ['CXL-1']], ['我不想参加这周六的团了，要扣多少钱？', 'zh', ['CXL-1']], ['临时要回国，后天的包车用不上了，怎么办？', 'zh', ['CXL-1', 'none']],
    ];
    for (const [text, lang, all] of DOUBT) for (const ids of all) for (const money of ids === 'none' ? ['yes'] : ['yes', 'no']) {
      const one = picked(text, lang, ids, [], ids === 'none' ? 'handoff' : 'answer', money);
      expect(one.korean, `${text} | ${ids}`).toMatch(/24시간/);
      expect(one.escalate, text).toBe(true);
    }
    // 번호도 못 고르고 취소가 아니라고 적었으면(cancel=no) 안내 없이 담당자가 읽는다.
    for (const [text, lang] of [['I just sent the bank transfer. Please check.', 'en'], ['Do you accept Visa cards?', 'en'], ['Could you turn on the AC please', 'en'], ['방금 계좌이체했어요. 확인 부탁드립니다.', 'ko'], ['에어컨 좀 틀어 주세요', 'ko'], ['엔진 소리가 이상해요', 'ko'],
      ['ビザカードは使えますか？', 'ja'], ['さっき振り込みました。確認お願いします。', 'ja'], ['エアコンをつけてください', 'ja'], ['可以用Visa卡吗？', 'zh'], ['刚刚转账了，请确认。', 'zh'], ['请开一下空调', 'zh']] as Array<[string, Lang]>) for (const status of ['handoff', 'answer']) for (const money of ['yes', 'no']) {
      const one = picked(text, lang, 'none', [], status, money, 'no');
      expect(`${one.korean}\n${one.reply}`, `${text} | ${status} ${money}`).not.toMatch(/24시간 ?(?:이상|전)|취소|환불|cancel|キャンセル|取消/i);
      expect(one.escalate, text).toBe(true);
    }
    expect(picked('Can we bring our dog in the van?', 'en', 'none', [], 'handoff', 'yes', 'no').korean).not.toMatch(/24시간[^.]*취소/);
    expect(picked('이용 못 할 것 같아요. 감사합니다.', 'ko', 'none', ['모레 공항 픽업 예약했어요.'], 'thanks', 'no')).toMatchObject({ escalate: true, korean: expect.stringMatching(/24시간/) });
    expect(picked('예약 변경이 안 되면 투어는 안 할게요.', 'ko', 'CHG-1,CXL-1').korean).toMatch(/취소하시면 전액/);
  });
  it('다른 것을 못 하거나 바꾸는 글에는 AI 가 잘못 골라도 나가지 않는다', () => {
    const ELSE: Array<[string, Lang]> = [["My mother can't walk far, is the DMZ tour ok for her?", 'en'], ['Can I pay with cash instead of PayPal?', 'en'], ['Can I pay later?', 'en'], ['기사님이 영어를 못 하시나요?', 'ko'], ['점심 메뉴를 바꿀 수 있나요?', 'ko'], ['엄마가 오래 못 걸으시는데 괜찮을까요?', 'ko'],
      ['昼食の場所は変更できますか？', 'ja'], ['母は長く歩けませんが大丈夫ですか？', 'ja'], ['可以换一家餐厅吃午饭吗？', 'zh'], ['可以改接车时间吗？', 'zh'], ['妈妈走不了太远，可以参加吗？', 'zh']];
    for (const [text, lang] of ELSE) for (const ids of ['none', 'CXL-1', 'CHG-1,CXL-1']) expect(picked(text, lang, ids, [], ids === 'none' ? 'handoff' : 'answer', 'yes', 'no').korean, `${text} | ${ids}`).not.toMatch(/24시간|취소|환불/);
    for (const [text, lang, ids] of [["Can we change tomorrow's pickup to 10:30?", 'en', 'none'], ['Can we change our booking to 3 people instead of 2?', 'en', 'CHG-3'], ['투어 중에 산 물건의 세금은 공항에서 돌려받나요?', 'ko', 'INFO-12'], ['ツアー終了時の見送りは空港までお願いできますか？', 'ja', 'none'], ['我们不去这个景点，可以换一个吗？', 'zh', 'none'], ['Can I get my bag back, and is there a shipping fee?', 'en', 'CAR-12'], ['투어일정표를 보내 주실 수 있나요?', 'ko', 'none'], ['예약한 차량에서 와이파이를 이용할 수 없어요.', 'ko', 'CAR-8']] as Array<[string, Lang, string]>) {
      expect(picked(text, lang, ids, [], ids === 'none' ? 'handoff' : 'answer', 'no', 'no').korean, text).not.toMatch(/24시간[^.]*취소|날짜를 무료로/);
    }
  });
  it('값을 들은 뒤의 예약금과 수리비 물음은 담당자에게 간다', () => {
    for (const [text, lang, before] of [['Can I pay only a deposit first?', 'en', 'You said KRW 800,000 for the van yesterday.'], ['예약금만 먼저 내도 되나요?', 'ko', '어제 12인승 하루 80만이라고 하셨죠?']] as Array<[string, Lang, string]>) expect(picked(text, lang, 'PAY-8', [before], 'answer', 'no').escalate, before).toBe(true);
    for (const text of ['차 보험으로 수리비 전액 처리되나요?', '사고 나면 수리비는 누가 부담하나요? 보험 돼요?']) expect(picked(text, 'ko', 'CAR-9', [], 'answer', 'no'), text).toMatchObject({ escalate: true, reply: expect.stringMatching(/^네, 저희 차량은 보험에 들어 있습니다/) });
  });
  // PC 의 여섯 번째 검사 (2026-12-29)
  it('취소나 날짜 변경에는 기한이, 다른 물음에는 취소 안내가 없다 (여섯 번째 검사)', () => {
    type Case = [boolean, string, Lang, string, string, string, string[]?];
    const CASES: Case[] = [
      [true, '공항 픽업은 없던 걸로 해 주세요. 감사합니다.', 'ko', 'none', 'thanks', 'no', ['모레 공항 픽업 예약했어요.']], [true, 'Can we move it to next Friday with our driver?', 'en', 'CHG-1', 'answer', 'yes'], [true, 'My passport expired. Can I get the full tour cost back?', 'en', 'CXL-1', 'answer', 'yes'],
      [true, '날짜 변경이 안 되면 예약을 포기할게요.', 'ko', 'CHG-1,CXL-1', 'answer', 'yes'], [true, '공항 픽업을 결제했는데 이용을 못 하게 됐어요. 수수료는 얼마인가요?', 'ko', 'none', 'handoff', 'yes'], [true, '后天的行程我不参加了，要扣多少钱？', 'zh', 'none', 'handoff', 'yes'],
      [true, '내일 말고 모레로 바꾸고 한 명 더 추가해 주세요.', 'ko', 'CHG-1,CHG-3', 'answer', 'yes'], [true, '내일 말고 모레로 바꾸고 한 명 더 추가해 주세요.', 'ko', 'CHG-3', 'answer', 'yes'], [true, '투어일정을 모레로 바꿀 수 있나요?', 'ko', 'none', 'handoff', 'yes'], [true, 'Could we go a week later?', 'en', 'none', 'handoff', 'yes'],
      [true, '공항 픽업비랑 부가세를 함께 돌려받을 수 있나요?', 'ko', 'CXL-1', 'answer', 'yes'], [true, 'Can I get my airport pickup fee back including VAT?', 'en', 'CXL-1', 'answer', 'yes'], [true, "We can't get into Korea. What happens to our booking?", 'en', 'CXL-1', 'answer', 'yes'], [true, "We can't use our airport pickup tomorrow. Is there a fee?", 'en', 'CXL-1', 'answer', 'yes'],
      [true, "It's going to rain all day so we'd prefer to stay in. How much do we get?", 'en', 'CXL-1', 'answer', 'yes'], [true, '비가 많이 온다니 그냥 호텔에서 쉬려고요', 'ko', 'CXL-1', 'answer', 'yes'], [true, '荷物が届かないので東京に残ります', 'ja', 'CXL-1', 'answer', 'yes'], [true, '몇 시까지 말씀드리면 돈을 안 내나요?', 'ko', 'CXL-1', 'answer', 'yes'],
      [false, 'Can we change our pickup tomorrow to 10:30?', 'en', 'none', 'handoff', 'yes'], [false, 'Can we change the pickup time on May 15 to 10:30?', 'en', 'none', 'handoff', 'yes'], [false, 'There will be 3 of us instead of 2. Can we add one person?', 'en', 'CHG-3', 'answer', 'yes'], [false, 'Can we settle the balance later instead?', 'en', 'none', 'handoff', 'yes'],
      [false, 'Can we move the palace visit to later in the day?', 'en', 'none', 'handoff', 'yes'], [false, '투어에서 산 물건의 세금을 공항에서 돌려받을 수 있나요?', 'ko', 'INFO-12', 'answer', 'yes'], [false, 'ツアーには空港見送りも含まれますか？', 'ja', 'none', 'handoff', 'yes'], [false, '我们不去景福宫，可以换成北村吗？', 'zh', 'none', 'handoff', 'yes'],
      [false, 'Can I get my bag back, and what is the shipping price?', 'en', 'CAR-12', 'answer', 'yes'], [false, 'Can I get my bag back if I pay the shipping fee?', 'en', 'CAR-12', 'answer', 'yes'], [false, '투어 예약할 때 카드를 이용할 수 없어요. 계좌이체 되나요?', 'ko', 'PAY-11', 'answer', 'no'], [false, '차량 내 Wi-Fi를 이용할 수 없어요.', 'ko', 'CAR-8', 'answer', 'no'],
      [false, '방금 계좌이체했어요. 확인 부탁드립니다.', 'ko', 'none', 'handoff', 'yes'], [false, '에어컨 좀 틀어 주세요.', 'ko', 'none', 'handoff', 'no'], [false, '예약 확인 메일을 다시 받을 수 있나요?', 'ko', 'none', 'handoff', 'no'], [false, 'Do you accept Visa cards?', 'en', 'none', 'handoff', 'no'],
      [false, 'Can we skip the palace?', 'en', 'none', 'handoff', 'no'], [false, 'ホテルに戻る途中で駅に寄れますか？', 'ja', 'none', 'handoff', 'no'], [false, '回国当天能送我们去机场吗？', 'zh', 'none', 'handoff', 'no'],
    ];
    for (const [want, text, lang, ids, status, money, earlier = []] of CASES) {
     for (const mark of want ? ['yes', 'no', ''] : ['no']) {
      if (want && mark === 'no' && !/없던 걸로|cost back|포기|못 하게 됐|不参加了|돌려받|fee back|get into Korea|use our airport/.test(text)) continue; // 분명한 말은 AI 가 아니라고 적어도 지킨다
      const one = picked(text, lang, ids, earlier, status, money, mark);
      if (want) { expect(one.korean, `${text} | ${ids} | ${mark}`).toMatch(/24시간/); expect(one.escalate, text).toBe(true); }
      else { expect(one.korean, text).not.toMatch(/24시간 이상|취소하시면/); if (ids !== 'INFO-12') expect(`${one.reply}\n${one.undelivered}`, text).not.toMatch(CANCEL); }
     }
    }
    // 날짜와 인원을 함께 바꾸면 두 답이 모두 남고, 날짜가 먼저다.
    expect(picked('내일 말고 모레로 바꾸고 한 명 더 추가해 주세요.', 'ko', 'CHG-1,CHG-3').korean).toMatch(/날짜를 무료로[\s\S]*인원/);
    // 견적을 들은 뒤의 예약금, 치료비까지 묻는 보험은 담당자에게 간다.
    expect(picked('예약금만 먼저 내도 되나요?', 'ko', 'PAY-8', ['어제 공항 픽업은 80불이라고 하셨죠?'], 'answer', 'no').escalate).toBe(true);
    expect(picked('치료비도 차 보험으로 다 나오나요?', 'ko', 'CAR-9', [], 'answer', 'no').escalate).toBe(true);
  });
  // PC 의 일곱 번째 검사 (2026-12-29): 낱말을 더하는 대신 AI 가 취소 글인지를 직접 적는다(cancel=yes/no).
  it('AI 가 취소 글이라고 적으면 말투와 번호에 상관없이 기한이 나가고, 아니라고 적으면 나가지 않는다', () => {
    const YES: Array<[string, Lang]> = [['결제한 공항 픽업을 이용 못 합니다. 수수료가 얼마인가요?', 'ko'], ["We can no longer attend tomorrow's tour. Is there a fee?", 'en'], ['여권이 만료됐어요. 투어에 낸 8만 원을 돌려받을 수 있나요?', 'ko'], ["We can't enter Korea. What happens to our airport pickup?", 'en'],
      ["I'm pregnant and need to pull out of Friday's tour. Is there a fee?", 'en'], ['죄송한데 다른 업체로 하기로 했어요', 'ko'], ['We picked a different company for the airport ride, sorry', 'en'], ["Hey, bad news, my dad passed away and we're flying home tonight. The tour is on the 14th.", 'en'], ['비가 많이 온다니 그냥 호텔에서 쉬려고요', 'ko'],
      ['別の会社にお願いすることにしました', 'ja'], ['体調が悪くて明日は無理そうです', 'ja'], ['我们已经找了别的车，接机就算了', 'zh'], ['后天的行程我不参加了，要扣多少钱？', 'zh'], ['몇 시까지 말씀드리면 돈을 안 내나요?', 'ko'], ['Can we move it back a week with the same driver?', 'en']];
    for (const [text, lang] of YES) for (const [ids, status] of [['none', 'handoff'], ['none', 'thanks'], ['none', 'hello'], ['CXL-1', 'answer'], ['CHG-1', 'answer'], ['CHG-3', 'answer'], ['PAY-1', 'answer'], ['PAY-1', 'partial']]) for (const money of ['yes', 'no']) {
      const one = picked(text, lang, ids, [], status, money, 'yes');
      expect(one.korean, `${text} | ${ids} ${status} ${money}`).toMatch(/24시간/);
      expect(one.escalate, `${text} | ${ids}`).toBe(true);
    }
    const NO: Array<[string, Lang, string]> = [['차량 내 Wi-Fi를 왜 이용할 수 없나요?', 'ko', 'CAR-8'], ['예약할 때 카드 결제는 이용할 수 없나요?', 'ko', 'PAY-11'], ['예약금을 방금 계좌이체했어요. 언제까지 확인해 주실 수 있나요?', 'ko', 'none'], ['이미 결제했는데 예약 확인 메일을 다시 받을 수 있나요?', 'ko', 'none'],
      ['I paid the deposit. Can I send the balance later?', 'en', 'none'], ['Can we have 3 instead of 2 guests?', 'en', 'CHG-3'], ['Can we change our pickup tomorrow to 10:30?', 'en', 'none'], ['今回の空港見送りは何時ですか？', 'ja', 'none'], ['我们不去景福宫，只去北村可以吗？', 'zh', 'none'], ['We can\'t find our guide\'s phone number', 'en', 'none'],
      ['엔진 소리가 이상해요', 'ko', 'none'], ['What should we wear in January?', 'en', 'none'], ['降りるホテルを変えたいです', 'ja', 'none'], ['Can I get my bag back, and how much would it cost to send it by courier?', 'en', 'CAR-12']];
    for (const [text, lang, ids] of NO) for (const status of ids === 'none' ? ['handoff', 'partial'] : ['answer', 'partial', 'handoff']) for (const money of ['yes', 'no']) {
      const one = picked(text, lang, ids, [], status, money, 'no');
      expect(`${one.korean}\n${one.undeliveredKorean}`, `${text} | ${status} ${money}`).not.toMatch(/24시간 ?(?:이상|전)|취소하시|취소는/);
    }
    // 취소, 환불이라는 말이 글에 있으면 AI 가 아니라고 적어도 나간다.
    for (const text of ['예약 취소하고 싶어요', '환불 받을 수 있나요?']) expect(picked(text, 'ko', 'none', [], 'handoff', 'yes', 'no').korean).toMatch(/24시간/);
    expect(picked('비가 와도 투어를 하나요?', 'ko', 'CXL-1', [], 'answer', 'yes', 'no').korean).not.toMatch(CANCEL);
    // 적지 않았으면(예전 답, AI 오류) 지금 사이트처럼 돈 이야기나 취소가 섞인 글에는 나간다.
    for (const text of ['결제한 공항 픽업을 이용 못 합니다. 수수료가 얼마인가요?', '여권이 만료됐어요. 투어에 낸 8만 원을 돌려받을 수 있나요?', '죄송한데 다른 업체로 하기로 했어요']) expect(picked(text, 'ko', 'none', [], 'handoff', 'yes').korean, text).toMatch(/24시간/);
    expect(picked('여권이 만료됐어요. 투어에 낸 8만 원을 돌려받을 수 있나요?', 'ko', 'CXL-1').korean).toMatch(/24시간/);
  });
  it('차가 보험에 들었는지만 물었을 때만 담당자 없이 끝난다', () => {
    const asks = (text: string, lang: Lang) => picked(text, lang, 'CAR-9', [], 'answer', 'no', 'no');
    for (const [text, lang] of [['차 보험 되나요?', 'ko'], ['차량은 보험에 가입되어 있나요?', 'ko'], ['Are your vehicles insured?', 'en'], ['Do your cars have insurance?', 'en'], ['車は保険に入っていますか？', 'ja'], ['请问车辆有没有保险？', 'zh']] as Array<[string, Lang]>) expect(asks(text, lang).escalate, text).toBe(false);
    for (const [text, lang] of [['치료 비용도 다 자동차 보험이 되나요?', 'ko'], ['저희 짐도 보험 되나요?', 'ko'], ['사고 나면 보험 되나요?', 'ko'], ['If we crash, who pays?', 'en'], ['Are our bags insured too?', 'en'], ['車の保険は治療も入っていますか？', 'ja'], ['车的保险包括我们吗？', 'zh']] as Array<[string, Lang]>) {
      expect(asks(text, lang), text).toMatchObject({ escalate: true, entries: ['CAR-9'] });
    }
  });
  // PC 의 여덟 번째 검사 (2026-12-30). 손님이 진짜로 지나는 길로 잰다: AI 가 읽은 글, 건강 이야기라 AI 에 안 보내는 글, 상담원을 찾는 글, AI 오류.
  it('AI 가 잘못 적거나 읽지 않은 글에도 못 온다는 손님은 무료 취소 기한을 읽는다', () => {
    const DEADLINE = /24시간/;
    for (const [text, lang, ids, status] of [['저는 내일 투어에 못 갑니다. 일행은 차량에서 와이파이를 쓸 수 있나요?', 'ko', 'CAR-8', 'answer'], ['여권이 만료됐어요. 투어에 낸 8만 원을 돌려받을 수 있나요?', 'ko', 'none', 'handoff'], ['Can I get my deposit back?', 'en', 'CXL-1', 'answer'], ['后天的行程我不参加了，要扣多少钱？', 'zh', 'none', 'handoff']]) {
      expect(picked(text, lang, ids, [], status, 'no', 'no'), text).toMatchObject({ escalate: true, korean: expect.stringMatching(DEADLINE) });
    }
    for (const text of ["I'm pregnant and need to pull out of Friday's tour. Is there a fee?", '임신해서 금요일 투어는 포기해야 할 것 같아요']) expect(personalMatterReply({ customerText: text, brief: true }), text).toMatchObject({ escalate: true, korean: expect.stringMatching(DEADLINE) });
    for (const [text, lang] of [['결제한 공항 픽업을 이용 못 합니다. 수수료가 얼마인가요?', 'ko'], ["We can't enter Korea. What happens to our airport pickup?", 'en'], ['Can I get my airport pickup fee and the VAT back?', 'en']]) {
      expect(chatFailureReply(lang, text, [], true).korean, text).toMatch(DEADLINE);
      expect(composeChatReply({ raw: '', entries: [], customerText: `${text} Can I talk to a human?`, brief: true, language: lang }).korean, text).toMatch(DEADLINE);
    }
    for (const [text, lang] of [['죄송한데 다른 업체로 하기로 했어요', 'ko'], ['家族に不幸があり、急きょ帰国します', 'ja'], ["Turns out only my wife can come, I have to stay behind. Do we still pay for the whole van?", 'en']]) expect(chatFailureReply(lang, text, [], true).korean, text).toMatch(DEADLINE);
    for (const [text, lang] of [['상담원 연결해 주세요', 'ko'], ['Can I talk to a human?', 'en'], ['担当者と話したいです', 'ja'], ['转人工', 'zh'], ['비가 와도 투어를 하나요? 상담원 연결 부탁드립니다.', 'ko']]) {
      expect(composeChatReply({ raw: '', entries: [], customerText: text, brief: true, language: lang }).korean, text).not.toMatch(CANCEL);
    }
    expect(picked("No confirmation email. We can't join Friday's tour.", 'en', 'HELP-7', [], 'answer', 'yes', 'yes').korean).toMatch(DEADLINE);
  });
  it('날짜를 옮기는 글은 기사, 시각, 인원, 취소가 함께 있어도 날짜 바꾸는 법을 읽고, 같은 날 시각만 바꾸면 취소 안내가 없다', () => {
    const day = entries.find(item => item.id === 'CHG-1')!, people = entries.find(item => item.id === 'CHG-3')!;
    for (const [text, lang, ids] of [['Can we move it back a week with the same driver?', 'en', 'CHG-1'], ['Can we change our pickup from Friday to Saturday and the time from 9:00 to 10:30?', 'en', 'CHG-1'], ['투어일정을 일주일 뒤로 옮기고 인원도 한 명 추가해 주세요.', 'ko', 'CHG-1,CHG-3'], ['Can I change the date or cancel?', 'en', 'CHG-1,CXL-1']] as Array<[string, Lang, string]>) {
      const one = picked(text, lang, ids, [], 'answer', 'yes', 'yes');
      expect(one.reply, text).toContain(day[lang]);
      if (ids.includes('CHG-3')) expect(one.reply, text).toContain(people[lang]);
      expect(/취소하시면/.test(one.korean), text).toBe(ids.includes('CXL'));
      expect(one.escalate, text).toBe(true);
    }
    for (const text of ['Can we change our pickup tomorrow to 10:30?', 'Can we change the pickup location on May 15?']) for (const ids of ['CHG-1', 'none']) for (const money of ['yes', 'no']) {
      const one = picked(text, 'en', ids, [], ids === 'none' ? 'handoff' : 'answer', money, 'no');
      expect(`${one.korean}${one.undeliveredKorean}`, text).not.toMatch(/24시간 ?(?:이상|전)|취소하시|날짜를 무료로/);
      expect(one.escalate, text).toBe(true);
    }
    expect(picked('투어 도중 산 물건의 세금은 공항에서 환불받을 수 있나요?', 'ko', 'INFO-12', [], 'answer', 'yes', 'no').korean).not.toMatch(/취소하시|예약의 취소/);
  });
  it('보장 범위를 물으면 어떤 말투든 범위 답과 함께 담당자에게 간다', () => {
    const limits = entries.find(item => item.id === 'CAR-19')!;
    for (const [text, lang] of [['Are we covered by your insurance?', 'en'], ['차 보험 되나요 치료 비용도요?', 'ko'], ['차 보험 되면 어디까지 돼요?', 'ko'], ['Do you have full insurance?', 'en'], ['車の保険は治療も入っていますか？', 'ja'], ['你们的车有全险吗？', 'zh']] as Array<[string, Lang]>) {
      const one = picked(text, lang, 'CAR-9', [], 'answer', 'no', 'no');
      expect(one.reply, text).toContain(limits[lang]);
      expect(one.escalate, text).toBe(true);
    }
  });
  it('네 언어가 아닌 글은 AI 가 고른 것을 믿는다', () => {
    expect(composeChatReply({ raw: 'CHECK | status=answer | lang=de | money=yes | urgent=no | entries=CXL-1', entries, customerText: 'Ich möchte stornieren', brief: true }).korean).toContain('24시간');
  });
  it.each([
    ['hello', 'en', 'Hi, I have a question', false], ['hello', 'en', 'Hello, how are you?', false],
    ['hello', 'ko', '안녕하세요, 문의드려요', false], ['hello', 'zh', '你好，我想咨询一下', false],
    ['thanks', 'en', 'Yes, for tonight. Thank you!', true], ['thanks', 'en', 'Yes, at 7 pm. Thanks!', true],
    ['thanks', 'en', 'For tonight, thanks!', true], ['thanks', 'en', 'Yes 👍 for tonight. Thanks!', true],
    ['thanks', 'en', 'Tonight. Thanks!', true], ['thanks', 'ko', '네, 오늘요. 감사합니다', true], ['thanks', 'zh', '今天，谢谢！', true],
    ['thanks', 'en', 'Tonight, yes. Thanks!', true], ['thanks', 'en', 'Yes, thank you for today!', false],
    ['thanks', 'ko', '네, 오늘 감사합니다', true], ['thanks', 'ja', 'はい、今日。ありがとうございます', true], ['thanks', 'zh', '好的，今天，谢谢', true],
    ['thanks', 'en', 'Thank you for today', false], ['thanks', 'en', 'Thanks for tonight', false],
    ['thanks', 'en', 'Today was wonderful, thank you', false], ['thanks', 'ja', '今日はありがとうございました', false],
    ['thanks', 'ko', '오늘 감사합니다', false], ['thanks', 'ko', '오늘 정말 즐거웠어요. 감사합니다', false],
    ['thanks', 'zh', '今天谢谢', false], ['thanks', 'zh', '今天很开心，谢谢', false],
    ['thanks', 'en', 'Tonight thanks', true], ['thanks', 'en', 'This evening, thank you', true],
    ['thanks', 'en', 'Tonight was wonderful, thank you', false], ['thanks', 'en', 'Thank you for tonight', false],
    ['thanks', 'en', 'This evening was wonderful, thank you', true], ['thanks', 'en', 'Thank you for this evening', true],
    ['thanks', 'en', 'Yes, thanks for this evening. See you then!', true],
    ['thanks', 'ko', '오늘 저녁 감사합니다', true], ['thanks', 'ko', '오늘 밤 감사합니다😊', true],
    ['thanks', 'ko', '오늘 밤. 감사합니다', true], ['thanks', 'ko', '오늘 밤 정말 좋았어요. 감사합니다', false],
    ['thanks', 'ja', '今夜ありがとうございます', true], ['thanks', 'ja', '今晩ありがとう', true],
    ['thanks', 'ja', '今夜。ありがとうございます', true], ['thanks', 'ja', '今夜はありがとうございました', true],
    ['thanks', 'ja', '今晩は楽しかったです。ありがとうございます', false],
    ['thanks', 'zh', '今晚谢谢！', true], ['thanks', 'zh', '今天晚上谢谢', true],
    ['thanks', 'zh', '今晚，谢谢', true], ['thanks', 'zh', '今晚很开心，谢谢', false],
    ['thanks', 'ko', '네, 보내세요. 감사합니다', true], ['thanks', 'ko', '되세요. 감사합니다', true],
    ['thanks', 'ko', '계세요. 감사합니다', true], ['thanks', 'ko', '가세요. 감사합니다', true],
    ['thanks', 'ko', '좋은 하루 보내세요. 감사합니다', false], ['thanks', 'ko', '즐거운 하루 되세요. 감사합니다', false],
    ['thanks', 'ko', '안녕히 계세요. 감사합니다', false], ['thanks', 'ko', '안녕히 가세요. 감사합니다', false],
    ['thanks', 'en', 'Thank you, we need the van two more hours tonight', true],
    ['thanks', 'en', 'Yes, thank you!', false], ['thanks', 'ko', '네, 감사합니다', false],
    ['thanks', 'ja', 'はい、ありがとうございます', false], ['thanks', 'zh', '好的，谢谢', false], ['thanks', 'zh', '謝謝你們', false],
    ['thanks', 'en', 'Thanks, that helps a lot', true], ['thanks', 'en', 'Thank you for the information!', true],
    ['thanks', 'ko', '친절한 답변 감사합니다', true], ['thanks', 'ja', 'ご丁寧にありがとうございます', true], ['thanks', 'zh', '谢谢你的回复', true],
    ['thanks', 'en', 'Thank you for your quick reply', true],
  ] as const)('%s (%s) — %s', async (status, lang, question, alert) => {
    if (status === 'thanks') expect(onlyThanks(question)).toBe(!alert);
    const raw = `CHECK | status=${status} | lang=${lang} | money=no | urgent=no | cancel=no | entries=none`;
    const response = { candidates: [{ finishReason: 'STOP' }], text: () => raw };
    const auto = await decideAnswer({ question, personal: false, earlier: [], earlierForAi: [] }, {
      short: true, createModel: async () => ({ generateContent: async () => ({ response }) }), recordUsage: () => {},
    });
    expect(auto.escalate).toBe(alert);
    if (question === 'Thank you for your quick reply') expect(auto.reason).toBe('personal');
    else {
      expect(auto.reply).toContain(status === 'hello' ? 'CocoTrip' : '😊');
      expect(auto.reply).not.toMatch(CANCEL);
    }
  });
  it('감사 인사로 닫는 것은 글 전체가 인사일 때만이다. 다른 말이 있으면 AI 가 무엇이라 적어도 담당자가 본다', () => {
    const lang = (t: string) => (/[가-힣]/.test(t) ? 'ko' : /[ぁ-んァ-ン]/.test(t) ? 'ja' : /[一-龥]/.test(t) ? 'zh' : 'en');
    const T = [['A','이용 못 할 것 같아요. 감사합니다.'],['A','내일은 어려울 것 같아요 감사합니다'],['A','죄송한데 다른 데로 할게요. 감사합니다'],['A',"I don't think we can use it. Thank you."],['A',"We'll go by train instead, thanks"],['A','利用できないと思います。ありがとうございます'],['A','電車で行くことにしました。ありがとう'],['A','可能用不了了，谢谢'],['A','我们自己坐车去吧，谢谢'],['A','We never got the mail, thanks'],
      ['N','네 감사합니다'],['N','네네 알겠습니다 감사합니다!'],['N','OK thanks'],['N','Got it, thank you so much!'],['N','Thanks, see you tomorrow!'],['N','はい、わかりました。ありがとうございます'],['N','明日よろしくお願いします。ありがとうございます'],['N','好的，谢谢'],['N','明白了，谢谢您'],['N','知道了谢谢'],['N','확인했습니다. 감사합니다 😊'],['N','내일 뵙겠습니다! 감사합니다'],['N','감사합니다'],['N','谢谢'],['N','Thank you very much']];
    for (const [kind, text] of T) for (const mark of ['cancel=no | ', '']) {
      const raw = `CHECK | status=thanks | lang=${lang(text)} | money=no | urgent=no | ${mark}entries=none`;
      expect(composeChatReply({ raw, entries: loadChatEntries(), customerText: text, brief: true }).escalate, text).toBe(kind === 'A');
    }
  });
});
