/**
 * 군말을 뺀 답 (2026-12-29, 운영자: "디테일하게 메뉴얼은 많아도되는데 답하는 답에 구멍이 없었으면" / "쓸데없이 말하는거말고").
 *
 * 첫 문장이 바로 답이고, 그 뒤에는 꼭 필요한 조건만 남긴다. 안전, 환불, 쉬는 날, 추가 요금은 빼지 않는다.
 * MANUAL_SHORT = 같은 번호의 새 글(support-manual.js 가 마지막에 덮는다). 한 답에 몰려 있던 투어 넷은 MANUAL_NEW 의 번호로 나눴다.
 * {place:이름} = place-facts.js 의 어른 1인 입장료. 금액을 여기 적지 않는다.
 */
const t = (ko, en, ja, zh) => ({ ko, en, ja, zh });
const NIGHT = '{usd:fixed_usd_products.tour_seoul_night.unit_price_usd}';
const P = 'all_in_one_pass';
const FROM = '{time:extra_charges.night_surcharge_from}';
const LAST = '{time:extra_charges.night_surcharge_last}';
const C = '{num:cutoff.concert}';

export const MANUAL_SHORT = {
  'TOUR-6': t(
    '서울 시티 종일 투어는 서울 호텔에서 오전 9시에 떠나 경복궁, 북촌한옥마을, 인사동과 익선동, 명동, 남산서울타워, 광장시장, 반포한강공원을 돌고 오후 7시 30분쯤 돌아옵니다. 경복궁은 화요일에 쉽니다(화요일이 공휴일이면 열고, 공휴일이 끝난 첫날에 쉽니다). 남산은 케이블카나 순환버스로 갈아타고 그 요금은 따로 내십니다. 타워 전망대는 2027년 1월부터 3월까지 공사로 쉽니다.',
    'The Seoul City Full-Day Tour leaves your Seoul hotel at 9 AM, visits Gyeongbokgung Palace, Bukchon Hanok Village, Insadong and Ikseondong, Myeongdong, N Seoul Tower, Gwangjang Market and Banpo Hangang Park, and is back at about 7:30 PM. The palace is closed on Tuesdays (if a Tuesday is a public holiday, it closes on the first day after the holiday instead). You go up Namsan by cable car or shuttle bus, paid separately. The tower observatory is closed for renovation from January to March 2027.',
    'ソウルシティ終日ツアーは、ソウルのホテルを午前9時に出発し、景福宮、北村韓屋村、仁寺洞と益善洞、明洞、Nソウルタワー、広蔵市場、盤浦漢江公園を回って、午後7:30ごろ戻ります。景福宮は火曜日が休みです（火曜日が祝日の場合は開き、祝日明けの最初の日に休みます）。南山へはケーブルカーか循環バスに乗り換え、その料金は別途です。タワーの展望台は2027年1月から3月まで工事で休みます。',
    '首尔城市全日游上午9点从首尔酒店出发，游览景福宫、北村韩屋村、仁寺洞和益善洞、明洞、N首尔塔、广藏市场和盘浦汉江公园，晚上7:30左右返回。景福宫周二休息（周二为公众假日时开放，改在假日后的第一天休息）。上南山需换乘缆车或循环巴士，费用另付。塔上观景台因施工于2027年1月至3月关闭。'),
  'TOUR-8': t(
    'DMZ·파주 투어는 약 9시간 동안 임진각 평화공원, 평화곤돌라, 오두산 통일전망대, 점심, 파주 프리미엄 아울렛에 갑니다. 개인 차량이 못 들어가는 제3땅굴, 도라전망대, 도라산역은 가지 않습니다. 곤돌라 표와 점심은 따로 내십니다. 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일, 3·6·9·12월 월요일에는 쉽니다. 다른 월요일과, 월요일이 낀 공휴일이나 연휴의 다음 날에는 오두산이 쉬어서, 예약할 때 손님이 동의하시면 대신 마장호수로 갑니다.',
    'The DMZ & Paju Day Tour takes about 9 hours: Imjingak Peace Park, the Peace Gondola, Odusan Unification Observatory, lunch and Paju Premium Outlets. It does not visit the 3rd Tunnel, Dora Observatory or Dorasan Station, where private vehicles cannot enter. Gondola tickets and lunch are paid separately. No tour on weekday public holidays, January 1, Seollal, Chuseok, gondola inspection days, or Mondays in March, June, September and December. On other Mondays and the day after holidays that include a Monday, Odusan is closed, so we go to Majang Lake if you agree.',
    'DMZ・坡州ツアーは約9時間で、臨津閣平和公園、平和ゴンドラ、烏頭山統一展望台、昼食、坡州プレミアムアウトレットを回ります。個人の車が入れない第3トンネル、都羅展望台、都羅山駅には行きません。ゴンドラの乗車券と昼食は別料金です。平日の祝日、1月1日、ソルラルと秋夕の連休、ゴンドラ点検日、3・6・9・12月の月曜日は休みです。そのほかの月曜日と、月曜日を含む祝日・連休の翌日は烏頭山が休みのため、ご予約時にご同意いただければ、代わりに馬場湖へ行きます。',
    'DMZ坡州一日游约9小时，游览临津阁和平公园、和平缆车、乌头山统一展望台、午餐和坡州名牌折扣购物中心。不去私人车辆无法进入的第三隧道、都罗展望台和都罗山站。缆车票和午餐需另付。工作日的公众假日、1月1日、春节和中秋假期、缆车检修日以及3、6、9、12月的周一休息。其他周一，以及含周一的假日或连休的次日，乌头山休息，预订时如您同意，改去马场湖。'),
  'TOUR-9': t(
    'DMZ·파주 투어는 평일 공휴일, 1월 1일, 설과 추석 연휴, 곤돌라 점검일(2027년 1월 18~20일)과 3·6·9·12월 월요일에 쉽니다. 다른 월요일과, 월요일이 낀 공휴일이나 연휴의 다음 날에는 오두산이 쉬어서, 예약 화면에서 같은 값으로 마장호수에 가는 길을 여쭤봅니다. 이 길에는 북한 전망이 없습니다. 바람이 세면 곤돌라가 갑자기 멈출 수도 있습니다.',
    'The DMZ & Paju tour does not run on weekday public holidays, January 1, over the Seollal and Chuseok holidays, on the gondola inspection days (January 18 to 20, 2027), or on Mondays in March, June, September and December. On other Mondays, and on the day after a holiday period that includes a Monday, Odusan is closed, so the booking page offers Majang Lake instead at the same price, without the view into North Korea. The gondola can also stop at short notice in strong wind.',
    'DMZ・坡州ツアーは、平日の祝日、1月1日、ソルラルと秋夕の連休、ゴンドラ点検日（2027年1月18～20日）、3・6・9・12月の月曜日は休みです。そのほかの月曜日と、月曜日を含む祝日・連休の翌日は烏頭山が休みのため、予約画面で同じ料金の馬場湖コースをご案内します。このコースでは北朝鮮の眺めはありません。強風の際はゴンドラが急に止まることもあります。',
    'DMZ坡州行程在工作日的公众假日、1月1日、春节和中秋假期、缆车检修日（2027年1月18至20日）以及3、6、9、12月的周一休息。其他周一，以及含周一的假日或连休的次日，乌头山休息，预订页面会提供同价改去马场湖的路线，该路线看不到朝鲜。风大时缆车也可能临时停运。'),
  'TOUR-11': t(
    '남이섬·춘천 투어는 서울 호텔에서 오전 8시에 떠나 남이섬과 쁘띠프랑스에 가고 오후 6시쯤 돌아옵니다. 춘천 닭갈비까지 드시면 저녁 8시쯤입니다. 배표(왕복 1인 {krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person})는 포함되지 않아 현장에서 내십니다. 가격이 바뀌기 전에 배표 포함으로 예약하신 분은 그대로 포함입니다. 이 일정보다 더 계시고 싶으시면 차량 1대당 1시간에 {krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour}을 현장에서 내십니다.',
    'The Nami Island & Chuncheon tour leaves your Seoul hotel at 8 AM, visits Nami Island and Petite France, and is back at about 6 PM, or at about 8 PM if you go on to Chuncheon for dakgalbi (spicy chicken). The ferry ticket ({krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person} per person, round trip) is not included and is paid on site. If you booked before the price change, when the ferry was listed as included, it is still included in your booking. If you want to stay longer than this itinerary, it is {krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour} per hour per vehicle, paid on site.',
    '南怡島・春川ツアーは、ソウルのホテルを午前8時に出発し、南怡島とプチフランスを回って、午後6時ごろ戻ります。春川のタッカルビまで行かれる場合は午後8時ごろです。船のチケット（往復1人{krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person}）は含まれず、現地払いです。料金変更前に「船のチケット込み」でご予約済みの方は、そのまま含まれます。この日程より長く滞在をご希望の場合は、車1台につき1時間{krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour}で、現地払いです。',
    '南怡岛春川行程上午8点从首尔酒店出发，游览南怡岛和小法兰西，下午6点左右返回；如前往春川吃辣炒鸡排，晚上8点左右返回。不含船票（往返每人{krw:single_tour_prices.nami-chuncheon.onsite_ferry_per_person}），请在现场支付。如果您在价格调整前以“含船票”预订，船票仍然包含在内。如想比该行程停留更久，每辆车每小时{krw:single_tour_prices.nami-chuncheon.onsite_overtime_per_hour}，在现场支付。'),
  'TOUR-12': t(
    '단양 투어는 서울 호텔에서 오전 7시에 떠나 도담삼봉, 단양강 잔도, 만천하스카이워크, 고수동굴을 돌고 오후 7시 30분쯤 돌아옵니다. 스카이워크는 화요일에 쉬니(공휴일은 엶) 다른 날을 골라 주세요. 스카이워크 입장료 {place:만천하스카이워크}과 동굴 입장료 {place:고수동굴}, 점심은 현장에서 따로 내십니다.',
    'The Danyang tour leaves your Seoul hotel at 7 AM, visits Dodamsambong, the Danyang River cliff trail, Mancheonha Skywalk and Gosu Cave, and is back at about 7:30 PM. The skywalk is closed on Tuesdays except public holidays, so please pick another day. Entry to the skywalk ({place:만천하스카이워크}) and the cave ({place:고수동굴}) and lunch are paid on site.',
    '丹陽ツアーは、ソウルのホテルを午前7時に出発し、島潭三峰、丹陽江桟道、満天下スカイウォーク、古藪洞窟を回って、午後7:30ごろ戻ります。スカイウォークは火曜日が休み（祝日は営業）なので、別の日をお選びください。スカイウォーク（{place:만천하스카이워크}）と洞窟（{place:고수동굴}）の入場料、昼食は現地払いです。',
    '丹阳行程上午7点从首尔酒店出发，游览岛潭三峰、丹阳江栈道、满天下天空步道和古薮洞窟，晚上7:30左右返回。天空步道周二休息（公众假日开放），请选择其他日期。天空步道（{place:만천하스카이워크}）和洞窟（{place:고수동굴}）门票以及午餐需现场另付。'),
  'TOUR-13': t(
    '부산 시티 투어는 부산 안에서 하는 투어이고 서울에서 출발하지 않습니다. 부산 호텔에서 오전 9시에 떠나 감천문화마을, 자갈치시장, 용두산공원, 광안리, 해운대를 돌고 오후 7시쯤 돌아옵니다. 자갈치시장은 매월 첫째·셋째·다섯째 화요일에 쉽니다.',
    'The Busan City Day Tour runs within Busan and does not start in Seoul. It leaves your Busan hotel at 9 AM, visits Gamcheon Culture Village, Jagalchi Market, Yongdusan Park, Gwangalli and Haeundae, and is back at about 7 PM. Jagalchi Market is closed on the first, third and fifth Tuesdays of the month.',
    '釜山シティツアーは釜山市内を巡るツアーで、ソウル発ではありません。釜山のホテルを午前9時に出発し、甘川文化村、チャガルチ市場、龍頭山公園、広安里、海雲台を回って、午後7時ごろ戻ります。チャガルチ市場は毎月第一・第三・第五火曜日が休みです。',
    '釜山城市行程在釜山市内进行，不从首尔出发。上午9点从釜山酒店出发，游览甘川文化村、札嘎其市场、龙头山公园、广安里和海云台，下午7点左右返回。札嘎其市场在每月第一、第三和第五个周二休息。'),
  'TOUR-14': t(
    `서울 나이트투어는 1인 US$${NIGHT}이고, 오후 6시에 명동에서 출발해 약 4.5시간 걸립니다. 반포한강공원과 잠수교를 걷고, 이태원에서 고기구이로 저녁을 드신 뒤, 언덕 위 공원에서 야경을 보고 명동에서 끝납니다. 저녁값은 각자 내십니다. 반포 무지개분수는 3월 중순부터 10월까지만 합니다.`,
    `The Seoul Night Tour is US$${NIGHT} per person. It starts in Myeongdong at 6 PM and takes about 4.5 hours: a walk at Banpo Hangang Park and Jamsu Bridge, a Korean BBQ dinner in Itaewon, and city lights from a hilltop park, ending in Myeongdong. You pay for your own dinner. The Banpo Rainbow Fountain runs only from mid-March to October.`,
    `ソウルナイトツアーは1名様US$${NIGHT}、午後6時に明洞を出発し、約4.5時間です。盤浦漢江公園と潜水橋を歩き、梨泰院で焼肉の夕食をとり、丘の上の公園で夜景を見て、明洞で終わります。夕食代は各自でお支払いください。盤浦の虹の噴水は3月中旬から10月までだけです。`,
    `首尔夜游每人US$${NIGHT}，下午6点从明洞出发，约4.5小时：漫步盘浦汉江公园和潜水桥，在梨泰院吃韩式烤肉晚餐，再到山坡公园看夜景，最后在明洞结束。晚餐费用自付。盘浦彩虹喷泉只在3月中旬至10月开放。`),
  'TOUR-18': t(
    '설악산·속초 투어는 서울 호텔에서 오전 7시 30분에 떠나 설악산 국립공원, 속초관광수산시장, 낙산사에 들르고 오후 7시쯤 돌아옵니다. 공원 입장은 무료이고, 케이블카와 식사는 현장에서 따로 내십니다.',
    'The Seoraksan & Sokcho tour leaves your Seoul hotel at 7:30 AM, visits Seoraksan National Park, Sokcho Tourist & Fishery Market and Naksansa Temple, and is back at about 7 PM. The park is free. The cable car and meals are paid on site.',
    '雪岳山・束草ツアーは、ソウルのホテルを午前7:30に出発し、雪岳山国立公園、束草観光水産市場、洛山寺を回って、午後7時ごろ戻ります。公園の入場は無料で、ケーブルカーとお食事は現地払いです。',
    '雪岳山束草行程上午7:30从首尔酒店出发，游览雪岳山国立公园、束草观光水产市场和洛山寺，下午7点左右返回。公园免费入场，缆车和餐食需现场另付。'),
  // 떠나는 시각: 서울 시티, 강화, 부산 시티 9시, 남이섬 8시, 단양 7시, 서울 출발 경주 6시는 운영자 결정 2026-12-29. 끝나는 때는 투어 화면의 마지막 정류장에서 나온 뒤 돌아오는 길을 더한 값.
  'TOUR-19': t(
    '서울 호텔에서 떠나는 시각과 돌아오는 시각입니다. 경주 오전 6시~밤 10시쯤, 단양 7시~오후 7시 30분쯤, 설악산·속초 7시 30분~오후 7시쯤, 남이섬·춘천 8시~오후 6시쯤(춘천 닭갈비까지 드시면 8시쯤), 서울 시티 9시~오후 7시 30분쯤, DMZ·파주, 수원화성·한국민속촌, 강화 9시~오후 6시쯤, 마장호수 9시~오후 5시쯤입니다. 부산 시티와 부산 출발 경주는 부산 호텔에서 오전 9시에 떠나 오후 7시쯤 돌아옵니다. 교통에 따라 조금 달라집니다.',
    'From your Seoul hotel: Gyeongju 6 AM to about 10 PM, Danyang 7 AM to about 7:30 PM, Seoraksan & Sokcho 7:30 AM to about 7 PM, Nami Island & Chuncheon 8 AM to about 6 PM (about 8 PM with dakgalbi in Chuncheon), Seoul City 9 AM to about 7:30 PM, DMZ & Paju, Suwon Hwaseong & Korean Folk Village and Ganghwa 9 AM to about 6 PM, Majang Lake 9 AM to about 5 PM. From your Busan hotel: Busan City and Gyeongju 9 AM to about 7 PM. Return times shift a little with traffic.',
    'ソウルのホテル出発：慶州は午前6時から午後10時ごろ、丹陽は午前7時から午後7:30ごろ、雪岳山・束草は午前7:30から午後7時ごろ、南怡島・春川は午前8時から午後6時ごろ（春川のタッカルビまで行かれる場合は8時ごろ）、ソウルシティは午前9時から午後7:30ごろ、DMZ・坡州、水原華城・韓国民俗村、江華は午前9時から午後6時ごろ、馬場湖は午前9時から午後5時ごろまで。釜山のホテル出発：釜山シティと慶州は午前9時から午後7時ごろまでです。戻りの時刻は交通状況により多少前後します。',
    '从首尔酒店出发：庆州上午6点至晚上10点左右，丹阳上午7点至晚上7:30左右，雪岳山束草上午7:30至下午7点左右，南怡岛春川上午8点至下午6点左右（如在春川吃辣炒鸡排则8点左右），首尔城市上午9点至晚上7:30左右，DMZ坡州、水原华城韩国民俗村和江华上午9点至下午6点左右，马场湖上午9点至下午5点左右。从釜山酒店出发：釜山城市和庆州上午9点至下午7点左右。返回时间会因交通略有变化。'),
  'TOUR-47': t(
    '비, 추위, 더위만으로 투어를 취소하지는 않습니다. 날씨 때문에 닫힌 곳은 다른 곳으로 바뀔 수 있습니다. 폭우, 폭설, 태풍처럼 다니기에 위험하면 담당자가 연락드려 함께 정합니다. 날씨 때문에 바꾸거나 취소하고 싶으시면 투어 이름과 날짜를 적어 주세요. 담당자가 확인하겠습니다.',
    'Rain, cold or heat alone does not cancel a tour. A stop that is closed because of the weather can be replaced with another one. If it is dangerous to travel, such as in a typhoon or very heavy rain or snow, our team contacts you and we decide together. To change or cancel because of the weather, tell us your tour and its date, and our team will check.',
    '雨や寒さ、暑さだけでツアーを中止することはありません。天候で閉まった場所は別の場所に変わることがあります。大雨、大雪、台風など移動が危険な場合は、担当者がご連絡し、一緒に決めます。天候を理由に変更やキャンセルをご希望の場合は、ツアー名と日付をお知らせください。担当者が確認します。',
    '仅因下雨、寒冷或炎热不会取消行程。因天气关闭的景点可能换成其他地方。如遇暴雨、暴雪、台风等出行危险的情况，工作人员会联系您，一起决定。如想因天气更改或取消，请告诉我们行程名称和日期，由工作人员确认。'),
  'TOUR-48': t(
    '오늘 투어가 그대로 출발하는지는 담당자와 기사가 길 상황을 보고 알려 드립니다. 눈이 온다고 바로 취소하지는 않지만, 길이 위험하면 시각이나 들르는 곳이 바뀔 수 있습니다. 연락을 받으실 때까지 따뜻한 곳에서 기다려 주시고, 예약하신 이름과 투어 이름을 여기에 적어 주세요.',
    'Our team and the driver check the roads and tell you whether today\'s tour leaves as planned. Snow alone does not cancel a tour, but if the roads are dangerous, the time or the stops can change. Please wait somewhere warm until you hear from us, and write here the name on the booking and the tour.',
    '本日のツアーが予定どおり出発するかは、担当者とドライバーが道路状況を見てお知らせします。雪だけで中止にはなりませんが、道が危険な場合は時刻や立ち寄り先が変わることがあります。ご連絡するまで暖かい場所でお待ちいただき、ご予約のお名前とツアー名をこちらにお書きください。',
    '今天的行程是否照常出发，由工作人员和司机查看路况后告诉您。仅因下雪不会取消，但如果道路危险，时间或景点可能改变。请在暖和的地方等候我们的联系，并在这里写下预订人姓名和行程名称。'),
  'TOUR-49': t(
    '서울에서 단양까지는 약 170km, 막히지 않으면 차로 2시간쯤입니다. 패러글라이딩은 단양 투어에 들어 있지 않고 저희가 예약해 드리지 않으니 업체에 직접 예약해 주세요. 예약하신 시각과 장소를 알려 주시면 투어나 차터로 맞출 수 있는지 담당자가 확인하겠습니다.',
    'Danyang is about 170 km from Seoul, around 2 hours by car without traffic. Paragliding is not part of our Danyang tour and we do not book it, so please book directly with an operator. Tell us your flight time and the place, and our team will check whether a tour or a charter can fit around it.',
    'ソウルから丹陽までは約170km、渋滞がなければ車で2時間ほどです。パラグライダーは丹陽ツアーに含まれず、当社では予約を承っていませんので、業者へ直接ご予約ください。ご予約の時刻と場所をお知らせいただければ、ツアーやチャーターで合わせられるか担当者が確認します。',
    '首尔到丹阳约170公里，不堵车时开车约2小时。滑翔伞不包含在丹阳行程内，我们也不代订，请直接向当地商家预订。告诉我们您预订的时间和地点，工作人员会确认行程或包车能否配合。'),
  'TOUR-52': t(
    '마장호수 출렁다리·오두산 투어는 서울 호텔에서 오전 9시에 떠나 마장호수 출렁다리, 오두산 통일전망대, 점심, 파주 프리미엄 아울렛을 돌고 오후 5시쯤 돌아옵니다. DMZ 안에는 들어가지 않고, 북한은 오두산에서 강 건너로 봅니다. 월요일과 월요일이 낀 공휴일이나 연휴의 다음 날, 1월 1일, 설과 추석 연휴에는 쉽니다. 바람이 세거나 얼면 다리가 닫힐 수 있습니다.',
    'The Majang Lake Bridge & North Korea View Tour leaves your Seoul hotel at 9 AM, visits the Majang Lake Suspension Bridge, Odusan Unification Observatory, lunch and Paju Premium Outlets, and is back at about 5 PM. It does not enter the DMZ; you see North Korea across the river from Odusan. No tour on Mondays, the day after a holiday period that includes a Monday, January 1, Seollal and Chuseok. The bridge can close in strong wind or ice.',
    '馬場湖吊り橋・烏頭山ツアーは、ソウルのホテルを午前9時に出発し、馬場湖吊り橋、烏頭山統一展望台、昼食、坡州プレミアムアウトレットを回って、午後5時ごろ戻ります。DMZの中には入らず、北朝鮮は烏頭山から川越しに眺めます。月曜日、月曜日を含む祝日・連休の翌日、1月1日、ソルラルと秋夕の連休は休みです。強風や凍結で橋が閉まることがあります。',
    '马场湖吊桥与乌头山行程上午9点从首尔酒店出发，游览马场湖吊桥、乌头山统一展望台、午餐和坡州名牌折扣购物中心，下午5点左右返回。不进入DMZ，在乌头山隔江眺望朝鲜。周一、含周一的假日或连休的次日、1月1日、春节和中秋假期休息。遇强风或结冰，吊桥可能关闭。'),
  'PASS-1': t(
    `올인원 패스는 서울에서 단양, 전주, 경주를 거쳐 부산에서 끝나는 {num:${P}.days}일 일정입니다. {num:${P}.example_guests}명이 큰 캐리어 6개까지 싣고 스타리아로 함께 가시면 모두 US\${num:${P}.example_total_usd}, 1인 US\${num:${P}.example_per_guest_usd}이고, 인원이 적으면 1인 금액이 올라갑니다. 더 큰 쏠라티 리무진은 요금이 더 높고 손님 {num:${P}.solati_max_guests}명, 큰 캐리어 {num:${P}.solati_max_large_suitcases}개까지입니다. 일행의 가격은 cocotripkr.com/tours/all-in-one-pass 에서 보실 수 있습니다. 온라인으로 결제하지 않고, 담당자가 날짜, 차량, 가이드를 먼저 확인해 드립니다.`,
    `The All-in-One Pass is a {num:${P}.days}-day trip from Seoul via Danyang, Jeonju and Gyeongju to Busan. For {num:${P}.example_guests} guests with up to 6 large suitcases in a Staria it is US\${num:${P}.example_total_usd} in total, US\${num:${P}.example_per_guest_usd} per person; a smaller group pays more per person. The larger Solati limousine costs more and takes up to {num:${P}.solati_max_guests} guests and {num:${P}.solati_max_large_suitcases} large suitcases. See the price for your group at cocotripkr.com/tours/all-in-one-pass. No online payment: our team first checks the dates, vehicle and guide.`,
    `オールインワンパスは、ソウルから丹陽、全州、慶州を経て釜山で終わる{num:${P}.days}日間の旅です。{num:${P}.example_guests}名様が大型スーツケース6個まででスターリアにご一緒の場合、合計US\${num:${P}.example_total_usd}、1名様US\${num:${P}.example_per_guest_usd}で、人数が少ないと1名様の料金は上がります。より大きいソラティ リムジンは料金が高くなり、{num:${P}.solati_max_guests}名様、大型スーツケース{num:${P}.solati_max_large_suitcases}個までです。ご人数の料金は cocotripkr.com/tours/all-in-one-pass でご覧いただけます。オンライン決済はなく、担当者が日程、車両、ガイドを先に確認します。`,
    `全包通票是从首尔经丹阳、全州、庆州到釜山结束的{num:${P}.days}天行程。{num:${P}.example_guests}位客人带最多6个大行李箱同乘Staria时，合计US\${num:${P}.example_total_usd}，每人US\${num:${P}.example_per_guest_usd}；人数越少，每人费用越高。更大的Solati Limousine费用更高，最多可坐{num:${P}.solati_max_guests}位客人、放{num:${P}.solati_max_large_suitcases}个大行李箱。您团队的价格可在 cocotripkr.com/tours/all-in-one-pass 查看。无需在线付款，工作人员会先确认日期、车辆和导游。`),
  'CHAR-8': t(
    '차터와 공항 이동의 정해진 요금은 결제 후 바뀌지 않습니다. 예약보다 더 쓰신 시간과 공항 무료 대기 약 90분을 넘긴 시간만 따로 추가됩니다. 결제 화면에 추정가라고 나온 경우만, 실제 거리나 시간이 10% 넘게 다르면 이용 후 차액을 돌려드리거나 추가로 받습니다. 하루 투어 최저 요금은 하루 정액이라 짧게 다녀와도 차액이 없습니다.',
    'A fixed price for a charter or an airport transfer does not change after payment. Only extra time costs more: time beyond the booking, or airport waiting beyond the free 90 minutes or so. Only if the payment page calls your price an estimate, and the real distance or time differs by more than 10%, is the difference refunded or charged after the trip. The day tour minimum is a flat day price, so a shorter drive gives no money back.',
    'チャーターと空港送迎の確定料金は、お支払い後に変わりません。追加になるのは、ご予約を超えた時間と、空港の無料待機約90分を超えた時間だけです。決済画面に概算と表示された場合のみ、実際の距離や時間が10%を超えて違うと、ご利用後に差額を返金または追加で頂戴します。日帰りツアーの最低料金は1日定額のため、短く終わっても差額の返金はありません。',
    '包车和机场接送的固定价格付款后不会改变。只有超出预订的时间，以及超出机场免费等候约90分钟的时间，才会另外收费。只有付款页面标明为预估价时，如实际距离或时间相差超过10%，用车后会退还或补收差额。一日游最低价为每日固定价格，提前结束也不退差价。'),
  'SHOW-4': t(
    `콘서트 전용 밴은 왕복이면 호텔 픽업 ${C}시간 이상 전, 공연 후 귀가만이면 공연 시작 ${C}시간 이상 전까지 예약하고 무료로 취소하실 수 있습니다. 이미 예약하신 공연이 취소되거나 날짜가 바뀌면 이 취소 마감은 적용되지 않습니다. 새 예약의 마감은 그대로입니다. 날씨, 항공편 취소, 질병 같은 긴급한 사정은 저희에게 알려 주세요. 담당자가 확인하겠습니다.`,
    `You can book the Concert Private Van, and cancel it free of charge, ${C} hours or more before the hotel pickup (round trip) or ${C} hours or more before the show starts (return after the show). If the concert you booked for is cancelled or moved, this cancellation limit does not apply; the deadline for a new booking stays the same. For the weather, a cancelled flight or an emergency such as illness, please write to us and our team will check.`,
    `コンサート専用バンは、往復はホテルお迎えの${C}時間以上前、公演後のお帰りのみは開演の${C}時間以上前まで、ご予約と無料キャンセルができます。ご予約済みの公演が中止・日程変更になった場合、このキャンセル期限は適用されません。新しいご予約の締め切りは変わりません。天候、欠航、病気などの緊急の事情は当社にお知らせください。担当者が確認します。`,
    `演唱会专车往返为酒店接客前${C}小时或更早、仅散场返回为开演前${C}小时或更早，可预订并免费取消。如果您已预订的演出取消或改期，不受此取消期限限制。新预订的截止时间不变。因天气、航班取消或生病等紧急情况，请告诉我们，由工作人员确认。`),
  'CAR-9': t(
    '차량 보험이 어디까지 보상되는지는 담당자가 확인한 뒤 여기로 알려 드리겠습니다. 예약하신 이름과 날짜를 적어 주세요. 개인 여행자 보험은 포함되지 않습니다. 필요하시면 따로 준비해 주세요.',
    'For what the vehicle insurance covers, our team will check and let you know here. Please write the name on the booking and the date. Personal travel insurance is not included, so please arrange your own.',
    '車両の保険でどこまで補償されるかは、担当者が確認のうえ、こちらでお知らせします。ご予約のお名前と日付をお書きください。個人の旅行保険は含まれませんので、各自でご用意ください。',
    '车辆保险的保障范围，由工作人员确认后在这里告诉您。请写下预订人姓名和日期。费用不含个人旅行保险，请您自行购买。'),
  'CAR-14': t(
    '네, 당일 투어와 차터에서는 다니시는 동안 캐리어를 차에 두셔도 됩니다. 기사가 차를 비우는 때도 있으니 여권, 현금, 카드, 전자기기는 꼭 가지고 내려 주세요. 캐리어 개수와 크기는 예약할 때 적어 주세요. 여럿이 함께 타는 서울 나이트투어는 먼저 알려 주시면 담당자가 확인하겠습니다.',
    'Yes, on day tours and charters you can leave your suitcases in the vehicle while you look around. The driver is not always in it, so please take your passport, cash, cards and electronics with you. Enter the number and sizes of your suitcases when you book. For the Seoul Night Tour, which is shared, please ask first and our team will check.',
    'はい、日帰りツアーとチャーターでは、観光の間スーツケースを車に置いておけます。ドライバーが車を離れることもあるため、パスポート、現金、カード、電子機器は必ずお持ちください。スーツケースの数とサイズはご予約時にご記入ください。相乗りのソウルナイトツアーは、先にお知らせいただければ担当者が確認します。',
    '可以。一日游和包车期间，您游览时可以把行李箱放在车上。司机有时会离开车辆，请务必随身携带护照、现金、银行卡和电子产品。预订时请填写行李箱的数量和尺寸。首尔夜游为拼团，请先告诉我们，由工作人员确认。'),
  'PAY-10': t(
    '결제가 끝나면 예약이 접수되고 예약 내용이 담긴 확인 메일을 보내 드립니다. 기사와 차량은 출발 3일 전까지(예약이 늦었으면 배정되는 대로) 알려 드립니다. 배정하지 못하면 예약을 취소하고 전액 환불해 드립니다. 서울 나이트투어는 최소 인원이 모여야 떠납니다.',
    'When the payment is complete, your booking is received and we send a confirmation email with your booking details. We tell you the driver and the vehicle by 3 days before departure, or as soon as they are assigned for a later booking. If we cannot assign them, we cancel the booking and give a full refund. The Seoul Night Tour leaves only with the minimum number of guests.',
    'お支払いが完了するとご予約を受け付け、ご予約内容を記載した確認メールをお送りします。ドライバーと車両は出発の3日前まで（直前のご予約は決まり次第）にお知らせします。手配できない場合はご予約を取り消し、全額返金いたします。ソウルナイトツアーは最少人数が集まった場合のみ出発します。',
    '付款完成后即受理预订，我们会发送包含预订内容的确认邮件。司机和车辆信息会在出发前3天告知您，较晚的预订则在安排好后立即告知。如无法安排，我们会取消预订并全额退款。首尔夜游需达到最少人数才会出发。'),
  'AIR-10': t(
    `네, cocotripkr.com/charter 결제 화면의 공항 이동 요금에는 유류비, 통행료, 주차비, 부가세가 들어 있습니다. ${FROM}~${LAST} 픽업이면 야간 할증도 들어 있습니다. 도착 후 약 90분의 무료 대기를 넘긴 시간만 따로 청구됩니다. 추정가라고 나온 경우에만, 실제 거리나 시간이 10% 넘게 다르면 이용 후 차액을 돌려드리거나 추가로 받습니다.`,
    `Yes. The airport transfer price on the payment page of cocotripkr.com/charter includes fuel, tolls, parking and VAT, and the night surcharge for a pickup between ${FROM} and ${LAST}. Only waiting beyond the free 90 minutes or so after arrival costs extra. If the page calls the price an estimate and the real distance or time differs by more than 10%, the difference is refunded or charged after the trip.`,
    `はい。cocotripkr.com/charter の決済画面の空港送迎料金には、燃料費、通行料、駐車料、付加価値税が含まれ、${FROM}～${LAST}のお迎えでは夜間割増も含まれます。追加になるのは、到着後約90分の無料待機を超えた時間だけです。概算と表示された場合のみ、実際の距離や時間が10%を超えて違うと、ご利用後に差額を返金または追加で頂戴します。`,
    `是的。cocotripkr.com/charter 付款页面上的机场接送价格已含油费、过路费、停车费和增值税，${FROM}至${LAST}接送的夜间附加费也已包含。只有超出到达后约90分钟免费等候的时间才另外收费。仅当页面标明为预估价，且实际距离或时间相差超过10%时，用车后会退还或补收差额。`),
  'MEET-8': t(
    '네, 서울 시내 숙소라면 로비가 없어도 됩니다. 예약할 때 전체 주소와 건물 이름을 적어 주세요. 골목이 좁으면 기사가 가까운 큰길의 만날 자리를 알려 드립니다. 서울 나이트투어는 숙소 픽업이 없고 명동역 3번 출구 옆 작은 공원에서 만납니다.',
    'Yes, a place in Seoul without a lobby is fine. Please enter the full address and the building name when you book. If the street is too narrow, the driver tells you a spot on the nearest main road. The Seoul Night Tour has no pickup and meets at the small park beside Myeongdong Station Exit 3.',
    'はい、ソウル市内の宿ならロビーがなくても大丈夫です。ご予約時に住所全体と建物名をご記入ください。道が狭い場合は、ドライバーが近くの大通りの待ち合わせ場所をお知らせします。ソウルナイトツアーに宿へのお迎えはなく、明洞駅3番出口横の小さな公園に集合します。',
    '可以，首尔市内的住处没有大堂也没关系。预订时请填写完整地址和建筑名称。如果巷子太窄，司机会告诉您附近大路上的会合点。首尔夜游不到住处接客，在明洞站3号出口旁的小公园集合。'),
  'PLAN-3': t(
    '네, 2026-12-23부터 차터나 단독 당일 투어를 결제하시면 한 건마다 최대 5일짜리 AI 여행 플랜 1회가 무료입니다. 예약하신 계정으로 로그인해 마이페이지의 쿠폰에서 1년 안에 쓰시면 됩니다. 로그인 없이 예약하셨으면 PayPal에 적은 이메일(QR 송금은 예약할 때 적은 이메일)로 로그인해 주세요. 공항 이동만, 서울 나이트투어, 콘서트 전용 밴에는 나오지 않고, 예약이 취소되거나 전액 환불되면 안 쓴 이용권도 없어집니다. 일부만 환불된 예약의 이용권은 그대로입니다.',
    'Each charter or private day tour paid from 2026-12-23 comes with one free AI travel plan of up to 5 days. Sign in with your booking account and use it in My Page under Coupons within 1 year. If you booked without one, use the email you gave PayPal (for a QR transfer, the email you entered for the booking). It does not come with an airport transfer on its own, the Seoul Night Tour or the Concert Private Van. An unused pass ends if the booking is cancelled or fully refunded. A partial refund does not affect the pass.',
    'はい、2026-12-23以降にチャーターまたは貸切日帰りツアーをお支払いいただくと、1件ごとに最長5日のAI旅行プランが1回無料です。ご予約のアカウントでログインし、マイページのクーポンから1年以内にお使いください。ログインせずにご予約の場合は、PayPalに入力したメールアドレス（QR送金の場合はご予約時に入力したメールアドレス）でログインしてください。空港送迎のみ、ソウルナイトツアー、コンサート専用バンには付かず、ご予約の取り消しや全額返金の場合、未使用分は無効になります。一部返金の場合、利用券はそのままお使いいただけます。',
    '是的，自2026-12-23起，每付款预订一次包车或私人一日游，即赠一次最长5天的AI旅行计划。请用预订账户登录，在我的页面的优惠券中于1年内使用。未登录预订的，请用您在PayPal填写的邮箱登录（QR转账请使用预订时填写的邮箱）。仅机场接送、首尔夜游和演唱会专车不附赠；预订取消或全额退款时，未使用的次数随之失效。仅部分退款时，使用券仍可使用。'),
  'PLAN-5': t(
    'AI 플랜이 멀리 떨어진 두 곳을 하루에 넣었다면 그대로 다니기 어려울 수 있으니, 하루에는 한 지역만 넣으시는 것이 좋습니다. 예를 들어 경주와 설악산은 서로 차로 약 4시간 30분 거리입니다. 어느 날이 이상한지 여기에 적어 주시면 담당자가 확인하겠습니다.',
    'If the AI plan puts two places far apart on the same day, that day may not work as written, so it is better to keep one area per day. For example, Gyeongju and Seoraksan are about 4 hours 30 minutes apart by car. Tell us which day looks wrong, and our team will check it.',
    'AIプランが離れた2か所を同じ日に入れた場合、そのとおりに回るのは難しいことがあるため、1日1地域がおすすめです。例えば慶州と雪岳山は車で約4時間30分離れています。気になる日をこちらにお書きいただければ、担当者が確認します。',
    '如果AI计划把相距很远的两个地方排在同一天，可能无法照走，建议一天只安排一个地区。例如庆州和雪岳山之间开车约4小时30分钟。请在这里写下哪一天不合适，由工作人员确认。'),
  'CHG-1': t(
    '투어, 차터, 공항 이동은 시작 24시간 이상 전(한국 시각)이면 마이페이지나 메일로 보내 드린 예약 관리 링크에서 날짜를 무료로 바꾸실 수 있습니다. 새 날짜도 24시간 이상 남아 있고 자리가 있어야 하며, 상품, 시각, 인원은 그대로여야 합니다. 콘서트 전용 밴은 여기에 해당하지 않습니다. 화면에서 바꿀 수 없거나 날씨, 항공편 취소, 공연 날짜 변경, 긴급한 사정이 이유이면 알려 주세요. 담당자가 확인하겠습니다.',
    'For tours, charters and airport transfers, you can change the date free of charge 24 hours or more before the start (Korea time), in My Page or with the booking management link we emailed you. The new date must also be 24 hours or more away and available, for the same product, time and party size. This does not apply to the Concert Private Van. If the page does not let you change it, or the reason is the weather, a cancelled flight, a moved concert or an emergency, please tell us and our team will check.',
    'ツアー、チャーター、空港送迎は、開始の24時間以上前（韓国時間）であれば、マイページまたはメールでお送りした予約管理リンクから無料で日付を変更できます。新しい日付も24時間以上先で空きがあり、商品、時刻、人数が同じであることが条件です。コンサート専用バンは対象外です。画面で変更できない場合や、天候、欠航、公演の日程変更、緊急の事情が理由の場合はお知らせください。担当者が確認します。',
    '行程、包车和机场接送在开始前24小时或更早（韩国时间），可在我的页面或邮件中的预订管理链接免费更改日期。新日期距离开始也须有24小时或更久且有空位，产品、时间和人数须相同。演唱会专车不适用。如页面无法更改，或因天气、航班取消、演出改期或紧急情况，请告诉我们，由工作人员确认。'),
  'INFO-5': t(
    'WhatsApp과 홈페이지 채팅에서는 AI가 CocoTrip 안내 매뉴얼에 있는 내용으로 먼저 답하고, 매뉴얼에 없는 것은 담당자가 이어서 답변드립니다. 메일은 AI가 초안을 돕고, 보내기 전에 직원이 읽고 확인합니다.',
    'On WhatsApp and in the website chat, an AI answers first from the CocoTrip guest manual, and our team takes over what the manual does not cover. For email, AI helps with the draft, and a member of our staff reads and checks it before it is sent.',
    'WhatsAppとホームページのチャットでは、AIがCocoTripの案内マニュアルをもとに先にお答えし、マニュアルにない内容は担当者が引き継ぎます。メールはAIが下書きを手伝い、送る前にスタッフが読んで確認します。',
    '在WhatsApp和网站聊天中，AI会先根据CocoTrip的服务手册回答，手册中没有的内容由工作人员接手。邮件由AI协助起草，发送前由工作人员阅读并确认。'),
  'INFO-8': t(
    '저희는 eSIM을 직접 판매하지 않습니다. 휴대폰이 eSIM을 지원하고 통신사 잠금이 풀려 있으면 온라인으로 사는 eSIM이 간편하고, eSIM이 안 되는 휴대폰은 공항의 통신사 로밍센터에서 유심을 사시면 됩니다. 통신사 잠금이 걸린 휴대폰은 유심도 안 될 수 있으니 떠나기 전에 통신사에 확인해 주세요. 저희 차량에는 WiFi가 없으니 여행 전에 데이터를 준비해 주세요.',
    'We do not sell eSIMs ourselves. If your phone supports eSIM and is not locked to your carrier, an eSIM bought online is the easier choice. For a phone without eSIM, buy a SIM card at a mobile carrier\'s roaming center at the airport. A locked phone may not work with either, so please check with your carrier before you leave. Our vehicles have no WiFi, so please arrange mobile data before your trip.',
    '当社ではeSIMを直接販売しておりません。スマートフォンがeSIMに対応し、SIMロックがなければ、オンラインで買えるeSIMが手軽です。eSIM非対応の場合は、空港の通信会社ローミングセンターでSIMカードをお求めください。SIMロックのあるスマートフォンはSIMカードも使えないことがあるため、ご出発前に通信会社にご確認ください。当社の車両にWiFiはありませんので、ご旅行前にデータ通信をご用意ください。',
    '我们不直接销售eSIM。如果您的手机支持eSIM且未被运营商锁定，在网上购买eSIM更方便；不支持eSIM的手机可在机场的运营商漫游中心购买SIM卡。被锁定的手机可能连SIM卡也无法使用，请在出发前向运营商确认。我们的车上没有WiFi，请在出行前准备好流量。'),
  'INFO-11': t(
    '네, 한국 어디서나 1330에 전화하시면 관광통역안내를 받으실 수 있습니다. 오전 7시부터 자정까지 쉬는 날 없이 하며, 한국어, 영어, 일본어, 중국어 등으로 길과 교통, 통역을 도와줍니다. 급한 사고나 질병은 119, 범죄는 112입니다.',
    'Yes, call 1330 anywhere in Korea for the travel helpline. It is open every day from 7 AM to midnight and helps with directions, transport and interpreting in Korean, English, Japanese, Chinese and more. For an accident or a sudden illness call 119, for a crime call 112.',
    'はい、韓国のどこからでも1330に電話すると、観光通訳案内を利用できます。午前7時から深夜0時まで年中無休で、韓国語、英語、日本語、中国語などで道や交通、通訳を助けてくれます。急な事故や病気は119、犯罪は112です。',
    '可以，在韩国任何地方拨打1330，即可使用旅游咨询翻译热线。每天早上7点至午夜，全年无休，以韩语、英语、日语、中文等提供问路、交通和翻译帮助。突发事故或疾病请拨打119，遇到犯罪请拨打112。'),
};

const DAY = '2026-12-29';
const add = (id, topic, q, text, src, dates = {}) => ({ id, topic, q, ...text, src, checked: DAY, ...dates });
const TOURS = ['src/data/tours.ts', 'api/_shared/place-facts.js'];

/** 새 번호 (2026-12-29): 한 답에 묶여 있던 투어를 나눈 것과, 손님이 자주 묻는데 답이 없던 것. */
export const MANUAL_NEW = [
  add('TOUR-53', 'tour', '강화 투어는 어디를 가나요?', t(
    '강화 투어는 서울 호텔에서 오전 9시에 떠나 전등사, 광성보, 동막해변을 돌고 오후 6시쯤 돌아옵니다. 광성보 입장료 {place:광성보}과 점심은 현장에서 따로 내십니다.',
    'The Ganghwa tour leaves your Seoul hotel at 9 AM, visits Jeondeungsa Temple, Gwangseongbo Fortress and Dongmak Beach, and is back at about 6 PM. Entry to the fortress ({place:광성보}) and lunch are paid on site.',
    '江華ツアーは、ソウルのホテルを午前9時に出発し、伝灯寺、広城堡、東幕海辺を回って、午後6時ごろ戻ります。広城堡の入場料（{place:광성보}）と昼食は現地払いです。',
    '江华行程上午9点从首尔酒店出发，游览传灯寺、广城堡和东幕海边，下午6点左右返回。广城堡门票（{place:광성보}）和午餐需现场另付。'), TOURS),
  add('TOUR-54', 'tour', '서울에서 출발하는 경주 투어는 어디를 가나요?', t(
    '서울 출발 경주 투어는 서울 호텔에서 오전 6시에 떠나 불국사, 석굴암, 대릉원, 동궁과 월지를 돌고 밤 10시쯤 돌아옵니다. 편도 약 4시간을 차로 가는 아주 긴 하루입니다. 천마총 {place:대릉원·천마총}, 동궁과 월지 {place:동궁과 월지 (안압지)}과 점심은 현장에서 따로 내십니다. 부산에서 출발하는 경주 투어는 값과 들르는 곳이 다릅니다.',
    'The Gyeongju tour from Seoul leaves your Seoul hotel at 6 AM, visits Bulguksa, Seokguram, Daereungwon and Donggung Palace and Wolji Pond, and is back at about 10 PM. It is a very long day, about 4 hours by car each way. Cheonmachong Tomb ({place:대릉원·천마총}), Donggung and Wolji ({place:동궁과 월지 (안압지)}) and lunch are paid on site. The Gyeongju tour from Busan has a different price and different stops.',
    'ソウル発の慶州ツアーは、ソウルのホテルを午前6時に出発し、仏国寺、石窟庵、大陵苑、東宮と月池を回って、午後10時ごろ戻ります。片道約4時間を車で移動するとても長い1日です。天馬塚（{place:대릉원·천마총}）、東宮と月池（{place:동궁과 월지 (안압지)}）、昼食は現地払いです。釜山発の慶州ツアーは料金と立ち寄り先が異なります。',
    '首尔出发的庆州行程上午6点从首尔酒店出发，游览佛国寺、石窟庵、大陵苑、东宫与月池，晚上10点左右返回。单程开车约4小时，是非常长的一天。天马冢（{place:대릉원·천마총}）、东宫与月池（{place:동궁과 월지 (안압지)}）门票和午餐需现场另付。釜山出发的庆州行程价格和景点不同。'), TOURS),
  add('TOUR-55', 'tour', '부산에서 출발하는 경주 투어는 어디를 가나요?', t(
    '부산 출발 경주 투어는 부산 호텔에서 오전 9시에 떠나 불국사, 황리단길, 대릉원과 첨성대, 월정교, 동궁과 월지를 돌고 오후 7시쯤 부산으로 돌아옵니다. 석굴암은 일정에 없습니다. 동궁과 월지 {place:동궁과 월지 (안압지)}, 천마총 안에 들어가시면 {place:대릉원·천마총}, 점심은 현장에서 따로 내십니다.',
    'The Gyeongju tour from Busan leaves your Busan hotel at 9 AM, visits Bulguksa, Hwangridan-gil, Daereungwon and Cheomseongdae, Woljeonggyo Bridge and Donggung Palace and Wolji Pond, and is back in Busan at about 7 PM. Seokguram is not on the route. Donggung and Wolji ({place:동궁과 월지 (안압지)}), Cheonmachong Tomb if you go inside ({place:대릉원·천마총}) and lunch are paid on site.',
    '釜山発の慶州ツアーは、釜山のホテルを午前9時に出発し、仏国寺、皇理団キル、大陵苑と瞻星台、月精橋、東宮と月池を回って、午後7時ごろ釜山に戻ります。石窟庵は日程にありません。東宮と月池（{place:동궁과 월지 (안압지)}）、天馬塚の中に入る場合（{place:대릉원·천마총}）、昼食は現地払いです。',
    '釜山出发的庆州行程上午9点从釜山酒店出发，游览佛国寺、皇理团路、大陵苑和瞻星台、月精桥、东宫与月池，下午7点左右返回釜山。行程不含石窟庵。东宫与月池（{place:동궁과 월지 (안압지)}）、进入天马冢（{place:대릉원·천마총}）的门票和午餐需现场另付。'), TOURS),
  add('TOUR-56', 'tour', '수원화성·한국민속촌 투어는 어디를 가나요?', t(
    '수원화성·한국민속촌 투어는 서울 호텔에서 오전 9시에 떠나 한국민속촌, 화성행궁과 수원화성, 스타필드 수원 별마당도서관을 돌고 오후 6시쯤 돌아옵니다. 화성행궁은 {place:화성행궁·수원화성}이고, 민속촌 입장료는 해마다 바뀌어 투어 화면에 적어 둡니다. 입장권과 점심은 현장에서 따로 내십니다.',
    'The Suwon Hwaseong & Korean Folk Village tour leaves your Seoul hotel at 9 AM, visits the Korean Folk Village, Hwaseong Haenggung and Suwon Hwaseong, and Starfield Library, and is back at about 6 PM. Hwaseong Haenggung is {place:화성행궁·수원화성}; the Folk Village fee changes by year and is on the tour page. Tickets and lunch are paid on site.',
    '水原華城・韓国民俗村ツアーは、ソウルのホテルを午前9時に出発し、韓国民俗村、華城行宮と水原華城、スターフィールド水原のピョルマダン図書館を回って、午後6時ごろ戻ります。華城行宮は{place:화성행궁·수원화성}で、民俗村の入場料は年ごとに変わるためツアーページに載せています。入場券と昼食は現地払いです。',
    '水原华城韩国民俗村行程上午9点从首尔酒店出发，游览韩国民俗村、华城行宫与水原华城、星空图书馆，下午6点左右返回。华城行宫门票{place:화성행궁·수원화성}；民俗村门票每年有变，以行程页面为准。门票和午餐需现场另付。'), TOURS),
  add('TOUR-57', 'tour', '겨울 눈썰매·별빛정원 투어는 어디를 가나요?', t(
    '겨울 눈썰매·별빛정원 투어는 2027년 2월 14일까지 하고, 서울 호텔에서 오전 10시에 떠나 비발디파크 스노위랜드와 아침고요수목원을 돌고 오후 8시쯤 돌아옵니다. 수목원은 {place:아침고요수목원}, 스노위랜드는 요일에 따라 {place:비발디파크 스노위랜드}부터이고, 입장권과 식사는 현장에서 따로 내십니다.',
    'The Winter Snow Park & Starlight Garden tour runs until February 14, 2027. It leaves your Seoul hotel at 10 AM, visits Vivaldi Park Snowyland and the Garden of Morning Calm, and is back at about 8 PM. The garden is {place:아침고요수목원} and Snowyland is from {place:비발디파크 스노위랜드}, depending on the day. Tickets and meals are paid on site.',
    '冬の雪そり・星明かり庭園ツアーは2027年2月14日まで。ソウルのホテルを午前10時に出発し、ビバルディパークのスノーウィーランドと朝の静けさ樹木園を回って、午後8時ごろ戻ります。樹木園は{place:아침고요수목원}、スノーウィーランドは曜日により{place:비발디파크 스노위랜드}からで、入場券とお食事は現地払いです。',
    '冬季雪橇与星光庭园行程开放至2027年2月14日，上午10点从首尔酒店出发，游览维瓦尔第公园Snowyland和晨静树木园，下午8点左右返回。树木园门票{place:아침고요수목원}，Snowyland按日期不同{place:비발디파크 스노위랜드}起，门票和餐食需现场另付。'), TOURS, { until: '2027-02-14' }),
  add('TOUR-58', 'tour', '어떤 투어가 있나요? 추천해 주세요', t(
    '서울에서 떠나는 당일 투어는 서울 시티, DMZ·파주, 마장호수·오두산, 남이섬·춘천, 수원화성·한국민속촌, 강화, 단양, 설악산·속초, 경주가 있고, 부산에서는 부산 시티와 경주 투어가 있습니다. 처음 오셨으면 서울 시티, 자연을 좋아하시면 남이섬이나 설악산, 밤 풍경은 서울 나이트투어가 맞습니다. 무엇을 좋아하시고, 날짜와 인원은 어떻게 되시나요?',
    'Day tours from Seoul: Seoul City, DMZ & Paju, Majang Lake & Odusan, Nami Island & Chuncheon, Suwon Hwaseong & Korean Folk Village, Ganghwa, Danyang, Seoraksan & Sokcho, and Gyeongju. From Busan: Busan City and Gyeongju. For a first visit choose Seoul City, for nature Nami Island or Seoraksan, for the city at night the Seoul Night Tour. What do you like to see, and what are your date and group size?',
    'ソウル発の日帰りツアーは、ソウルシティ、DMZ・坡州、馬場湖・烏頭山、南怡島・春川、水原華城・韓国民俗村、江華、丹陽、雪岳山・束草、慶州、釜山発は釜山シティと慶州です。初めてならソウルシティ、自然がお好きなら南怡島か雪岳山、夜景ならソウルナイトツアーがおすすめです。どんな場所がお好きですか。日付と人数もお聞かせください。',
    '首尔出发的一日游有：首尔城市、DMZ坡州、马场湖与乌头山、南怡岛春川、水原华城韩国民俗村、江华、丹阳、雪岳山束草和庆州；釜山出发的有釜山城市和庆州。第一次来推荐首尔城市，喜欢自然推荐南怡岛或雪岳山，看夜景推荐首尔夜游。您喜欢看什么？日期和人数是多少？'), ['src/data/tours.ts']),
  add('TOUR-59', 'tour', '투어마다 쉬는 날이 언제인가요?', t(
    '투어 달력에서 고를 수 없는 날이 그 투어가 쉬는 날입니다. 들르는 곳만 쉬는 날도 있습니다: 서울 시티의 경복궁과 단양의 만천하스카이워크는 화요일(공휴일이면 엽니다), 부산의 자갈치시장은 매월 첫 번째, 세 번째, 다섯 번째 화요일입니다. DMZ·파주와 마장호수 투어는 쉬는 날이 더 있습니다. 어느 투어, 어느 날짜를 보고 계신가요?',
    'A date you cannot pick in the tour calendar is a day that tour does not run. Some single stops also close: Gyeongbokgung Palace (Seoul City) and Mancheonha Skywalk (Danyang) on Tuesdays (open if it is a public holiday), and Jagalchi Market (Busan) on the first, third and fifth Tuesdays of the month. The DMZ & Paju and Majang Lake tours have more closed days. Which tour and date are you looking at?',
    'ツアーカレンダーで選べない日が、そのツアーの休みです。立ち寄り先だけが休む日もあります。ソウルシティの景福宮と丹陽の満天下スカイウォークは火曜日（祝日は開きます）、釜山のチャガルチ市場は毎月第一・第三・第五火曜日です。DMZ・坡州と馬場湖のツアーは休みがほかにもあります。どのツアーの、いつをお考えですか。',
    '行程日历中不能选择的日期，就是该行程的休息日。个别景点也有休息日：首尔城市的景福宫和丹阳的满天下天空步道为周二（公众假日开放），釜山的札嘎其市场为每月第一、第三、第五个周二。DMZ坡州和马场湖行程还有其他休息日。您想看哪个行程、哪一天？'), ['api/_shared/closed-days.js', 'api/_shared/place-facts.js']),
  add('TOUR-60', 'tour', '서울 투어 입장료는 얼마인가요?', t(
    '서울 시티 종일 투어의 입장료는 투어 값에 들어 있지 않고 현장에서 내십니다. 경복궁은 어른 {place:경복궁}(한복을 입으면 무료)입니다. 남산은 케이블카나 순환버스 요금만 내시면 되고, 타워 전망대는 2027년 1월부터 3월까지 공사로 쉽니다. 다른 곳은 무료입니다.',
    'Entrance fees on the Seoul City Full-Day Tour are not in the tour price; you pay on site. Gyeongbokgung Palace is {place:경복궁} per adult, free if you wear hanbok. At Namsan you pay only the cable car or shuttle bus, and the tower observatory is closed for renovation from January to March 2027. The other stops are free.',
    'ソウルシティ終日ツアーの入場料はツアー料金に含まれず、現地払いです。景福宮は大人{place:경복궁}（韓服着用なら無料）です。南山はケーブルカーか循環バスの料金だけで、タワーの展望台は2027年1月から3月まで工事で休みます。そのほかの場所は無料です。',
    '首尔城市全日游的门票不包含在行程价格内，需现场支付。景福宫成人{place:경복궁}（穿韩服免费）。南山只需付缆车或循环巴士费用，塔上观景台因施工于2027年1月至3月关闭。其他景点免费。'), TOURS, { recheck: '2027-01-15' }),
  add('TOUR-61', 'tour', '남이섬·DMZ·부산 투어에서 따로 내는 돈은 얼마인가요?', t(
    '투어 값 말고 현장에서 내시는 입장료(어른)입니다. 남이섬·춘천: 남이섬 배표 {place:남이섬}(왕복), 쁘띠프랑스 입장권은 현장 요금(예전에 배표가 포함된 값으로 예약하신 분은 그대로 포함). DMZ·파주: 곤돌라 {place:임진각 평화곤돌라}(일반 캐빈 왕복). 부산 시티: 부산타워 {place:용두산공원·부산타워}. 식사는 따로입니다.',
    'Adult fees you pay on site, besides the tour price. Nami Island & Chuncheon: ferry {place:남이섬} (round trip), Petite France at the gate price (if you booked when the ferry was listed as included, it still is). DMZ & Paju: gondola {place:임진각 평화곤돌라} (regular cabin, round trip). Busan City: Busan Tower {place:용두산공원·부산타워}. Meals are extra.',
    'ツアー料金のほかに現地でお支払いいただく入場料（大人）です。南怡島・春川：船 {place:남이섬}（往復）、プチフランスは現地の料金（以前「船代込み」でご予約の方は、そのまま含まれます）。DMZ・坡州：ゴンドラ {place:임진각 평화곤돌라}（一般キャビン往復）。釜山シティ：釜山タワー {place:용두산공원·부산타워}。お食事は別途です。',
    '以下为行程价格之外需现场支付的成人费用。南怡岛春川：渡轮{place:남이섬}（往返），小法兰西按现场票价（之前按“含渡轮票”预订的仍然包含）。DMZ坡州：缆车{place:임진각 평화곤돌라}（普通车厢往返）。釜山城市：釜山塔{place:용두산공원·부산타워}。餐食另付。'), TOURS, { recheck: '2027-03-01' }),
  add('TOUR-62', 'tour', '점심은 어디서 먹고 얼마쯤 하나요?', t(
    '점심은 투어 값에 들어 있지 않고, 들르는 곳에서 식당을 골라 각자 내십니다. 값은 식당에 따라 다릅니다. 못 드시는 음식이 있으면 예약할 때 적어 주세요.',
    'Lunch is not in the tour price: you choose a restaurant at one of the stops and pay there. Prices depend on the restaurant. If there is food you cannot eat, please write it when you book.',
    '昼食はツアー料金に含まれず、立ち寄り先でお店を選んで各自お支払いいただきます。料金はお店によって異なります。召し上がれないものがあれば、ご予約時にお書きください。',
    '午餐不包含在行程价格内，您可在途经地点自选餐厅并现场付款，价格因餐厅而异。如有不能吃的食物，请在预订时写明。'), ['src/data/tours.ts']),
  add('PASS-2', 'charter', '올인원 패스에는 무엇이 들어 있고 짐은 얼마나 싣나요?', t(
    `올인원 패스에는 전용 차량, 기사, 유류비, 통행료, 주차비, 면허 가이드, 일정에 표시된 입장권이 들어 있습니다. 호텔, 식사, 한복 대여, 체험, 여행자 보험은 들어 있지 않습니다. 스타리아는 큰 캐리어 6개까지이고, 요금이 더 높은 쏠라티 리무진은 손님 {num:${P}.solati_max_guests}명, 큰 캐리어 {num:${P}.solati_max_large_suitcases}개까지입니다. 넘으면 따로 견적해 드립니다.`,
    `The All-in-One Pass includes a private vehicle, driver, fuel, tolls, parking, a licensed guide and the entrance tickets marked in the schedule. Hotels, meals, hanbok rental, activities and travel insurance are not included. A Staria takes up to 6 large suitcases; the larger Solati limousine costs more and takes up to {num:${P}.solati_max_guests} guests and {num:${P}.solati_max_large_suitcases} large suitcases. Beyond that we quote separately.`,
    `オールインワンパスには、専用車両、ドライバー、燃料費、通行料、駐車料、有資格ガイド、日程表に記載の入場券が含まれます。ホテル、お食事、韓服レンタル、体験、旅行保険は含まれません。スターリアは大型スーツケース6個まで、料金の高いソラティリムジンはお客様{num:${P}.solati_max_guests}名、大型スーツケース{num:${P}.solati_max_large_suitcases}個までです。それを超える場合は個別にお見積もりします。`,
    `全包通票包含专车、司机、油费、过路费、停车费、持证导游以及行程中标明的门票；不含酒店、餐食、韩服租赁、体验和旅行保险。Staria最多放6个大行李箱；价格更高的Solati豪华车最多乘坐{num:${P}.solati_max_guests}位客人、{num:${P}.solati_max_large_suitcases}个大行李箱。超出时另行报价。`), ['api/_pricing_spec.json', '올인원 패스 화면']),
  add('CHG-4', 'change', '편명, 이름, 전화번호, 메일을 잘못 적었어요', t(
    '괜찮습니다. 예약하신 이름과 이용 날짜, 고칠 내용을 여기에 적어 주시면 담당자가 확인해 고쳐 드리겠습니다. 카드 번호나 비밀번호는 적지 말아 주세요.',
    'No problem. Write here the name on the booking, the date, and what should be corrected, and our team will check and correct it. Please do not send card numbers or passwords.',
    '大丈夫です。ご予約のお名前、ご利用日、直したい内容をこちらにお書きください。担当者が確認して修正します。カード番号やパスワードは書かないでください。',
    '没关系。请在这里写下预订人姓名、使用日期和需要更正的内容，工作人员会确认并更正。请不要发送银行卡号或密码。'), ['운영자 규칙 2026-12-25 (애매한 안내 정하기)']),
  add('PAY-11', 'payment', '현금이나 원화로, 또는 당일에 낼 수 있나요?', t(
    '홈페이지 예약은 예약할 때 PayPal로 전액 결제하시며, 현금이나 당일 결제는 받지 않습니다. PayPal 화면에서 카드도 쓰실 수 있고, 금액은 미국 달러로 나옵니다. 입장료, 식사, 한복 대여처럼 투어 값에 없는 것만 현장에서 내십니다.',
    'A booking on our website is paid in full with PayPal when you book; we do not take cash or payment on the day for it. You can also use a card on the PayPal page, and the amount is in US dollars. Only things outside the tour price, such as entrance fees, meals and hanbok rental, are paid on site.',
    'ホームページのご予約は、ご予約時にPayPalで全額お支払いいただき、現金や当日のお支払いは承っておりません。PayPalの画面ではカードも使え、金額は米ドルで表示されます。入場料、お食事、韓服レンタルなど、ツアー料金に含まれないものだけ現地払いです。',
    '网站预订需在预订时通过PayPal全额付款，不接受现金或当天付款。PayPal页面也可使用银行卡，金额以美元显示。只有门票、餐食、韩服租赁等不包含在行程价格内的项目需现场支付。'), ['PAY-1', 'PAY-8']),
  add('MEET-9', 'meeting', '기사가 짐 싣는 것을 도와주나요?', t(
    '네, 기사가 차에 짐을 싣고 내리는 것을 도와 드립니다. 아주 무겁거나 큰 짐이 있으면 예약할 때 추가 요청사항에 적어 주세요.',
    'Yes, the driver helps you load and unload your luggage. If you have something very heavy or large, please write it in the special requests when you book.',
    'はい、ドライバーがお荷物の積み降ろしをお手伝いします。とても重いものや大きいものがある場合は、ご予約時に追加リクエストにお書きください。',
    '是的，司机会帮您装卸行李。如有很重或很大的物品，请在预订时填写在附加要求中。'), ['src/i18n/locales/ko.json']),
  add('TOUR-63', 'tour', '제주도 투어도 있나요?', t(
    '홈페이지에 정해진 제주 당일 투어 상품은 없습니다. 제주공항 이동은 cocotripkr.com/charter 에서 가격을 보고 예약하실 수 있습니다. 제주에서 차와 기사를 하루 쓰고 싶으시면 날짜, 인원, 가고 싶은 곳을 적어 주세요. 담당자가 확인하겠습니다.',
    'We have no ready-made Jeju day tour on our website. For a transfer from or to Jeju Airport, see the price and book on cocotripkr.com/charter. To use a van with a driver in Jeju for a day, tell us your date, group size and the places you want to see, and our team will check.',
    'ホームページに決まった済州の日帰りツアーはありません。済州空港の送迎は cocotripkr.com/charter で料金を見てご予約いただけます。済州でドライバー付きの車を1日ご利用になりたい場合は、日付、人数、行きたい場所をお知らせください。担当者が確認します。',
    '网站上没有现成的济州一日游。济州机场接送可在 cocotripkr.com/charter 查看价格并预订。如想在济州包车带司机一天，请告诉我们日期、人数和想去的地方，由工作人员确认。'), ['src/data/tours.ts', 'src/pages/CharterPage.tsx']),
  add('INFO-29', 'contact', '제 개인정보는 어떻게 쓰나요?', t(
    '예약과 안내에 쓰며, 무엇을 얼마나 보관하는지는 cocotripkr.com/privacy 에 적혀 있습니다. 내 정보를 보거나 지우고 싶으시면 여기에 적어 주세요. 담당자가 확인하겠습니다.',
    'We use your information for your booking and to answer you. What we keep and for how long is written at cocotripkr.com/privacy. To see or delete your information, write here and our team will check.',
    'お客様の情報は、ご予約とご案内のために使います。何をどのくらい保管するかは cocotripkr.com/privacy に書いてあります。ご自身の情報の確認や削除をご希望の場合は、こちらにお書きください。担当者が確認します。',
    '您的信息用于预订和为您提供服务。我们保存哪些信息、保存多久，请见 cocotripkr.com/privacy。如想查看或删除您的信息，请在这里写下，由工作人员确认。'), ['src/pages/Privacy']),
  add('HELP-12', 'help', '기사가 안 오거나 저희 사정으로 못 가면 보상해 주나요?', t(
    '저희 사정으로 이용하지 못하시면 전액 환불해 드립니다. 대신 타신 택시비 같은 비용은 담당자가 영수증과 상황을 확인한 뒤 답변드리니, 영수증을 보관해 주세요. 이미 겪으신 일이면 예약하신 이름, 날짜, 있었던 일을 여기에 적어 주세요.',
    'If your trip cannot take place for a reason on our side, you get a full refund. For other costs, such as a taxi you took instead, our team checks the receipt and what happened and then replies to you, so please keep the receipt. If this has already happened, write here the name on the booking, the date and what happened.',
    '当社の都合でご利用いただけない場合は、全額返金いたします。代わりに乗ったタクシー代などの費用は、担当者が領収書と状況を確認してお返事しますので、領収書をお持ちください。すでに起きたことでしたら、ご予約のお名前、日付、あったことをこちらにお書きください。',
    '如因我们的原因无法成行，我们会全额退款。改乘出租车等其他费用，由工作人员核对收据和情况后答复您，请保留收据。如果已经发生，请在这里写下预订人姓名、日期和经过。'), ['운영자 결정 2026-12-29 (사고 수습 기준)']),
];
