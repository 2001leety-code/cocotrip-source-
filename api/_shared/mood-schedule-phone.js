/** 건물 번호나 편명 안의 02 등에서 시작하거나 긴 숫자의 일부만 지우지 않는다. */
export function withoutPhones(text) {
  return text.replace(/(?<!\d)(?:\+82[ .-]?0?|0)(?:1\d|2|[3-6]\d|70)[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g, '');
}
