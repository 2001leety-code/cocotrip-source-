/**
 * 정했지만 손님 화면에는 아직 없는 안내 (2026-12-23). live: false 인 동안 AI 는 이 글을 모른다: 지금 화면과 같은 답을 한다.
 *
 * 켜는 법: 화면을 바꾸는 PR 에서 그 묶음의 live 를 true 로 바꾼다. 같이 안 바꾸면 tests/unit/support-manual.test.ts 가 빨강이 된다
 * (그 시험이 screen 의 파일을 읽어 화면이 바뀌었는지 본다). 화면의 시각·순서가 여기 글과 다르면 글을 화면에 맞춘다.
 * entries = 같은 번호면 바꾸고, 새 번호면 더한다. handoff = 켜질 때 "사람에게 넘기는 일"에서 빼는 줄.
 */
const NIGHT = '{usd:fixed_usd_products.tour_seoul_night.unit_price_usd}';

export const MANUAL_NEXT = [
  {
    key: 'night-route', live: true,
    screen: 'src/data/tours.ts: 서울 나이트투어 일정이 잠수교와 이태원 저녁으로 바뀌고 해방촌이 빠질 때 (PR #1641)',
    handoff: ['what the Seoul Night Tour price includes besides the listed stops'],
    entries: [
      // 같이 타기·최소 인원·환불은 TOUR-16, 마감과 가까운 날 규칙은 TOUR-5 가 말한다.
      { id: 'TOUR-14', topic: 'tour', q: '서울 나이트투어는 어떤가요?', src: ['src/data/tours.ts', '운영자 결정 2026-12-24'],
        ko: `서울 나이트투어는 1인 US$${NIGHT}이고, 오후 6시에 명동에서 출발해 약 4.5시간 걸립니다. 반포한강공원과 잠수교를 걷고, 이태원에서 한국식 고기구이로 저녁을 드신 뒤, 걸어서 언덕 위 이태원부군당역사공원에서 야경을 보고 명동에서 끝납니다. 밥값은 투어 요금에 들어 있지 않고 각자 내십니다. 돼지고기를 안 드시면 소고기를 고르시거나 가까운 할랄·채식 식당에서 드시면 됩니다. 반포 무지개분수는 3월 중순부터 10월까지만 운영합니다(2026년은 3월 15일 시작, 해마다 달라질 수 있습니다). 들르는 곳은 휴무나 공사에 따라 바뀔 수 있습니다.`,
        en: `Seoul Night Tour: US$${NIGHT} per person, starts in Myeongdong at 6 PM, about 4.5 hours. A walk at Banpo Hangang Park and Jamsu Bridge, a Korean BBQ dinner in Itaewon, then a short walk uphill to Itaewon Bugundang History Park for the city lights, ending in Myeongdong. Food is not included in the tour price; you pay for your own. If you do not eat pork, you can choose beef or eat at a halal or vegetarian restaurant nearby. The Banpo Rainbow Fountain runs only from mid-March to October (from March 15 in 2026; the dates can change each year). Stops can change because of closing days or construction.`,
        ja: `ソウルナイトツアーは1名様US$${NIGHT}、午後6時に明洞を出発し、約4.5時間です。盤浦漢江公園と潜水橋を歩き、梨泰院で韓国式焼肉の夕食をとったあと、歩いて丘の上の梨泰院府君堂歴史公園で夜景を見て、明洞で終わります。食事代はツアー料金に含まれず各自のお支払いです。豚肉を召し上がらない方は、牛肉を選ぶか、近くのハラールやベジタリアンのお店で召し上がれます。盤浦の虹の噴水は3月中旬から10月までです（2026年は3月15日開始、年により変わることがあります）。立ち寄り先は休業や工事により変わることがあります。`,
        zh: `首尔夜游每人US$${NIGHT}，下午6点从明洞出发，约4.5小时。先在盘浦汉江公园和潜水桥散步，在梨泰院吃韩式烤肉晚餐，再步行上坡到梨泰院府君堂历史公园看夜景，最后在明洞结束。餐费不含在团费内，请自行支付。不吃猪肉的客人可选牛肉，或在附近的清真、素食餐厅用餐。盘浦彩虹喷泉只在3月中旬到10月开放（2026年从3月15日开始，每年日期可能不同）。停靠地点可能因休息日或施工而调整。` },
      { id: 'TOUR-5', topic: 'tour', q: '투어는 언제까지 예약할 수 있나요?', src: ['api/_shared/booking-cutoff.js', 'PR #1641', '운영자 결정 2026-12-23'],
        ko: '당일 투어는 날짜가 열려 있으면 투어 전날까지(한국 시각) 온라인으로 예약하실 수 있습니다. 서울 나이트투어는 투어 날 오전 10시에 마감합니다. 투어까지 48시간이 안 남았으면 이미 3명 이상 예약된 날이거나 3명 이상 한 팀으로 예약하실 때만 받습니다. 당일 투어의 당일 예약은 저희에게 알려 주시면 담당자가 확인하겠습니다.',
        en: 'Day tours can be booked online up to the day before the tour (Korea time), if the date is still open. Booking for the Seoul Night Tour closes at 10 AM on the day of the tour. Less than 48 hours before the tour, we take a booking only if the date already has 3 or more guests or your own party is 3 or more. For a day tour on the same day, please write to us and our team will check.',
        ja: '日帰りツアーは、日付に空きがあればツアーの前日まで（韓国時間）オンラインで予約できます。ソウルナイトツアーは当日の午前10時に締め切ります。ツアーまで48時間を切った場合は、すでに3名様以上のご予約がある日か、3名様以上のグループでのご予約のみ承ります。日帰りツアーの当日のご予約は、ご連絡いただければ担当者が確認します。',
        zh: '一日游在日期仍可预订时，可在线预订至出发前一天（韩国时间）。首尔夜游在行程当天上午10点停止预订。距离行程不足48小时时，仅接受已有3人以上预订的日期，或您一行3人以上的预订。一日游的当天预订请联系我们，由工作人员确认。' },
      { id: 'FOOD-1', topic: 'food', q: '식사가 들어 있나요?', src: ['src/data/tours.ts', '운영자 결정 2026-12-23'],
        ko: '당일 투어, 서울 나이트투어, 차터에 식사는 포함되지 않으며, 식당에서 직접 결제하시면 됩니다.',
        en: 'Meals are not included in day tours, the Seoul Night Tour or charters; you pay at the restaurant.',
        ja: '日帰りツアー、ソウルナイトツアー、チャーターにお食事は含まれません。お店で直接お支払いください。',
        zh: '一日游、首尔夜游和包车均不含餐食，请在餐厅自行付款。' },
    ],
  },
  {
    key: 'nami-ferry', live: true,
    screen: 'src/data/tours.ts: 남이섬 투어에서 "배편 포함"이 빠지고 배표를 현장에서 낸다고 적힐 때',
    handoff: ['whether the Nami Island ferry ticket is included (do not use TOUR-2 for it)'],
    entries: [
      { id: 'TOUR-2', topic: 'tour', q: '투어 가격에 무엇이 들어 있나요?', src: ['src/data/tours.ts', 'api/_pricing_spec.json', '운영자 결정 2026-12-23'],
        ko: '당일 투어 요금(서울 나이트투어 제외)에는 전용 차량, 영어가 가능한 기사, 유류비, 통행료, 주차비가 포함됩니다. 식사, 관광지 입장권, 음료, 쇼핑은 포함되지 않습니다. 남이섬 배표도 포함되지 않으며, 1인당 요금을 현장에서 내십니다. 금액은 투어 화면에 있습니다. 가격이 바뀌기 전에 \'배표 포함\'으로 예약하신 분은 그대로 포함입니다.',
        en: 'Day tour prices (not the Seoul Night Tour) include a private van, an English-speaking driver, fuel, tolls and parking. Meals, attraction tickets, drinks and shopping are not included. The Nami Island ferry ticket is not included either: you pay it on site, per person. The tour page shows the amount. If you booked before the price change, when the ferry was listed as included, it is still included in your booking.',
        ja: '日帰りツアーの料金（ソウルナイトツアーを除く）には、専用車、英語を話すドライバー、燃料費、通行料、駐車料金が含まれます。食事、入場料、飲み物、お買い物は含まれません。南怡島の船のチケットも含まれず、お一人様ごとに現地でお支払いいただきます。金額はツアーのページに記載しています。料金変更前に「船のチケット込み」でご予約済みの方は、そのまま含まれます。',
        zh: '一日游费用（不含首尔夜游）包含：专车、会说英语的司机、油费、过路费和停车费。不包含：餐食、门票、饮料和购物。南怡岛船票也不包含，请按人数在现场支付。金额请见行程页面。如果您在价格调整前以“含船票”预订，船票仍然包含在内。' },
    ],
  },
  {
    key: 'charter-plan', live: true,
    screen: 'api/_shared/charter-plan-perk-policy.js 가 생길 때 (차터 예약 손님 AI 플랜 무료, PR #1635)',
    handoff: ['whether the trip planner is free or cheaper with a tour or charter booking'],
    entries: [
      // 대상 = isCharterPlanPerkProduct: 당일 투어도 차터 상품(charter_*)이라 받는다. 글이 바뀌면 charter-plan-perk-policy.js 의 손님 글과 맞춘다.
      { id: 'PLAN-3', topic: 'planner', q: '차터를 예약하면 플래너가 무료인가요?', src: ['api/_shared/charter-plan-perk-policy.js', '운영자 결정 2026-12-23'],
        ko: '2026-12-23 이후에 차터나 단독 당일 투어를 예약하고 결제하시면 예약 1건마다 최대 5일 일정의 AI 여행 플랜 1회를 무료로 받으실 수 있습니다. 예약하신 계정으로 로그인해 마이페이지의 쿠폰에서 1년 안에 쓰시면 됩니다. 로그인하지 않고 예약하셨다면 PayPal에 적은 이메일(QR 송금은 예약할 때 적은 이메일)로 로그인해 주세요. 공항 이동만 예약하신 경우, 서울 나이트투어, 콘서트 전용 밴에는 해당되지 않습니다. 예약이 취소되거나 전액 환불되면 쓰지 않은 이용권도 취소됩니다. 일부만 환불된 예약의 이용권은 그대로 쓸 수 있습니다. 쿠폰이 보이지 않으면 알려 주세요. 담당자가 확인하겠습니다.',
        en: 'Each paid charter or private day tour booking made on or after 2026-12-23 comes with one free AI travel plan of up to 5 days. Sign in with the account you booked with and use it in My Page under Coupons within 1 year. If you booked without signing in, sign in with the email you gave PayPal (for a QR transfer, the email you entered for the booking). It does not come with an airport transfer on its own, the Seoul Night Tour or the Concert Private Van. If the booking is cancelled or fully refunded, an unused pass is cancelled too. A partial refund does not affect the pass. If you do not see the coupon, please tell us and our team will check.',
        ja: '2026-12-23以降にチャーターまたは貸切の日帰りツアーをご予約・お支払いいただくと、ご予約1件につき最大5日間のAI旅行プラン1回分が無料です。ご予約時のアカウントでログインし、マイページの「クーポン」から1年以内にご利用ください。ログインせずにご予約の場合はPayPalに入力したメールアドレス（QR送金の場合はご予約時に入力したメールアドレス）でログインしてください。空港送迎のみのご予約、ソウルナイトツアー、コンサート専用バンは対象外です。ご予約がキャンセルまたは全額返金された場合、未使用の利用券も無効になります。一部返金の場合、利用券はそのままお使いいただけます。クーポンが表示されない場合はお知らせください。担当者が確認します。',
        zh: '在2026-12-23及以后预订并支付包车或专属一日游，每个预订可免费获得1次最多5天的AI行程规划。请使用预订时的账号登录，并在1年内于“我的页面”的优惠券中使用。如果预订时没有登录，请使用您在PayPal填写的邮箱登录（QR转账请使用预订时填写的邮箱）。仅预订机场接送、首尔夜游或演唱会专车不包含在内。如预订被取消或全额退款，未使用的使用券也会一并失效。仅部分退款时，使用券仍可使用。如果没有看到优惠券，请告诉我们，工作人员会确认。' },
    ],
  },
];
