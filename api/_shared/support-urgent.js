/**
 * 손님 글이 급한지 (2026-12-29).
 *
 * 급한지는 AI 가 답 번호와 함께 적는다(support-chat.js 의 urgent=yes/no). 낱말로만 정하면 말을 조금 바꿀 때마다 틀렸다(PC 검사 세 번).
 * 이 파일의 낱말은 두 가지만 한다: AI 가 놓친 것을 켜기, AI 가 멈췄을 때 답을 고르기. AI 가 고른 사고·실종 답을 바꾸지 않고, 켜진 알림을 끄지 않는다.
 * AI 의 표시가 없거나 읽을 수 없으면 알림은 켜진 채로 둔다. 잘못 울리는 것이 놓치는 것보다 낫다.
 */
const PERSON_EN = '(?:sons?|daughters?|child|children|kids?|bab(?:y|ies)|toddler|boys?|girls?|husband|wife|mother|mom|mum|father|dad|friends?|grandmother|grandma|grandfather|grandpa|sister|brother|nephew|niece)';
const PERSON_KO = '(?:아이|아들|딸|애기|아기|애(?=가|를|들|랑|는|도)|남편|아내|와이프|어머니|엄마|아버지|아빠|친구|일행|할머니|할아버지|동생|언니|오빠|누나|형(?=이|을|님)|조카|꼬마)';
const PERSON_JA = '(?:子供|子ども|こども|息子|娘|夫|妻|母|父|友達|友人|孫|赤ちゃん)';
const PERSON_ZH = '(?:孩子|小孩|儿子|兒子|女儿|女兒|老公|老婆|妈妈|媽媽|爸爸|朋友|宝宝|寶寶)';
const LOST_KO = '(?:안 ?보[여이]|없어[졌지]|사라[졌지]|잃어 ?버|실종|못 ?찾|찾을 ?수가? ?없|놓쳤)';
const GONE_KO = `(?:${LOST_KO}|안 ?돌아[와오왔]|돌아오지 ?[않못])`;
const ADVERB_KO = '(?:어제|오늘|방금|지금|갑자기|다|또|아직|아직도|도저히|아무리 찾아도|어디서|차에서|버스에서|호텔에서|시장에서)';
const LOST_JA = '(?:いなくな|(?:どこにも|急に|突然)いません|見つから|見つかり(?=ませ)|見当たら|見当たり(?=ませ)|消え|なくな)';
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
    + `(?!(?:\\w+(?:'s)? ){0,2}${PERSON_EN}\\b(?!'s))(?!(?:[\\w-]+ ){1,3}and (?:\\w+ ){0,2}${PERSON_EN}\\b(?!'s| (?:is|are|was|has|needs?|wants?)\\b))(?:his|her|their|my|our|your|the|a|an|some|two)\\b(?: ${PERSON_EN}'s)?(?: [\\w-]+)?`,
  `'s (?:(?!(?:${PERSON_EN}|at|in|on|and|not|been|still|gone|now|here|there|with|from|the|an?|just)\\b)[\\w-]+ ){1,3}(?:is|are|was|were|went|has|have|got)\\b(?:(?!\\b(?:and|but|then)\\b)[^.,!?]){0,12}?\\b(?:missing|lost|gone|disappeared|stolen|found)\\b`,
  `\\b${THING_EN}\\b(?: of (?:my|our|the) ${PERSON_EN}\\b)?(?:(?!\\b(?:${PERSON_EN}|and|but|then|he|she)\\b)[^.,!?]){0,14}?\\b(?:missing|lost|gone|disappeared|stolen|found)\\b`,
  '\\bit(?: is| was| has|\'s) (?:\\w+ )?(?:missing|lost|gone|disappeared)\\b',
  `${THING_KO}(?:님|분)?(?:들)?(?:을|를|이|가|은|는|도|만|께서)? ?(?:${ADVERB_KO} ?){0,2}(?:${LOST_KO}|찾았)`, `${THING_KO}(?:님|분)?(?:들)?(?:을|를)(?:(?!${PERSON_KO})[^.!?]){0,8}?(?:잃어 ?버|못 ?찾|찾을 ?수가? ?없|찾았)`,
  `${THING_CJK}(?:さん)?[がをはも]?(?:まだ|急に|どこにも|なかなか|全然){0,2}(?:${LOST_JA}|見つか)`, `${ITEM_ZH}(?:也|都|突然|刚刚|剛剛|刚才|剛才|好像|还|還){0,2}(?:${GONE_ZH}|找到)`,
  `(?:找不到|丢了|丟了|不见了|不見了)(?:我|我们|我們|他|她|的|${PERSON_ZH}(?=的)){0,3}${THING_CJK}`,
);
// "아이 둘이 미아가 됐어요": 미아 names the lost child by itself. 미아동, 미아역, 미아사거리 are places in Seoul, 에어프레미아 is an airline, so they are left out here and in IN_TROUBLE.
const GONE = rx(
  `\\b(?:lost|(?:can(?:'?t| ?not)|could ?n[o']?t) (?:find|see)|missing|disappeared|got separated from|separated from|no idea where)\\b[^.!?]{0,24}\\b${PERSON_EN}\\b(?!'s)`,
  `\\bwhere(?:'s| is| are) (?:my|our) (?:\\w+ ){0,2}${PERSON_EN}\\b(?!'s|,? \\w*(?:seat|ticket|menu|meal|bag|price|room))`,
  `\\b${PERSON_EN}\\b[^.!?]{0,40}\\b(?:missing|disappeared|vanished|(?:is|are|got|has|have|gets?) (?:\\w+ )?lost|has lost (?:his|her) way|(?:is|has|are|have|'s) gone(?! (?:through|to|into|back|out|for))|wandered off|ran away|ran off|(?:not|n't) (?:come|came) back)\\b`,
  `${PERSON_KO}(?:[^.!?]{0,24}?)${GONE_KO}`, `(?:잃어 ?버린|없어진|사라진|실종된) ?${PERSON_KO}`, '(?<!프레)미아(?! ?(?:동|역|사거리))',
  `はぐれ|迷子|行方不明|${PERSON_JA}[^。.!?]{0,20}?${GONE_JA}`,
  `走散|走丢|走丟|走失|失踪|失蹤|${PERSON_ZH}[^。.!?]{0,14}?${GONE_ZH}|(?:找不到|看不到|不见了|不見了).{0,5}${PERSON_ZH}(?!的)`,
);
// "아이와 가방이 없어졌어요": the person stands in the same list as the thing, so nothing is taken out.
const WITH_PERSON = new RegExp(`(?:${PERSON_KO}(?:와|과|랑|이랑|하고|도|,)|${PERSON_JA}(?:と|も|、)|${PERSON_ZH}(?:和|跟|与|與|、|连|還有|还有)|\\b${PERSON_EN},? (?:and|with) (?:\\w+ )?)[^.!?。]{0,6}$`, 'iu');
// "My daughter wearing a red jacket is missing": the jacket only tells who she is.
const WEARING = new RegExp(`\\b${PERSON_EN},? (?:who |is )*(?:wearing|wears?|wore|in|with|carrying|holding)\\b[^.,!?]{0,24}$`, 'iu');
const withoutLostThings = text => text.replace(LOST_THING, (hit, ...rest) => {
  const before = text.slice(0, rest.find(Number.isInteger));
  return WITH_PERSON.test(before) || (new RegExp(`^${THING_EN}\\b`, 'iu').test(hit) && WEARING.test(before)) ? hit : ' ';
});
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
/** The message without an accident that has not happened. An accident named anywhere else in it stays: "Somebody just hit us. If there is an accident, is it covered?" */
export const withoutIf = text => { const own = plain(text); return COVER.test(own) ? own.replace(IF_ACCIDENT, ' ') : own; };

/** The message without what is no danger: an accident that has not happened, a lost thing, a person who is back. The lists for hurt and missing people read only this. */
export function onlyRealTrouble(text) {
  const own = withoutLostThings(withoutIf(text));
  return foundAgain(own) ? own.replace(GONE, ' ') : own;
}
export const personMissing = text => has(GONE, onlyRealTrouble(text));
const NO_ITEM = /기사|가이드|버스|호텔|입구|출구|게이트|화장실|주차장|번호|링크|메일|ドライバー|運転手|ガイド|メール|司机|司機|导游|導遊|酒店|邮件|郵件|\b(?:e-?mails?|links?|vouchers?|receipts?)\b/iu;
/** A thing is gone, not a person, a place or a mail: the entry about lost things fits. */
export const lostSomething = text => (plain(text).match(LOST_THING) || []).some(one => has(rx(`\\b${THING_EN}\\b`, THING_KO, THING_CJK), one) && !NO_ITEM.test(one));

// ── 오지 않는 기사 ──
const NOW = /\b(?:still|now|today|tonight|this (?:morning|afternoon|evening))\b|아직|지금|오늘|여전히|계속|째|まだ|今(?![度年月週])|本日|还没|還沒|现在|現在|今天/iu;
const BOOKED_THEN = /(?:예약|결제)(?:은|는|을|를)? ?(?:어제|그제|지난 ?[주달번]에?)|(?:予約|支払い?)は(?:昨日|先日)|(?:预订|預訂|预约|預約|订|訂)是(?:昨天|前天)|(?:어제|그제|지난 ?[주달번]에?|昨日|先日|昨天|前天|上次)[^.!?。\n]{0,12}(?:예약|결제|予約|支払|预订|預訂|预约|預約|订|訂|付)|\b(?:booked|paid|reserved|booking|reservation|ordered)\b(?: \w+){0,4} (?:yesterday|last (?:night|week|month))\b|\b(?:yesterday|last (?:night|week|month)),? (?:we|i) (?:booked|paid|reserved)\b/giu;
const LATER = /\byesterday\b|\blast (?:night|week|month|time)\b|어제|그제|그저께|지난 ?(?:주|달|번|밤|여행|투어|[월화수목금토일]요일)|昨日|先日|昨天|前天|上次/iu;
// "I still have the receipt", "아직 답장이 없어요": what is still open is the paper, the money or our answer, not the driver. "We still have no driver" and "아직 안 와요" stay (PC check, 2026-12-29).
const STILL_OPEN = rx(
  "\\b(?:still|now) (?:have|has|got|keep|kept|holding) (?:(?:the|my|our|that|a|all) ){0,2}(?:taxi )?(?:receipts?|bills?)\\b", "\\b(?:still|now) (?:want|need|expect|would like|like) (?:(?:to get|to have|my|our|the|a|full|that) ){0,4}(?:money|refund|taxi fare|receipt)\\b",
  "\\b(?:am |are |'m |'re |been )?(?:still )?waiting for (?:an?|your|the|my|our|any) (?:\\w+ )?(?:answer|reply|response|refund|money|e-?mail)\\b", "\\bstill (?:no|not (?:got|had|received|heard)|haven't (?:got|had|received|heard)) (?:\\w+ ){0,3}?(?:answer|reply|response|refund|money|back from you)\\b",
  '영수증(?:은|이|도|을|를)? ?(?:(?:아직|지금|계속)(?:도)? ?)(?:가지고|갖고|보관하고)? ?있', '(?:아직|지금)(?:도|까지)? ?영수증(?:은|이|도|을|를)? ?(?:가지고|갖고|보관하고)? ?있', '(?:아직|지금|여전히)(?:도|까지)? ?(?:답장|답변|답|환불|연락 ?주신 ?게|돈)(?:을|를|이|도|은)? ?(?:못 ?받|안 ?(?:왔|됐|주)|없)',
  '(?:領収書|レシート)(?:は|も|が|を)?(?:まだ|今も?)(?:あり|ある|持って)', '(?:まだ|今も?)(?:領収書|レシート)(?:は|も|が|を)?(?:あり|ある|持って)', '(?:まだ|今も)(?:返事|返信|回答|返金|お金)(?:が|は|を|も)?(?:な|あ|来|もら|され|受け)',
  '(?:现在|現在|还|還)(?:想要?|需要|要)?(?:报销|報銷|退款|赔偿|賠償)', '(?:还没|還沒|现在|現在)(?:有)?(?:收到)?(?:回复|回覆|答复|答覆|退款|报销|報銷)',
);
const sinceThen = text => plain(text).replace(STILL_OPEN, ' ');
/** It is over: a day that has passed, and no word of now. "I booked yesterday" says nothing about when the driver was late. */
export const inThePast = text => { const own = sinceThen(text).replace(BOOKED_THEN, ' '); return LATER.test(own) && !NOW.test(own); };
const TOOK_TAXI = /\b(?:took|taken|had to (?:take|get)|paid for|got|called)\b.{0,16}\btaxi\b|택시(?:를|로)? ?.{0,8}(?:탔|탄|타고 ?(?:왔|갔|와|가)|불렀|잡았)|タクシー(?:に|で|を).{0,8}(?:乗った|乗りました|行きました|来ました|使い)|(?:打|坐|叫)了.{0,4}(?:车|車|的)/iu;
export const DRIVER_AWAY = rx(
  "\\b(?:driver|van|car|guide|bus)\\b[^.!?]{0,24}\\b(?:is (?:\\w+ )?late|(?:isn(?:'|’)?t|is not) (?:here|there|coming)|\\d+ (?:min(?:ute)?s?|hours?) late|never (?:came|showed|arrived)|(?:has(?:n(?:'|’)?t)|did(?:n(?:'|’)?t)|has not|did not|didnt|hasnt) (?:\\w+ )?(?:come|came|arrived?|show(?:n|ed)?|turn(?:ed)?)|no[- ]?show|left without)\\b", "\\b(?:driver|he|she)\\b.{0,20}\\b(?:not|isn(?:'|’)?t|doesn(?:'|’)?t|won(?:'|’)?t|never|didn(?:'|’)?t) (?:answer\\w*|reply\\w*|respond\\w*|pick\\w* up)\\b",
  '\\b(?:no|not a) (?:sign of (?:the|our|my) )?(?:driver|van) (?:here|there|yet|has|came)\\b|\\bno sign of (?:the|our|my) (?:driver|van|car|guide)\\b|\\bstill waiting for (?:the|our|my) (?:driver|van|car|guide|pick-?up)\\b',
  '(?:(?:기사|가이드)(?:님)?(?:(?!문자|메일|번호|정보|연락처)[^.!?]){0,40}?|(?:(?<![열기막첫마])차|차량)(?:이|가|은|는)? ?(?:(?!문자|메일|번호|정보|연락처).){0,14}?)(?:안 ?(?:와|오|왔)|(?:오|나타나)지 ?(?:않|를? ?않)|안 ?보|안 ?계|안 ?나타|늦|(?:전화|연락|답장)(?:을|를|이)? ?.{0,4}(?:안|못))|(?:두고|놔두고|버리고) ?(?:갔|떠났|출발)|아무도 ?(?:안|없)',
  '\\b(?:nobody|no ?one) (?:is |has )?(?:here|there|came|come|coming|showed)\\b', '誰も(?:来|い(?:ない|ませ))', '(?:没人|沒人|没有人|沒有人)(?:来|來|在)',
  '(?:(?:ドライバー|運転手|ガイド)[^。.!?]{0,30}?|車.{0,16}?)(?:来ない|来ませ|来て(?:い)?(?:な|ませ)|現れ(?:な|ませ)|いませ|遅れて|見つか[らり]|見当た[らり]|(?:電話|連絡).{0,4}(?:出|つなが|返))|置いて行(?:かれ|き)',
  '(?:(?:司机|司機|师傅|師傅)[^。.!?]{0,20}?|[车車].{0,10}?)(?:没来|沒來|没到|沒到|还没|還沒|不来|不來|迟到|遲到|不接|没出现|联系不上|聯繫不上|没有?回|沒有?回)|把我们丢下|把我們丟下',
);
const ARRIVED = /\b(?:driver|van|car|guide) (?:is|has|'s)(?: (?:already|now|just))? (?:here|arrived)\b(?! ?\?)|(?:기사|가이드|차)(?:님)?(?:이|가|은|는|께서)? ?(?:벌써 ?|방금 ?)?(?:왔어요|왔습니다|왔는데|오셨어요|오셨는데|도착했|도착하셨)(?! ?\?)|(?:ドライバー|運転手|車)(?:さん)?[はがも](?:もう)?(?:来ました|到着しました|着きました)(?!か)|(?:司机|司機|师傅|師傅|车|車)(?:已经|已經)?(?:来了|來了|到了)(?![吗嗎])/iu;
/** "The driver is here. Where do we meet?": nobody waits for a driver who has come. */
export const driverArrived = text => { const own = plain(text), at = own.search(ARRIVED); return at !== -1 && last(DRIVER_AWAY, own) < at; };
// "What if the driver is late?" is a plan. The "if" must stand right at the words about the driver: "He is late, I don't know if he is coming" is none.
const IF_BEFORE = /\b(?:if|in case|when|suppose)\b(?: \w+){0,2} ?$|(?:만약|如果|万一|萬一|假如|要是)[^,，]{0,6}$/iu;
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
/** "We took a taxi yesterday because your driver never came": the taxi and the day that has passed stand in one sentence, and no word of now or of waiting anywhere. */
export const tookTaxiThen = text => { const own = sinceThen(text); return inThePast(own) && !/\b(?:isn't|is not|not) here\b|\b(?:should (?:i|we) wait|waiting)\b|기다릴|기다려야|기다리(?:고 ?있(?!었|다가)|는 ?중이(?!었))|待てば|待つべき|要等吗|继续等/iu.test(own) && sentences(own).some(one => inThePast(one) && TOOK_TAXI.test(one)); };
export function driverMissing(text) {
  const own = plain(text);
  return driverNotHere(own) && !inThePast(own) && !driverArrived(own) ? { took: TOOK_TAXI.test(own) } : null;
}
const LONG_WAIT = /\b(?:been|(?:i|we)(?:'?m|'?re| am| are)) (?:still )?waiting\b.{0,40}\b(?:\d+|an?|half|over|two|three) ?.{0,8}\b(?:min(?:ute)?s?|hours?)\b|\b(?:i|we)(?:'ve| have)? (?:already )?waited (?:here )?(?:for )?(?:over |about |almost |more than )?(?:\d+|an?|half|two|three)\b|(?:\d+|한|두|세) ?(?:분|시간)(?: ?반)? ?(?:(?:째|넘게|이나) ?.{0,8}기다(?!려 ?주)|(?:동안|이상)? ?.{0,8}기다(?:리고|려요|려도|렸|립니다|리는 ?(?:중|데)|림))|기다린 ?지 ?(?:벌써 ?)?(?:\d+|한|두|세)|[\d一二三半]+(?:分|時間)(?:も|以上|ほど|くらい)?.{0,4}待(?:って(?:い)?(?:ます|る)|ちました|った)(?!か)|等了.{0,5}(?:分钟|分鐘|小时|小時)/iu;
const FLIGHT = /flight|plane|비행기|항공|연착|飛行機|フライト|航班|飞机|飛機/iu;
const longWait = text => LONG_WAIT.test(text) && !inThePast(text) && !driverArrived(text);
/** "We have been waiting at the airport for 30 minutes": names no driver, and still waits for ours. For the words of the answer a late flight is no such wait. */
export const waitsLong = text => longWait(plain(text)) && !FLIGHT.test(plain(text));

// Somebody who is gone, a threat, a fire, a theft: a person hears of the message, whatever the model picked, and the guest reads after the answer that our team
// looks at it and to call 119 or 112 first. No answer is taken away, so it may be generous: a lost umbrella rings once too. A plain "can you help me?" does not.
const IN_TROUBLE = new RegExp([
  "\\b(?:missing|lost|disappeared|vanished|kidnap\\w*|knife|gun|weapon|threat\\w*|attack\\w*|assault\\w*|robbed|robbery|stolen|stole|harass\\w*|stalk\\w*|police|unsafe|in danger|scared|afraid|frightened|terrified|strangers?|evacuat\\w*)\\b|(?<!\\b(?:i|we|you|he|she|they|to|not|no|don't|anyone|people|and|or|husband|wife|father|friends?) )\\bsmoke\\b(?!-| ?free)|\\bsparks?\\b(?=,? (?:and|from|in|under|coming)\\b)|\\bopen (?:my|our) door|(?:^|[.!?,\\n]) ?(?:please )?help(?: me| us)?(?: please)? ?(?:[!.,]|$)|\\bfires?\\b(?! ?(?:works?|place|show|pit))|\\b(?:is|are|keeps?) following (?:us|me)\\b|(?:can ?not|can'?t|could ?n[o']?t) find (?:my|our|him|her|them)\\b",
  '사라졌|사라지[셨시]|없어졌|없어지[셨시]|실종|(?<!프레)미아(?! ?(?:동|역|사거리))|잃어버|안 ?보여|납치|흉기|칼(?!국수|로리|제비|칼)|위협|협박|무서워|무섭|폭행|낯선|때려|때렸|쫓아|따라(?:와|오[고는])|훔쳐|도둑|소매치기|경찰|(?<!문)화재|불이? ?(?:났|나[고서요]|나는 ?(?:중|것)|붙었|붙어)|연기가 ?(?:나|났|자욱|보|들어|가득)|대피|살려',
  'はぐれ|いなくな|行方不明|迷子|見つから|(?<!(?:料金|価格|値段|サイト|ページ|リンク)[^。\\n]{0,10})見つかりませ|誘拐|ナイフ|刃物|包丁|脅[さしかす迫]|襲われ|殴|盗まれ|スリに|つけられ|ついて(?:くる|きて|きます)|怖[いく]|知らない人|警察|火事|火災|燃えて|煙が|避難|助けて',
  '走散|走丢|走丟|走失|失踪|失蹤|不见了|不見了|找不到|绑架|綁架|(?<!剪)刀|威胁|威脅|抢劫|搶劫|被抢|被搶|被偷|小偷|扒手|跟踪|跟蹤|跟着我们|跟著我們|打人|疏散|害怕|陌生|警察|报警|報警|着火|起火(?!锅|鍋)|失火|火灾|火災|冒烟|冒煙|救命',
].join('|'), 'iu');
export const soundsLikeTrouble = text => IN_TROUBLE.test(plain(text));
/** A threat, a fire, the police, whatever was lost beside it. A lost umbrella alone is none. */
export const realTrouble = text => soundsLikeTrouble(onlyRealTrouble(text));

// "Where does the driver wait when we land tomorrow?" holds the same words as a guest who stands there. A coming day or an "if" is a plan.
const ANOTHER_DAY = /\btomorrow\b|\bnext (?:day|week|month)\b|내일|모레|다음 ?(?:주|달)|明日|明後日|来週|明天|后天|後天|下周|下週/iu;
const PLAN = /\btomorrow\b|\bday after\b|\bnext (?:day|week|month)\b|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\b(?:if|in case|will|would|when we|can i|can we|could we)\b|내일|모레|다음 ?(?:주|달|날)|[월화수목금토일]요일|면 ?(?:어|되|되나|요|[?？])|나요|(?:明日|明後日|来週|曜日|たら|場合)|明天|后天|後天|下周|下週|星期|周[一二三四五六日]|如果/iu;
// Somebody is after the guest. Fear alone is not here: "I am scared of heights" is a plain question.
const CLEAR_THREAT = rx(
  '\\b(?:(?:is|are|keeps?|been|was|were) (?:still )?(?:following|chasing|stalking)|followed|chased|attack(?:ed|ing)|threaten(?:ed|ing)|robbed|kidnapped|assaulted|harass(?:ed|ing)) (?:us|me|my|our)\\b', '\\b(?:i|we)(?:\'?m|\'?re| am| are| was| were)(?: being| getting)? (?:followed|chased|threatened|attacked|robbed|stalked|harassed|assaulted)\\b', '\\b(?:has|have|with) a (?:knife|gun)\\b',
  '(?:누가|누군가|사람이|남자가|여자가|모르는|낯선|이상한)[^.!?]{0,16}(?:따라(?:와|오|다)|쫓아|위협|협박|때리|때렸|붙잡|끌고)|(?:자꾸|계속) ?(?:따라|쫓아)(?:와|오)|흉기|살려 ?주|납치', '(?:誰か|人|男|女).{0,10}(?:つけ(?:て|られ)|ついて(?:く|き)|追いかけ|脅)|後をつけられ|襲われ|刃物|助けて(?:くだ|！|!|$)|誘拐',
  '(?:有人|男人|女人|陌生人).{0,8}(?:跟着|跟著|跟踪|跟蹤|追|威胁|威脅|打)|一直(?:跟着|跟著|跟踪|跟蹤)|被(?:跟踪|跟蹤|威胁|威脅|抢|搶|绑架|綁架)|救命',
);
/** Words that switch the alarm on whatever the AI said: somebody is after the guest, a person is gone, the driver has not come, or the guest has waited long. */
export const surelyUrgent = text => { const own = plain(text); return has(CLEAR_THREAT, own) || personMissing(own) || Boolean(driverMissing(own)) || (longWait(own) && !ANOTHER_DAY.test(own)); };
/** Words that a plan can hold as well. They count unless the AI has read the message and says that it is not urgent. mayWait = the caller's own list says that a guest may be standing there now. */
export const maybeUrgentWords = (text, { mayWait = false } = {}) => {
  const own = plain(text);
  return realTrouble(own) || (mayWait && !driverArrived(own) && !driverOnlyIf(own) && !inThePast(own) && !PLAN.test(own));
};
