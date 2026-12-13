/**
 * 손님에게 보이는 차량 이름 (메일·바우처·예약 관리 화면·마이페이지가 같이 쓴다).
 *
 * 2026-12-13: 저장값(`staria`, `sprinter` …)은 내부 코드라 손님 화면에 그대로 내지 않는다.
 * 모르는 값은 그대로 돌려준다. api/_shared/customer-labels.js 가 이 함수를 다시 내보낸다.
 */
export function customerVehicleLabel(vehicleType) {
  const v = String(vehicleType || '').trim();
  const k = v.toLowerCase();
  if (['staria', 'staria_8', 'staria_9', '스타리아'].includes(k)) return 'Hyundai Staria';
  if (['sprinter', '스프린터'].includes(k)) return 'Sprinter';
  if (['bus', 'large_bus'].includes(k)) return 'Bus';
  return v;
}
