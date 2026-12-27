// @vitest-environment jsdom
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => ({ state: 'granted', busy: false, enable: vi.fn(), disable: vi.fn(), isEnabled: vi.fn() }));
vi.mock('@/hooks/usePushSubscription', () => ({ usePushSubscription: () => push }));
import { GUESTS_CAN_TURN_ON, GuestAlertSwitch } from '@/components/GuestAlertSwitch';

beforeEach(() => {
  push.state = 'granted';
  push.enable.mockReset().mockResolvedValue(true);
  push.disable.mockReset().mockResolvedValue(true);
  push.isEnabled.mockReset().mockResolvedValue(true);
});
const settle = () => act(async () => { await Promise.resolve(); });

describe('마이페이지 일정 완성 알림 스위치', () => {
  it('켜 둔 폰에서는 켜짐으로 보이고, 누르면 꺼진다', async () => {
    render(<GuestAlertSwitch language="en" />);
    const row = await screen.findByRole('switch', { name: 'Itinerary alerts' });
    expect(row).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveAttribute('aria-checked', 'false'));
    expect(push.disable).toHaveBeenCalledTimes(1);
    expect(row).toHaveTextContent('No alerts are sent to this device.');
  });

  it('처리방침에 손님 알림 주소가 없는 동안은 새로 켤 수 없다', async () => {
    expect(GUESTS_CAN_TURN_ON).toBe(false);
    render(<GuestAlertSwitch language="en" />);
    const row = await screen.findByRole('switch');
    fireEvent.click(row);
    await waitFor(() => expect(row).toBeDisabled());
    fireEvent.click(row);
    expect(push.enable).not.toHaveBeenCalled();
  });

  it('켠 적 없는 폰, 알림을 막은 폰, 알림이 안 되는 브라우저에는 아무것도 보이지 않는다', async () => {
    push.isEnabled.mockResolvedValue(false);
    const { container, rerender } = render(<GuestAlertSwitch language="en" />);
    await settle();
    expect(container).toBeEmptyDOMElement();
    for (const state of ['default', 'denied', 'unsupported']) {
      push.state = state;
      rerender(<GuestAlertSwitch language="en" key={state} />);
      await settle();
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('켜졌는지 확인하지 못하면 켜짐이라고도 꺼짐이라고도 하지 않는다', async () => {
    push.isEnabled.mockRejectedValue(new Error('offline'));
    const { container } = render(<GuestAlertSwitch language="en" />);
    await settle();
    expect(container).toBeEmptyDOMElement();
  });

  it('끄지 못하면 켜짐 그대로 두고 다시 눌러 달라고 한다', async () => {
    push.disable.mockResolvedValue(false);
    render(<GuestAlertSwitch language="ko" />);
    const row = await screen.findByRole('switch');
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveTextContent('바꾸지 못했어요. 다시 눌러 주세요.'));
    expect(row).toHaveAttribute('aria-checked', 'true');
  });

  it('켜기를 열면 꺼짐에서 켜고 끌 수 있다', async () => {
    push.state = 'default';
    render(<GuestAlertSwitch language="en" canTurnOn />);
    const row = await screen.findByRole('switch');
    expect(row).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(row);
    await waitFor(() => expect(row).toHaveAttribute('aria-checked', 'true'));
    expect(push.enable).toHaveBeenCalledTimes(1);
  });

  it.each([['ko', '일정 완성 알림', '켜짐'], ['en', 'Itinerary alerts', 'On'], ['ja', '旅程完成のお知らせ', 'オン'], ['zh', '行程完成提醒', '已开启']] as const)('%s 말로 나온다', async (language, label, on) => {
    render(<GuestAlertSwitch language={language} />);
    expect(await screen.findByRole('switch', { name: label })).toHaveTextContent(on);
  });
});
