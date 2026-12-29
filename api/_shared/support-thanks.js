/** Is the whole message a word of thanks? Read by the auto replies and by the manual's composer. */
const plain = text => String(text || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'");
// Only thanks: nothing is left when the words of thanks are taken out. So whatever stands beside them, in any wording, reaches a person:
// "We need the van for two more hours tonight, thanks".
const THANKS = /\bthank|\bthx\b|감사|고마|고맙|ありがと|感謝|谢|謝/iu;
const WORDS_OF_THANKS = /\bfor (?:(?:the|our|your|this|today's|a|an|such|very|great|good|nice|wonderful|amazing|lovely|perfect|best) )*(?:tour|trip|day|time|help|service|quick reply|information)\b|\b(?:great|good|nice|wonderful|amazing|lovely|perfect|best) (?:tour|trip|day|time|night|evening)\b|\b(?:thanks?|thank you|thx|you|so|very|much|a lot|that helps|guys|all|for|the|our|your|my|a|an|and|it|was|were|had|we|i|really|great|good|nice|wonderful|amazing|lovely|perfect|best|fun|enjoyed|today|tonight|everything|good ?bye|bye|ok|okay|yes|sure|cool|got it|noted|understood)\b|\bsee you(?: (?:then|there|soon|later|tomorrow|on (?:mon|tues|wednes|thurs|fri|satur|sun)day))?\b|(?:투어|여행)(?:도|가|는|를)?(?= ?(?:정말 ?|너무 ?|진짜 ?)*(?:감사|고마|고맙|좋았|즐거))|감사(?:합니다|했습니다|해요|했어요|드려요|드립니다)?|고(?:마|맙)[가-힣]*|정말|너무|진짜|많이|오늘|덕분에|친절한 ?답변|즐거웠[가-힣]*|좋았[가-힣]*|좋은 ?(?:하루|밤|저녁)|(?:되|보내|계|가)세요|안녕히|^ ?(?:네+|넵|예)(?= |[,.!~]|감사|고마|알겠|확인)|알겠(?:습니다|어요)|확인했(?:습니다|어요)|(?:내일|그때|그날) ?(?:뵙겠습니다|뵐게요|봬요)|ありがとう?(?:ございま(?:す|した))?|感謝(?:します|いたします)?|どうも|ご丁寧に|本当|今日|本日|とても|楽しかったです|最高でした|さようなら|はい|了解(?:です|しました|いたしました)?|(?:わか|分か)りました|承知(?:しました|いたしました)|(?:明日)?よろしくお願い(?:します|いたします)|また明日|[にはをのも]|谢+|謝+|感谢|感謝|多谢|多謝|非常|今天|[你您][们們]?(?:的回复)?|好的?|知道了|明白了|收到|明天[见見]|再见|再見|开心|開心|[很的了太]/giu;
// "Yes, for tonight" confirms a day. "Yes, thank you" and "Thank you for today" do not.
const YES = String.raw`(?:\b(?:ok|okay|yes|sure|cool|got it|noted|understood)\b|네|넵|예|はい|好的?)`;
const DAY = String.raw`(?:\b(?:today|tonight)\b|오늘|今日|本日|今天)`;
const YES_WITH_DAY = new RegExp(String.raw`${YES}[\s\p{P}]*(?:for\s+)?${DAY}|${DAY}[\s\p{P}]*${YES}`, 'iu');
export function onlyThanks(value) {
  const text = plain(value);
  return THANKS.test(text) && !/[?？]/.test(text) && !YES_WITH_DAY.test(text) && !/\p{L}|\p{N}/u.test(text.replace(WORDS_OF_THANKS, ' '));
}
