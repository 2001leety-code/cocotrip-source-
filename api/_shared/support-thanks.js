/** Is the whole message a word of thanks? Read by the auto replies and by the manual's composer. */
const plain = text => String(text || '').normalize('NFKC').replace(/[\u2018\u2019\u0060]/g, "'");
// Only thanks: nothing is left when the words of thanks are taken out. So whatever stands beside them, in any wording, reaches a person:
// "We need the van for two more hours tonight, thanks".
const THANKS = /\bthank|\bthx\b|감사|고마|고맙|ありがと|感謝|谢|謝/iu;
// A day belongs to the thanks or a memory of it. Leave a separate answer like "For tonight, thanks!" intact.
const WORDS_OF_THANKS = /\b(?:thank you|thanks|thx)(?: (?:so much|very much|a lot))? for (?:today|tonight|this evening|(?:(?:the|our|your|this|today's|a|an|such|very|great|good|nice|wonderful|amazing|lovely|perfect|best) )*(?:tour|trip|day|time|help|service)(?: (?:today|tonight))?)\b|\b(?:today|tonight|this evening) was (?:really )?(?:great|good|nice|wonderful|amazing|lovely|perfect|fun)\b|\b(?:great|good|nice|wonderful|amazing|lovely|perfect|best) (?:tour|trip|day|time|night|evening)\b|\b(?:thanks?|thank you|thx|you|so|very|much|a lot|guys|all|for|the|our|your|my|a|an|and|it|was|were|had|we|i|really|great|good|nice|wonderful|amazing|lovely|perfect|best|fun|enjoyed|everything|good ?bye|bye|ok|okay|yes|sure|cool|got it|noted|understood)\b|\bsee you(?: (?:then|there|soon|later|tomorrow|on (?:mon|tues|wednes|thurs|fri|satur|sun)day))?\b|(?:^\s*오늘(?: ?(?:투어|여행))?|투어|여행)(?:도|가|는|를)?(?= ?(?:정말 ?|너무 ?|진짜 ?)*(?:감사|고마|고맙|좋았|즐거웠))|감사(?:합니다|했습니다|해요|했어요|드려요|드립니다)?|고(?:마|맙)[가-힣]*|정말|너무|진짜|많이|덕분에|즐거웠[가-힣]*|좋았[가-힣]*|(?:좋은|즐거운) ?(?:하루|밤|저녁) ?(?:되|보내)세요|안녕히 ?(?:계|가)세요|^ ?(?:네+|넵|예)(?= |[,.!~]|감사|고마|알겠|확인)|알겠(?:습니다|어요)|확인했(?:습니다|어요)|(?:내일|그때|그날) ?(?:뵙겠습니다|뵐게요|봬요)|ありがとう?(?:ございま(?:す|した))?|感謝(?:します|いたします)?|どうも|本当|^\s*(?:今日|本日)は?(?=(?:本当に|とても|どうも)?(?:ありがと|感謝|楽しかった|最高でした))|とても|楽しかったです|最高でした|さようなら|はい|了解(?:です|しました|いたしました)?|(?:わか|分か)りました|承知(?:しました|いたしました)|(?:明日)?よろしくお願い(?:します|いたします)|また明日|[にはをのも]|谢+|謝+|感谢|感謝|多谢|多謝|非常|^\s*今天(?=(?:非常|很)?(?:谢|謝|感谢|感謝|多谢|多謝|开心|開心))|[你您][们們]?|好的?|知道了|明白了|收到|明天[见見]|再见|再見|开心|開心|[很的了太]/giu;
// A bare thank-you after "tonight" can follow an answer. Only remove the time in a clear recollection.
const EVENING_MEMORY = /^\s*(?:오늘 ?(?:밤|저녁)(?: ?(?:투어|여행))?(?:도|가|는|를)?(?= ?(?:정말 ?|너무 ?|진짜 ?)*(?:좋았|즐거웠))|(?:今夜|今晩)は?(?=(?:本当に|とても)?(?:楽しかった|最高でした))|(?:今晚|今天晚上)(?=(?:非常|很)?(?:开心|開心)))/u;
export function onlyThanks(value) {
  const text = plain(value);
  return THANKS.test(text) && !/[?？]/.test(text) && !/\p{L}|\p{N}/u.test(text.replace(EVENING_MEMORY, ' ').replace(WORDS_OF_THANKS, ' '));
}
