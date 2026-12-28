/**
 * 밤에도 담당자를 깨울 글인지 (2026-12-29).
 *
 * 전에는 "고른 답"이 밤 알림을 정했다. 그래서 환불이나 보험 이야기가 한마디 섞이면 답이 바뀌면서 알림도 꺼졌다(PC 검사 8건).
 * 지금은 둘을 나눈다: 답은 답대로 고르고, 알림은 이 파일이 손님 글만 보고 정한다. 다른 말이 섞여도 꺼지지 않는다.
 * 잘못 울리는 것이 놓치는 것보다 낫다. 끄는 말은 셋뿐이다: 아직 없는 사고를 묻는 말, 물건을 잃어버린 말, 이미 지난 날의 일.
 */
const PERSON_EN = '(?:sons?|daughters?|child|children|kids?|bab(?:y|ies)|toddler|boys?|girls?|husband|wife|mother|mom|mum|father|dad|friends?|grandmother|grandma|grandfather|grandpa|sister|brother|nephew|niece)';
const PERSON_KO = '(?:아이|아들|딸|애기|아기|애(?=가|를|들|랑|는|도)|남편|아내|와이프|어머니|엄마|아버지|아빠|친구|일행|할머니|할아버지|동생|언니|오빠|누나|형(?=이|을|님)|조카|꼬마)';
const PERSON_JA = '(?:子供|子ども|こども|息子|娘|夫|妻|母|父|友達|友人|孫|赤ちゃん)';
const PERSON_ZH = '(?:孩子|小孩|儿子|兒子|女儿|女兒|老公|老婆|妈妈|媽媽|爸爸|朋友|宝宝|寶寶)';
const LOST_KO = '(?:안 ?보[여이]|없어[졌지]|사라[졌지]|잃어 ?버|실종|못 ?찾|찾을 ?수가? ?없|놓쳤)';
const GONE_KO = `(?:${LOST_KO}|안 ?돌아[와오왔]|돌아오지 ?[않못])`;
const ADVERB_KO = '(?:어제|오늘|방금|지금|갑자기|다|또|아직|아직도|도저히|아무리 찾아도|어디서|차에서|버스에서|호텔에서|시장에서)';
const LOST_JA = '(?:いなくな|(?<!て)いません|見つから|見つかり(?=ませ)|見当たら|見当たり(?=ませ)|消え|なくな)';
const GONE_JA = `(?:${LOST_JA}|戻って(?:こ|き(?=ませ)))`;
const GONE_ZH = '(?:不见|不見|找不到|丢了|丟了|没回来|沒回來)';
const THING_EN = '(?:passports?|wallets?|purses?|phones?|bags?|backpacks?|luggage|suitcases?|cameras?|airpods|headphones|scarf|jackets?|coats?|umbrellas?|glasses|laptops?|ipads?|tablets?|chargers?|hats?|shoes?|toys?|keys?|tickets?|watch|ring|stroller|receipts?|vouchers?|e-?mails?|links?)';
const THING_KO = '(?:폰|가방|지갑|여권|카메라|에어팟|이어폰|목도리|안경|노트북|태블릿|패드|짐|캐리어|외투|잠바|점퍼|모자|옷|물건|신발|인형|장난감|표|티켓|카드|돈|우산|약|시계|반지|목걸이|귀걸이|열쇠|충전기|책|담요|젖병|유모차|카시트|바우처|영수증|메일|번호|링크|사진|기사|가이드|차|버스|호텔|입구|출구|게이트|화장실|주차장|자리)';
const THING_CJK = '(?:パスポート|財布|携帯|スマホ|カバン|かばん|鞄|バッグ|カメラ|傘|荷物|靴|帽子|おもちゃ|眼鏡|メガネ|時計|鍵|チケット|カード|メール|ドライバー|運転手|ガイド|车|車|护照|護照|手机|手機|钱包|錢包|包|行李|东西|東西|鞋|帽|玩具|相机|相機|眼镜|眼鏡|卡|票|钥匙|鑰匙|邮件|郵件|司机|司機|导游|導遊|酒店|出口|入口)';
const ITEM_ZH = '(?:护照|護照|手机|手機|钱包|錢包|包|行李|东西|東西|鞋|帽|玩具|相机|相機|眼镜|眼鏡|卡|票|钥匙|鑰匙|邮件|郵件|司机|司機|导游|導遊)';
const rx = (...parts) => new RegExp(parts.join('|'), 'giu');
const has = (words, text) => text.search(words) !== -1; // the lists are global: test() would remember where it stopped
const last = (words, text) => { let at = -1; for (const one of text.matchAll(words)) at = one.index; return at; };
export const plain = text => String(text || '').normalize('NFKC').replace(/[‘’\u0060]/g, "'");
const sentences = text => text.match(/[^.!?。！？\n]+[.!?。！？\n]*/g) || [text];

// ── 잃어버린 물건 ──
// "My son's passport is missing" is about the passport. Only the words about the thing are taken out, so a person who is gone beside it stays in the text.
const LOST_THING = rx(
  `\\b(?:lost|losing|(?:can(?:'?t| ?not)|could ?n[o']?t) find|(?:is |are |am |'s |'m |'re )?missing)\\s+(?!(?:\\w+ ){0,3}(?:way|hours?|minutes?|mins?|days?|while|long)\\b)`
    + `(?!(?:\\w+(?:'s)? ){0,2}${PERSON_EN}\\b(?!'s))(?!(?:[\\w-]+ ){1,3}and (?:\\w+ ){1,2}${PERSON_EN}\\b(?!'s| (?:is|are|was|has|needs?|wants?)\\b))(?:his|her|their|my|our|your|the|a|an|some|two)\\b(?: ${PERSON_EN}'s)?(?: [\\w-]+)?`,
  `'s (?:(?!(?:${PERSON_EN}|at|in|on|and|not|been|still|gone|now|here|there|with|from|the|an?|just)\\b)[\\w-]+ ){1,3}(?:is|are|was|were|went|has|have|got)\\b(?:(?!\\b(?:and|but|then)\\b)[^.,!?]){0,12}?\\b(?:missing|lost|gone|disappeared|stolen|found)\\b`,
  `\\b${THING_EN}\\b(?: of (?:my|our|the) ${PERSON_EN}\\b)?(?:(?!\\b(?:${PERSON_EN}|and|but|then|he|she)\\b)[^.,!?]){0,14}?\\b(?:missing|lost|gone|disappeared|stolen|found)\\b`,
  '\\bit(?: is| was| has|\'s) (?:\\w+ )?(?:missing|lost|gone|disappeared)\\b',
  `${THING_KO}(?:님|분)?(?:들)?(?:을|를|이|가|은|는|도|께서)? ?(?:${ADVERB_KO} ?){0,2}(?:${LOST_KO}|찾았)`, `${THING_KO}(?:님|분)?(?:들)?(?:을|를)(?:(?!${PERSON_KO})[^.!?]){0,8}?(?:잃어 ?버|못 ?찾|찾을 ?수가? ?없|찾았)`,
  `${THING_CJK}(?:さん)?[がをはも]?(?:まだ|急に|どこにも|なかなか|全然){0,2}(?:${LOST_JA}|見つか)`, `${ITEM_ZH}(?:也|都|突然|刚刚|剛剛|刚才|剛才|好像|还|還){0,2}(?:${GONE_ZH}|找到)`,
  `(?:找不到|丢了|丟了|不见了|不見了)(?:我|我们|我們|他|她|的|${PERSON_ZH}(?=的)){0,3}${THING_CJK}`,
);
const GONE = rx(
  `\\b(?:lost|(?:can(?:'?t| ?not)|could ?n[o']?t) (?:find|see)|missing|disappeared|got separated from|separated from|where(?:'s| is| are)|no idea where)\\b[^.!?]{0,24}\\b${PERSON_EN}\\b(?!'s)`,
  `\\b${PERSON_EN}\\b[^.!?]{0,40}\\b(?:missing|disappeared|vanished|(?:is|are|got|has|have|gets?) (?:\\w+ )?lost|has lost (?:his|her) way|(?:is|has|are|have|'s) gone(?! (?:through|to|into|back|out|for))|wandered off|ran away|ran off|(?:not|n't) (?:come|came) back)\\b`,
  `${PERSON_KO}(?:[^.!?]{0,24}?)${GONE_KO}`, `(?:잃어 ?버린|없어진|사라진|실종된) ?${PERSON_KO}`,
  `はぐれ|迷子|行方不明|${PERSON_JA}[^。.!?]{0,20}?${GONE_JA}`,
  `走散|走丢|走丟|走失|失踪|失蹤|${PERSON_ZH}[^。.!?]{0,14}?${GONE_ZH}|(?:找不到|看不到|不见了|不見了).{0,5}${PERSON_ZH}(?!的)`,
);
// ── 다시 찾은 사람 ──
const FOUND = rx(
  `\\bfound (?:him|her|them|(?:my|our|the) (?:\\w+ ){0,2}${PERSON_EN}\\b(?!'s))`, `\\b(?:${PERSON_EN}|he|she|they)\\b (?:is|are|was|were|has been|have been) (?:now |just |finally |already )?(?:found|back|safe)\\b`,
  `(?:${PERSON_KO}[^.!?]{0,12}?)?(?:찾았|돌아왔)(?:어요|습니다|네요|다|음|어(?![가-힣]))`, `(?:${PERSON_JA}[^。.!?]{0,10}?)?(?:見つかりました|見つかった|見つけました|戻ってきました)`, `(?:${PERSON_ZH}.{0,8}?)?(?:找到了|回来了|回來了)`,
);
const NOT_FOUND_YET = /\?|\b(?:if|when|until|once|hope|wish|please|not|never|nobody|no one)\b|n't\b|못|안 |아직|면|ません|ない|たら|か[。？?]|[没沒不吗嗎]|如果|要是/iu;
/** The person who was gone is there again: true only when nothing after it says otherwise. */
function foundAgain(text) {
  let found = false;
  for (const one of sentences(text)) {
    const gone = last(GONE, one), back = last(FOUND, one);
    if (gone >= 0) found = false;
    if (back > gone && !NOT_FOUND_YET.test(one.slice(Math.max(gone, 0)).replace(rx(GONE_KO, GONE_JA, GONE_ZH), ' '))) found = true;
  }
  return found;
}

// ── 아직 없는 사고 ──
// "If there is an accident, does the insurance cover us?" asks about a rule. Only that "if" is taken out: an accident named anywhere else in the message stays one.
const IF_ACCIDENT = rx("\\b(?:if|in case of|in the event of|what happens (?:if|when))\\b(?![^.!?]{0,30}\\b(?:this|the|our|my|that) (?:car |traffic )?accident)[^.!?]{0,30}\\baccidents?\\b", '(?:만약 ?)?(?:교통|차량?|접촉|추돌)? ?사고(?:가|를)? ?(?:나|당하|생기|발생하)면', '(?:交通)?事故.{0,8}(?:たら|れば|場合|とき)', '(?:如果|万一|萬一|要是).{0,12}(?:事故|车祸|車禍)');
const COVER = /insur|\bcover|보험|보상|보장|保険|補償|保险|保險|赔|賠/iu;
const NO_MORE_ACCIDENT = /accident|crash|사고|事故|车祸|車禍|\b(?:hurt|injured|bleeding)\b|다쳤|다친|怪我|けが|受伤|受傷/iu;
export function asksAboutCover(text) {
  const own = plain(text), rest = own.replace(IF_ACCIDENT, ' ');
  return rest !== own && COVER.test(own) && !NO_MORE_ACCIDENT.test(rest);
}

/** The message without what is no danger: an accident that has not happened, a lost thing, a person who is back. The lists for hurt and missing people read only this. */
export function onlyRealTrouble(text) {
  let own = plain(text);
  if (asksAboutCover(own)) own = own.replace(IF_ACCIDENT, ' ');
  own = own.replace(LOST_THING, ' ');
  return foundAgain(own) ? own.replace(GONE, ' ') : own;
}
export const personMissing = text => has(GONE, onlyRealTrouble(text));
const NO_ITEM = /기사|가이드|버스|호텔|입구|출구|게이트|화장실|주차장|번호|링크|메일|ドライバー|運転手|ガイド|メール|司机|司機|导游|導遊|酒店|邮件|郵件|\b(?:e-?mails?|links?|vouchers?|receipts?)\b/iu;
/** A thing is gone, not a person, a place or a mail: the entry about lost things fits. */
export const lostSomething = text => (plain(text).match(LOST_THING) || []).some(one => has(rx(`\\b${THING_EN}\\b`, THING_KO, THING_CJK), one) && !NO_ITEM.test(one));

// ── 오지 않는 기사 ──
const NOW = /\b(?:still|now|today|tonight|this (?:morning|afternoon|evening))\b|아직|지금|오늘|여전히|계속|째|まだ|今(?![度年月週])|本日|还没|還沒|现在|現在|今天/iu;
const BOOKED_THEN = /(?:어제|그제|지난 ?[주달번]에?|昨日|先日|昨天|前天|上次)[^.!?。\n]{0,12}(?:예약|결제|予約|支払|预订|預訂|预约|預約|订|訂|付)|\b(?:booked|paid|reserved|booking|reservation|ordered)\b(?: \w+){0,4} (?:yesterday|last (?:night|week|month))\b|\b(?:yesterday|last (?:night|week|month)),? (?:we|i) (?:booked|paid|reserved)\b/giu;
const LATER = /\byesterday\b|\blast (?:night|week|month|time)\b|어제|그제|그저께|지난 ?(?:주|달|번|밤|여행|투어|[월화수목금토일]요일)|昨日|先日|昨天|前天|上次/iu;
/** It is over: a day that has passed, and no word of now. "I booked yesterday" says nothing about when the driver was late. */
export const inThePast = text => { const own = plain(text).replace(BOOKED_THEN, ' '); return LATER.test(own) && !NOW.test(own); };
const TOOK_TAXI = /\b(?:took|taken|had to (?:take|get)|paid for|got|called)\b.{0,16}\btaxi\b|택시(?:를|로)? ?.{0,8}(?:탔|탄|타고 ?(?:왔|갔|와|가)|불렀|잡았)|タクシー(?:に|で|を).{0,8}(?:乗った|乗りました|行きました|来ました|使い)|(?:打|坐|叫)了.{0,4}(?:车|車|的)/iu;
export const DRIVER_AWAY = rx(
  "\\b(?:driver|van|car|guide|bus)\\b[^.!?]{0,24}\\b(?:is (?:\\w+ )?late|(?:isn(?:'|’)?t|is not) (?:here|there|coming)|\\d+ (?:min(?:ute)?s?|hours?) late|never (?:came|showed|arrived)|(?:has(?:n(?:'|’)?t)|did(?:n(?:'|’)?t)|has not|did not|didnt|hasnt) (?:\\w+ )?(?:come|came|arrived?|show(?:n|ed)?|turn(?:ed)?)|no[- ]?show|left without)\\b", "\\b(?:driver|he|she)\\b.{0,20}\\b(?:not|isn(?:'|’)?t|doesn(?:'|’)?t|won(?:'|’)?t|never|didn(?:'|’)?t) (?:answer\\w*|reply\\w*|respond\\w*|pick\\w* up)\\b",
  '\\b(?:no|not a) (?:sign of (?:the|our|my) )?(?:driver|van) (?:here|there|yet|has|came)\\b|\\bno sign of (?:the|our|my) (?:driver|van|car|guide)\\b|\\bstill waiting for (?:the|our|my) (?:driver|van|car|guide|pick-?up)\\b',
  '(?:(?:기사|가이드)(?:님)?(?:(?!문자|메일|번호|정보|연락처)[^.!?]){0,40}?|(?:(?<![열기막첫마])차|차량)(?:이|가|은|는)? ?(?:(?!문자|메일|번호|정보|연락처).){0,14}?)(?:안 ?(?:와|오|왔)|(?:오|나타나)지 ?(?:않|를? ?않)|안 ?보|안 ?계|안 ?나타|늦|(?:전화|연락|답장)(?:을|를|이)? ?.{0,4}(?:안|못))|(?:두고|놔두고|버리고) ?(?:갔|떠났|출발)',
  '(?:(?:ドライバー|運転手|ガイド)[^。.!?]{0,30}?|車.{0,16}?)(?:来ない|来ませ|来て(?:い)?(?:な|ませ)|現れ(?:な|ませ)|いませ|遅れて|見つか[らり]|見当た[らり]|(?:電話|連絡).{0,4}(?:出|つなが|返))|置いて行(?:かれ|き)',
  '(?:(?:司机|司機|师傅|師傅)[^。.!?]{0,20}?|[车車].{0,10}?)(?:没来|沒來|没到|沒到|还没|還沒|不来|不來|迟到|遲到|不接|没出现|联系不上|聯繫不上|没有?回|沒有?回)|把我们丢下|把我們丟下',
);
const ARRIVED = /\b(?:driver|van|car|guide) (?:is|has|'s)(?: (?:already|now|just))? (?:here|arrived)\b(?! ?\?)|(?:기사|가이드|차)(?:님)?(?:이|가|은|는|께서)? ?(?:벌써 ?|방금 ?)?(?:왔어요|왔습니다|왔는데|오셨어요|오셨는데|도착했|도착하셨)(?! ?\?)|(?:ドライバー|運転手|車)(?:さん)?[はがも](?:もう)?(?:来ました|到着しました|着きました)(?!か)|(?:司机|司機|师傅|師傅|车|車)(?:已经|已經)?(?:来了|來了|到了)(?![吗嗎])/iu;
/** "The driver is here. Where do we meet?": nobody waits for a driver who has come. */
export const driverArrived = text => ARRIVED.test(plain(text));
// "What if the driver is late?" is a plan. The "if" must stand right at the words about the driver: "He is late, I don't know if he is coming" is none.
const IF_BEFORE = /\b(?:if|in case|when|suppose)\b(?: \w+){0,2} ?$|(?:만약|혹시|如果|万一|萬一|假如|要是)[^,，]{0,6}$/iu;
const IF_AFTER = /^[가-힣]{0,4}면(?![가-힣])|^거나|^[가-힣]{0,3}(?:ㄹ|을|를)? ?(?:경우|때는)|^.{0,6}(?:たら|れば|場合|なら)/u;
const EVER = /\b(?:usually|ever|often|always)\b|보통|자주|혹시라도|よく|通常|经常|經常|通常/iu;
function driverNotHere(text) {
  return sentences(text).some(one => [...one.matchAll(DRIVER_AWAY)].some(hit => {
    const end = hit.index + hit[0].length;
    return !(IF_BEFORE.test(one.slice(0, hit.index)) || IF_AFTER.test(one.slice(end)) || EVER.test(one)) || (NOW.test(text) && /\d/.test(text));
  }));
}
/** Only an "if" about the driver: "What if the driver is late?" */
export const driverOnlyIf = text => { const own = plain(text); return has(DRIVER_AWAY, own) && !driverNotHere(own) && !longWait(own); };
/** The driver has not come today, whatever else stands beside it (a complaint, a taxi, a refund). took = the guest already sat in a taxi. */
export function driverMissing(text) {
  const own = plain(text);
  return driverNotHere(own) && !inThePast(own) && !driverArrived(own) ? { took: TOOK_TAXI.test(own) } : null;
}
const LONG_WAIT = /\b(?:been|(?:i|we)(?:'?m|'?re| am| are)) (?:still )?waiting\b.{0,40}\b(?:\d+|an?|half|over|two|three) ?.{0,8}\b(?:min(?:ute)?s?|hours?)\b|\b(?:i|we)(?:'ve| have)? (?:already )?waited (?:here )?(?:for )?(?:over |about |almost |more than )?(?:\d+|an?|half|two|three)\b|(?:\d+|한|두|세|몇) ?(?:분|시간)(?: ?반)? ?(?:째|넘게|동안|이나|이상)? ?.{0,8}기다(?:리고|려요|렸|립니다|리는 ?(?:중|데)|림)|기다린 ?지 ?(?:벌써 ?)?(?:\d+|한|두|세|몇)|[\d一二三半]+(?:分|時間)(?:も|以上|ほど|くらい)?.{0,4}待(?:って(?:い)?(?:ます|る)|ちました|った)(?!か)|等了.{0,5}(?:分钟|分鐘|小时|小時)/iu;
const FLIGHT = /flight|plane|비행기|항공|연착|飛行機|フライト|航班|飞机|飛機/iu;
const longWait = text => LONG_WAIT.test(text) && !inThePast(text) && !driverArrived(text);
/** "We have been waiting at the airport for 30 minutes": names no driver, and still waits for ours. For the words of the answer a late flight is no such wait. */
export const waitsLong = text => longWait(plain(text)) && !FLIGHT.test(plain(text));

// "Where does the driver wait when we land tomorrow?" holds the same words as a guest who stands there. A coming day or an "if" is a plan.
const PLAN = /\btomorrow\b|\bday after\b|\bnext (?:day|week|month)\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\b(?:if|in case|will|would|when we|can i|can we|could we)\b|내일|모레|다음 ?(?:주|달|날)|[월화수목금토일]요일|면 ?(?:어|되|되나|요|[?？])|나요|(?:明日|明後日|来週|曜日|たら|場合)|明天|后天|後天|下周|下週|星期|周[一二三四五六日]|如果/iu;
/**
 * A person has to know at once, at night as well. mayWait = the caller's own list says that a guest may be standing there now.
 * What the guest is told is decided elsewhere, and nothing there can switch this off.
 */
export const wakesStaff = (text, { mayWait = false } = {}) => {
  const own = plain(text);
  return personMissing(own) || Boolean(driverMissing(own)) || longWait(own) || (mayWait && !driverArrived(own) && !driverOnlyIf(own) && !inThePast(own) && !PLAN.test(own));
};
