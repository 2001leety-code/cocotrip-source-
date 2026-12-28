/**
 * 사고와 문제가 났을 때 손님께 가는 첫 말 (2026-12-29, 운영자: "응대의 베스트는 사고수습과 어떻게 대응하고 수습해 나가냐").
 *
 * 쓰는 법: 안전과 위로가 먼저, 지금 할 일 하나, 그다음 우리가 언제 연락하는지. 웃는 얼굴도 이모티콘도 없다.
 * 하지 않는 말: 저희 잘못이다, 보상·환불·보험금을 주겠다, 몇 분 뒤에 온다. 그것은 담당자가 확인한 뒤 말한다.
 * AI 가 번호를 못 골라도 나가도록 helpByWords 가 네 언어의 말로도 찾는다. 119 와 112 가 필요한 일은 다른 답을 붙이지 않는다.
 */
/** "담당자에게 방금 알렸다"는 알림이 나간 뒤에만 보인다. 알림이 실패하면 support-chat.js 가 이 문장을 빼고 WhatsApp 주소를 준다. */
const TOLD = {
  ko: '담당자에게 방금 알렸고, 담당자가 여기로 연락드리겠습니다.',
  en: 'We have just alerted our team, and they will contact you here.',
  ja: '担当者にただいま知らせました。担当者がこちらにご連絡いたします。',
  zh: '我们刚刚已通知工作人员，工作人员会在这里联系您。',
};
/**
 * 오늘 겪는 사고와 기사 문제는 밤과 주말에도 담당자가 받는다(운영자 2026-12-29, inquiry-wait-reminder.js 가 밤에도 다시 울린다).
 * 다른 날의 결항과 결제 문제는 평일 시간에 답한다.
 */
const HOURS = {
  ko: ' 담당자는 평일 10:00~18:00(한국 시각)에 답해 드립니다.',
  en: ' Our team replies on weekdays, 10:00 to 18:00 Korea time.',
  ja: '担当者の対応時間は平日10:00～18:00（韓国時間）です。',
  zh: '人工回复时间为工作日10:00至18:00（韩国时间）。',
};
const DAY = '2026-12-29';
const RULE = '운영자 요청 2026-12-29 (사고 수습)';
const help = (id, topic, q, ko, en, ja, zh, src = [RULE], dates = {}) => ({ id, topic, q, ko, en, ja, zh, src, checked: DAY, ...dates });
const told = (id, topic, q, ko, en, ja, zh, src, dates, tail = { ko: '', en: '', ja: '', zh: '' }) => help(id, topic, q, `${ko} ${TOLD.ko}${tail.ko}`, `${en} ${TOLD.en}${tail.en}`, `${ja}${TOLD.ja}${tail.ja}`, `${zh}${TOLD.zh}${tail.zh}`, src, dates);
const later = (id, topic, q, ko, en, ja, zh, src, dates) => told(id, topic, q, ko, en, ja, zh, src, dates, HOURS);

export const MANUAL_HELP = [
  told('HELP-1', 'help', '교통사고가 났어요',
    '많이 놀라셨겠습니다. 다친 분이 있으면 119(구급)에, 경찰이 필요하면 112에 먼저 전화해 주세요. 움직일 수 있으면 찻길에서 벗어나 안전한 곳에 계셔 주세요. 지금 계신 곳과 다친 분이 있는지 여기에 적어 주세요.',
    'I am so sorry, that must have been frightening. If anyone is hurt, please call 119 (ambulance) first, and 112 for the police. If you can move, stay away from the road in a safe place. Please write here where you are and whether anyone is hurt.',
    '怖い思いをされましたね。けがをした方がいれば、まず119（救急）に、警察が必要なら112にお電話ください。動けるようでしたら、車道から離れた安全な場所でお待ちください。今いる場所と、けがをした方がいるかをこちらにお書きください。',
    '您一定受惊了。如果有人受伤，请先拨打119（急救），需要警察请拨打112。如果能走动，请离开车道，在安全的地方等候。请在这里写下您现在的位置，以及有没有人受伤。'),
  told('HELP-2', 'help', '차가 고장 났어요',
    '불편을 드려 죄송합니다. 위험하거나 급하면 먼저 119나 112에 전화해 주세요. 차가 찻길에 서 있으면 기사와 함께 찻길 밖 안전한 곳에 계셔 주세요. 지금 계신 곳을 여기에 적어 주시고, 비행기나 공연처럼 꼭 지켜야 할 시간이 있으면 함께 적어 주세요.',
    'I am sorry about this. In an emergency, please call 119 or 112 first. If the van has stopped on the road, please wait with the driver in a safe place away from traffic. Please write here where you are, and any time you must keep, such as a flight or a show.',
    'ご不便をおかけして申し訳ありません。緊急の場合は、まず119または112にお電話ください。車が車道に止まっている場合は、ドライバーと一緒に車道の外の安全な場所でお待ちください。今いる場所と、飛行機や公演など必ず守りたい時間があれば、こちらにお書きください。',
    '很抱歉给您带来不便。如遇紧急情况，请先拨打119或112。如果车停在车道上，请和司机一起到车道外安全的地方等候。请在这里写下您现在的位置；如果有航班、演出等必须赶上的时间，也请一起写下。'),
  told('HELP-3', 'help', '손님이 늦거나 만나는 곳을 못 찾겠어요',
    '알려 주셔서 감사합니다. 기사에게도 바로 알려 주시고, 몇 시쯤 도착하실지 여기에 적어 주세요. 길을 못 찾으시면 가까운 가게나 출구 사진을 보내 주세요.',
    'Thank you for telling us. Please let the driver know right away too, and write here when you expect to arrive. If you cannot find the place, send a photo of a shop or an exit near you.',
    'お知らせいただきありがとうございます。ドライバーにもすぐにお知らせのうえ、何時ごろ着きそうか、こちらにお書きください。場所がわからないときは、近くのお店や出口の写真をお送りください。',
    '谢谢您告诉我们。请也马上告诉司机，并在这里写下您大概几点能到。如果找不到地点，请发一张附近店铺或出口的照片。'),
  told('HELP-4', 'help', '일행이나 아이가 안 보여요',
    '얼마나 걱정되시겠습니까. 지금 바로 112(경찰)에, 다친 분이 있으면 119에 전화해 주시고, 가까운 직원이나 안내소에도 알려 주세요. 한 분은 마지막으로 본 곳에 계셔 주세요. 지금 계신 곳, 찾는 분의 나이와 옷차림, 마지막으로 본 시각을 여기에 적어 주세요.',
    'I am so sorry, you must be very worried. Please call 112 (police) now, or 119 if anyone is hurt, and tell the nearest staff or information desk. One of you should stay where you last saw the person. Write here where you are, the person\'s age and clothes, and when you last saw them.',
    'ご心配のことと思います。今すぐ112（警察）、けが人がいれば119にお電話いただき、近くのスタッフや案内所にもお知らせください。お一人は、最後に見た場所に残ってください。今いる場所、探している方の年齢と服装、最後に見た時刻をこちらにお書きください。',
    '您一定非常着急。请马上拨打112（警察），有人受伤请拨打119，并告诉附近的工作人员或服务台。请留一个人在最后看到的地方。请在这里写下您现在的位置、走失者的年龄和衣着，以及最后看到的时间。'),
  told('HELP-5', 'help', '가 보니 문을 닫았어요',
    '헛걸음하시게 되어 죄송합니다. 어느 곳인지 여기에 적어 주시고, 문 앞에 안내문이 있으면 사진을 보내 주세요. 대신 갈 수 있는 곳을 담당자가 찾아 먼저 여쭙고, 동의하시기 전에는 일정을 바꾸지 않습니다.',
    'I am sorry you came all the way for this. Please write here which place it is, and send a photo of any notice at the door. Our team will look for another place and ask you first. Nothing changes until you agree.',
    'せっかくお越しいただいたのに申し訳ありません。どちらの場所かをこちらにお書きください。入口に案内があれば、写真もお送りください。代わりに行ける場所を担当者が探して先にご相談し、ご了承をいただくまで予定は変えません。',
    '让您白跑一趟，很抱歉。请在这里写下是哪个地方，如果门口有通知，也请拍照发给我们。工作人员会找可以代替的地方，先征求您的意见，在您同意之前不会更改行程。',
    [RULE, 'ftc.go.kr 국내여행 표준약관 제10조'], { recheck: '2027-07-01' }),
  later('HELP-6', 'help', '비행기가 결항됐거나 날씨 때문에 못 갈 것 같아요',
    '걱정되시겠습니다. 이용하실 날짜와 예약하신 이름, 항공편이면 편명과 안내받은 내용을 여기에 적어 주세요. 날씨나 결항 때문에 예약을 취소하거나 바꾸는 일은 담당자가 하나씩 확인해 답변드립니다.',
    'I am sorry about this. Please write here your booking date and name, and for a flight, the flight number and what the airline told you. Our team checks each cancellation or change caused by the weather or a cancelled flight one by one.',
    'ご心配のことと思います。ご利用日とご予約のお名前、飛行機の場合は便名と航空会社からの案内をこちらにお書きください。天候や欠航によるご予約のキャンセルや変更は、担当者が一件ずつ確認してお答えします。',
    '让您担心了。请在这里写下使用日期和预订人姓名；如果是航班，请写下航班号和航空公司的通知。因天气或航班取消而需要取消或更改预订的，工作人员会逐一确认后答复您。'),
  later('HELP-7', 'help', '두 번 결제됐거나 확인 메일이 안 와요',
    '걱정되시겠습니다. 다시 결제하지 말고 기다려 주세요. 예약하신 이름, 결제한 날과 시각, 금액을 여기에 적어 주세요. 카드 번호는 적지 말아 주세요. 확인 메일이 안 보이면 스팸함도 한번 봐 주세요.',
    'I am sorry for the worry. Please do not pay again. Write here the name on the booking, the date and time you paid, and the amount. Please do not send your card number. If the confirmation email is missing, check your spam folder too.',
    'ご心配をおかけしております。もう一度お支払いにならず、そのままお待ちください。ご予約のお名前、お支払いの日時、金額をこちらにお書きください。カード番号は書かないでください。確認メールが見当たらないときは、迷惑メールフォルダもご確認ください。',
    '让您担心了，很抱歉。请不要再次付款。请在这里写下预订人姓名、付款的日期和时间，以及金额。请不要发送银行卡号。如果没看到确认邮件，也请看看垃圾邮件箱。'),
  help('HELP-8', 'help', '불만이 있어요, 기사가 불친절했어요, 약속과 달랐어요',
    '불편을 겪으셨다니 죄송합니다. 어떤 일이 있었는지 날짜와 예약하신 이름을 함께 여기에 적어 주세요. 사진이 있으면 보내 주셔도 좋습니다. 담당자가 직접 읽고 확인한 뒤 여기로 답변드리겠습니다. 담당자는 평일 10:00~18:00(한국 시각)에 답해 드립니다.',
    'I am sorry this happened to you. Please write here what happened, with the date and the name on the booking. Photos are welcome too. Our team will read it in person, look into it and reply to you here. Our team replies on weekdays, 10:00 to 18:00 Korea time.',
    'ご不快な思いをされたとのこと、申し訳ありません。どのようなことがあったのか、日付とご予約のお名前と一緒にこちらにお書きください。写真があればお送りください。担当者が直接読んで確認し、こちらでお返事します。担当者の対応時間は平日10:00～18:00（韓国時間）です。',
    '让您有这样的经历，很抱歉。请在这里写下发生了什么，并附上日期和预订人姓名。如果有照片，也可以发给我们。工作人员会亲自阅读并核实，然后在这里答复您。人工回复时间为工作日10:00至18:00（韩国时间）。'),
  told('HELP-9', 'help', '위협이나 성희롱을 당했어요, 기사가 위험하게 운전해요',
    '알려 주셔서 감사합니다. 안전이 먼저입니다. 지금 위험하면 바로 112(경찰)에, 다친 분이 있으면 119에 전화해 주세요. 차 안이면 사람이 많은 안전한 곳에 세워 달라고 하고 내리셔도 됩니다. 지금 계신 곳을 여기에 적어 주세요.',
    'Thank you for telling us. Your safety comes first. If you are in danger, call 112 (police) now, or 119 if anyone is hurt. If you are in the vehicle, you can ask to stop at a safe place with people around and get out. Please write here where you are.',
    'お知らせいただきありがとうございます。何より安全が第一です。危険を感じたら、今すぐ112（警察）、けが人がいれば119にお電話ください。車内でしたら、人の多い安全な場所で止めてもらい、降りてもかまいません。今いる場所をこちらにお書きください。',
    '谢谢您告诉我们。您的安全最重要。如果有危险，请马上拨打112（警察），有人受伤请拨打119。如果在车上，可以要求在人多且安全的地方停车并下车。请在这里写下您现在的位置。'),
  told('HELP-10', 'help', '음식을 먹고 알레르기가 올라왔어요',
    '숨쉬기 어렵거나 입, 얼굴, 목이 부으면 지금 바로 119(구급)에 전화해 주세요. 기사나 식당 직원에게도 바로 말씀해 주세요. 처방받은 약이 있으면 의사가 알려 준 대로 쓰세요. 지금 계신 곳과 드신 음식을 여기에 적어 주세요.',
    'If it is hard to breathe, or the mouth, face or throat is swelling, call 119 (ambulance) now. Tell your driver or the restaurant staff right away too. If you carry prescribed medicine, use it as your doctor told you. Please write here where you are and what was eaten.',
    '息苦しさがある、または口や顔、のどが腫れてきたときは、今すぐ119（救急）にお電話ください。ドライバーやお店の人にもすぐに伝えてください。処方された薬をお持ちでしたら、医師の指示どおりにお使いください。今いる場所と食べたものをこちらにお書きください。',
    '如果呼吸困难，或者嘴、脸、喉咙肿起来，请马上拨打119（急救）。也请立刻告诉司机或餐厅工作人员。如果带着医生开的药，请按医生的指示使用。请在这里写下您现在的位置和吃了什么。'),
  help('HELP-11', 'help', '기사가 안 와서 택시를 탔어요, 택시비를 주나요?',
    '불편을 드려 죄송합니다. 택시 영수증을 버리지 말고 보관해 주세요. 예약하신 이름, 탄 곳과 내린 곳, 시각, 금액을 여기에 적어 주세요. 비용은 담당자가 확인한 뒤 답변드리겠습니다. 담당자는 평일 10:00~18:00(한국 시각)에 답해 드립니다.',
    'I am sorry for the trouble. Please keep the taxi receipt. Write here the name on the booking, where you got in and out, the time and the amount. Our team will check the cost and reply to you. Our team replies on weekdays, 10:00 to 18:00 Korea time.',
    'ご迷惑をおかけして申し訳ありません。タクシーの領収書は捨てずにお持ちください。ご予約のお名前、乗った場所と降りた場所、時刻、金額をこちらにお書きください。費用は担当者が確認のうえお返事します。担当者の対応時間は平日10:00～18:00（韓国時間）です。',
    '给您添麻烦了，很抱歉。请保留好出租车收据。请在这里写下预订人姓名、上车和下车地点、时间和金额。费用由工作人员确认后答复您。人工回复时间为工作日10:00至18:00（韩国时间）。'),
];

/** 전부터 있던 번호의 새 글. 번호는 그대로라 AI 와 시험이 그대로 쓴다. */
const same = (id, item) => ({ ...item, id });
export const HELP_TEXT = {
  'INFO-6': same('INFO-6', told('INFO-6', 'contact', '',
    '많이 놀라셨겠습니다. 급하면 지금 바로 119(구급·화재)나 112(경찰)에 전화해 주세요. 기사가 곁에 있으면 기사에게도 바로 말씀해 주세요. 지금 계신 곳과 상태를 여기에 적어 주세요.',
    'I am so sorry to hear this. If it is urgent, please call 119 (ambulance and fire) or 112 (police) now. If your driver is nearby, tell the driver right away too. Please write here where you are and how everyone is.',
    '大変でしたね。急を要するときは、今すぐ119（救急・消防）または112（警察）にお電話ください。近くにドライバーがいれば、すぐに知らせてください。今いる場所と状況をこちらにお書きください。',
    '听到这个消息我们很担心。如果情况紧急，请马上拨打119（急救、消防）或112（警察）。司机在旁边的话，也请立刻告诉司机。请在这里写下您现在的位置和大家的情况。')),
  'MEET-5': same('MEET-5', told('MEET-5', 'meeting', '',
    '기다리고 계신데 죄송합니다. 위험하거나 급한 상황이면 먼저 119나 112에 전화해 주세요. 아직 안 하셨으면 안내받으신 기사 연락처로 연락해 보시고, 그곳이 안전하면 만나기로 한 곳에 계셔 주세요. 지금 계신 곳과 예약하신 이름, 꼭 지켜야 할 시간이 있으면 그 시각을 여기에 적어 주세요.',
    'I am sorry you are waiting. In an emergency, please call 119 or 112 first. If you have not yet, please contact the driver directly with the contact details you were given and, if it is safe there, stay at the meeting place. Write here where you are, the name on the booking, and any time you must keep, such as a flight.',
    'お待たせして申し訳ありません。緊急の場合は、まず119または112にお電話ください。まだでしたら、ご案内済みのドライバーの連絡先に直接ご連絡のうえ、安全であれば待ち合わせ場所でお待ちください。今いる場所、ご予約のお名前、飛行機など必ず守りたい時刻があればその時刻を、こちらにお書きください。',
    '让您久等了，非常抱歉。如遇紧急情况，请先拨打119或112。如果还没有联系司机，请直接通过已告知您的司机联系方式联系司机，并在安全的情况下留在约定地点。请在这里写下您现在的位置、预订人姓名，如果有航班等必须赶上的时间，也请写下。')),
  'CAR-12': same('CAR-12', help('CAR-12', 'vehicle', '',
    '속상하시겠습니다. 저희 차에 두고 내리셨으면 이용하신 날짜, 예약하신 이름, 물건의 모양을 여기에 적어 주세요. 담당자가 기사에게 확인하고 알려 드리겠습니다. 택시나 지하철 같은 다른 곳이면 관광통역안내 1330(오전 7시~자정)에서 찾는 방법을 안내합니다. 도난이면 112에 신고해 주세요.',
    'I am sorry to hear that. If you left it in our vehicle, please write here the date of the ride, the name on the booking and what it looks like, and our team will check with the driver. If it was somewhere else, such as a taxi or the subway, the 1330 travel helpline (7 AM to midnight) can tell you how to look for it. If it was stolen, please call 112 (police).',
    'それはお困りですね。当社の車にお忘れの場合は、ご利用日、ご予約のお名前、お品物の特徴をこちらにお書きください。担当者がドライバーに確認します。タクシーや地下鉄など別の場所でしたら、観光通訳案内1330（午前7時～深夜0時）で探し方を案内しています。盗難の場合は112（警察）にお電話ください。',
    '希望能尽快帮您找到。如果落在我们的车上，请在这里写下乘车日期、预订人姓名和物品的样子，工作人员会向司机确认。如果落在出租车、地铁等其他地方，可拨打1330旅游热线（早上7点至午夜），那里会告诉您怎么找。如果是被偷，请拨打112（警察）。')),
};

const BLOCKS = new Map([...MANUAL_HELP, ...Object.values(HELP_TEXT)].map(item => [item.id, item]));
export const helpBlock = id => BLOCKS.get(id);
export const isHelp = id => BLOCKS.has(id);
/** 사람이 다쳤거나 위험할 수 있는 일: 119·112 뒤에 상품, 가격, 취소 규정을 붙이지 않는다. */
export const IN_DANGER = new Set(['INFO-6', 'HELP-1', 'HELP-4', 'HELP-9', 'HELP-10']);

const rx = (...parts) => new RegExp(parts.join('|'), 'iu');
const PERSON_EN = "(?:son|daughter|child|children|kid|kids|baby|toddler|boy|girl|husband|wife|mother|mom|mum|father|dad|friend|grandmother|grandma|grandfather|grandpa|sister|brother)";
// "My son has lost his passport" is about the passport: a thing between the person and the word, or a person's thing after it, is no missing person.
const HIS_THING = '(?! (?:his|her|their|my|our|your|the|a|an|some|two)\\b(?! way\\b))';
const THING_KO = '(?:폰|핸드폰|가방|지갑|여권|카메라|에어팟|목도리|안경|노트북|짐|캐리어|외투|모자|옷|물건|신발|인형|장난감|표|카드|돈|우산|약)';
const NO_THING_KO = `(?:(?!${THING_KO}|(?<!길)[을를]|[가-힣](?:이|가) ).){0,8}`;
const THING_CJK = '(?:パスポート|財布|携帯|スマホ|カバン|かばん|鞄|バッグ|カメラ|傘|荷物|靴|帽子|おもちゃ|护照|護照|手机|手機|钱包|錢包|包|行李|东西|東西|鞋|帽|玩具|相机|相機|眼镜|眼鏡|卡)';
const WORDS = [
  ['INFO-6', rx('\\b(?:there (?:was|is)|we felt|just felt) an? (?:earthquake|tremor)\\b', '지진(?:이)? ?(?:났|나서|일어|느)', '地震(?:が|です)', '地震了|有地震',
    '\\bon fire\\b|\\bthere(?: is|\'s) (?:a )?(?:fire|smoke)\\b|\\bsmoke (?:from|coming)\\b', '불이? ?(?:났|나서|나고|붙었|붙어)|화재(?:가)? ?(?:났|발생|나서)|연기가 ?(?:나|났|가득|자욱|들어)', '火事(?:です|に|が)|火災|燃えて|煙が', '着火|起火了|失火|火灾|火災|冒烟|冒煙')],
  ['HELP-9', rx(
    '\\b(?:driver|guide|he|she|man|someone|somebody)\\b.{0,30}\\b(?:touch(?:ed|ing)|grop(?:ed|ing)|grabb(?:ed|ing)|kiss(?:ed|ing)|hit|slapp(?:ed|ing)|threaten\\w*|harass\\w*)\\b(?! by)(?: (?:me|us|my|our)\\b)', '\\b(?:sexual(?:ly)?|harass(?:ed|ing|ment)|molest\\w*|threaten(?:ed|ing|s)|stalk(?:ed|ing))\\b',
    '\\bdriver\\b.{0,25}\\b(?:drunk|been drinking|smells? of (?:alcohol|drink)|alcohol|falling asleep|asleep|dozing)\\b', '\\bdriv(?:er|ing|es)\\b.{0,25}\\b(?:dangerous(?:ly)?|reckless(?:ly)?|like crazy|way too fast)\\b', '\\b(?:with|has|have) a (?:knife|gun)\\b',
    '(?:기사|가이드|남자|사람|직원).{0,14}(?:만졌|만지|더듬|껴안|때렸|때리|위협|협박|술 ?냄새|술(?:을)? ?(?:마신|마셨|먹)|취했|취한|졸고|졸면서|졸음)', '성희롱|성추행|추행|협박|위협|난폭 ?운전|음주 ?운전|(?:너무|엄청|정말)? ?난폭하게|위험하게 ?운전|흉기',
    '(?:ドライバー|運転手|ガイド|男).{0,14}(?:触ら|触られ|殴|脅|酒臭|お酒|居眠り)', '体を触|セクハラ|痴漢|脅[さしかす迫]|運転が(?:乱暴|荒|危)|危険な運転|飲酒運転|刃物|ナイフ',
    '(?:司机|司機|导游|導遊|男人|有人).{0,12}(?:摸|骚扰|騷擾|打我|威胁|威脅|喝酒|喝了酒|酒味|打瞌睡|睡着)', '性骚扰|性騷擾|猥亵|猥褻|威胁|威脅|酒驾|酒駕|危险驾驶|危險駕駛|开(?:车|得)?太快.{0,6}危险|拿着?刀')],
  ['HELP-4', rx(
    `\\b(?:lost|can(?:'|’)?t find|can ?not find|missing|disappeared|got separated from|separated from)\\b.{0,20}\\b${PERSON_EN}\\b(?!'s)`, `\\b${PERSON_EN}\\b.{0,24}\\b(?:is|are|has|have|went|got|gone)\\b.{0,8}\\b(?:(?:missing|lost)\\b${HIS_THING}|(?:disappeared|gone(?! (?:through|to|into|back|out|for)))\\b)`,
    `(?:아이|아들|딸|애기|아기|애가|남편|아내|와이프|어머니|엄마|아버지|아빠|친구|일행|할머니|할아버지|동생|언니|오빠|누나|형)(?:가|이|를|을|랑|하고|들이)? ?${NO_THING_KO}(?:안 ?보여|안 ?보이|없어졌|없어지|사라졌|사라지|잃어버|실종|못 ?찾|놓쳤)`,
    `はぐれ|迷子|行方不明|(?:子供|子ども|こども|息子|娘|夫|妻|母|父|友達|友人)(?:(?!${THING_CJK}|の(?!姿)).){0,8}(?:いなくな|見つか[らり]|見当た[らり])`,
    `走散|走丢|走丟|走失|失踪|失蹤|(?:孩子|小孩|儿子|兒子|女儿|女兒|老公|老婆|妈妈|媽媽|爸爸|朋友|宝宝)(?:(?!${THING_CJK}|的).){0,6}(?:不见|不見|找不到了|丢了|丟了)|找不到.{0,4}(?:孩子|小孩|儿子|兒子|女儿|女兒|老公|老婆|妈妈|媽媽|爸爸|朋友)(?!的)`)],
  ['HELP-1', rx(
    '\\b(?:car|van|bus|vehicle|driver|we|taxi)\\b.{0,24}\\b(?:crash(?:ed)?|collision|been hit|was hit|got hit|hit (?:a|another|the) (?:car|van|bus|truck|bike|wall|pole|person)|rear[- ]?ended)\\b', '\\b(?:car|traffic|road|van|bus) (?:accident|crash)\\b', '\\b(?:had|been in|was in|were in|am in|are in) an accident\\b',
    '교통 ?사고|접촉 ?사고|추돌|(?:차|차량|밴|버스)(?:가|이|는)? ?.{0,8}사고 ?(?:났|나서|가 ?났)|(?:차|버스|트럭)(?:에|와|랑|하고) ?(?:부딪|치였|박)', '交通事故|事故に(?:遭|あ)|車.{0,8}事故|追突|衝突', '车祸|車禍|撞车|撞車|追尾|交通事故|被.{0,6}车撞|出了?事故')],
  ['HELP-3', rx(
    "\\b(?:we|i)(?:'re|’re|'m|’m| are| am| will be|'ll be|’ll be| might be| may be)? ?(?:running |going to be |about |a bit |a little )*(?:\\d+ (?:min(?:ute)?s?|hours?) )?late\\b", "\\b(?:can(?:'|’)?t|can ?not|unable to) find the (?:meeting|pick-?up) (?:point|place|spot)\\b",
    '(?:저희|저|제|우리)(?:가|는|도)? ?.{0,16}(?:늦을|늦어질|늦게 ?(?:도착|갈)|지각)|(?:만나는|만나기로 ?한|집합|픽업) ?(?:곳|장소)(?:를|을)? ?.{0,6}못 ?찾', '^(?!.*(?:ドライバー|運転手|フライト|飛行機|便が|電車)).*(?:遅れそう|遅れます|遅刻しそう)|待ち合わせ場所が.{0,6}(?:わか[らり]|分か[らり]|見つか[らり])', '我们.{0,14}(?:迟到|遲到|晚到|晚\\d+分)|我們.{0,14}(?:遲到|晚到)|找不到.{0,4}(?:集合|见面|見面|上车|上車)(?:地点|地點|点|點)')],
  ['HELP-2', rx(
    '\\b(?:car|van|bus|vehicle)\\b.{0,24}\\b(?:broke(?:n)? down|break(?:ing)? down|breakdown|won(?:\'|’)?t start|overheat\\w*|engine (?:died|stopped))\\b', '\\bflat (?:tire|tyre)\\b|\\b(?:tire|tyre) (?:burst|blew|is flat)\\b', '(?:차|차량|밴|버스)(?:가|이)? ?.{0,10}(?:고장|퍼졌|시동(?:이)? ?안)|펑크|견인',
    '(?:車|バス|バン)が?.{0,8}(?:故障|動かな|エンスト)|パンク', '(?:车|車)(?!.{0,6}(?:充电|充電|空调|空調)).{0,10}(?:抛锚|拋錨|坏了|壞了|故障|打不着|发动不了)|爆胎|轮胎.{0,4}(?:爆|没气)')],
  ['HELP-11', rx(
    '\\btaxi\\b.{0,60}\\b(?:pay|refund|reimburs\\w*|cover|cost|fare|receipt)\\b', '\\b(?:pay|refund|reimburs\\w*|cover)\\b.{0,40}\\btaxi\\b', '택시.{0,24}(?:택시비|비용|환불|돌려|보상|주시|주나|내 ?주)|택시비.{0,10}(?:환불|돌려|보상|주시|주나|내 ?주|청구)', 'タクシー代|タクシー.{0,20}(?:払って|返金|負担)', '(?:打车|打車|出租车|出租車|的士).{0,16}(?:费|費|报销|報銷|赔|賠|退)|(?:车费|車費).{0,8}(?:你们|你們|报销|付)')],
  ['HELP-7', rx(
    '\\bcharged? (?:me |us |my card )?(?:twice|two times|double)\\b|\\bdouble[- ]?charg\\w*|\\b(?:paid|payment)\\b.{0,20}\\btwice\\b', "\\b(?:no|never|not|haven(?:'|’)?t|didn(?:'|’)?t)\\b.{0,24}\\bconfirmation(?: e?-?mail)?\\b", '\\b(?:paid|payment|charged)\\b.{0,30}\\b(?:no booking|not booked)\\b',
    '두 ?번 ?(?:이나 ?)?(?:결제|빠져|나갔|청구)|(?:이중|중복) ?(?:결제|청구)|결제.{0,8}두 ?번|(?:확인|예약) ?(?:메일|이메일).{0,8}(?:안 ?(?:왔|와|옴)|못 ?받)', '二重(?:に)?(?:請求|決済|引き落)|2回(?:請求|決済|引き落)|確認メール.{0,8}(?:届(?:か|き(?:ま|てい)|いて(?:い)?(?:な|ませ))|来(?:な|ま?せ|てい?ま?せ))', '(?:扣|付|刷|收)(?:款|了|钱|錢)?.{0,3}(?:两次|兩次|2次)|重复(?:扣|付|收)|重複(?:扣|付|收)|(?:没|沒)(?:有)?收到.{0,6}(?:确认|確認|邮件|郵件)')],
  ['HELP-8', rx(
    '\\b(?:complain|complaint|unacceptable|terrible service|worst|very disappointed|disgusting)\\b', '\\b(?:driver|guide)\\b.{0,16}\\b(?:was|is|has been)\\b.{0,14}\\b(?:rude|impolite|on (?:his|her|the) phone|unfriendly)\\b', "\\bnot what we booked\\b", '\\bmissed (?:our|my|the) (?:flight|plane|train|show)\\b.{0,30}\\b(?:because|due)\\b', '\\b(?:broke|broken|damaged)\\b.{0,14}\\b(?:suitcase|luggage|bag|stroller)\\b',
    '불친절|불쾌|항의|불만|컴플레인|최악|실망|(?:캐리어|가방|유모차)(?:를|가|이)? ?.{0,6}(?:부쉈|부서|부러|망가|깨졌)|(?:기사|차).{0,12}(?:비행기|기차|공연)(?:를|을)? ?놓', '苦情|クレーム|態度が(?:悪|ひど)|最悪|不愉快|失礼な|(?:スーツケース|荷物|かばん|バッグ)が?.{0,6}(?:壊|割れ|破損)|(?:運転手|ドライバー).{0,16}乗り遅れ', '投诉|投訴|态度(?:很|太|非常)?(?:差|恶劣|不好)|態度(?:很|太)?差|太差|很失望|弄坏|弄壞|因为司机.{0,10}(?:误机|误了|没赶上|错过)')],
  ['CAR-12', rx(
    '\\b(?:left|forgot|lost)\\b.{0,24}\\b(?:phone|bag|wallet|passport|camera|airpods|headphones|scarf|jacket|coat|umbrella|glasses|laptop|luggage|suitcase|purse|backpack|ipad|charger|hat|keys?)\\b', '\\b(?:took|stole|stolen)\\b.{0,14}\\b(?:bags?|luggage|wallet|passport|phone)\\b',
    '(?:폰|휴대폰|핸드폰|가방|지갑|여권|카메라|에어팟|목도리|스카프|우산|안경|노트북|짐|캐리어|외투|모자|옷|물건)(?:을|를|이|가)? ?.{0,14}(?:(?:두고|놓고) ?(?:내|왔|온|갔)|잃어버|없어졌|분실|훔쳐|도난)|분실물', '(?:忘れ物|落とし物)|(?:財布|携帯|スマホ|カバン|かばん|バッグ|パスポート|カメラ|傘|マフラー|荷物|スーツケース).{0,10}(?:忘れ|なくし|無くし|なくなり|紛失|盗ま)', '(?:手机|手機|钱包|錢包|包|护照|護照|相机|相機|围巾|圍巾|雨伞|雨傘|眼镜|耳机|行李|东西|東西).{0,8}(?:落在|忘在|丢了|丟了|不见了|不見了|被偷|弄丢)|(?:护照|護照|钱包|手机)丢')],
  ['HELP-5', rx(
    '\\b(?:palace|museum|gondola|market|park|temple|place|island|tower|cafe|restaurant|it|observatory|cable car|sight)\\b.{0,12}\\b(?:is|was|are) closed\\b(?=.{0,30}(?:now|here|today|what))', '(?:문(?:을|이)? ?(?:닫았|닫혔|닫혀|안 ?열)|휴관이(?:래|라|네)|문 ?닫(?:은|힌))', '(?:閉まって(?:い)?(?:ま|る)|閉館して)', '(?:今天|到了|这里|這裡|景点|景點).{0,8}(?:关门|關門|不开|没开|沒開|闭馆|閉館)')],
  ['HELP-6', rx(
    '\\b(?:flight|plane|ferry|train)s?\\b.{0,24}\\b(?:is|was|were|been|got|are)?\\b ?.{0,6}\\bcancell?ed\\b', '(?:비행기|항공편|항공|배|기차)(?:가|이|편이)? ?.{0,8}(?:결항|취소됐|취소되|안 ?뜬)|결항', '欠航|(?:便|飛行機|フライト)が.{0,6}(?:キャンセル|運休)', '(?:航班|飞机|飛機|班机).{0,6}(?:取消|停飞|停飛)')],
  ['MEET-5', rx(
    "\\b(?:driver|van|car|guide|bus)\\b.{0,24}\\b(?:is late|(?:isn(?:'|’)?t|is not) (?:here|there|coming)|\\d+ (?:min(?:ute)?s?|hours?) late|never (?:came|showed|arrived)|(?:has(?:n(?:'|’)?t)|did(?:n(?:'|’)?t)|has not|did not|didnt|hasnt) (?:come|came|arrived?|show(?:n|ed)?|turn(?:ed)?)|no[- ]?show|left without)\\b", "\\b(?:driver|he|she)\\b.{0,20}\\b(?:not|isn(?:'|’)?t|doesn(?:'|’)?t|won(?:'|’)?t|never|didn(?:'|’)?t) (?:answer\\w*|reply\\w*|respond\\w*|pick\\w* up)\\b",
    '(?:기사|(?<![열기막첫마])차|가이드|차량)(?:님)?(?:이|가|은|는|께서)? ?.{0,14}(?:안 ?(?:와|오|왔)|안 ?보|늦|(?:전화|연락|답장)(?:을|를|이)? ?.{0,4}(?:안|못))|(?:두고|놔두고|버리고) ?(?:갔|떠났|출발)', '(?:ドライバー|運転手|車|ガイド).{0,16}(?:来ない|来ませ|来て(?:い)?(?:な|ませ)|遅れて|見つか[らり]|見当た[らり]|(?:電話|連絡).{0,4}(?:出|つなが|返))|置いて行(?:かれ|き)', '(?:司机|司機|师傅|師傅|车|車).{0,10}(?:没来|沒來|还没|還沒|不来|迟到|遲到|不接|联系不上|聯繫不上|没有?回|沒有?回)|把我们丢下|把我們丟下')],
];
// "만약 차가 고장 나면요?"는 지금 일이 아니다. 위험한 일만 빼고 AI 가 고른 답을 그대로 쓴다.
const SUPPOSED = /\b(?:if|in case|what happens when|would|usually|ever|do you have|to bring)\b|(?:하|되|나|늦으|오시|오|닫으|닫혔으|뜨|늦으시)면(?:요| ?어떻| ?어떡|[ ?？,]|$)|만약|혹시라도|(?:たら|れば|場合|なら)|如果|万一|假如|要是/iu;
const plain = text => String(text || '').normalize('NFKC').replace(/[‘’\u0060]/g, "'");
const SWELLS = /swell|swollen|hives|throat .{0,14}(?:clos|tight)|anaphyla|allergic (?:reaction|shock)|알레르기 ?(?:반응|쇼크|증상|가 ?(?:올라|났|생겼|심))|두드러기|(?:목|얼굴|혀|입술)(?:이|가|도)? ?.{0,6}(?:부었|부어|붓|조여)|腫れ|じんましん|蕁麻疹|アナフィラ|アレルギー(?:反応|症状|発作)|[肿腫]|荨麻疹|蕁麻疹|过敏(?:反应|性休克|发作|了)|過敏(?:反應|性休克|發作|了)/iu;
/** 다치거나 아플 수 있다고 이미 본 글에서: 음식 뒤에 붓거나 두드러기가 난 말이면 알레르기 글이다. */
export const allergyNow = text => SWELLS.test(plain(text));
// "If there is an accident, does the insurance cover us?" is a question. One word that it has happened, and it is an accident again.
const IF_ACCIDENT = /\b(?:if|in case of|what happens (?:if|when))\b.{0,30}\baccident\b|사고(?:가|를)? ?(?:나|당하|생기)면|事故.{0,8}(?:たら|れば|場合|とき)|(?:如果|万一|萬一|要是).{0,12}(?:事故|车祸|車禍)/iu;
const COVER = /insur|\bcover|보험|보상|보장|保険|補償|保险|保險|赔|賠/iu;
const HAPPENED = /\b(?:had|was|were|been|just|hurt|injured|bleeding)\b|났(?:어|습|는|다)|다쳤|다친|방금|遭い|遭った|起き(?:た(?!ら)|ました(?!ら))|怪我|けが|刚才|剛才|发生了|發生了|出了|受伤|受傷/iu;
export const asksAboutCover = text => { const own = plain(text); return IF_ACCIDENT.test(own) && COVER.test(own) && !HAPPENED.test(own); };
/** The same words without the accident that has not happened: the lists for hurt people then read only the rest. */
export const withoutIfAccident = text => (asksAboutCover(text) ? plain(text).replace(/(?:교통|차량?|접촉|추돌)? ?사고|(?:交通)?事故|车祸|車禍|\b(?:car |traffic )?accident\b/giu, ' ') : String(text || ''));
const LATER = /\byesterday\b|\blast (?:night|week|month|time)\b|어제|그제|지난|昨日|先日|昨天|前天|上次/iu;
const TOOK_TAXI = /\b(?:took|taken|had to (?:take|get)|paid for|got|called)\b.{0,16}\btaxi\b|택시(?:를|로)? ?.{0,8}(?:탔|탄|타고 ?(?:왔|갔|와|가)|불렀|잡았)|タクシー(?:に|で|を).{0,8}(?:乗った|乗りました|行きました|来ました|使い)|(?:打|坐|叫)了.{0,4}(?:车|車|的)/iu;
export const inThePast = text => LATER.test(plain(text));
const ARRIVED = /\b(?:driver|van|car|guide) (?:is|has|'s)(?: (?:already|now|just))? (?:here|arrived)\b(?! ?\?)|(?:기사|가이드|차)(?:님)?(?:이|가|은|는|께서)? ?(?:벌써 ?|방금 ?)?(?:왔어요|왔습니다|왔는데|오셨어요|오셨는데|도착했|도착하셨)(?! ?\?)|(?:ドライバー|運転手|車)(?:さん)?[はがも](?:もう)?(?:来ました|到着しました|着きました)(?!か)|(?:司机|司機|师傅|師傅|车|車)(?:已经|已經)?(?:来了|來了|到了)(?![吗嗎])/iu;
/** "The driver is here. Where do we meet?": nobody waits for a driver who has come. */
export const driverArrived = text => ARRIVED.test(plain(text));
const LONG_WAIT = /\b(?:been|(?:i|we)(?:'?m|'?re| am| are)) (?:still )?waiting\b.{0,40}\b(?:\d+|an?|half|over|two|three) ?.{0,8}\b(?:min(?:ute)?s?|hours?)\b|\d+ ?(?:분|시간) ?(?:째|넘게|동안|이나) ?.{0,8}기다(?:리고|려요|렸|립니다|리는 ?(?:중|데))|\d+(?:分|時間)(?:も|以上|ほど|くらい)?.{0,4}待って(?:い)?(?:ます|る)(?!か)|等了.{0,5}(?:分钟|分鐘|小时|小時)/iu;
/** "We have been waiting at the airport for 30 minutes": names no driver, and still waits for ours. A late flight is no such wait. */
export const waitsLong = text => LONG_WAIT.test(plain(text)) && !/flight|plane|비행기|항공|연착|飛行機|フライト|航班|飞机|飛機/iu.test(plain(text));
/** The driver has not come today, whatever else stands beside it (a complaint, a taxi). took = the guest already sat in a taxi. */
export function driverMissing(text) {
  const own = plain(text);
  return WORDS.at(-1)[1].test(own) && !SUPPOSED.test(own.replace(/\bwould\b/gi, '')) && !LATER.test(own) ? { took: TOOK_TAXI.test(own) } : null;
}
export const KEEP_RECEIPT = {
  ko: '택시를 타시면 영수증을 보관해 주세요. 그 비용은 담당자가 확인한 뒤 답변드리겠습니다.',
  en: 'If you take a taxi, please keep the receipt. Our team will check that cost and get back to you.',
  ja: 'タクシーをご利用の場合は、領収書を保管してください。その費用は担当者が確認のうえお答えします。',
  zh: '如果您乘坐出租车，请保留收据。这笔费用由工作人员确认后答复您。',
};
/** 손님 말에서 찾은 상황의 번호, 없으면 빈 글. 위험한 일부터 본다. */
export function helpByWords(text) {
  const own = plain(text);
  for (const [id, words] of WORDS) if (words.test(own) && !(id === 'HELP-1' && asksAboutCover(own)) && (IN_DANGER.has(id) || !SUPPOSED.test(own))) return id;
  return '';
}
