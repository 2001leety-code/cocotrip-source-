/**
 * 투어 휴무일 표 — 안내문·투어 달력·차터·서버가 함께 보는 단 한 곳 (2026-12-23).
 *
 * 왜: DMZ 안내문은 "월요일·공휴일에 쉰다"고 말하는데 예약 달력과 서버는 몰라서, 쉬는 날이 팔릴 수 있었다.
 *
 * - 화면은 이 파일을 그대로 읽는다(src/data/tour-availability.ts, src/data/tours.ts, 차터 위저드). 사본을 만들지 않는다.
 * - 판정은 productType 으로만 한다. 투어 카탈로그와 차터가 같은 코드(charter_dmz)로 결제되기 때문이다.
 * - 표에 없는 해의 날짜는 공휴일을 모르므로 열지 않는다. 새해 월력요항이 나오면 PUBLIC_HOLIDAYS 와 HOLIDAYS_THROUGH 를 함께 늘린다.
 * - 임시공휴일은 자동으로 들어오지 않는다. 정해지면 PUBLIC_HOLIDAYS 에 한 줄 더한다.
 */

/** 이 날짜까지 공휴일을 확인했다. 새해를 더할 때 함께 옮긴다. */
export const HOLIDAYS_THROUGH = '2027-12-31';

/**
 * 관공서 공휴일(대체공휴일 포함, 일요일은 빼고 이름 있는 날만). seollal·chuseok = 연휴 전체.
 * 근거: 우주항공청 2027년 월력요항(공휴일 72일, 주 5일 근무 휴일 119일 — 테스트가 이 두 수를 맞춰 본다).
 * 노동절(5/1)·제헌절(7/17)은 2026년부터 공휴일이다.
 */
export const PUBLIC_HOLIDAYS = Object.freeze({
  '2026-12-25': 'public',
  '2027-01-01': 'public',
  '2027-02-06': 'seollal', '2027-02-07': 'seollal', '2027-02-08': 'seollal', '2027-02-09': 'seollal',
  '2027-03-01': 'public',
  '2027-05-01': 'public', '2027-05-03': 'public',
  '2027-05-05': 'public',
  '2027-05-13': 'public',
  '2027-06-06': 'public',
  '2027-07-17': 'public', '2027-07-19': 'public',
  '2027-08-15': 'public', '2027-08-16': 'public',
  '2027-09-14': 'chuseok', '2027-09-15': 'chuseok', '2027-09-16': 'chuseok',
  '2027-10-03': 'public', '2027-10-04': 'public',
  '2027-10-09': 'public', '2027-10-11': 'public',
  '2027-12-25': 'public', '2027-12-27': 'public',
});

/**
 * 투어의 핵심 코스가 쉬는 규칙.
 *  weekdays: 매주 쉬는 요일(0=일 … 6=토) · yearly: 해마다 쉬는 MM-DD
 *  weekdayPublicHolidays: 평일 공휴일에 쉼(주말 공휴일은 연다) · holidayPeriods: 요일과 상관없이 쉬는 연휴
 *  note: 손님에게 보이는 말. text = 언제 쉬는지, pick = 다른 날을 골라 달라는 말(쉬는 날을 골랐거나 아직 날짜를 못 고르는 안내문에만).
 *        규칙을 바꾸면 이 말도 같이 바꾼다.
 *  dates: 점검처럼 그 날만 쉬는 날
 *  access: 가지 않는 곳, 준비물, 따로 내는 돈. 결제 전에 읽히는 말이다(투어 안내, 투어 예약창, 차터 날짜 단계).
 */
const CLOSED_RULES = Object.freeze({
  dmz: {
    // 코스 = 임진각 → 평화곤돌라 → 오두산 통일전망대 → 점심 → 파주 아울렛 (운영자 2026-12-23, 셔틀로 들어가는 제3땅굴·도라전망대는 뺌).
    // 확인 2026-12-23: 오두산 통일전망대는 매주 월요일 휴관(국립평화통일민주교육원, VisitKorea).
    //   곤돌라는 연중무휴, 분기 점검은 3·6·9·12월 첫 월요일, 국가안전점검 2027-01-18~20 휴장(dmzgondola.com).
    // ponytail: 평일 공휴일·1월 1일·설·추석은 예전 코스 때 막은 그대로 둔다. 새 코스는 열 수 있는 날이 있으니 운영자가 정하면 연다.
    weekdays: [1],
    weekdayPublicHolidays: true,
    yearly: ['01-01'],
    holidayPeriods: ['seollal', 'chuseok'],
    dates: ['2027-01-18', '2027-01-19', '2027-01-20'],
    odusan: true, // 월요일, 월요일 공휴일 다음 날
    note: {
      ko: { text: 'DMZ 파주 투어는 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일(2027년 1월 18~20일)과 3·6·9·12월 월요일에 쉽니다. 그 밖에 오두산이 쉬는 날(대부분의 월요일)에는 마장호수로 가는 길을 권합니다', pick: '. 다른 날을 골라 주세요' },
      en: { text: 'The DMZ & Paju tour does not run on weekday public holidays, January 1, over the Seollal and Chuseok holidays, on the gondola inspection days (January 18–20, 2027), or on Mondays in March, June, September and December. On other days when Odusan is closed (most Mondays), we offer Majang Lake instead', pick: '. Please pick another day' },
      ja: { text: 'DMZ・坡州ツアーは、平日の祝日、1月1日、ソルラルと秋夕の連休、ゴンドラ点検日（2027年1月18〜20日）、3・6・9・12月の月曜日は休みです。そのほか烏頭山が休みの日（ほとんどの月曜日）は、代わりに馬場湖へ行くコースをご案内します', pick: '。別の日をお選びください' },
      zh: { text: 'DMZ坡州行程在工作日的公众假日、1月1日、春节和中秋假期、缆车检修日（2027年1月18～20日）以及3、6、9、12月的周一休息。其他乌头山休息的日子（大多数周一），我们会推荐改去马场湖的路线', pick: '，请选择其他日期' },
    },
    // 확인 2026-12-23: 안쪽(제3땅굴·도라전망대)은 개별 출입 불가, 임진각 셔틀만(한국관광공사, 2026-08 갱신).
    //   곤돌라 요금(일반 캐빈 왕복 12,000/10,000, 바닥이 보이는 크리스탈 캐빈 15,000/13,000)·보안서약서·신분증 = dmzgondola.com 2026-12-23. 한국관광공사 글의 11,000/14,000 은 예전 값.
    //   외국인 여권 = VisitKorea.
    access: {
      ko: '이 투어는 제3땅굴과 도라전망대에 가지 않습니다. 두 곳은 개인 차량이 들어갈 수 없습니다. 평화곤돌라를 타려면 신분증(외국인은 여권)이 필요하고, 표는 투어 요금에 들어 있지 않아 현장에서 따로 냅니다(일반 캐빈 왕복 어른 ₩12,000, 어린이 ₩10,000). 강한 바람 같은 날씨에는 곤돌라가 멈출 수 있습니다',
      en: 'This tour does not visit the 3rd Tunnel or Dora Observatory, where private vehicles cannot enter. Bring your ID (a passport for foreign visitors) for the Peace Gondola. Gondola tickets are not in the tour price; you pay on site (regular cabin, round trip: adults ₩12,000, children ₩10,000). The gondola can stop in bad weather such as strong wind',
      ja: 'このツアーは第3トンネルと都羅展望台には行きません。どちらも個人の車は入れません。平和ゴンドラに乗るには身分証（外国の方はパスポート）が必要です。乗車券はツアー料金に含まれず現地払いです（一般キャビン往復：大人₩12,000、子ども₩10,000）。強風などの天候でゴンドラが止まることがあります',
      zh: '本行程不去第三隧道和都罗展望台，这两处私人车辆无法进入。乘坐和平缆车需携带身份证件（外国游客需带护照），车票不含在行程费用内，需现场另付（普通车厢往返：成人₩12,000，儿童₩10,000）。遇强风等天气，缆车可能停运',
    },
  },
  majang: {
    // 코스 = 마장호수 → 오두산 통일전망대 → 점심 → 파주 아울렛 (운영자 2026-12-28). 마장호수는 쉬는 날이 없다.
    //   오두산: 월요일과 월요일 공휴일 다음 날 쉼(확인). 1월 1일·설·추석은 공식 안내에서 못 찾아 열지 않는다. 다른 평일 공휴일은 연다.
    weekdays: [1],
    weekdayPublicHolidays: false,
    yearly: ['01-01'],
    holidayPeriods: ['seollal', 'chuseok'],
    dates: [],
    odusan: true,
    note: {
      ko: { text: '이 투어는 오두산 통일전망대가 쉬는 월요일과 월요일이 낀 공휴일이나 연휴의 다음 날, 1월 1일, 설과 추석 연휴에 쉽니다', pick: '. 다른 날을 골라 주세요' },
      en: { text: 'This tour does not run on Mondays or the day after a holiday period that includes a Monday, when Odusan Observatory is closed, on January 1, or over the Seollal and Chuseok holidays', pick: '. Please pick another day' },
      ja: { text: 'このツアーは、烏頭山統一展望台が休みの月曜日と、月曜日を含む祝日・連休の翌日、1月1日、ソルラルと秋夕の連休は休みです', pick: '。別の日をお選びください' },
      zh: { text: '本行程在乌头山统一展望台休息的周一以及含周一的假日或连休的次日、1月1日、春节和中秋假期休息', pick: '，请选择其他日期' },
    },
    access: {
      ko: '이 투어는 DMZ와 민통선 안에 들어가지 않습니다. 북한은 오두산 통일전망대에서 강 건너로 봅니다. 마장호수 출렁다리는 바람이 세거나 길이 얼면 닫힐 수 있습니다.',
      en: 'This tour does not enter the DMZ or the Civilian Control Zone. You look across the river into North Korea from Odusan Observatory. The Majang Lake bridge can close in strong wind or ice.',
      ja: 'このツアーはDMZと民間人統制区域には入りません。北朝鮮は烏頭山統一展望台から川越しに眺めます。馬場湖の吊り橋は強風や凍結で閉まることがあります。',
      zh: '本行程不进入DMZ和民间人统制区，在乌头山统一展望台隔江眺望朝鲜。遇强风或结冰，马场湖吊桥可能关闭。',
    },
  },
});

/** 공항+DMZ 묶음은 시간이 달라 다른 길을 묻지 않는다 → 오두산이 쉬는 날은 모두 쉰다. 그래서 안내도 따로 적는다. */
const COMBO_DMZ_NOTE = Object.freeze({
  ko: { text: '공항과 DMZ 파주 투어를 묶은 상품은 월요일과 월요일이 낀 공휴일이나 연휴의 다음 날(오두산 휴관), 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일(2027년 1월 18~20일)에 쉽니다', pick: '. 다른 날을 골라 주세요' },
  en: { text: 'The airport and DMZ package does not run on Mondays or the day after a holiday period that includes a Monday, when Odusan is closed, on weekday public holidays, January 1, over the Seollal and Chuseok holidays, or on the gondola inspection days (January 18–20, 2027)', pick: '. Please pick another day' },
  ja: { text: '空港とDMZのセットは、烏頭山が休みの月曜日と、月曜日を含む祝日・連休の翌日、平日の祝日、1月1日、ソルラルと秋夕の連休、ゴンドラ点検日（2027年1月18〜20日）は休みです', pick: '。別の日をお選びください' },
  zh: { text: '机场与DMZ组合行程在乌头山休息的周一以及含周一的假日或连休的次日、工作日的公众假日、1月1日、春节和中秋假期以及缆车检修日（2027年1月18～20日）休息', pick: '，请选择其他日期' },
});

/** 결제 코드 → 휴무 규칙. */
const PRODUCT_CLOSED_RULE = Object.freeze({
  charter_dmz: 'dmz',
  combo_airport_dmz: 'dmz',
  charter_majang: 'majang',
});

const normalized = (productType) => String(productType || '').toLowerCase().replace(/-/g, '_');

function ruleFor(productType) {
  const pt = normalized(productType);
  return Object.prototype.hasOwnProperty.call(PRODUCT_CLOSED_RULE, pt)
    ? CLOSED_RULES[PRODUCT_CLOSED_RULE[pt]]
    : null;
}

/**
 * 오두산만 쉬는 날에 대신 가는 길 (운영자 2026-12-28: "이날은 휴무기 때문에 혹시 이렇게 루틴으로 가도 될까요? 물어봐도 되잖아").
 * 확인 2026-12-28: 오두산 = 매주 월요일, 월요일이 공휴일이면 다음 날(ggtour.or.kr). 마장호수 출렁다리 = 연중무휴·무료, 11~2월 09~17시, 3~4월 18시까지, 5~10월 20시까지(파주시).
 *   곤돌라 정기점검은 3·6·9·12월 월요일 중 하루이고 날짜가 그때마다 달라(2026: 3/9, 9/14, 12/7) 그 달 월요일은 열지 않는다(dmzgondola.com 공지).
 *   길: 아울렛→마장호수 48분, 마장호수→명동 1시간 24분(카카오맵 월요일 오후 4시). 그래서 아울렛 80분, 마장호수 40분.
 */
const COURSE_SWAPS = Object.freeze({
  majang: {
    id: 'majang',
    /** 기사님 안내의 들르는 곳(stop-notes-data.js) — 가는 순서. */
    stopIds: ['imjingak', 'peace-gondola', 'paju-outlet', 'majang-lake'],
    /** 예약 메모에 'Course on 날짜: ' 뒤로 남는 동의 기록. */
    memo: 'Majang Lake instead of Odusan (guest agreed)',
    /** 상품 이름 뒤에 붙는 말(확인 메일·바우처·예약 관리). */
    label: { ko: '오두산 대신 마장호수', en: 'Majang Lake instead of Odusan', ja: '烏頭山の代わりに馬場湖', zh: '改去马场湖，不去乌头山' },
    stops: [
      { time: '10:20', name: { ko: '임진각 평화공원', en: 'Imjingak Peace Park', ja: '臨津閣平和公園', zh: '临津阁和平公园' } },
      { time: '10:50', name: { ko: '평화곤돌라', en: 'Peace Gondola', ja: '平和ゴンドラ', zh: '和平缆车' } },
      { time: '12:25', name: { ko: '점심', en: 'Lunch', ja: '昼食', zh: '午餐' } },
      { time: '13:30', name: { ko: '파주 프리미엄 아울렛', en: 'Paju Premium Outlets', ja: '坡州プレミアムアウトレット', zh: '坡州名牌折扣购物中心' } },
      { time: '15:45', isNew: true, name: { ko: '마장호수 출렁다리', en: 'Majang Lake Suspension Bridge', ja: '馬場湖吊り橋', zh: '马场湖吊桥' } },
    ],
    ask: {
      ko: '이날은 오두산 통일전망대가 쉬는 날이에요. 대신 이 길로 가도 될까요?',
      en: 'Odusan Observatory is closed on this day. Would this route work for you instead?',
      ja: 'この日は烏頭山統一展望台が休みです。代わりにこのコースでもよろしいですか？',
      zh: '当天乌头山统一展望台休息。改走这条路线可以吗？',
    },
    note: {
      ko: '값은 같고 서울에는 오후 6시쯤 도착해요. 출렁다리는 무료예요. 오두산에서 보는 북한 전망은 없고, 아울렛에 머무는 시간은 80분으로 짧아져요. 바람이 세거나 길이 얼면 다리가 닫힐 수 있어요.',
      en: 'Same price, back in Seoul around 6 PM. The bridge is free. You will miss the view into North Korea from Odusan, and the outlet stop is shorter (80 minutes). The bridge can close in strong wind or ice.',
      ja: '料金は同じで、ソウル到着は午後6時ごろです。吊り橋は無料です。烏頭山からの北朝鮮の眺めはなく、アウトレットの滞在は80分に短くなります。強風や凍結で橋が閉まることがあります。',
      zh: '价格不变，约下午6点回到首尔。吊桥免费。当天看不到乌头山的朝鲜景色，购物中心停留缩短为80分钟。遇强风或结冰，吊桥可能关闭。',
    },
    yes: { ko: '네, 이 길로 갈게요', en: 'Yes, this route works', ja: 'はい、このコースで', zh: '可以，走这条路线' },
    no: { ko: '다른 날 고르기', en: 'Choose another day', ja: '別の日を選ぶ', zh: '选择其他日期' },
  },
});

/** 다른 길을 물어볼 수 있는 상품. 공항 콤보는 시간이 달라 묻지 않고 닫는다. */
const PRODUCT_COURSE_SWAP = Object.freeze({ charter_dmz: 'majang' });

const isoPlus = (dateISO, days) => new Date(Date.parse(`${dateISO}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/**
 * 오두산 통일전망대가 쉬는가: 월요일, 월요일이 공휴일이면 그 다음 평일(연휴가 이어지면 연휴 다음 날).
 * 월요일 공휴일 당일은 연다고 안내하지만, 대체공휴일도 그런지 확인하지 못해 월요일은 모두 쉬는 것으로 본다.
 */
function odusanClosed(dateISO) {
  const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
  if (weekday(dateISO) === 1) return true;
  if (PUBLIC_HOLIDAYS[dateISO]) return false;
  let before = isoPlus(dateISO, -1);
  while (PUBLIC_HOLIDAYS[before] && weekday(before) > 1) before = isoPlus(before, -1);
  return Boolean(PUBLIC_HOLIDAYS[before]) && weekday(before) === 1;
}

/**
 * 이 날 오두산만 쉬어서 다른 길로 갈 수 있으면 그 길, 아니면 null. 공휴일·설·추석·1월 1일·곤돌라 점검일(3·6·9·12월 월요일)은 null(그대로 쉼).
 * 손님께 물어볼 길이 있는지만 말한다. 예약 하나가 실제로 그 길로 가는지는 bookedSwap(동의 기록)이 말한다.
 * @param {string|null|undefined} productType
 * @param {string|null|undefined} dateISO
 */
export function courseSwap(productType, dateISO) {
  const pt = normalized(productType);
  const swap = Object.prototype.hasOwnProperty.call(PRODUCT_COURSE_SWAP, pt) ? COURSE_SWAPS[PRODUCT_COURSE_SWAP[pt]] : null;
  if (!swap || typeof dateISO !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO) || dateISO > HOLIDAYS_THROUGH) return null;
  const at = new Date(`${dateISO}T00:00:00Z`);
  const rule = ruleFor(pt);
  if (Number.isNaN(at.getTime()) || PUBLIC_HOLIDAYS[dateISO] || rule.yearly.includes(dateISO.slice(5)) || rule.dates.includes(dateISO) || !odusanClosed(dateISO)) return null;
  return at.getUTCDay() === 1 && (at.getUTCMonth() + 1) % 3 === 0 ? null : swap;
}

/**
 * 손님이 동의한 길의 기록(예약 문서의 courseSwapAgreed 칸). 그날 그 길을 물을 수 있고 손님이 보낸 id 가 맞을 때만 만든다.
 * 서버만 쓴다: 주문 스냅샷(createPaypalOrder) → 예약(capturePaypalOrder), 장바구니 줄(cart-capture), 날짜 변경(modifyBooking).
 * @returns {{ id: string, date: string }|null}
 */
export function agreedSwap(productType, dateISO, swapId) {
  const swap = courseSwap(productType, dateISO);
  return swap && swap.id === swapId ? { id: swap.id, date: dateISO } : null;
}

/** 예약 하나가 그날 가는 다른 길(기사님 안내·메일·바우처). 손님이 바로 그 날짜, 그 길에 동의한 기록이 있을 때만. 상품과 날짜만으로 길을 바꾸지 않는다. */
export function bookedSwap(booking) {
  const b = booking || {};
  const swap = courseSwap(b.productType || b.product, b.tourDate);
  const agreed = b.courseSwapAgreed;
  return swap && agreed && agreed.id === swap.id && agreed.date === b.tourDate ? swap : null;
}

/**
 * 이 예약이 그날 그 길로 갈 수 있는가. 휴무표보다 먼저 받은 예약과 수동 예약을 운영자가 챙기게 한다(operator-todo-reminder.js).
 *  'ask'    = 오두산만 쉰다. 다른 길로 가도 되는지 손님께 여쭌다.
 *  'closed' = 투어가 쉬는 날이다. 다른 날이나 다른 코스를 손님과 정한다(공항 묶음은 다른 길이 없어 오두산만 쉬어도 여기).
 *  null     = 갈 수 있거나, 손님이 이미 그 길에 동의했거나, 공휴일을 모르는 해다.
 * closedStops = 그날 쉬는 것이 확인된 곳(stop-notes-data.js 의 id). 기사님 안내에 쉰다고 적는다.
 */
export function tripDayCheck(booking) {
  const b = booking || {};
  const code = b.productType || b.product;
  const rule = ruleFor(code);
  if (!rule || typeof b.tourDate !== 'string' || b.tourDate > HOLIDAYS_THROUGH || bookedSwap(b) || !isClosedDay(code, b.tourDate)) return null;
  return {
    kind: courseSwap(code, b.tourDate) ? 'ask' : 'closed',
    closedStops: [...(odusanClosed(b.tourDate) ? ['odusan-observatory'] : []), ...(rule.dates.includes(b.tourDate) ? ['peace-gondola'] : [])],
  };
}

/**
 * 이 상품이 그 날 쉬는가? 날짜 형식이 틀리면 false(형식 검사는 다른 곳의 몫).
 * @param {string|null|undefined} productType
 * @param {string|null|undefined} dateISO  YYYY-MM-DD (한국 날짜)
 * @param {{swapAgreed?: boolean}} [opts] swapAgreed=true 면 손님이 다른 길(courseSwap)에 동의한 것으로 보고 그 날을 연다. 안 물어본 곳(차터·장바구니·날짜 변경)은 그대로 닫힌다.
 * @returns {boolean}
 */
export function isClosedDay(productType, dateISO, { swapAgreed = false } = {}) {
  const rule = ruleFor(productType);
  if (!rule || typeof dateISO !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return false;
  const at = new Date(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return false;
  if (dateISO > HOLIDAYS_THROUGH) return true;
  if (courseSwap(productType, dateISO)) return !swapAgreed;
  if (rule.odusan && odusanClosed(dateISO)) return true;
  const weekday = at.getUTCDay();
  if (rule.weekdays.includes(weekday)) return true;
  if (rule.yearly.includes(dateISO.slice(5))) return true;
  if (rule.dates.includes(dateISO)) return true;
  const holiday = PUBLIC_HOLIDAYS[dateISO];
  if (!holiday) return false;
  if (rule.holidayPeriods.includes(holiday)) return true;
  return rule.weekdayPublicHolidays && weekday >= 1 && weekday <= 5;
}

/**
 * 손님에게 보이는 휴무 안내(4개 언어). 휴무 규칙이 없는 상품은 null.
 * @param {string|null|undefined} productType
 * @param {{pickAnother?: boolean}} [opts] pickAnother=false 면 언제 쉬는지만 말한다(여는 날을 이미 골랐을 때).
 * @returns {{ko: string, en: string, ja: string, zh: string}|null}
 */
export function closedDayNote(productType, { pickAnother = true } = {}) {
  const rule = ruleFor(productType);
  if (!rule) return null;
  const note = normalized(productType) === 'combo_airport_dmz' ? COMBO_DMZ_NOTE : rule.note;
  const say = ({ text, pick }) => (pickAnother ? text + pick : text);
  return { ko: say(note.ko), en: say(note.en), ja: say(note.ja), zh: say(note.zh) };
}

/**
 * 결제 전에 꼭 알아야 할 것(가지 않는 곳, 준비물, 따로 내는 돈, 4개 언어). 해당 없으면 null. 결제 전에 보여 준다.
 * @param {string|null|undefined} productType
 * @returns {{ko: string, en: string, ja: string, zh: string}|null}
 */
export function accessNote(productType) {
  const rule = ruleFor(productType);
  return rule && rule.access ? rule.access : null;
}
