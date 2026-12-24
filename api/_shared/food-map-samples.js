/**
 * 맛집·카페 지도 맛보기 — 누구나 볼 수 있는 집만 둔다 (공개 저장소).
 * 🔴 유료 집은 여기에 적지 않는다. Firestore food_map_places 에만 넣는다(scripts/import-food-map.mjs).
 *
 * 글은 여러 후기에서 확인한 사실을 우리가 새로 쓴 것이다. 네이버·구글의 평점·후기·주소는 옮기지 않았다.
 * checkedAt = 근거 자료의 날짜. 값·시간을 다시 확인하면 그날로 바꾼다. 45일이 넘으면 손님 화면에서 숨는다.
 * mainFoods 는 "들어가는 큰 재료"일 뿐이다. 할랄·비건·알레르기 안전을 뜻하지 않는다.
 */
export const FOOD_MAP_SAMPLES = [
  {
    id: 'mugyodong-bugeokukjib', kind: 'restaurant', checkedAt: '2026-12-23',
    name: { ko: '무교동북어국집', en: 'Mugyodong Bugeokukjib', ja: '武橋洞プゴククチプ', zh: '武桥洞干明太鱼汤店' },
    area: { ko: '시청', en: 'City Hall', ja: '市庁', zh: '市厅' },
    why: {
      ko: '메뉴가 북어국 하나라 고를 것이 없고, 줄이 길어도 빨리 줄어요. 아침으로 좋아요.',
      en: 'One dish, nothing to choose: dried pollack soup. The line looks long but moves fast, and it opens early enough for breakfast.',
      ja: 'メニューは干しダラのスープだけ。列は長く見えても進みが早く、朝ごはんにもぴったりです。',
      zh: '只卖干明太鱼汤，不用纠结点什么。队伍看着长但走得快，很适合当早餐。',
    },
    when: {
      ko: '식사 시간 사이. 주말은 아침부터 줄이 있어 30분쯤 기다린 후기가 있어요. 평일은 5~10분이면 들어간 기록도 있어요.',
      en: 'Between meal times. On weekends there is a line even in the morning, and guests have waited about 30 minutes. Others got in within 5 to 10 minutes.',
      ja: '食事どきを外して。週末は朝から列ができ、30分ほど待ったという声があります。5〜10分で入れたという記録も。',
      zh: '避开饭点。周末早上就有人排队，有人等了约30分钟。也有人5到10分钟就进去了。',
    },
    station: { name: { ko: '시청역', en: 'City Hall Stn.', ja: '市庁駅', zh: '市厅站' }, exit: null, walkMin: null },
    order: [{ name: { ko: '북어해장국', en: 'Dried pollack soup', ja: '干しダラのスープ', zh: '干明太鱼汤' }, krw: 11000 }],
    sayKo: '북어해장국 하나 주세요',
    hours: [{ from: 1, to: 5, open: '07:00', close: '20:00' }, { from: 6, to: 7, open: '07:00', close: '15:00' }],
    mainFoods: ['fish', 'egg'], solo: true, mapQuery: '무교동북어국집',
  },
  {
    id: 'somunnan-seongsu-gamjatang', kind: 'restaurant', checkedAt: '2026-12-23',
    name: { ko: '소문난성수감자탕', en: 'Somunnan Seongsu Gamjatang', ja: 'ソムンナン聖水カムジャタン', zh: '有名的圣水土豆排骨汤' },
    area: { ko: '성수', en: 'Seongsu', ja: '聖水', zh: '圣水' },
    why: {
      ko: '24시간 여는 감자탕집이에요. 성수 카페를 돌고 든든하게 먹기 좋아요.',
      en: 'Pork bone stew, open around the clock. A solid meal after a round of Seongsu cafés.',
      ja: '24時間営業のカムジャタン（豚の背骨の鍋）。聖水のカフェめぐりのあと、しっかり食べたいときに。',
      zh: '24小时营业的猪脊骨土豆汤。逛完圣水的咖啡馆，来这里吃顿扎实的。',
    },
    when: {
      ko: '평일 오전 10시 30분쯤과 토요일 오전 10시에는 줄이 없었어요. 식사 시간에는 줄이 있지만 빨리 줄고, 평일 이른 저녁에 5분 기다린 후기가 있어요.',
      en: 'No line around 10:30 on a weekday morning or at 10 on a Saturday. Expect one at meal times, but it moves fast; one guest waited 5 minutes early on a weekday evening.',
      ja: '平日の午前10時半ごろと土曜の午前10時は列がありませんでした。食事どきは並びますが進みは早く、平日の早い夕方で5分待ちという声があります。',
      zh: '平日上午10点半左右和周六上午10点没有排队。饭点要排，但走得快，有人平日傍晚只等了5分钟。',
    },
    station: { name: { ko: '성수역', en: 'Seongsu Stn.', ja: '聖水駅', zh: '圣水站' }, exit: '4', walkMin: 5 },
    order: [
      { name: { ko: '감자국 식사 (1인)', en: 'Stew for one, with rice', ja: '一人前（ごはん付き）', zh: '单人份（含米饭）' }, krw: 12000 },
      { name: { ko: '감자탕 소', en: 'Small pot to share', ja: 'カムジャタン 小（シェア用）', zh: '小锅（多人分享）' }, krw: 32000 },
    ],
    sayKo: '감자국 식사 하나 주세요',
    hours: [{ from: 1, to: 7, open: '00:00', close: '24:00' }],
    mainFoods: ['pork'], solo: true, mapQuery: '소문난성수감자탕',
  },
  {
    id: 'wooraeoak', kind: 'restaurant', checkedAt: '2026-12-23',
    name: { ko: '우래옥 본점', en: 'Wooraeoak (main)', ja: '又来屋 本店', zh: '又来屋 总店' },
    area: { ko: '을지로4가', en: 'Euljiro 4-ga', ja: '乙支路4街', zh: '乙支路4街' },
    why: {
      ko: '1946년에 문을 연 평양냉면집이에요. 날이 따뜻할 때는 한두 시간도 기다려요.',
      en: 'Pyongyang-style cold buckwheat noodles since 1946. In the warm months people wait one to two hours.',
      ja: '1946年開業の平壌冷麺の店。暖かい季節は1〜2時間待つこともあります。',
      zh: '1946年开业的平壤冷面店，天气暖和的时候要等一两个小时。',
    },
    when: {
      ko: '겨울에는 한산해서 줄이 없던 날도 있어요. 따뜻한 철에는 평일 문 열기 30분 전이 좋고, 대기는 가게에서 오전 9시 30분부터 걸어요. 평일 오후 3~4시에 바로 들어간 후기도 있어요.',
      en: 'Winter is quieter, and some days there is no line. In the warm months, come 30 minutes before opening on a weekday; you can put your name down at the shop from 9:30 AM. One guest walked straight in between 3 and 4 PM on a weekday.',
      ja: '冬は空いていて、列がない日もあります。暖かい季節は平日の開店30分前に。店頭の受付は午前9時半から。平日の午後3〜4時にすぐ入れたという声もあります。',
      zh: '冬天人少一些，有时不用排队。天气暖和时，平日开门前30分钟到比较好，店门口从上午9点半开始登记。也有人平日下午3到4点直接入座。',
    },
    station: { name: { ko: '을지로4가역', en: 'Euljiro 4-ga Stn.', ja: '乙支路4街駅', zh: '乙支路4街站' }, exit: '4', walkMin: 2 },
    order: [{ name: { ko: '평양냉면', en: 'Pyongyang cold noodles', ja: '平壌冷麺', zh: '平壤冷面' }, krw: 18000 }],
    sayKo: '평양냉면 하나 주세요',
    hours: [{ from: 2, to: 7, open: '11:30', close: '21:00' }],
    mainFoods: ['buckwheat', 'meatBroth'], solo: false, mapQuery: '우래옥 본점',
  },
  {
    id: 'beton-seongsu', kind: 'bakery', checkedAt: '2026-12-23',
    name: { ko: '베통 성수', en: 'Beton Seongsu', ja: 'ベトン 聖水', zh: 'Beton 圣水店' },
    area: { ko: '성수', en: 'Seongsu', ja: '聖水', zh: '圣水' },
    why: {
      ko: '소금빵으로 줄 서는 집이에요.',
      en: 'The line here is for one thing: salt bread.',
      ja: '塩パンを目当てに列ができる店です。',
      zh: '大家排队就是为了这里的盐面包。',
    },
    when: {
      ko: '평일 오후 1시 뒤. 평일 정오에 10분, 주말 오후에 30분쯤 기다려요. 저녁 6시쯤에는 거의 다 팔려요.',
      en: 'After 1 PM on a weekday. About 10 minutes at weekday noon, 30 on weekend afternoons. Around 6 PM it is nearly sold out.',
      ja: '平日の午後1時以降。平日の正午で約10分、週末の午後で約30分待ちます。午後6時ごろはほとんど売り切れです。',
      zh: '平日下午1点以后。平日中午约等10分钟，周末下午约30分钟。晚上6点左右就快卖完了。',
    },
    station: { name: { ko: '성수역', en: 'Seongsu Stn.', ja: '聖水駅', zh: '圣水站' }, exit: '3', walkMin: 4 },
    order: [{ name: { ko: '소금빵', en: 'Salt bread', ja: '塩パン', zh: '盐面包' }, krw: 3900 }],
    sayKo: '소금빵 하나 주세요',
    hours: [{ from: 1, to: 7, open: '09:00', close: '18:30' }],
    mainFoods: ['wheat'], solo: true, mapQuery: '베통 성수',
  },
  {
    id: 'fritz-dohwa', kind: 'bakery', checkedAt: '2026-12-23',
    name: { ko: '프릳츠 도화점', en: 'Fritz Coffee, Dohwa', ja: 'フリッツ 桃花店', zh: 'Fritz Coffee 桃花店' },
    area: { ko: '공덕', en: 'Gongdeok', ja: '孔徳', zh: '孔德' },
    why: {
      ko: '커피와 빵을 함께 하는 집이에요. 마당과 2층 자리가 있어요.',
      en: 'Coffee roaster and bakery under one roof, with a courtyard and seats upstairs.',
      ja: 'コーヒーとパンを一緒に楽しめる店。中庭と2階席があります。',
      zh: '咖啡和面包都有，还有院子和二楼座位。',
    },
    when: {
      ko: '평일 아침. 주말은 자리 잡기 어렵고 시끄러워요.',
      en: 'Weekday mornings. Weekends are loud and seats are hard to find.',
      ja: '平日の朝。週末は席が取りにくく、にぎやかです。',
      zh: '平日早上。周末很吵，也不好找座位。',
    },
    station: { name: { ko: '공덕역', en: 'Gongdeok Stn.', ja: '孔徳駅', zh: '孔德站' }, exit: '8', walkMin: 5 },
    order: [
      { name: { ko: '크루아상', en: 'Croissant', ja: 'クロワッサン', zh: '可颂' }, krw: 4300 },
      { name: { ko: '아메리카노', en: 'Americano', ja: 'アメリカーノ', zh: '美式咖啡' }, krw: 5300 },
    ],
    sayKo: '크루아상 하나 주세요',
    hours: [{ from: 1, to: 5, open: '08:00', close: '22:00' }, { from: 6, to: 7, open: '10:00', close: '22:00' }],
    mainFoods: ['wheat'], solo: true, mapQuery: '프릳츠 도화점',
  },
  {
    id: 'onion-anguk', kind: 'bakery', checkedAt: '2026-12-23',
    name: { ko: '어니언 안국', en: 'Cafe Onion Anguk', ja: 'カフェオニオン 安国', zh: 'Onion 安国店' },
    area: { ko: '안국', en: 'Anguk', ja: '安国（アングク）', zh: '安国' },
    why: {
      ko: '한옥 마루와 마당에 앉아 빵을 먹는 큰 베이커리 카페예요. 외국인 손님이 아주 많아요.',
      en: 'A big bakery café in a hanok, where you sit on the wooden floor or in the courtyard. Very popular with foreign visitors.',
      ja: '韓屋の板の間や中庭でパンを食べる大きなベーカリーカフェ。外国人客がとても多い店です。',
      zh: '开在韩屋里的大型面包咖啡馆，可以坐在木地板上或院子里吃。外国客人非常多。',
    },
    when: {
      ko: '문 여는 시간이 가장 편해요. 평일 7시, 주말·공휴일 9시에 열어요. 공휴일 오후에 빵 사는 데 20분 걸렸다는 글이 있고, 주말 오후는 자리 잡기 어려워요.',
      en: 'Easiest right at opening: 7:00 on weekdays, 9:00 on weekends and holidays. One holiday-afternoon guest took 20 minutes to get bread, and seats are hard to find on weekend afternoons.',
      ja: '開店直後が一番楽。平日7時、週末・祝日は9時開店です。祝日の午後はパンを買うのに20分という声があり、週末の午後は席取りが大変です。',
      zh: '刚开门时最轻松，平日7点、周末和节假日9点开门。有人节假日下午买面包花了20分钟，周末下午很难找到座位。',
    },
    station: { name: { ko: '안국역', en: 'Anguk Stn.', ja: '安国駅', zh: '安国站' }, exit: '3', walkMin: 3 },
    order: [
      { name: { ko: '소금빵', en: 'Salt bread', ja: '塩パン', zh: '盐面包' }, krw: 3000 },
      { name: { ko: '앙버터', en: 'Red bean and butter bread', ja: 'あんバター', zh: '红豆黄油面包' }, krw: 5500 },
    ],
    sayKo: '소금빵 하나 주세요',
    hours: [{ from: 1, to: 5, open: '07:00', close: '22:00' }, { from: 6, to: 7, open: '09:00', close: '22:00' }],
    mainFoods: ['wheat', 'dairy'], solo: true, mapQuery: '어니언 안국',
  },
];
