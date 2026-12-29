// @vitest-environment jsdom
import React, { useState, type ComponentProps } from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MoodBookingFlow } from '@/components/mood/MoodBookingFlow';
import { MoodTicket } from '@/components/mood/MoodHome';
import type { MoodBooking } from '@/components/mood/moodPortalData';

vi.mock('@/lib/sheetBack', () => ({ holdBackSteps: () => ({ steps: vi.fn(), release: vi.fn() }) }));

afterEach(cleanup);

const trip = { origin: '은행나무', waypoints: ['하늘샵'], destination: '가온관' };
const schedule = [
  { arrivalTime: null, pickupTime: '10:05' },
  { arrivalTime: null, pickupTime: '10:30' },
  { arrivalTime: '11:00', pickupTime: null },
];
const booking: MoodBooking = {
  id: 'test', serviceType: 'vehicle', status: 'confirmed', date: '2030-02-03',
  createdByEmail: 'test@example.test', createdAt: 1,
  startTime: '10:05', durationHours: 4, amountKRW: 0, breakdown: trip,
};

function Flow({ step }: { step: number }) {
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const props = {
    step, today: booking.date, balanceKRW: 0, breakdown: { baseKRW: 0, amountKRW: 0 },
    form: { ...booking, ...trip, waypointsAC: [], schedule, scheduleOpen, setScheduleOpen, influencerName: '', note: '' },
  } as ComponentProps<typeof MoodBookingFlow>;
  return <MoodBookingFlow {...props} />;
}

describe('경유 시각', () => {
  it('경유지가 있으면 상세 일정이 열리고 직접 접을 수 있다', () => {
    render(<Flow step={2} />);
    const button = screen.getByRole('button', { name: /상세 일정/ });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('3단계 표에서 장소와 시각을 같은 줄에 차례로 보여 준다', () => {
    render(<Flow step={3} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      '출발 10:05 은행나무', '픽업 10:30 하늘샵', '도착 11:00 가온관',
    ]);
  });

  it('현황 표는 경유 시각이 있을 때만 경로에 시각을 붙인다', () => {
    const ticket = (routeSchedule?: typeof schedule) => (
      <MoodTicket booking={{ ...booking, routeSchedule }} today={booking.date} order={0}
        viewer={{ isAdmin: false, canApprove: false }} onOpen={vi.fn()} />
    );
    const { container, rerender } = render(ticket(schedule));
    expect(container.querySelector('p')).toHaveTextContent('10:05 은행나무 → 10:30 하늘샵 → 11:00 가온관');
    rerender(ticket([schedule[0], { arrivalTime: null, pickupTime: null }, schedule[2]]));
    expect(container.querySelector('p')?.textContent).toBe('은행나무 → 하늘샵 → 가온관');
    rerender(ticket());
    expect(container.querySelector('p')?.textContent).toBe('은행나무 → 하늘샵 → 가온관');
  });

  it('좁은 현황 표에서 여섯 장소를 생략하지 않고 줄바꿈을 허용한다', () => {
    const waypoints = ['가', '나', '다', '라'].map((key) => key + '아주긴가상별빛촬영장'.repeat(3));
    const routeSchedule = [schedule[0], ...waypoints.map((_, i) => ({
      arrivalTime: null, pickupTime: '10:' + (10 + i * 10),
    })), schedule[2]];
    const { container } = render(
      <div className="mp" style={{ width: 360 }}>
        <style>{readFileSync('src/components/mood/mood.css', 'utf8')}</style>
        <MoodTicket booking={{ ...booking, breakdown: { ...trip, waypoints }, routeSchedule }}
          today={booking.date} order={0} viewer={{ isAdmin: false, canApprove: false }} onOpen={vi.fn()} />
      </div>,
    );
    const route = container.querySelector('p')!;
    expect(route).toHaveStyle({ whiteSpace: 'normal' });
    expect(route.children).toHaveLength(6);
    waypoints.forEach((name, i) => expect(route.children[i + 1]).toHaveTextContent(name));
  });
});
