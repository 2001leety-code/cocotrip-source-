// @vitest-environment jsdom
/**
 * 전화 칸에 번호를 잘못 적고 나가면 그 칸 밑에서 알려 준다 (2026-12-27 시험 결제에서 찾음:
 * 번호가 두 번 붙어 결제 단추가 회색인데 어디가 틀렸는지 화면에 없었다).
 */
import React, { useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../src/components/charter/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));
vi.mock('../../src/components/booking/CountryDialPicker', () => ({ CountryDialPicker: () => null }));

import { BookingInfoForm } from '../../src/components/booking/BookingInfoForm';

type Lang = 'ko' | 'en' | 'ja' | 'zh';

function Form({ lang }: { lang: Lang }) {
  const [phone, setPhone] = useState('');
  return (
    <MemoryRouter>
      <BookingInfoForm
        eyebrow="e" title="t" dateText="d" paxText="p" isAirport={false} meetingLabel="Pickup"
        baseStr="-" meetingStr="" childSeatStr="" totalStr="-" usdStr="" ctaLabel="Pay" lang={lang}
        phone={phone} onPhoneChange={setPhone}
        hideAddons hideDiscount hideCta onSubmit={() => {}}
      />
    </MemoryRouter>
  );
}

afterEach(cleanup);

const telOf = (root: HTMLElement) => root.querySelector<HTMLInputElement>('input[inputmode="tel"]')!;

describe('BookingInfoForm 전화 칸 안내', () => {
  it('적는 동안과 빈 칸에는 말하지 않고, 잘못 적고 나가면 알려 준다', () => {
    const view = render(<Form lang="en" />);
    const tel = telOf(view.container);
    fireEvent.blur(tel);
    expect(view.queryByRole('alert')).toBeNull();

    const fresh = render(<Form lang="en" />);
    const typing = telOf(fresh.container);
    fireEvent.change(typing, { target: { value: '123' } });
    expect(fresh.container.querySelector('[role="alert"]')).toBeNull();
    fireEvent.blur(typing);
    expect(fresh.container.querySelector('[role="alert"]')?.textContent).toBe('This number does not look right. Please check the digits.');
    expect(typing.getAttribute('aria-invalid')).toBe('true');
  });

  it('국가번호를 바꾸러 나갔다 돌아와 적는 동안에는 말하지 않고, 나갈 때 다시 본다', () => {
    const view = render(<Form lang="en" />);
    const tel = telOf(view.container);
    fireEvent.focus(tel);
    fireEvent.blur(tel); // 빈 채로 나감
    fireEvent.focus(tel);
    fireEvent.change(tel, { target: { value: '55' } });
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.blur(tel);
    expect(view.queryByRole('alert')).not.toBeNull();
    fireEvent.focus(tel); // 고치러 돌아오면 끈다
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('번호가 두 번 붙어도 알려 주고, 고치면 바로 사라진다', () => {
    const view = render(<Form lang="en" />);
    const tel = telOf(view.container);
    fireEvent.change(tel, { target: { value: '55512345675551234567' } });
    fireEvent.blur(tel);
    expect(view.queryByRole('alert')).not.toBeNull();
    fireEvent.change(tel, { target: { value: '5551234567' } });
    expect(view.queryByRole('alert')).toBeNull();
    expect(tel.getAttribute('aria-invalid')).toBeNull();
  });

  it.each<[Lang, RegExp]>([['ko', /숫자를 다시 확인/], ['ja', /もう一度ご確認/], ['zh', /再检查/]])('%s 로도 알려 준다', (lang, text) => {
    const view = render(<Form lang={lang} />);
    const tel = telOf(view.container);
    fireEvent.change(tel, { target: { value: '12' } });
    fireEvent.blur(tel);
    expect(view.getByRole('alert').textContent).toMatch(text);
  });
});
