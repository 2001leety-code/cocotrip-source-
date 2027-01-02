/**
 * AI 에 글자 그대로 보내도 되는 낱말 (운영자 2026-12-31 "개인정보 원문 외부전송 금지").
 * 여기 없는 말은 번호표([w1])로 바꿔 보낸다(auto-quote-tokens.js). 그래서 사람 이름, 계정, 처음 보는 호텔 이름은 이름표가 없어도 나가지 않는다.
 * 더할 때: 여행과 차를 말하는 흔한 낱말과 널리 알려진 곳의 이름만. 사람 이름으로도 쓰는 말(grace, mark, june 밖의 이름)은 넣지 않는다.
 */
const words = (text) => text.trim().split(/\s+/);

/** 영어. 끝에 s, es, ed, d, ing, ly, 's 가 붙은 것도 같은 말로 본다. */
export const EN_WORDS = new Set(words(`
a an the this that these those it its is are was were be been being am im ive id ill were weve wed well youre theyre dont doesnt didnt wont cant couldnt wouldnt isnt arent
i me my mine we us our ours you your yours he she him her his hers they them their theirs who whom whose which what when where why how
and or but if so because as than then also too plus both either neither not no none nor yes ok okay only just even still yet already again
of in on at to from for with without by via per into onto off up down out over under near nearby around about between through during before after until till since within along across towards toward behind beside inside outside
one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty half couple dozen several few many much more most less least some any all each every other another same different first second third last next previous following once twice
do does did done have has had having can could will would shall should may might must need want wish like love prefer require request ask inquire enquire inquiry enquiry wonder know think hope plan look find see check confirm advise tell let give get got take took bring brought carry come came coming go goes going gone leave left leaving arrive arrival land landed depart departure fly flew flying flown board stay sleep meet wait stop visit travel trip drive drove ride walk start begin finish end return back book reserve reservation booking hire rent rental charter arrange organize organise offer provide supply include included exclude excluding cost charge pay paid payment cancel cancellation change modify move postpone reschedule add extra additional remove split share fit seat sit use make made send sent write reply respond answer contact call message keep put hold help assist work open close closed
price pricing rate fare fee quote quotation estimate total sum amount budget cheap cheaper expensive discount deal best better good great nice fine deposit balance invoice receipt refund tax toll tolls fuel gas parking tip tips card cash paypal bank transfer transfers currency won krw usd dollar euro approx approximately roughly firm final exact fixed
people person persons pax ppl passenger guest guests adult adults child children kid kids infant baby babies toddler teen teenager senior elderly family families group party member parent mother father mom dad mum wife husband spouse partner son daughter brother sister aunt uncle cousin grandmother grandfather grandparent grandma grandpa grandson granddaughter friend friends colleague boyfriend girlfriend couple couples man men woman women boy girl lady gentleman everyone everybody anyone someone nobody myself ourselves alone solo
year years yr yrs old age aged ages month months week weeks weekend day days night nights hour hours hr hrs minute minutes min mins morning afternoon evening noon midday midnight today tonight tomorrow yesterday early late later earlier soon now am pm h o clock oclock time times date dates daily overnight
january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun st nd rd th
bag bags baggage luggage suitcase suitcases case cases carry carryon backpack trunk trolley box boxes large big bigger small smaller medium sized size inch inches kg cabin checked hand handbag stroller pram wheelchair golf ski skis snowboard board equipment gear bike bicycle guitar instrument
car cars van vans vehicle vehicles minivan bus buses minibus coach taxi cab sedan suv limo limousine truck staria starex sprinter solati carnival hyundai kia benz mercedes seater seaters driver drivers chauffeur chauffeured guide guides guided interpreter translator english korean japanese chinese mandarin cantonese speaking speak language private shared luxury premium vip standard economy comfortable spacious safe child booster seat seats belt
pick picked pickup pickups drop dropped dropoff dropoffs transport transportation transit shuttle service services one way oneway round roundtrip trip trips direct directly door stopover layover connecting route road distance km kilometer mile far close long short quick fast slow
airport airports terminal terminals gate flight flights plane airplane airline number no nos arrivals departures international domestic station train ktx subway metro port ferry cruise ship pier immigration customs exit entrance lobby counter
hotel hotels hostel airbnb guesthouse guest house accommodation apartment residence resort inn motel home place places location locations address area district city town village center centre downtown street road avenue building floor room lobby
tour tours touring tourist tourism sightseeing itinerary schedule attraction attractions palace temple tower market museum park beach island mountain lake river folk village garden theme restaurant food lunch dinner breakfast shopping mall outlet shop store cafe spa hiking snow winter summer spring autumn fall rain weather experience ticket tickets entry entrance admission option options available availability possible suggestion suggest recommend recommendation advice idea ideas
hi hello hey dear sir madam sirs team good morning greetings regards best kind kindly warm sincerely cheers thanks thank thankyou please pls welcome sorry appreciate appreciated advance forward hearing hear looking soon wishes question questions information info detail details regarding concerning re fwd subject note notes please urgent asap interested interest possible sure certain maybe perhaps probably likely able unable ready happy glad
name full first last guest phone mobile telephone tel cell whatsapp wechat line kakao kakaotalk telegram instagram facebook email mail number id
up to minimum maximum max least flexible fixed exactly around roughly either way both ways separate separately together instead rather actually correction mistake updated update new old original current currently above below left right side
korea south north korean seoul busan asia europe america american usa us uk united states kingdom canada australia zealand singapore malaysia indonesia thailand vietnam philippines india china japan taiwan hong kong germany france italy spain netherlands dubai
new york los angeles san francisco london paris sydney melbourne auckland toronto vancouver tokyo osaka bangkok manila jakarta taipei shanghai beijing
purpose business work meeting conference wedding honeymoon holiday vacation birthday anniversary event
there here ever never always usually often sometimes while against due per cent percent non etc eg ie vs x
cocotrip destination destinations origin terms term policy policies condition conditions rule rules mart supermarket hospital university campus adventure world talk reply soonest earliest latest weekday weekdays noon onwards onward directly mostly mainly total totalling totaling plus extra detour pass passing enough room space big-sized hourly half-day reliable professional licensed insured english-speaking smoking non friendly toddler newborn expecting pregnant elderly luggage oversized folding foldable infant rear facing belongings group booking confirmed tentative tbc tbd unknown unsure undecided approximate estimated planning planned hoping wondering considering comparing compared previously attached attachment following mentioned stated listed desired preferred alternative alternatively otherwise besides except however therefore since although though unless whether where-ever whenever anywhere somewhere everything something anything nothing else own ours hers such enough quite very really truly highly so much same similar type kind types kinds model trip_type summary form inquiry message source page website site web online app link
`));
/** 널리 알려진 곳과 호텔 이름. 표(auto-quote.js)에 있는 곳은 그 표로 본다. */
export const PLACE_WORDS = new Set(words(`
incheon icn gimpo gmp gimhae pus gyeonggi gangwon gyeongsang jeolla chungcheong jeju dmz jsa paju imjingak panmunjom
hongcheon vivaldi daemyung sono alpensia yongpyong phoenix elysian konjiam jisan oak valley welli hilli high1 muju deogyusan
gwanghwamun gyeongbokgung changdeokgung deoksugung bukchon insadong myeongdong hongdae hongik gangnam itaewon jamsil dongdaemun namdaemun euljiro jongno mapo yongsan yeouido seongsu sinchon apgujeong cheongdam coex samseong sindorim guro namsan hannam gwangjang cheonggyecheon banpo hangang lotte world everland caribbean aquarium
haeundae gwangalli seomyeon nampo nampodong gamcheon jagalchi centum songdo gijang osiria taejongdae
nami petite morning calm gapyeong chuncheon sokcho seoraksan gangneung jeongdongjin pyeongchang danyang suwon hwaseong gyeongju bulguksa jeonju hanok andong hahoe yeosu suncheon damyang boseong daegu daejeon ulsan pohang tongyeong geoje
hilton hyatt marriott sheraton westin novotel ibis mercure pullman sofitel shilla conrad intercontinental ramada courtyard fairfield moxy aloft andaz signiel josun l7 nine tree premier grand plaza sejong fraser somerset oakwood orakai baiton voco doubletree garden centrum royal skypark stanford toyoko dormy paradise nest
`));

/** 일본어와 중국어. 이 말들로 덮이지 않는 글자는 번호표가 된다. 긴 것부터 본다. */
export const CJK_WORDS = words(`
こんにちは こんばんは おはようございます はじめまして 初めまして お世話になります お世話になっております よろしくお願いいたします よろしくお願いします 宜しくお願いします お願いいたします お願い致します お願いします お願いしたい お願い ありがとうございます ありがとう すみません 恐れ入ります 失礼します 申します といいます
見積もり 見積り 見積 料金 値段 価格 費用 金額 合計 総額 税込 支払い 支払 前払い 後払い 現金 カード 割引 安く 高い いくら どのくらい 教えて 知りたい 予約 申し込み 申込 利用 希望 検討 相談 問い合わせ 質問 確認 返信 連絡 回答 可能 でしょうか ですか ますか です ます でした ました ません ない ください 下さい いただけ いただき 頂け 頂き たい のですが ですが けど から まで より へ に で を が は の と も や か ね よ な て た し する して した します しました される なる なり なら ば ので 場合 ため 予定 ある あり ありますか いる います いただきたい その この あの どの それ これ どれ ここ そこ どこ どちら 何 いつ 誰 また または もしくは さらに あと ほか 他 以外 以上 以下 未満 約 頃 ごろ くらい ぐらい 程度 だけ のみ ずつ 両方 全員 全部 全て 皆 みんな
私 私たち 僕 俺 自分 家族 友人 友達 夫 妻 両親 父 母 祖父 祖母 兄 弟 姉 妹 息子 娘 夫婦 子供 子ども こども お子様 赤ちゃん 幼児 乳児 小学生 中学生 高校生 大人 成人 高齢 シニア 人数 人 名 名様 様 歳 才 一人 二人 三人 四人 五人 六人 七人 八人 もう 追加 増え 一緒 別々 合流
荷物 手荷物 スーツケース トランク バッグ リュック キャリー ベビーカー 車椅子 ゴルフ スキー スノーボード 用品 板 大型 中型 小型 大きい 小さい 大 中 小 個 つ 件 点 台 本 枚
車 専用車 送迎 お迎え 迎え 迎えに 送り ピックアップ ドライバー 運転手 ガイド 通訳 日本語 韓国語 英語 中国語 貸切 チャーター バン セダン ワゴン バス タクシー スタリア カーニバル スプリンター チャイルドシート ベビーシート ジュニアシート 必要 不要 いりません 要りません 持参 持って 込み 含む 含まれ 別途 片道 往復 帰り 行き 行く 来る 戻る 待機 待って 乗る 乗車 降車 乗り 降り 下車 経由 途中 立ち寄り 寄って 寄り 乗り換え 直行
空港 国際空港 ターミナル 第 便 便名 フライト 飛行機 航空 航空便 到着 出発 着 発 着陸 離陸 搭乗 着く 到着予定 出発予定 時間 時刻 日時 日程 日付 日 月 年 時 分 半 午前 午後 朝 昼 夜 夕方 早朝 深夜 正午 今日 明日 翌日 前日 当日 来週 来月 今月 週末 曜日 月曜 火曜 水曜 木曜 金曜 土曜 日曜 祝日 泊 日間 日帰り 一日 1日 半日
ホテル 宿 宿泊 泊まり 泊まります 滞在 旅館 民泊 ゲストハウス 住所 場所 目的地 行き先 近く 周辺 付近 エリア 駅 市内 市 区 観光 ツアー 旅行 観光地 コース プラン おすすめ 案内 食事 昼食 夕食 買い物 ショッピング 雪 冬 探して 探しています 参加 参加したい 以下の通り 下記の通り 通り について に関して につき として 土 火 水 木 金 曜 名前 お名前 電話 番号 電話番号 メール ライン 連絡先 携帯
韓国 日本 東京 大阪 福岡 名古屋 札幌 沖縄 成田 羽田 関西 中国 台湾 香港 シンガポール アメリカ
服务 服務 参加 參加 最多 至少 最好 比较 比較 比 更 前往 送到 接到 先 后 後 前 回 走 坐 搭 用 看 想问 想問 您好 你好 早上好 下午好 晚上好 请问 請問 谢谢 謝謝 感谢 感謝 麻烦 麻煩 不好意思 抱歉 期待 回复 回覆 回信
价格 價格 价钱 價錢 费用 費用 报价 報價 多少钱 多少錢 多少 收费 收費 总价 總價 总共 總共 一共 合计 合計 全部 优惠 優惠 便宜 折扣 付款 支付 定金 订金 訂金 现金 現金 刷卡 含 包含 包括 不含 另外 额外 額外
预订 預訂 预约 預約 订 訂 预定 預定 想要 想 需要 要 打算 希望 可以 能 能否 是否 可否 有没有 有沒有 有 没有 沒有 无 無 不 不用 不需要 不要 是 的 了 吗 嗎 呢 吧 和 跟 与 與 及 或 或者 还是 還是 还 還 也 再 又 都 就 才 只 但 但是 如果 因为 因為 所以 然后 然後 之后 之後 以后 以後 之前 以前 左右 大概 大约 大約 可能 左邊 一下 这 這 那 哪 哪里 哪裡 什么 什麼 怎么 怎麼 几 幾 我 我们 我們 你 你们 您 他 她 他们 它 自己 大家 在 到 去 来 來 从 從 由 自 往 至 给 給 把 被 让 讓 请 請 帮 幫 告诉 告訴 提供 安排 咨询 諮詢 询问 詢問 了解 确认 確認
家人 一家 全家 家庭 朋友 父母 爸爸 妈妈 媽媽 老人 长辈 長輩 先生 太太 老公 老婆 妻子 丈夫 儿子 兒子 女儿 女兒 孩子 小孩 儿童 兒童 婴儿 嬰兒 宝宝 寶寶 幼儿 幼兒 成人 人数 人數 位 个 個 岁 歲 加 人 名 口
行李 行李箱 箱子 背包 婴儿车 嬰兒車 轮椅 輪椅 高尔夫 高爾夫 滑雪 雪板 装备 裝備 寸 大号 小号 大 小 中 件
包车 包車 专车 專車 接送 接机 接機 送机 送機 接 送 车 車 车辆 車輛 商务车 商務車 轿车 轎車 巴士 大巴 中巴 司机 司機 导游 導遊 翻译 翻譯 中文 英文 韩语 韓語 座 安全座椅 儿童座椅 兒童座椅 单程 單程 往返 来回 來回 回程 返回 等候 等待 停留 顺路 順路 途经 途經 经过 經過
机场 機場 国际机场 國際機場 航站楼 航站樓 航班 航班号 航班號 飞机 飛機 飞 飛 到达 到達 抵达 抵達 落地 降落 出发 出發 起飞 起飛 登机 登機 上车 上車 下车 下車 时间 時間 日期 日子 点 點 点半 分钟 分鐘 小时 小時 上午 下午 早上 中午 晚上 凌晨 傍晚 半夜 今天 明天 后天 後天 昨天 第二天 前一天 当天 當天 下周 下週 周末 週末 周 週 星期 礼拜 禮拜 号 號 月 日 年 一 二 两 兩 三 四 五 六 七 八 九 十
酒店 宾馆 賓館 民宿 饭店 飯店 住 住在 入住 地址 地点 地點 地方 目的地 附近 市区 市區 市中心 站 景点 景點 观光 觀光 旅游 旅遊 旅行 行程 一日游 一日遊 游 遊 玩 推荐 推薦 建议 建議 吃饭 午餐 晚餐 购物 購物 冬天 下雪 姓名 名字 电话 電話 手机 手機 微信 邮箱 郵箱 联系 聯繫 联系方式 联系人
韩国 韓國 中国 中國 台灣 台湾 香港 澳门 新加坡 马来西亚 北京 上海 广州 深圳
仁川 金浦 金海 首尔 首爾 ソウル 釜山 明洞 弘大 江南 景福宫 景福宮 北村 仁寺洞 東大門 东大门 南大門 南大门 梨泰院 蚕室 蠶室 乐天 樂天 ロッテ 海雲台 海云台 广安里 廣安里 南怡岛 南怡島 ナミソム 雪岳山 束草 江陵 平昌 春川 加平 慶州 庆州 全州 水原 民俗村 丹陽 丹阳 済州 济州 濟州 エバーランド 爱宝乐园 愛寶樂園
`).sort((a, b) => b.length - a.length);
/** 한국어 글은 사람이 읽는다. 여기 있는 것은 견적을 물은 글인지 아는 데 쓸 만큼만. */
export const KO_WORDS = words(`
안녕하세요 안녕하십니까 감사합니다 고맙습니다 부탁드립니다 부탁드려요 문의드립니다 문의드려요 문의 견적 가격 금액 비용 요금 얼마 얼마인가요 얼마예요 얼마인지 알려 주세요 알려주세요 예약 하고 싶습니다 싶어요 원합니다 가능한가요 가능할까요 가능 궁금합니다
공항 호텔 숙소 픽업 샌딩 드랍 왕복 편도 출발 도착 비행기 항공편 투어 관광 여행 하루 시간 오전 오후 아침 저녁 밤 새벽 월 일 시 분 명 분 인 개 대 박 살 세 성인 어른 아이 아기 유아 가족 친구 캐리어 짐 가방 카시트 유모차 휠체어 차 차량 승합차 밴 버스 기사 기사님 가이드
인천 김포 김해 서울 부산 명동 홍대 강남 해운대 경주 속초 강릉 평창 가평 남이섬 춘천 수원 전주 에서 까지 부터 으로 로 에 을 를 이 가 은 는 의 와 과 도 만 입니다 이고 있습니다 있어요 없습니다 합니다 해요 할게요
`).sort((a, b) => b.length - a.length);
