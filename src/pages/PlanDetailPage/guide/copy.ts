// 하루 안내 화면의 글(네 언어). 아이가 읽는 쉬운 말로 짧게 쓴다. 단추는 영어 18자 안.
import type { GuideLang } from './types';

/** 크게 보이는 낱말은 디자인이라 모든 언어에서 영어 대문자다. 뜻은 GUIDE_COPY 의 eatWord 등에 있다. */
export const GUIDE_BIG_WORDS = { eat: 'EAT', cafe: 'CAFE', taxi: 'TAXI', train: 'TRAIN', plane: 'PLANE', bus: 'BUS' } as const;

export interface GuideCopy {
  startHere: string;
  next: string;
  imHere: string;
  tapWhenThere: string;
  allDone: string;
  closeTheDay: string;
  whatADay: string;
  dayOf: (n: number, total: number) => string;
  prevDay: string;
  nextDay: string;
  dayBoard: string;
  noPlaces: string;
  // 길
  walk: string;
  ride: string;
  minutes: (n: number) => string;
  hours: (h: number, m: number) => string;
  /** 짐작한 시간·시각 앞뒤에 붙인다. about(minutes(12)) */
  about: (text: string) => string;
  walkWithMap: string;
  transitWithMap: string;
  naverMap: string;
  googleMaps: string;
  takeTaxi: string;
  showDriver: string;
  driverTakesYou: string;
  trainTo: (city: string) => string;
  planeTo: (city: string) => string;
  busTo: (city: string) => string;
  exit: (no: string) => string;
  backToStay: string;
  yourStay: string;
  noRoute: string;
  /** 가린 식당: 갈 곳을 손님이 고른다. */
  pickMeal: string;
  /** 기차를 타러 역으로. */
  goTo: (name: string) => string;
  showWay: string;
  // 큰 영어 낱말의 뜻
  eatWord: string;
  cafeWord: string;
  trainWord: string;
  // 장소
  seeLabel: string;
  doLabel: string;
  stayLabel: string;
  /** stayLabel 옆에 놓는 값. */
  stayUntil: (time: string) => string;
  more: string;
  tipLabel: string;
  entryLabel: string;
  free: string;
  bookLabel: string;
  bookFirst: string;
  mealLabel: string;
  mealCost: string;
  hoursLabel: string;
  checkHours: string;
  checkLabel: string;
  unverified: string;
  /** 첫 화면에 바로 보이는 짧은 주의. */
  askStaff: string;
  /** 식이 이야기가 적힌 글의 이름과, 그것을 읽으라는 첫 화면의 말. */
  planSays: string;
  foodNote: string;
  notHalalCertified: string;
  notVeganPlace: string;
  notChecked: string;
  sayThis: string;
  unnamed: string;
  // 그 밖
  allDetails: string;
  yourPhoto: string;
  offline: string;
  /** 화면 안 지도. */
  map: {
    you: string;
    showMe: string;
    looking: string;
    apps: string;
    bigger: string;
    smaller: string;
    near: string;
    walkTo: (name: string) => string;
    /** 택시에 탄 뒤 어디쯤인지 본다. */
    ridingMap: string;
    denied: string;
    unable: string;
    /** 위의 두 말 뒤에 붙는다. 진짜 길이 그려졌을 때와 어림 점선일 때. */
    follow: string;
    dotted: string;
    hideMe: string;
    slow: string;
    far: string;
  };
  photoFailed: string;
  photoNotKept: string;
  aria: {
    guide: string;
    stamped: (name: string) => string;
    openMap: (app: string, name: string) => string;
    openTaxi: (name: string) => string;
    openMore: (name: string) => string;
    addPhoto: (name: string) => string;
    removePhoto: (name: string) => string;
    back: string;
    closePanel: string;
    newTab: string;
  };
}

export const GUIDE_COPY: Record<GuideLang, GuideCopy> = {
  en: {
    startHere: 'Start here',
    next: 'Next',
    imHere: "I'm here",
    tapWhenThere: 'Tap when you get there',
    allDone: 'All done!',
    closeTheDay: 'Finish the day',
    whatADay: 'What a day!',
    dayOf: (n, total) => `Day ${n} of ${total}`,
    prevDay: 'Day before',
    nextDay: 'Next day',
    dayBoard: "Today's list",
    noPlaces: 'No stops planned today.',
    walk: 'Walk',
    ride: 'Subway or bus',
    minutes: (n) => `${n} min`,
    hours: (h, m) => (m ? `${h} h ${m} min` : `${h} h`),
    about: (text) => `about ${text}`,
    walkWithMap: 'Walk with the map',
    transitWithMap: 'Go with the map',
    naverMap: 'Naver Map',
    googleMaps: 'Google Maps',
    takeTaxi: 'Take a taxi',
    showDriver: 'Show the driver',
    driverTakesYou: 'Your driver takes you there',
    trainTo: (city) => `Train to ${city}`,
    planeTo: (city) => `Plane to ${city}`,
    busTo: (city) => `Bus to ${city}`,
    exit: (no) => `Exit ${no}`,
    backToStay: 'Back to your stay',
    yourStay: 'Your stay',
    noRoute: 'Open the map to find the way',
    pickMeal: 'Choose a place to eat',
    goTo: (name) => `Go to ${name}`,
    showWay: 'Show the way',
    eatWord: 'Eat',
    cafeWord: 'Cafe',
    trainWord: 'Train',
    seeLabel: 'See',
    doLabel: 'Do',
    stayLabel: 'Stay',
    stayUntil: (time) => `until ${time}`,
    more: 'More',
    tipLabel: 'Tip',
    entryLabel: 'Ticket',
    free: 'Free',
    bookLabel: 'Book',
    bookFirst: 'Book before you go',
    mealLabel: 'Meal',
    mealCost: 'Meal cost is separate',
    hoursLabel: 'Hours',
    checkHours: 'Please check opening hours with the venue before visiting',
    checkLabel: 'Please check',
    unverified: 'Not found in our verified restaurant database. Please double-check the address before visiting.',
    askStaff: 'Allergy or diet? Ask the staff before you order.',
    planSays: 'Written in your plan, not checked by us',
    foodNote: 'Read the food note in More, and ask the staff first.',
    notHalalCertified: 'Halal is not confirmed here. Ask the staff first.',
    notVeganPlace: 'Not confirmed as a vegan place. Ask about every dish.',
    notChecked: 'We have not checked this place. Look at the address again.',
    sayThis: 'Can\'t eat something? Show the staff',
    unnamed: 'Unnamed stop',
    allDetails: 'See the full plan',
    yourPhoto: 'Your photo',
    offline: "No internet. You can still see today's plan.",
    map: {
      you: 'Me', showMe: 'Show me', looking: 'Looking...', apps: 'Map apps', bigger: 'Bigger map', smaller: 'Smaller map', near: "You're here! Tap", walkTo: (name) => `Walk to ${name}`, ridingMap: 'Where are we?',
      denied: 'Your location is off.', unable: "This phone can't show where you are.", follow: 'Just follow the line.', dotted: 'The dotted line only shows the way to face. Use a map app for the streets.', hideMe: 'Stop showing me', slow: 'Still looking for you. It works better outside.',
      far: "You're not near here yet. Your dot will show when you get closer.",
    },
    photoFailed: 'That photo did not open. Try another one.',
    photoNotKept: 'This photo stays only until you close this page.',
    aria: {
      guide: 'Day guide',
      stamped: (name) => `${name}, visited`,
      openMap: (app, name) => `Open ${app} for ${name}`,
      openTaxi: (name) => `Show ${name} in Korean to a taxi driver`,
      openMore: (name) => `More about ${name}`,
      addPhoto: (name) => `Add your photo of ${name}`,
      removePhoto: (name) => `Remove your photo of ${name}`,
      back: 'Go back',
      closePanel: 'Close',
      newTab: 'Opens in a new window',
    },
  },
  ko: {
    startHere: '여기서 시작',
    next: '다음',
    imHere: '도착했어요',
    tapWhenThere: '도착하면 눌러요',
    allDone: '다 했어요!',
    closeTheDay: '하루 마치기',
    whatADay: '멋진 하루였어요!',
    dayOf: (n, total) => `${total}일 중 ${n}일째`,
    prevDay: '전날',
    nextDay: '다음 날',
    dayBoard: '오늘 갈 곳',
    noPlaces: '오늘은 정해진 곳이 없어요.',
    walk: '걷기',
    ride: '지하철이나 버스',
    minutes: (n) => `${n}분`,
    hours: (h, m) => (m ? `${h}시간 ${m}분` : `${h}시간`),
    about: (text) => `약 ${text}`,
    walkWithMap: '지도 보며 걷기',
    transitWithMap: '지도 보며 가기',
    naverMap: '네이버 지도',
    googleMaps: '구글 지도',
    takeTaxi: '택시 타기',
    showDriver: '기사님께 보여 주기',
    driverTakesYou: '기사님이 데려다줘요',
    trainTo: (city) => `기차로 ${city}까지`,
    planeTo: (city) => `비행기로 ${city}까지`,
    busTo: (city) => `버스로 ${city}까지`,
    exit: (no) => `${no}번 출구`,
    backToStay: '숙소로 돌아가기',
    yourStay: '숙소',
    noRoute: '지도를 열어 길을 찾아요',
    pickMeal: '먹을 곳을 골라요',
    goTo: (name) => `${name} 가기`,
    showWay: '가는 길 보기',
    eatWord: '먹기',
    cafeWord: '카페',
    trainWord: '기차',
    seeLabel: '보기',
    doLabel: '하기',
    stayLabel: '머물기',
    stayUntil: (time) => `${time}까지`,
    more: '더 보기',
    tipLabel: '도움말',
    entryLabel: '입장료',
    free: '무료',
    bookLabel: '예약',
    bookFirst: '가기 전에 예약하세요',
    mealLabel: '식사',
    mealCost: '식사비 별도',
    hoursLabel: '영업시간',
    checkHours: '영업시간은 방문 전 매장에 확인해 주세요',
    checkLabel: '꼭 확인하세요',
    unverified: '검증된 맛집 DB에서 확인되지 않았습니다. 방문 전 주소를 꼭 재확인해 주세요.',
    askStaff: '알레르기나 못 먹는 것이 있으면 주문 전에 직원에게 물어보세요.',
    planSays: '플랜에 적힌 글 (저희가 확인한 것은 아니에요)',
    foodNote: '더 보기에 있는 음식 글을 읽고, 먼저 직원에게 물어보세요.',
    notHalalCertified: '할랄 인증은 확인되지 않았어요. 먼저 직원에게 물어보세요.',
    notVeganPlace: '비건 전문점으로 확인된 곳이 아니에요. 음식마다 재료를 물어보세요.',
    notChecked: '저희가 확인하지 못한 곳이에요. 주소를 다시 살펴보세요.',
    sayThis: '못 먹는 것이 있으면 직원에게 보여 주세요',
    unnamed: '이름 없는 장소',
    allDetails: '전체 일정 보기',
    yourPhoto: '내 사진',
    offline: '인터넷이 끊겼어요. 오늘 일정은 볼 수 있어요.',
    map: {
      you: '나', showMe: '내 위치 보기', looking: '찾는 중', apps: '지도 앱', bigger: '지도 크게 보기', smaller: '지도 작게 보기', near: '다 왔어요! 눌러요', walkTo: (name) => `${name}까지 걸어요`, ridingMap: '어디쯤 왔나요?',
      denied: '위치가 꺼져 있어요.', unable: '이 폰에서는 내 위치를 볼 수 없어요.', follow: '그려진 길을 따라가면 돼요.', dotted: '점선은 어느 쪽인지만 알려 줘요. 골목길은 지도 앱을 눌러 보세요.', hideMe: '내 위치 끄기', slow: '아직 찾고 있어요. 건물 밖에서 더 잘 돼요.',
      far: '아직 멀리 있어요. 가까이 오면 점이 보여요.',
    },
    photoFailed: '그 사진은 열리지 않아요. 다른 사진을 골라 주세요.',
    photoNotKept: '이 사진은 이 화면을 닫을 때까지만 보여요.',
    aria: {
      guide: '하루 안내',
      stamped: (name) => `${name}, 다녀옴`,
      openMap: (app, name) => `${app}에서 ${name} 열기`,
      openTaxi: (name) => `택시 기사님께 ${name} 보여 주기`,
      openMore: (name) => `${name} 더 보기`,
      addPhoto: (name) => `${name}에 내 사진 넣기`,
      removePhoto: (name) => `${name}의 내 사진 빼기`,
      back: '뒤로 가기',
      closePanel: '닫기',
      newTab: '새 창에서 열려요',
    },
  },
  ja: {
    startHere: 'ここからスタート',
    next: '次',
    imHere: '着いたよ',
    tapWhenThere: '着いたら押してね',
    allDone: 'ぜんぶ完了！',
    closeTheDay: '今日を終える',
    whatADay: 'すてきな一日！',
    dayOf: (n, total) => `${n}日目／全${total}日`,
    prevDay: '前の日',
    nextDay: '次の日',
    dayBoard: '今日行くところ',
    noPlaces: '今日行くところは決まっていません。',
    walk: '歩く',
    ride: '地下鉄かバス',
    minutes: (n) => `${n}分`,
    hours: (h, m) => (m ? `${h}時間${m}分` : `${h}時間`),
    about: (text) => `約${text}`,
    walkWithMap: '地図を見て歩く',
    transitWithMap: '地図を見て行く',
    naverMap: 'NAVERマップ',
    googleMaps: 'Googleマップ',
    takeTaxi: 'タクシーに乗る',
    showDriver: '運転手さんに見せる',
    driverTakesYou: 'ドライバーがお連れします',
    trainTo: (city) => `電車で${city}へ`,
    planeTo: (city) => `飛行機で${city}へ`,
    busTo: (city) => `バスで${city}へ`,
    exit: (no) => `${no}番出口`,
    backToStay: '宿にもどる',
    yourStay: '宿泊先',
    noRoute: '地図を開いて道をさがそう',
    pickMeal: '食べるお店を選ぼう',
    goTo: (name) => `${name}へ行く`,
    showWay: '行き方を見る',
    eatWord: '食べる',
    cafeWord: 'カフェ',
    trainWord: '電車',
    seeLabel: '見る',
    doLabel: 'する',
    stayLabel: '滞在',
    stayUntil: (time) => `${time}まで`,
    more: 'もっと見る',
    tipLabel: 'ヒント',
    entryLabel: '入場料',
    free: '無料',
    bookLabel: '予約',
    bookFirst: '行く前に予約してください',
    mealLabel: '食事',
    mealCost: '食事代は別',
    hoursLabel: '営業時間',
    checkHours: '営業時間は訪問前に店舗へご確認ください',
    checkLabel: '確認してください',
    unverified: '当社の検証済みレストランDBで確認できませんでした。訪問前に住所を再確認してください。',
    askStaff: 'アレルギーや食べられないものがあれば、注文の前に店員さんに聞いてください。',
    planSays: 'プランに書かれた文（未確認）',
    foodNote: '「もっと見る」の食事のメモを読んで、先にスタッフに聞いてください。',
    notHalalCertified: 'ハラール認証は確認できていません。先に店員さんに聞いてください。',
    notVeganPlace: 'ヴィーガン専門店とは確認できていません。料理ごとに材料を聞いてください。',
    notChecked: '私たちが確認できていない店です。住所をもう一度見てください。',
    sayThis: '食べられない時は店員さんに見せてね',
    unnamed: '名称不明',
    allDetails: '全部の予定を見る',
    yourPhoto: 'あなたの写真',
    offline: 'インターネットがありません。今日の予定は見られます。',
    map: {
      you: 'わたし', showMe: '今いる場所', looking: 'さがし中', apps: '地図アプリ', bigger: '地図を大きく', smaller: '地図を小さく', near: '着いたよ！押してね', walkTo: (name) => `${name}まで歩く`, ridingMap: '今どのあたり？',
      denied: '位置情報がオフです。', unable: 'このスマホでは今いる場所を表示できません。', follow: '線のとおりに進んでね。', dotted: '点線はだいたいの方向です。くわしい道は地図アプリで見てね。', hideMe: '位置表示を止める', slow: 'まださがしています。建物の外のほうがうまくいきます。',
      far: 'まだ遠くにいます。近づくと点が出ます。',
    },
    photoFailed: 'その写真は開けませんでした。別の写真を選んでね。',
    photoNotKept: 'この写真は、この画面を閉じるまでしか残りません。',
    aria: {
      guide: '一日ガイド',
      stamped: (name) => `${name}、訪問済み`,
      openMap: (app, name) => `${app}で${name}を開く`,
      openTaxi: (name) => `タクシーの運転手さんに${name}を韓国語で見せる`,
      openMore: (name) => `${name}をもっと見る`,
      addPhoto: (name) => `${name}に自分の写真を入れる`,
      removePhoto: (name) => `${name}の自分の写真を外す`,
      back: 'もどる',
      closePanel: 'とじる',
      newTab: '新しい画面で開きます',
    },
  },
  zh: {
    startHere: '从这里开始',
    next: '下一个',
    imHere: '我到了',
    tapWhenThere: '到了就点一下',
    allDone: '全部完成！',
    closeTheDay: '结束今天',
    whatADay: '真棒的一天！',
    dayOf: (n, total) => `第${n}天，共${total}天`,
    prevDay: '前一天',
    nextDay: '后一天',
    dayBoard: '今天要去的地方',
    noPlaces: '今天没有安排地点。',
    walk: '步行',
    ride: '地铁或公交',
    minutes: (n) => `${n}分钟`,
    hours: (h, m) => (m ? `${h}小时${m}分钟` : `${h}小时`),
    about: (text) => `约${text}`,
    walkWithMap: '看地图走过去',
    transitWithMap: '看地图坐车去',
    naverMap: 'NAVER地图',
    googleMaps: '谷歌地图',
    takeTaxi: '坐出租车',
    showDriver: '给司机看',
    driverTakesYou: '司机会送您过去',
    trainTo: (city) => `坐火车去${city}`,
    planeTo: (city) => `坐飞机去${city}`,
    busTo: (city) => `坐大巴去${city}`,
    exit: (no) => `${no}号出口`,
    backToStay: '回住处',
    yourStay: '住处',
    noRoute: '打开地图找路',
    pickMeal: '选一家吃饭的地方',
    goTo: (name) => `去${name}`,
    showWay: '看看怎么走',
    eatWord: '吃饭',
    cafeWord: '咖啡馆',
    trainWord: '火车',
    seeLabel: '看',
    doLabel: '玩',
    stayLabel: '停留',
    stayUntil: (time) => `到${time}`,
    more: '更多',
    tipLabel: '小提示',
    entryLabel: '门票',
    free: '免费',
    bookLabel: '预约',
    bookFirst: '去之前请先预约',
    mealLabel: '用餐',
    mealCost: '餐费另计',
    hoursLabel: '营业时间',
    checkHours: '营业时间请在前往之前向店铺确认',
    checkLabel: '请确认',
    unverified: '未在我们验证过的餐厅数据库中找到，请在前往前再次确认地址。',
    askStaff: '有过敏或忌口的话，点餐前请先问店员。',
    planSays: '行程里写的说明（未经我们核实）',
    foodNote: '请先看“更多”里的饮食说明，再问工作人员。',
    notHalalCertified: '这里的清真认证尚未确认，请先问店员。',
    notVeganPlace: '尚未确认是纯素餐厅，每道菜都请问清食材。',
    notChecked: '这家店我们没有核实过，请再看一下地址。',
    sayThis: '有忌口的话，请给店员看',
    unnamed: '未命名地点',
    allDetails: '查看完整行程',
    yourPhoto: '你的照片',
    offline: '没有网络。今天的行程还可以看。',
    map: {
      you: '我', showMe: '我在哪里', looking: '正在找', apps: '地图应用', bigger: '放大地图', smaller: '缩小地图', near: '到了！点这里', walkTo: (name) => `走到${name}`, ridingMap: '现在到哪儿了？',
      denied: '定位没有打开。', unable: '这部手机无法显示你的位置。', follow: '跟着地图上的线走就行。', dotted: '虚线只表示大概方向。具体怎么走，请看地图应用。', hideMe: '关闭定位', slow: '还在找你的位置。到室外会更快。',
      far: '你离这里还远。走近了就会出现圆点。',
    },
    photoFailed: '这张照片打不开，请换一张。',
    photoNotKept: '关闭本页后，这张照片就不会保留。',
    aria: {
      guide: '每日指南',
      stamped: (name) => `${name}，已去过`,
      openMap: (app, name) => `用${app}打开${name}`,
      openTaxi: (name) => `用韩语给出租车司机看${name}`,
      openMore: (name) => `更多关于${name}`,
      addPhoto: (name) => `添加你在${name}的照片`,
      removePhoto: (name) => `移除你在${name}的照片`,
      back: '返回',
      closePanel: '关闭',
      newTab: '在新窗口打开',
    },
  },
};

// 한 줄 귀띔: 한 해 내내 맞는 말만(분수처럼 철이 있는 것은 "있다"고만). 별칭은 띄어쓰기를 뺀 글로 똑같을 때만 맞춘다.
const WHISPERS: { names: string[]; text: Record<GuideLang, string> }[] = [
  { names: ['경복궁'], text: { en: "A king's big old palace", ko: '옛날 임금님이 살던 큰 궁', ja: '昔の王さまの大きな宮殿', zh: '从前国王住的大宫殿' } },
  { names: ['북촌한옥마을', '북촌'], text: { en: 'People live here. Walk softly', ko: '사람이 사는 동네, 조용조용', ja: '人が暮らす町。静かに歩こう', zh: '这里有人住，请轻声走' } },
  { names: ['인사동', '인사동거리', '인사동길'], text: { en: 'Look for paper and tea', ko: '한지와 찻집을 찾아봐요', ja: '韓紙とお茶の店をさがそう', zh: '找找韩纸和茶馆' } },
  { names: ['광장시장'], text: { en: 'An old market full of snacks', ko: '먹을거리가 가득한 오래된 시장', ja: '食べ物いっぱいの古い市場', zh: '满是小吃的老市场' } },
  { names: ['명동', '명동거리', '명동쇼핑거리'], text: { en: 'Shops, shops and more shops', ko: '가게가 정말 많은 거리', ja: 'お店がずらりと並ぶ通り', zh: '到处都是商店的街' } },
  { names: ['반포대교달빛무지개분수', '반포대교무지개분수', '한강반포대교무지개분수', '반포대교분수', '달빛무지개분수'], text: { en: 'A bridge with a fountain on it', ko: '분수가 달린 다리', ja: '噴水がついている橋', zh: '装着喷泉的大桥' } },
  { names: ['창덕궁', '창덕궁후원', '창덕궁과후원'], text: { en: 'A palace with a secret garden', ko: '비밀 정원이 있는 궁', ja: '秘密の庭がある宮殿', zh: '有秘密花园的宫殿' } },
  { names: ['남산서울타워', 'N서울타워', '엔서울타워', '남산타워', '서울타워'], text: { en: 'See the city from up high', ko: '높은 곳에서 서울을 봐요', ja: '高いところから街を見よう', zh: '从高处看城市' } },
  { names: ['홍대', '홍대거리', '홍대입구거리', '홍대걷고싶은거리'], text: { en: 'Listen for street music', ko: '거리 음악에 귀 기울여 봐요', ja: '通りの音楽に耳をすまそう', zh: '听听街头音乐' } },
  { names: ['익선동', '익선동한옥거리', '익선동한옥마을'], text: { en: 'Tiny lanes, old Korean houses', ko: '좁은 골목과 오래된 한옥', ja: '細い路地と古い韓屋', zh: '窄窄的小巷和老韩屋' } },
  { names: ['서울숲', '서울숲공원'], text: { en: 'A big green park to walk in', ko: '걷기 좋은 크고 푸른 공원', ja: '歩きたくなる大きな緑の公園', zh: '适合散步的绿色大公园' } },
  { names: ['해운대', '해운대해변', '해운대해수욕장', '해운대바닷가'], text: { en: 'Put your toes in the sand', ko: '모래를 발가락으로 느껴 봐요', ja: '砂を足の指で感じてみよう', zh: '用脚趾碰碰沙子吧' } },
];

/** 유명한 곳의 한 줄 귀띔. 모르는 곳은 null. */
export function placeWhisper(nameKo: string, lang: GuideLang): string | null {
  const name = String(nameKo || '').replace(/\([^)]*\)/g, '').replace(/\s+/g, '');
  const found = name ? WHISPERS.find((w) => w.names.includes(name)) : undefined;
  return found ? found.text[lang] || found.text.en : null;
}
