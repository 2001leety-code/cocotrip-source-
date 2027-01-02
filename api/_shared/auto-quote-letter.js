/**
 * 문의에서 채운 견적의 글: 견적 글과 되묻는 글 (2027-01-02). 화면(src/)과 서버가 같이 읽는다. 읽고 지어서 돌려주기만 한다.
 *
 * 손님 말과 한국어 뜻을 같은 값으로 지어 어긋나지 않는다. AI 가 쓴 글은 한 줄도 없다. 장소는 손님이 적은 말 그대로 되돌려 보인다.
 * 취소 안내는 손님이 물었을 때만, 어디에 있는지 한 줄이다.
 */
import { krwText, quoteLetter, usdText } from './deposit-quote.js';
import { accessNote } from './closed-days.js';

const WEEK = { en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], ja: [...'日月火水木金土'], zh: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'], ko: [...'일월화수목금토'] };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayOf(date, language) {
  const [y, m, d] = date.split('-').map(Number);
  const week = WEEK[language][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return { en: `${week}, ${MONTHS[m - 1]} ${d}, ${y}`, ja: `${y}年${m}月${d}日（${week}）`, zh: `${y}年${m}月${d}日（${week}）`, ko: `${m}월 ${d}일(${week})` }[language];
}
function momentOf(ms, language) {
  const at = new Date(ms + 9 * 3_600_000).toISOString();
  return `${dayOf(at.slice(0, 10), language)} ${at.slice(11, 16)}`;
}

/** 탈 차. 1~7명에 캐리어 6개까지면 스타리아. 나머지는 운영자가 고른다. */
export const QUOTE_VEHICLES = Object.freeze({
  staria_9: { en: 'Staria 9-seat', ja: 'スタリア9人乗り', zh: 'Staria 9座', ko: '스타리아 9인승' },
  sprinter: { en: 'Sprinter van', ja: 'スプリンター', zh: 'Sprinter商务车', ko: '스프린터' },
  bus: { en: 'Bus', ja: 'バス', zh: '巴士', ko: '버스' },
});

const COPY = {
  en: {
    subject: 'Your CocoTrip price', hello: (name) => (name ? `Hi ${name},` : 'Hello,'), opening: 'Thank you for writing to CocoTrip. Here is your price for a private car with a driver.', byItself: ' It was worked out automatically from our price list.',
    pickup: (time) => `, pickup at ${time}`, arrival: (time) => `, flight arrival ${time}`, other: (time) => `, arrival ${time}`, start: (time) => `, start at ${time}`, tour: (name) => `Tour: ${name}`, from: (at) => `From: ${at}`, to: (at) => `To: ${at}`, meet: (at) => `Pickup: ${at}`,
    stop: (name, minutes) => `${name} (up to ${minutes} minutes)`, stops: (all) => `Stops: ${all.join(', ')}`, party: (n, bags, car) => [n === 1 ? '1 guest' : `${n} guests`, bags === null ? '' : bags === 1 ? '1 suitcase' : `${bags} suitcases`, car].filter(Boolean).join(', '),
    seat: (n) => `Child seat: ${n}`, night: 'Night rate included', total: (krw) => `Total: KRW ${krw} (tax, fuel, tolls and parking included)`, deposit: (krw, usd) => `Deposit now: KRW ${krw} (US${usd}) by PayPal`,
    onDay: (krw) => `On the day: KRW ${krw}, by card or cash`, onDate: (date, krw) => `On ${date}: KRW ${krw}, by card or cash`, entry: 'Entry tickets and meals are not in the price.',
    drive: (h, m) => `Driving time is about ${[h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ')} without stops.`, terms: 'The cancellation terms are on the payment page, and you can read them before you pay.',
    pay: (by) => (by ? `Your booking is confirmed once the deposit is paid. Please pay here by ${by}, Korea time:` : 'Your booking is confirmed once the deposit is paid. Please pay here:'),
    wrong: 'If anything above is different from your plan, please do not pay yet. Just reply, and a member of our team will correct it.', link: '[deposit link]',
    ask: 'Thank you for writing to CocoTrip. To give you a price, we need a little more:', askEnd: 'Just reply to this message.', askAuto: ' It was sent automatically.',
  },
  ja: {
    subject: 'CocoTrip 料金のご案内', hello: (name) => (name ? `${name} 様` : 'こんにちは。'), opening: 'CocoTripへお問い合わせいただき、ありがとうございます。ドライバー付き専用車の料金です。', byItself: '当社の料金表から自動で計算しました。',
    pickup: (time) => ` お迎え ${time}`, arrival: (time) => ` フライト到着 ${time}`, other: (time) => ` 到着 ${time}`, start: (time) => ` 出発 ${time}`, tour: (name) => `ツアー：${name}`, from: (at) => `出発：${at}`, to: (at) => `到着：${at}`, meet: (at) => `お迎え：${at}`,
    stop: (name, minutes) => `${name}（${minutes}分まで）`, stops: (all) => `立ち寄り：${all.join('、')}`, party: (n, bags, car) => [`${n}名`, bags === null ? '' : `スーツケース${bags}個`, car].filter(Boolean).join('、'),
    seat: (n) => `チャイルドシート：${n}台`, night: '深夜料金込み', total: (krw) => `合計：${krw}ウォン（税金、燃料、通行料、駐車料込み）`, deposit: (krw, usd) => `今お支払いいただく予約金：${krw}ウォン（US${usd}）PayPal`,
    onDay: (krw) => `当日：${krw}ウォン（カードまたは現金）`, onDate: (date, krw) => `${date}：${krw}ウォン（カードまたは現金）`, entry: '入場料とお食事代は料金に含まれていません。',
    drive: (h, m) => `移動時間は休憩なしで約${h ? `${h}時間` : ''}${m ? `${m}分` : ''}です。`, terms: 'キャンセル条件は支払い画面に記載しており、お支払いの前にご確認いただけます。',
    pay: (by) => (by ? `予約金のお支払いでご予約が確定します。${by}（韓国時間）までにこちらからお支払いください。` : '予約金のお支払いでご予約が確定します。こちらからお支払いください。'),
    wrong: '上の内容がご予定と違う場合は、まだお支払いにならず、このままご返信ください。担当者が直してお送りします。', link: '[予約金リンク]',
    ask: 'お問い合わせありがとうございます。料金をご案内するため、次のことを教えてください。', askEnd: 'このままご返信ください。', askAuto: 'このメッセージは自動でお送りしています。',
  },
  zh: {
    subject: 'CocoTrip 报价', hello: (name) => (name ? `${name}，您好：` : '您好：'), opening: '感谢您联系CocoTrip。以下是含司机专车的价格', byItself: '，由系统根据我们的价格表自动计算',
    pickup: (time) => ` ${time} 接车`, arrival: (time) => ` ${time} 航班到达`, other: (time) => ` ${time} 到达`, start: (time) => ` ${time} 出发`, tour: (name) => `行程：${name}`, from: (at) => `出发：${at}`, to: (at) => `到达：${at}`, meet: (at) => `上车：${at}`,
    stop: (name, minutes) => `${name}（最多${minutes}分钟）`, stops: (all) => `途中停留：${all.join('，')}`, party: (n, bags, car) => [`${n}位客人`, bags === null ? '' : `${bags}件行李箱`, car].filter(Boolean).join('，'),
    seat: (n) => `儿童座椅：${n}个`, night: '已含夜间附加费', total: (krw) => `总价：${krw}韩元（含税、燃油、过路费和停车费）`, deposit: (krw, usd) => `现在支付订金：${krw}韩元（US${usd}），通过PayPal`,
    onDay: (krw) => `当天支付：${krw}韩元，刷卡或现金`, onDate: (date, krw) => `${date}支付：${krw}韩元，刷卡或现金`, entry: '价格不含门票和餐费。',
    drive: (h, m) => `不停留的话，车程约${h ? `${h}小时` : ''}${m ? `${m}分钟` : ''}。`, terms: '取消条款写在支付页面上，付款前可以查看。',
    pay: (by) => (by ? `支付订金后预订即确认。请在${by}（韩国时间）前通过以下链接支付：` : '支付订金后预订即确认。请通过以下链接支付：'),
    wrong: '如果以上内容与您的行程不符，请先不要付款，直接回复即可，工作人员会为您更正。', link: '[订金链接]',
    ask: '感谢您联系CocoTrip。为了给您报价，还需要了解以下内容：', askEnd: '直接回复即可。', askAuto: '本消息由系统自动发送。',
  },
  ko: {
    subject: '코코트립 견적', hello: (name) => (name ? `${name} 님, 안녕하세요.` : '안녕하세요.'), opening: '코코트립에 문의해 주셔서 고맙습니다. 기사님이 함께하는 전용 차의 값이에요.', byItself: ' 가격표로 저절로 셈했어요.',
    pickup: (time) => ` ${time}에 태우러 가요`, arrival: (time) => ` ${time} 비행기 도착`, other: (time) => ` ${time} 도착`, start: (time) => ` ${time} 출발`, tour: (name) => `투어: ${name}`, from: (at) => `출발: ${at}`, to: (at) => `도착: ${at}`, meet: (at) => `타는 곳: ${at}`,
    stop: (name, minutes) => `${name} (${minutes}분까지)`, stops: (all) => `들르는 곳: ${all.join(', ')}`, party: (n, bags, car) => [`${n}명`, bags === null ? '' : `캐리어 ${bags}개`, car].filter(Boolean).join(', '),
    seat: (n) => `카시트: ${n}개`, night: '밤 추가 요금 포함', total: (krw) => `전체: ${krw}원 (세금, 기름, 통행료, 주차 포함)`, deposit: (krw, usd) => `지금 낼 보증금: ${krw}원 (${usd}), PayPal`,
    onDay: (krw) => `그날: ${krw}원, 카드나 현금`, onDate: (date, krw) => `${date}: ${krw}원, 카드나 현금`, entry: '입장료와 밥값은 들어 있지 않아요.',
    drive: (h, m) => `쉬지 않고 가면 약 ${[h && `${h}시간`, m && `${m}분`].filter(Boolean).join(' ')} 걸려요.`, terms: '취소 조건은 결제 화면에 있고, 내기 전에 읽을 수 있어요.',
    pay: (by) => (by ? `보증금을 내면 예약이 확정돼요. 한국 시각 ${by}까지 여기서 내 주세요.` : '보증금을 내면 예약이 확정돼요. 여기서 내 주세요.'),
    wrong: '위 내용이 계획과 다르면 아직 내지 말고 답장해 주세요. 담당자가 고쳐 드려요.', link: '[보증금 링크]',
    ask: '코코트립에 문의해 주셔서 고맙습니다. 값을 알려 드리려면 이것만 더 알려 주세요.', askEnd: '이 글에 그대로 답해 주세요.', askAuto: ' 저절로 보낸 글이에요.',
  },
};
/** 되물을 것. */
const MISSING = {
  date: { en: 'The date of your trip', ja: 'ご利用日', zh: '出行日期', ko: '여행 날짜' },
  time: { en: 'Your pickup time, or your flight\'s arrival time', ja: 'お迎えの時刻、またはフライトの到着時刻', zh: '接车时间或航班到达时间', ko: '픽업 시각이나 비행기 도착 시각' },
  pax: { en: 'How many people, children included', ja: 'お子様を含む人数', zh: '人数（含儿童）', ko: '아이까지 모두 몇 명' },
  from: { en: 'Where we pick you up', ja: 'お迎えの場所', zh: '上车地点', ko: '타는 곳' },
  to: { en: 'Where you are going', ja: '行き先', zh: '目的地', ko: '가는 곳' },
  bags: { en: 'How many suitcases, and their sizes in inches', ja: 'スーツケースの数と大きさ（インチ）', zh: '行李箱数量和尺寸（英寸）', ko: '캐리어 개수와 크기(인치)' },
};
export const missingWord = ({ what, date }) => `${date ? `${dayOf(date, 'ko')} ` : ''}${MISSING[what].ko}`;
const end = { en: '', ja: '', zh: '。', ko: '' };
const gap = { en: ' ', ja: '', zh: '', ko: ' ' };

const priceOf = (krw, language) => ({ en: `KRW ${krwText(krw)}`, ja: `${krwText(krw)}ウォン`, zh: `${krwText(krw)}韩元`, ko: `${krwText(krw)}원` }[language]);
const both = (write, language) => ({ guest: write(language), korean: write('ko') });

/** 언제, 어디서 어디로, 몇 명, 어떤 차. 글과 결제 화면이 같은 말을 쓴다. */
function tripOf(quote, language, prices = true) {
  const copy = COPY[language];
  const at = (ride, side) => (language === 'ko' ? ride[`${side}Ko`] || ride[side] : ride[side]);
  const rides = quote.rides.map((ride) => {
    const moment = !ride.time ? '' : quote.tour ? copy.start(ride.time) : ride.arrival ? (ride.flight === false ? copy.other : copy.arrival)(ride.time) : copy.pickup(ride.time);
    const stops = ride.stops || [];
    return [`${dayOf(ride.date, language)}${moment}`, ...(quote.tour ? [copy.tour(language === 'ko' ? quote.tour.ko : quote.tour.name), copy.meet(at(ride, 'from'))] : [copy.from(at(ride, 'from')), copy.to(at(ride, 'to'))]),
      ...(stops.length ? [copy.stops(stops.map((stop) => copy.stop((language === 'ko' && stop.ko) || stop.name, stop.minutes)))] : []),
      ...(prices && quote.rides.length > 1 ? [priceOf(ride.priceKRW, language)] : [])].join('\n');
  });
  return [...rides, [copy.party(quote.pax, quote.bags ?? null, QUOTE_VEHICLES[quote.vehicle]?.[language] || ''), ...(quote.childSeats ? [copy.seat(quote.childSeats)] : []), ...(quote.night ? [copy.night] : [])].join('\n')];
}
/** 결제 화면의 일정 줄. 손님이 내기 전에 잘못 읽은 것을 알아채게 한다. 일정이 없는 견적이면 null. */
export function payRows(quote) {
  if (!Array.isArray(quote.rides) || !quote.rides.length) return null;
  return Object.fromEntries(Object.keys(COPY).map((language) => [language, { trip: tripOf(quote, language, false), wrong: COPY[language].wrong }]));
}

/** quote.rides 가 있는 견적의 글. 나머지 견적은 지금까지의 글 그대로다. */
export function letterOf(quote, link = '') {
  if (!Array.isArray(quote.rides) || !quote.rides.length) return quoteLetter(quote, link);
  return both((language) => {
    const copy = COPY[language];
    const due = quote.days.filter((day) => day.balanceKRW > 0);
    const money = [copy.total(krwText(quote.totalKRW)), copy.deposit(krwText(quote.depositKRW), usdText(quote.depositUsdCents)),
      ...due.map((day) => (quote.days.length > 1 ? copy.onDate(dayOf(day.date, language), krwText(day.balanceKRW)) : copy.onDay(krwText(day.balanceKRW))))].join('\n');
    const minutes = quote.rides.length === 1 ? quote.rides[0].driveMinutes : 0;
    const access = quote.tour ? accessNote(quote.tour.type) : null;
    const more = [...(quote.tour ? [[copy.entry, access ? access[language] : ''].filter(Boolean).join(gap[language])] : []),
      [quote.asks?.includes('drive_time') && minutes ? copy.drive(Math.floor(minutes / 60), minutes % 60) : '', quote.asks?.includes('cancel_terms') ? copy.terms : ''].filter(Boolean).join(gap[language])].filter(Boolean);
    return { subject: copy.subject, text: [copy.hello(quote.noName ? '' : quote.guestName), `${copy.opening}${quote.auto ? copy.byItself : ''}${end[language]}`, ...tripOf(quote, language), money, ...more,
      `${copy.pay(quote.payByMs ? momentOf(quote.payByMs, language) : '')}\n${link || copy.link}`, copy.wrong, 'CocoTrip'].join('\n\n') };
  }, quote.language);
}

/** 빠진 것만 번호를 붙여 묻는 글. 값 이야기는 하지 않는다. */
export function askLetter({ language, guestName = '', missing, auto = false }) {
  return both((lang) => {
    const copy = COPY[lang];
    const lines = missing.map(({ what, date }, i) => `${i + 1}. ${date ? `${dayOf(date, lang)}: ` : ''}${MISSING[what][lang]}`);
    return { subject: copy.subject, text: [copy.hello(guestName), copy.ask, lines.join('\n'), `${copy.askEnd}${auto ? copy.askAuto : ''}`, 'CocoTrip'].join('\n\n') };
  }, language);
}
