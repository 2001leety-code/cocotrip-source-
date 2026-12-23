/**
 * 계절 코스의 마지막 날 (2026-12-23). 겨울 눈썰매 코스는 눈썰매장이 닫으면 갈 수 없다.
 * 날짜는 가격표 course_tour_prices[<코스>].last_date (YYYY-MM-DD, KST, 그날 포함) 한 곳에만 적는다.
 * 화면 = src/data/tour-availability.ts 가 같은 칸을 읽어 달력에서 막는다.
 */

/** @returns {boolean} true = 이 상품은 그날 운행하지 않는다. 계절이 없는 상품·날짜 없음은 false. */
export function isAfterCourseSeason(spec, productType, date) {
  const code = String(productType || '').replace(/-/g, '_');
  const course = Object.values((spec && spec.course_tour_prices) || {}).find((c) => c && c.product_type === code);
  return Boolean(course && course.last_date && typeof date === 'string' && date.slice(0, 10) > course.last_date);
}
