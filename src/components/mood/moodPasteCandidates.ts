import { hasMoodBookingStarted } from '@/lib/moodBookingDates';
import { normalizeMoodRouteSchedule, type MoodRouteScheduleStop } from '@/lib/moodRouteSchedule';
import { bookingFlow, type MoodBooking } from './moodPortalData';

const compact = (address: string) => address.replace(/\s/g, '');

// 목록만 다시 만들어진 경우와 변경 내역까지 도착한 경우를 구별한다.
function stillAwaitingRefresh(before: MoodBooking, current: MoodBooking) {
  return current.id === before.id && (current.revision || 0) === (before.revision || 0)
    && current.bookingChangeApproval?.quoteId === before.bookingChangeApproval?.quoteId
    && current.bookingChangeApproval?.status === before.bookingChangeApproval?.status;
}

export function pasteCandidates(bookings: MoodBooking[], clientId: string, date: string, addresses: string[], now: number, awaitingRefresh: MoodBooking[] = []) {
  const places = new Set(addresses.map(compact).filter(Boolean));
  const until = now + 30 * 86400000;
  function matches(ride: Pick<MoodBooking, 'date' | 'startTime'>, route: string[]) {
    if (hasMoodBookingStarted(ride.date, ride.startTime, now)) return false;
    if (ride.date === date) return true;
    if (Date.parse(`${ride.date}T${ride.startTime}:00+09:00`) > until) return false;
    // 왕복의 출발지와 도착지는 한 곳으로 센다.
    return new Set(route.map(compact).filter(address => places.has(address))).size >= 2;
  }
  return bookings.flatMap((booking) => {
    // mood-data는 회사별로 조회하고 회사 번호는 목록 바깥에만 붙인다.
    if (!clientId || (booking.clientId !== undefined && booking.clientId !== clientId)
      || booking.status !== 'confirmed') return [];
    const route = booking.breakdown;
    const previous = [route?.origin || '', ...(route?.waypoints || []), route?.destination || ''];
    const flow = bookingFlow(booking, { isAdmin: false, canApprove: false }, now);
    const proposal = flow.hasOpenBookingChange && booking.bookingChangeApproval?.proposedBooking;
    const proposed = proposal && {
      date: proposal.date, startTime: proposal.startTime,
      route: [proposal.origin || '', ...(proposal.waypoints || []), proposal.destination || ''],
    };
    const waiting = awaitingRefresh.some(b => stillAwaitingRefresh(b, booking));
    if (!waiting && !matches(booking, previous) && !(proposed && matches(proposed, proposed.route))) return [];
    const locked = flow.hasOpenBookingChange || waiting ? 'MOOD 변경 승인을 기다리고 있어요.'
      : flow.hasOpenSettlementProposal ? '정산 확인을 기다리고 있어요.' : '';
    return [{ booking, previous, proposed, locked }];
  });
}

export function pasteDifferences(booking: MoodBooking, previous: string[], next: {
  date: string; startTime: string; addresses: string[]; routeSchedule: MoodRouteScheduleStop[];
  serviceType: MoodBooking['serviceType']; durationHours: number;
}) {
  const before = previous.map(compact);
  const after = next.addresses.map(compact);
  const differences: string[] = [];
  if (next.date && booking.date !== next.date) differences.push('날짜');
  if (next.startTime && booking.startTime !== next.startTime) differences.push('출발 시각');
  if (before[0] !== after[0]) differences.push('첫 장소');
  if (JSON.stringify(before.slice(1, -1)) !== JSON.stringify(after.slice(1, -1))) differences.push('들르는 곳');
  if (before[before.length - 1] !== after[after.length - 1]) differences.push('마지막 장소');
  const schedule = normalizeMoodRouteSchedule(booking.routeSchedule, previous.length, booking.startTime);
  if (before.length === after.length && JSON.stringify(schedule.slice(1)) !== JSON.stringify(next.routeSchedule.slice(1))) differences.push('장소별 시각');
  if (booking.serviceType !== next.serviceType) differences.push('서비스');
  if (next.serviceType !== 'airport' && booking.durationHours !== next.durationHours) differences.push('이용 시간');
  return differences;
}
