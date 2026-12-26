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
  stampsLabel: (n: number) => string;
  keepThisDay: string;
  dayOf: (n: number, total: number) => string;
  prevDay: string;
  nextDay: string;
  chooseDay: string;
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
  getOffAt: (station: string) => string;
  backToStay: string;
  yourStay: string;
  noRoute: string;
  showWay: string;
  // 큰 영어 낱말의 뜻
  eatWord: string;
  cafeWord: string;
  taxiWord: string;
  trainWord: string;
  // 장소
  seeLabel: string;
  doLabel: string;
  eatLabel: string;
  stayLabel: string;
  /** stayLabel 옆에 놓는 값. */
  stayUntil: (time: string) => string;
  openLabel: string;
  more: string;
  close: string;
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
  goodToTry: string;
  sayThis: string;
  saySound: string;
  sayMeaning: string;
  unnamed: string;
  // 그 밖
  allDetails: string;
  openGuide: string;
  yourPhoto: string;
  photoCredit: (name: string) => string;
  readySaveNote: string;
  offline: string;
  aria: {
    guide: string;
    dayList: string;
    openDay: (label: string) => string;
    openPlace: (name: string) => string;
    openRoad: (name: string) => string;
    markHere: (name: string) => string;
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
    stampsLabel: (n) => (n === 1 ? '1 stamp' : `${n} stamps`),
    keepThisDay: 'Keep this day',
    dayOf: (n, total) => `Day ${n} of ${total}`,
    prevDay: 'Day before',
    nextDay: 'Next day',
    chooseDay: 'Choose a day',
    dayBoard: "Today's list",
    noPlaces: 'Nothing to visit today. Rest well.',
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
    getOffAt: (station) => `Get off at ${station}`,
    backToStay: 'Back to your stay',
    yourStay: 'Your stay',
    noRoute: 'Open the map to find the way',
    showWay: 'Show the way',
    eatWord: 'Eat',
    cafeWord: 'Cafe',
    taxiWord: 'Taxi',
    trainWord: 'Train',
    seeLabel: 'See',
    doLabel: 'Do',
    eatLabel: 'Eat',
    stayLabel: 'Stay',
    stayUntil: (time) => `until ${time}`,
    openLabel: 'Open',
    more: 'More',
    close: 'Close',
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
    goodToTry: 'Good to try',
    sayThis: 'Point and say',
    saySound: 'Sounds like',
    sayMeaning: 'It means',
    unnamed: 'Unnamed stop',
    allDetails: 'See the full plan',
    openGuide: 'Open day guide',
    yourPhoto: 'Your photo',
    photoCredit: (name) => `Photo: ${name}`,
    readySaveNote: 'Your picture is ready. Save it to your phone.',
    offline: "No internet. You can still see today's plan.",
    aria: {
      guide: 'Day guide',
      dayList: 'Days of your trip',
      openDay: (label) => `Open ${label}`,
      openPlace: (name) => `Open ${name}`,
      openRoad: (name) => `Show the way to ${name}`,
      markHere: (name) => `I am at ${name}. Get a stamp`,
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
    stampsLabel: (n) => `도장 ${n}개`,
    keepThisDay: '오늘 간직하기',
    dayOf: (n, total) => `${total}일 중 ${n}일째`,
    prevDay: '전날',
    nextDay: '다음 날',
    chooseDay: '날짜 고르기',
    dayBoard: '오늘 갈 곳',
    noPlaces: '오늘은 갈 곳이 없어요. 푹 쉬세요.',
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
    getOffAt: (station) => `${station}에서 내려요`,
    backToStay: '숙소로 돌아가기',
    yourStay: '숙소',
    noRoute: '지도를 열어 길을 찾아요',
    showWay: '가는 길 보기',
    eatWord: '먹기',
    cafeWord: '카페',
    taxiWord: '택시',
    trainWord: '기차',
    seeLabel: '보기',
    doLabel: '하기',
    eatLabel: '먹기',
    stayLabel: '머물기',
    stayUntil: (time) => `${time}까지`,
    openLabel: '여는 시간',
    more: '더 보기',
    close: '닫기',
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
    goodToTry: '먹어 볼 만한 것',
    sayThis: '가리키며 말해요',
    saySound: '소리',
    sayMeaning: '뜻',
    unnamed: '이름 없는 장소',
    allDetails: '전체 일정 보기',
    openGuide: '하루 안내 열기',
    yourPhoto: '내 사진',
    photoCredit: (name) => `사진: ${name}`,
    readySaveNote: '그림이 준비됐어요. 휴대폰에 저장하세요.',
    offline: '인터넷이 끊겼어요. 오늘 일정은 볼 수 있어요.',
    aria: {
      guide: '하루 안내',
      dayList: '여행 날짜',
      openDay: (label) => `${label} 열기`,
      openPlace: (name) => `${name} 열기`,
      openRoad: (name) => `${name} 가는 길 보기`,
      markHere: (name) => `${name} 도착, 도장 받기`,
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
    stampsLabel: (n) => `スタンプ${n}個`,
    keepThisDay: '今日を残す',
    dayOf: (n, total) => `${total}日のうち${n}日目`,
    prevDay: '前の日',
    nextDay: '次の日',
    chooseDay: '日をえらぶ',
    dayBoard: '今日行くところ',
    noPlaces: '今日は行くところがありません。ゆっくり休んでね。',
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
    getOffAt: (station) => `${station}で降りる`,
    backToStay: '宿にもどる',
    yourStay: '宿泊先',
    noRoute: '地図を開いて道をさがそう',
    showWay: '行き方を見る',
    eatWord: '食べる',
    cafeWord: 'カフェ',
    taxiWord: 'タクシー',
    trainWord: '電車',
    seeLabel: '見る',
    doLabel: 'する',
    eatLabel: '食べる',
    stayLabel: 'ここに',
    stayUntil: (time) => `${time}まで`,
    openLabel: '開いている時間',
    more: 'もっと見る',
    close: 'とじる',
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
    goodToTry: 'おすすめ',
    sayThis: '指でさして言おう',
    saySound: '読み方',
    sayMeaning: '意味',
    unnamed: '名称不明',
    allDetails: '全部の予定を見る',
    openGuide: '一日ガイドを開く',
    yourPhoto: 'あなたの写真',
    photoCredit: (name) => `写真：${name}`,
    readySaveNote: '画像ができました。スマホに保存してね。',
    offline: 'インターネットがありません。今日の予定は見られます。',
    aria: {
      guide: '一日ガイド',
      dayList: '旅行の日',
      openDay: (label) => `${label}を開く`,
      openPlace: (name) => `${name}を開く`,
      openRoad: (name) => `${name}への行き方を見る`,
      markHere: (name) => `${name}に着いた。スタンプをもらう`,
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
    stampsLabel: (n) => `${n}个印章`,
    keepThisDay: '留住今天',
    dayOf: (n, total) => `第${n}天，共${total}天`,
    prevDay: '前一天',
    nextDay: '后一天',
    chooseDay: '选择日期',
    dayBoard: '今天要去的地方',
    noPlaces: '今天没有要去的地方，好好休息吧。',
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
    getOffAt: (station) => `在${station}下车`,
    backToStay: '回住处',
    yourStay: '住处',
    noRoute: '打开地图找路',
    showWay: '看看怎么走',
    eatWord: '吃饭',
    cafeWord: '咖啡馆',
    taxiWord: '出租车',
    trainWord: '火车',
    seeLabel: '看',
    doLabel: '玩',
    eatLabel: '吃',
    stayLabel: '停留',
    stayUntil: (time) => `到${time}`,
    openLabel: '开放时间',
    more: '更多',
    close: '关闭',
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
    goodToTry: '可以尝尝',
    sayThis: '指着说',
    saySound: '读音',
    sayMeaning: '意思',
    unnamed: '未命名地点',
    allDetails: '查看完整行程',
    openGuide: '打开每日指南',
    yourPhoto: '你的照片',
    photoCredit: (name) => `图片：${name}`,
    readySaveNote: '图片做好了，保存到手机吧。',
    offline: '没有网络。今天的行程还可以看。',
    aria: {
      guide: '每日指南',
      dayList: '旅行日期',
      openDay: (label) => `打开${label}`,
      openPlace: (name) => `打开${name}`,
      openRoad: (name) => `查看去${name}的路`,
      markHere: (name) => `我到${name}了，领取印章`,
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
