// @vitest-environment jsdom
import React, { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Step5DateOptions } from '../../src/components/charter/Step5DateOptions';
import { Step6Quote } from '../../src/components/charter/Step6Quote';
import { calculateQuote } from '../../src/hooks/useQuoteCalculator';
import { snapshotPickup, pickupForOrder } from '../../src/lib/confirmedPickup';
import { ConfirmedPickupRows } from '../../src/components/ConfirmedPickupRows';
import type { WizardState } from '../../src/components/charter/types';

void React;

const initialState: WizardState = {
  origin: 'ICN',
  service: 'airport_transfer',
  destinationKey: 'seoul-central',
  vehicle: 'bus',
  paxCount: 2,
  startDate: '2099-06-15',
  pickupTime: '10:00',
  customerName: 'PROFILE GUEST',
  customerPhone: '+82 1012345678',
  options: {},
  airport: {
    flightNumber: 'KE123',
    terminal: 'T1',
    luggage: { small: 1, medium: 2, large: 3 },
    arrival: { scheduledTime: '12:00', gate: '1', origin: 'TPE', lookedUp: true },
  },
};

function Harness({ start = initialState, onPatch }: { start?: WizardState; onPatch?: (next: Partial<WizardState>) => void }) {
  const [state, setState] = useState(start);
  const [shown, setShown] = useState(true);
  return (
    <MemoryRouter>
      {shown && (
        <Step5DateOptions
          state={state}
          patch={(next) => { onPatch?.(next); setState((previous) => ({ ...previous, ...next })); }}
          language="en"
          termsAgreed={false}
          onTermsChange={() => {}}
        />
      )}
      {/* Step6 → Step5 왕복 = Step5 를 내렸다가 현재 위저드 상태로 다시 올린다. */}
      <button type="button" onClick={() => setShown((s) => !s)}>toggle-step5</button>
      <output data-testid="customer-name">{state.customerName || '(empty)'}</output>
      <output data-testid="airport-state">{JSON.stringify(state.airport)}</output>
      <output data-testid="arrival-state">{`${state.flightArrivalTime || '-'} / ${state.flightArrivalFor || '-'}`}</output>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

describe('Step 5 booking field synchronization', () => {
  it('preserves prefill on mount and unrelated edits, then clears name and arrival safely', async () => {
    render(<Harness />);
    const airportState = () => JSON.parse(screen.getByTestId('airport-state').textContent || '{}') as WizardState['airport'];

    await waitFor(() => expect(screen.getByTestId('customer-name')).toHaveTextContent('PROFILE GUEST'));
    fireEvent.change(screen.getByPlaceholderText(/specific pickup time/i), { target: { value: 'Window seat' } });
    await waitFor(() => expect(screen.getByTestId('customer-name')).toHaveTextContent('PROFILE GUEST'));
    expect(airportState()).toEqual(initialState.airport);

    fireEvent.change(screen.getByPlaceholderText('HONG'), { target: { value: 'HONG' } });
    fireEvent.change(screen.getByPlaceholderText('GILDONG'), { target: { value: 'GILDONG' } });
    await waitFor(() => expect(screen.getByTestId('customer-name')).toHaveTextContent('HONG GILDONG'));
    fireEvent.change(screen.getByPlaceholderText('HONG'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByTestId('customer-name')).toHaveTextContent('(empty)'));

    fireEvent.change(screen.getByPlaceholderText('HONG'), { target: { value: 'HONG' } });
    const flight = screen.getByPlaceholderText(/KE5760|OZ521/i);
    fireEvent.change(flight, { target: { value: 'KE123' } });
    await waitFor(() => expect(airportState()).toEqual(expect.objectContaining({
      flightNumber: 'KE123',
      terminal: 'T1',
      luggage: { small: 1, medium: 2, large: 3 },
      arrival: expect.objectContaining({ scheduledTime: '12:00', lookedUp: true }),
    })));
    fireEvent.change(flight, { target: { value: '' } });
    await waitFor(() => expect(airportState()).toEqual(expect.objectContaining({
      flightNumber: '',
      terminal: 'T1',
      luggage: { small: 1, medium: 2, large: 3 },
    })));
    expect(airportState()?.arrival).toBeUndefined();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

// 실제 BookingInfoForm Counter(라벨 span 옆 − / 값 / +)를 누르고 읽는다.
const LUG_LABELS = { small: 'Small (carry-on)', medium: 'Medium (24")', large: 'Large (28"+)' } as const;
function counter(size: keyof typeof LUG_LABELS) {
  const row = screen.getByText(LUG_LABELS[size]).parentElement as HTMLElement;
  const minus = within(row).getByText('−');
  return { minus, plus: within(row).getByText('+'), value: () => Number(minus.nextElementSibling?.textContent) };
}
const shownCounts = () => [counter('small').value(), counter('medium').value(), counter('large').value()];
const airportOf = () => JSON.parse(screen.getByTestId('airport-state').textContent || '{}') as NonNullable<WizardState['airport']>;
// 차량 안내 문구(fixture vehicle = bus): 합계 7 이상이면 ⚠ 접두. 버스는 늘 협의 문구다.
const advisory = () => screen.getByText(/we recommend the Sprinter|luggage count negotiable/).textContent;
const MANY_BAGS = '⚠ Bus: luggage count negotiable.';
const withLuggage = (luggage: NonNullable<WizardState['airport']>['luggage']): WizardState =>
  ({ ...initialState, airport: { ...initialState.airport, luggage } });
const airportPatches = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.filter(([p]) => 'airport' in (p as object));
const remount = () => { fireEvent.click(screen.getByText('toggle-step5')); fireEvent.click(screen.getByText('toggle-step5')); };

describe('Step 5 luggage hand-off (resume · clear · mixed)', () => {
  it('resume shows the saved counts without writing on mount, and unrelated edits keep them', () => {
    const onPatch = vi.fn();
    render(<Harness start={withLuggage({ small: 1, medium: 2, large: 3 })} onPatch={onPatch} />);
    expect(shownCounts()).toEqual([1, 2, 3]);
    expect(airportPatches(onPatch)).toHaveLength(0);

    fireEvent.change(screen.getByPlaceholderText(/specific pickup time/i), { target: { value: 'Window seat' } });
    expect(airportPatches(onPatch)).toHaveLength(0);
    expect(airportOf()).toEqual(initialState.airport);
    expect(shownCounts()).toEqual([1, 2, 3]);
  });

  it('legacy partial data ({ large: 5 }) seeds 0/0/5 and stays untouched until the user changes a count', () => {
    const onPatch = vi.fn();
    render(<Harness start={withLuggage({ large: 5 })} onPatch={onPatch} />);
    expect(shownCounts()).toEqual([0, 0, 5]);
    remount();
    expect(shownCounts()).toEqual([0, 0, 5]);
    expect(airportPatches(onPatch)).toHaveLength(0);
    expect(airportOf().luggage).toEqual({ large: 5 });
    expect(advisory()).toBe('Bus: luggage count negotiable.');
  });

  it('8 → 7 updates state and advisory together, and a remount shows the current 7', () => {
    const onPatch = vi.fn();
    render(<Harness start={withLuggage({ large: 8 })} onPatch={onPatch} />);
    expect(shownCounts()).toEqual([0, 0, 8]);
    expect(advisory()).toBe(MANY_BAGS);

    fireEvent.click(counter('large').minus);
    expect(airportOf().luggage).toEqual({ small: 0, medium: 0, large: 7 });
    expect(advisory()).toBe('⚠ Bus: luggage count negotiable.');

    onPatch.mockClear();
    remount();
    expect(shownCounts()).toEqual([0, 0, 7]);
    expect(airportPatches(onPatch)).toHaveLength(0);
    expect(airportOf()).toEqual({ ...initialState.airport, luggage: { small: 0, medium: 0, large: 7 } });
  });

  it('explicitly clearing the last bag (1 → 0) removes luggage and survives a remount', () => {
    render(<Harness start={withLuggage({ small: 1 })} />);
    expect(shownCounts()).toEqual([1, 0, 0]);

    fireEvent.click(counter('small').minus);
    expect(shownCounts()).toEqual([0, 0, 0]);
    expect(airportOf().luggage).toBeUndefined();
    expect(advisory()).toBe('Bus: luggage count negotiable.');
    // 편명·터미널·조회 도착정보는 그대로.
    expect(airportOf()).toEqual(expect.objectContaining({
      flightNumber: 'KE123', terminal: 'T1', arrival: initialState.airport?.arrival,
    }));

    remount();
    expect(shownCounts()).toEqual([0, 0, 0]);
    expect(airportOf().luggage).toBeUndefined();
  });

  it('rapid mixed-size edits end on the exact last counts, down to a full clear', () => {
    render(<Harness />);
    fireEvent.click(counter('large').plus);
    fireEvent.click(counter('large').plus);
    fireEvent.click(counter('small').minus);
    expect(airportOf().luggage).toEqual({ small: 0, medium: 2, large: 5 });
    expect(advisory()).toBe('⚠ Bus: luggage count negotiable.');

    fireEvent.click(counter('small').plus);
    expect(airportOf().luggage).toEqual({ small: 1, medium: 2, large: 5 });
    expect(advisory()).toBe(MANY_BAGS);

    for (let i = 0; i < 5; i++) fireEvent.click(counter('large').minus);
    fireEvent.click(counter('medium').minus);
    fireEvent.click(counter('medium').minus);
    expect(airportOf().luggage).toEqual({ small: 1, medium: 0, large: 0 });
    fireEvent.click(counter('small').minus);
    expect(shownCounts()).toEqual([0, 0, 0]);
    expect(airportOf().luggage).toBeUndefined();
    expect(airportOf()).toEqual(expect.objectContaining({ flightNumber: 'KE123', terminal: 'T1' }));
  });

  it('advisory sits once, right after the 3 counters (same luggage group), and live-updates 7 → 8 → 7', () => {
    render(<Harness start={withLuggage({ large: 7 })} />);
    const note = () => {
      const all = screen.getAllByTestId('charter-luggage-vehicle-note');
      expect(all).toHaveLength(1);
      return all[0];
    };
    const n = note();
    expect(n).toHaveAttribute('role', 'status');
    expect(n).toHaveAttribute('aria-live', 'polite');
    expect(n).toHaveAttribute('aria-atomic', 'true');
    expect(screen.getAllByText(/we recommend the Sprinter|luggage count negotiable/)).toHaveLength(1);
    // 바로 앞 형제 = 카운터 3개 묶음(Large 가 마지막) → 같은 수하물 칸 안, 카운터 바로 뒤.
    const counters = n.previousElementSibling as HTMLElement;
    expect(counters.contains(counter('large').plus)).toBe(true);
    expect(counters.lastElementChild?.contains(counter('large').plus)).toBe(true);
    expect(n.parentElement?.textContent).toContain('Luggage (count by size)');
    // 메모 입력보다 앞.
    const notes = screen.getByPlaceholderText(/specific pickup time/i);
    expect(n.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(n.textContent).toBe('⚠ Bus: luggage count negotiable.');

    fireEvent.click(counter('large').plus);
    expect(note()).toBe(n);
    expect(note().textContent).toBe(MANY_BAGS);
    fireEvent.click(counter('large').minus);
    expect(note().textContent).toBe('⚠ Bus: luggage count negotiable.');
  });
});

describe('ICN arrival lookup → quote and confirmed pickup', () => {
  it.each([
    // Astra f30b57fe: 손님이 고른 터미널은 조회가 바꾸지 않는다. 다르면 알리기만 한다.
    { returned: 'T1', selected: 'T2', expected: 'T2' },
    { returned: 'T2', selected: 'T1', expected: 'T1' },
    { returned: 'T1', selected: '', expected: 'T1' },
    { returned: 'T2', selected: '', expected: 'T2' },
    { returned: '', selected: '', expected: '' },
    { returned: 'P99', selected: '', expected: '' },
    { returned: '', selected: 'T2', expected: 'T2' },
    { returned: 'P99', selected: 'T2', expected: 'T2' },
    { returned: null, selected: 'T2', expected: 'T2' },
    { returned: undefined, selected: 'T1', expected: 'T1' },
    { returned: 'T1-탑승동', selected: '', expected: '' },
    { returned: ' T2 ', selected: 'T1', expected: 'T1' },
    { returned: 't2', selected: '', expected: '' },
  ])('response "$returned", manual "$selected" keeps the terminal "$expected"', async ({ returned, selected, expected }) => {
    const start: WizardState = {
      ...initialState, vehicle: 'staria_9', pickupTime: '00:05',
      airport: { flightNumber: 'KE123', luggage: { large: 2 } },
    };
    const flight = { terminal: returned, scheduledTime: '13:20', origin: 'AAA' };
    vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true, found: true, flight }));
    render(<Harness start={start} />);
    if (selected) fireEvent.click(screen.getByRole('button', { name: selected }));
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await waitFor(() => expect(airportOf().arrival?.lookedUp).toBe(true));
    const airport = airportOf();
    expect(airport.luggage).toEqual({ large: 2 });
    expect(airport.arrival?.scheduledTime).toBe('13:20');
    expect(airport.terminal || '').toBe(expected);
    for (const name of ['T1', 'T2']) {
      expect(screen.getByRole('button', { name }).getAttribute('aria-pressed')).toBe(String(name === expected));
    }
    const differs = selected !== '' && (returned === 'T1' || returned === 'T2') && returned !== selected;
    expect(screen.queryByTestId('charter-terminal-check')?.textContent || '').toBe(differs ? `The flight lookup shows ${returned}. Please check that your terminal is right.` : '');
    const state = { ...start, airport };
    const quote = calculateQuote(state);
    expect(quote?.mode).toBe('airport_transfer');
    const display = render(<Step6Quote quote={quote} state={state} language="en" />);
    const snapshot = snapshotPickup('SYNTH', {
      productType: 'airport_pickup', itineraryData: { wizard: state }, lang: 'en',
    });
    const receipt = render(<ConfirmedPickupRows ride={pickupForOrder(snapshot, 'SYNTH')} lang="en" />);
    expect(receipt.container.textContent).toContain('00:05');
    const terminals = expected ? [expected] : [];
    const quoteLabels = within(display.container).queryAllByText(/^T[12]$/);
    expect(quoteLabels.map((el) => el.textContent)).toEqual(terminals);
    const place = within(receipt.container).getByText(/Incheon/);
    expect(place.textContent?.match(/\bT[12]\b/g) || []).toEqual(terminals);
  });

  it('retains a manual selection made while the lookup was in flight', async () => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    finish(Response.json({ ok: true, found: true, flight: { terminal: '', scheduledTime: '13:20' } }));
    await waitFor(() => expect(airportOf().arrival?.lookedUp).toBe(true));
    expect(airportOf().terminal).toBe('T2');
  });
  it.each([['T1', 'T2'], ['T2', 'T2'], ['T2', 'T1']])('a late lookup answer (%s) never replaces, marks or clears the terminal picked meanwhile (%s)', async (answer, picked) => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    fireEvent.click(screen.getByRole('button', { name: picked }));
    await act(async () => { finish(Response.json({ ok: true, found: true, flight: { terminal: answer, scheduledTime: '13:20' } })); await new Promise((r) => { setTimeout(r, 0); }); });
    expect(airportOf().arrival?.lookedUp).toBe(true);
    expect(airportOf().terminal).toBe(picked);
    // 결과를 옮겨 고르는 것도 손님의 단추로만
    if (answer !== picked) {
      fireEvent.click(screen.getByRole('button', { name: answer }));
      expect(airportOf().terminal).toBe(answer);
      expect(screen.queryByTestId('charter-terminal-check')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: picked }));
    }
    for (const typed of ['KE12', 'OZ521', 'KE123']) {
      fireEvent.change(flightBox(), { target: { value: typed } });
      expect(airportOf().terminal, typed).toBe(picked);
    }
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(airportOf().terminal).toBe(picked);
    expect(screen.queryByTestId('charter-terminal-check')).toBeNull();
  });

  it('a looked-up terminal goes and comes back with its lookup when the date changes', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '12:00' } }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await waitFor(() => expect(airportOf().terminal).toBe('T1'));
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(airportOf().terminal).toBeUndefined();
    fireEvent.change(dateBox(), { target: { value: '2099-06-15' } });
    expect(airportOf().terminal).toBe('T1');
  });

  it('keeps the looked-up arrival when the guest only respaces the same flight number', () => {
    render(<Harness start={{ ...initialState, airport: { ...initialState.airport, flightNumber: 'KE 123' } }} />);
    const typeFlight = (value: string) => fireEvent.change(screen.getByPlaceholderText(/KE5760|OZ521/i), { target: { value } });
    typeFlight('KE123');
    expect(airportOf()).toEqual({ ...initialState.airport, flightNumber: 'KE123' });
    typeFlight('KE124');
    expect(airportOf()).toEqual(expect.objectContaining({ flightNumber: 'KE124' }));
    expect(airportOf()?.arrival).toBeUndefined();
  });

  it('brings the looked-up arrival back when the guest retypes the same flight one key at a time', () => {
    render(<Harness start={{ ...initialState, airport: { ...initialState.airport, flightNumber: 'KE085' } }} />);
    const typeFlight = (value: string) => fireEvent.change(screen.getByPlaceholderText(/KE5760|OZ521/i), { target: { value } });
    ['KE08', 'KE0', 'KE', 'KE8'].forEach((value) => {
      typeFlight(value);
      expect(airportOf().arrival, value).toBeUndefined(); // never shown for a half-typed or different flight
    });
    typeFlight('KE85');
    expect(airportOf()).toEqual({ ...initialState.airport, flightNumber: 'KE85' });
  });

  const flightBox = () => screen.getByPlaceholderText(/KE5760|OZ521/i);
  const timeBox = () => document.querySelectorAll('input[type="time"]')[1] as HTMLInputElement;
  const dateBox = () => document.querySelector('input[type="date"]') as HTMLInputElement;
  const sample = { flightId: '7C1202', date: '2026-12-31', scheduled: '14:15', changed: '13:57',
    arrived: true, suggestion: 'T1' };
  const detailResponse = (extra = {}) => Response.json({ ok: true, found: false, flight: null, reason: 'detail_advice',
    advice: { ...sample, expiresAt: Date.now() + 60000, ...extra } });
  const lookup = () => screen.getByRole('button', { name: /look up arrival/i });
  const empty = { ...initialState, startDate: sample.date, airport: { flightNumber: sample.flightId } };
  it.each(['flight', 'date'])('fills only fresh detail and clears automatic fields on %s', async (field) => {
    vi.mocked(fetch).mockImplementation(async () => detailResponse());
    render(<Harness start={empty} />);
    fireEvent.click(lookup());
    await screen.findByText(/Updated estimate/);
    expect(timeBox().value).toBe('13:57');
    expect(airportOf().terminal).toBe('T1');
    expect(airportOf().arrival).toBeUndefined();
    fireEvent.change(field === 'date' ? dateBox() : flightBox(), { target: { value: field === 'date' ? '2027-01-02' : 'CX410' } });
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBeUndefined();
  });
  it.each(['time', 'terminal'])('preserves manual %s and fills just the other field', async (field) => {
    vi.mocked(fetch).mockImplementation(async () => detailResponse());
    render(<Harness start={empty} />);
    if (field === 'time') fireEvent.change(timeBox(), { target: { value: '12:34' } });
    else fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    fireEvent.click(lookup());
    await screen.findByText(/Updated estimate/);
    expect(timeBox().value).toBe(field === 'time' ? '12:34' : '13:57');
    expect(airportOf().terminal).toBe(field === 'time' ? 'T1' : 'T2');
    fireEvent.change(timeBox(), { target: { value: '' } });
    fireEvent.change(dateBox(), { target: { value: '2027-01-02' } });
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBe(field === 'time' ? undefined : 'T2');
  });
  it.each(['flight', 'date'])('rejects stale detail after changing %s away and back', async (field) => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
    render(<Harness start={empty} />);
    const button = lookup();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const value of field === 'date' ? ['2027-01-02', sample.date] : ['CX410', sample.flightId])
      fireEvent.change(field === 'date' ? dateBox() : flightBox(), { target: { value } });
    await act(async () => finish(detailResponse()));
    expect(screen.queryByText(/Updated estimate/)).toBeNull();
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBeUndefined();
  });
  it.each([{ suggestion: null }, { changed: '25:00' }, { expiresAt: 0 }, { flightId: 'ZZ082' }])('rejects uncertain detail %o', async extra => {
    vi.mocked(fetch).mockImplementation(async () => detailResponse(extra));
    render(<Harness start={empty} />);
    await act(async () => { fireEvent.click(lookup()); });
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBeUndefined();
  });
  it('protects edits and intentional clearing while detail is pending', async () => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockImplementation(() => new Promise<Response>(resolve => { finish = resolve; }));
    render(<Harness start={empty} />);
    fireEvent.click(lookup());
    fireEvent.change(timeBox(), { target: { value: '12:34' } });
    fireEvent.change(timeBox(), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    await act(async () => finish(detailResponse()));
    await screen.findByText(/Updated estimate/);
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBe('T2');
  });
  it('keeps both fields empty after an offline error', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    render(<Harness start={empty} />);
    await act(async () => { fireEvent.click(lookup()); });
    expect(timeBox().value).toBe('');
    expect(airportOf().terminal).toBeUndefined();
    expect(lookup()).toBeEnabled();
  });
  const refresh = async () => { await act(async () => { fireEvent.click(lookup()); }); };
  it.each(['changed', 'same', 'missing', 'error', 'expired', 'uncertain', 'time', 'cleared', 'same terminal', 'manual error'])(
    'refreshes automatic fields independently: %s', async mode => {
      const first = { flightId: 'CX410', scheduled: '13:50', changed: '13:50' };
      vi.mocked(fetch).mockResolvedValueOnce(detailResponse(first));
      render(<Harness start={{ ...empty, airport: { flightNumber: first.flightId } }} />);
      await refresh();
      expect(timeBox().value).toBe('13:50');
      expect(airportOf().terminal).toBe('T1');
      if (mode === 'time' || mode === 'manual error')
        fireEvent.change(timeBox(), { target: { value: '12:34' } });
      if (mode === 'cleared') fireEvent.change(timeBox(), { target: { value: '' } });
      if (mode === 'same terminal' || mode === 'manual error')
        fireEvent.click(screen.getByRole('button', { name: 'T1' }));
      const failed = ['missing', 'error', 'expired', 'uncertain', 'manual error'].includes(mode);
      if (mode.includes('error')) vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
      else if (mode === 'missing') vi.mocked(fetch).mockResolvedValueOnce(Response.json({ ok: true, found: false, flight: null, reason: 'ambiguous_arrival' }));
      else vi.mocked(fetch).mockResolvedValueOnce(detailResponse(mode === 'same' ? first : {
        ...first, changed: '14:07', suggestion: mode === 'uncertain' ? null : 'T2',
        expiresAt: Date.now() + (mode === 'expired' ? -1 : 60000),
      }));
      await refresh();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(timeBox().value).toBe(mode === 'time' || mode === 'manual error' ? '12:34'
        : failed || mode === 'cleared' ? '' : mode === 'same' ? '13:50' : '14:07');
      expect(airportOf().terminal).toBe(['same terminal', 'manual error', 'same'].includes(mode) ? 'T1' : failed ? undefined : 'T2');
      expect(dateBox().value).toBe(sample.date);
      expect(airportOf().arrival).toBeUndefined();
    });
  it('expires automatic detail without erasing a confirmed terminal', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(fetch).mockResolvedValueOnce(detailResponse());
      render(<Harness start={empty} />);
      await refresh();
      expect(timeBox().value).toBe('13:57');
      fireEvent.click(screen.getByRole('button', { name: 'T1' }));
      act(() => { vi.advanceTimersByTime(61000); });
      expect(timeBox().value).toBe('');
      expect(airportOf().terminal).toBe('T1');
      expect(screen.getByText(/We couldn’t verify/)).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
  it('shows a concourse hall suggestion only and does not replace a chosen terminal', async () => {
    const advice = { flightId: '7C1202', date: '2026-12-31', scheduled: '14:15', changed: '13:57',
      arrived: true, suggestion: 'T1', expiresAt: Date.now() + 60000 };
    vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true, found: false, flight: null, reason: 'detail_advice', advice }));
    render(<Harness start={{ ...initialState, startDate: advice.date, airport: { flightNumber: '7C1202', terminal: 'T2' },
      flightArrivalTyped: true, flightArrivalTime: '12:34', flightArrivalFor: '7C1202' }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await screen.findByText(/Reported arrived.*14:15.*Updated estimate 13:57.*T1.*verify/);
    expect(airportOf().arrival).toBeUndefined();
    expect(airportOf().terminal).toBe('T2');
    expect(timeBox().value).toBe('12:34');
    expect(dateBox().value).toBe(advice.date);
    fireEvent.change(flightBox(), { target: { value: 'CX410' } });
    expect(screen.queryByText(/Updated estimate/)).toBeNull();
  });

  it('keeps seasonal advice out of the booking and hides it on edits', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true, found: false, flight: null, reason: 'seasonal_schedule',
      advice: { date: '2027-01-08', season: 'W26', flightId: 'KE2198', time: '14:05' } }));
    render(<Harness start={{ ...initialState, startDate: '2027-01-08', airport: { flightNumber: 'KE2198', terminal: 'T2' },
      flightArrivalTyped: true, flightArrivalTime: '12:34', flightArrivalFor: 'KE2198' }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await screen.findByText(/Seasonal schedule.*14:05/);
    expect(airportOf().arrival).toBeUndefined();
    expect(airportOf().terminal).toBe('T2');
    expect(timeBox().value).toBe('12:34');
    expect(dateBox().value).toBe('2027-01-08');
    fireEvent.change(flightBox(), { target: { value: 'CX410' } });
    expect(screen.queryByText(/Seasonal schedule/)).toBeNull();
  });

  const arrivalState = () => screen.getByTestId('arrival-state').textContent;

  // 편명을 고쳐도 손님이 적은 도착 시각은 위저드 상태까지 그대로 간다 (Astra 가 세 번 지적한 자리)
  it.each([
    ['KE085、OZ521', ['KE85、OZ521']],
    ['7C0101', ['7C', '7C101']],
    ['KE 085', ['KE', '', 'ＫＥ８５']],
    ['KE085', ['OZ521']],
  ])('keeps a typed arrival time: %s → %j', (first, edits) => {
    render(<Harness start={{ ...initialState, airport: { terminal: 'T1' } }} />);
    fireEvent.change(flightBox(), { target: { value: first } });
    fireEvent.blur(flightBox());
    fireEvent.change(timeBox(), { target: { value: '09:15' } });
    for (const value of edits) {
      fireEvent.change(flightBox(), { target: { value } });
      fireEvent.blur(flightBox());
      expect(timeBox().value, value).toBe('09:15');
      expect(arrivalState(), value).toBe(`09:15 / ${first}`);
    }
    expect(!!screen.queryByTestId('booking-arrival-check')).toBe(edits[0] === 'OZ521');
    remount();
    expect(timeBox().value).toBe('09:15');
    expect(!!screen.queryByTestId('booking-arrival-check')).toBe(edits[0] === 'OZ521');
  });

  // 조회 → 편명 더하기 → 시각 적기 → 한 글자씩 되돌리기: 조회했던 편명을 지나가도 적은 시각은 그대로 (클라우드 검사 지적)
  it.each([
    ['KE085', 'KE085, OZ521', ['KE085, OZ52', 'KE085, OZ', 'KE085, ', 'KE085, O', 'KE085, OZ522'], true],
    ['KE12', 'KE123', ['KE12', 'KE124'], true],
    ['KE085', 'KE085, OZ521', ['KE085, OZ', 'KE085'], true],
    ['KE085', 'KE085, OZ521', ['KE085', 'KE085、OZ0521'], false],
  ] as Array<[string, string, string[], boolean]>)('looked up %s, typed a time for %s: %j keeps the typed time', async (first, second, edits, asks) => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '12:00' } }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: first } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await waitFor(() => expect(timeBox().value).toBe('12:00'));
    fireEvent.change(flightBox(), { target: { value: second } });
    expect(timeBox().value).toBe('');
    fireEvent.change(timeBox(), { target: { value: '15:30' } });
    for (const value of edits) {
      fireEvent.change(flightBox(), { target: { value } });
      expect(timeBox().value, value).toBe('15:30');
    }
    fireEvent.blur(flightBox());
    expect(arrivalState()).toBe(`15:30 / ${second}`);
    expect(!!screen.queryByTestId('booking-arrival-check')).toBe(asks);
  });

  it('a typed time equal to the lookup stays typed after a remount', () => {
    render(<Harness />);
    fireEvent.change(timeBox(), { target: { value: '09:15' } });
    fireEvent.change(timeBox(), { target: { value: '12:00' } });
    remount();
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(timeBox().value).toBe('12:00');
  });

  // Astra 603043a0: 조회를 기다리는 동안 적은 시각은 답이 언제 와도 그대로다 — 답이 온 순간의 편명이 무엇이든.
  it.each([
    ['KE012', ['KE012, OZ201', '18:30', 'KE012, ', 'KE012', 'ANSWER', 'KE012 / OZ201']],
    ['KE012', ['18:30', 'ANSWER', 'KE012, OZ201']],
    ['KE012', ['18:30', 'KE01', 'KE012', 'ANSWER', 'KE01', 'KE013']],
    ['KE012', ['KE012, OZ201', '18:30', 'ANSWER', 'KE012', 'KE012 / OZ201']],
    ['7C101', ['7C101、KE085', '18:30', '7C', 'ANSWER', '7C101', '7C101、KE085']],
  ])('a late lookup answer never replaces a time typed meanwhile: %s, %j', async (first, steps) => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: first, terminal: 'T1' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    let typed = '';
    for (const step of steps) {
      if (step === 'ANSWER') {
        await act(async () => { finish(Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '17:10' } })); await new Promise((r) => { setTimeout(r, 0); }); });
      } else if (/^\d\d:\d\d$/.test(step)) {
        fireEvent.change(timeBox(), { target: { value: step } });
        typed = step;
      } else {
        fireEvent.change(flightBox(), { target: { value: step } });
      }
      expect(timeBox().value, step).toBe(typed);
    }
    expect(arrivalState()).toMatch(/^18:30 /);
  });

  it('shows a different looked-up time next to the typed one, also when the same time is looked up again', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '12:00' } }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' } }} />);
    const lookUp = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /look up arrival/i })); await new Promise((r) => { setTimeout(r, 0); }); });
    await lookUp();
    expect(timeBox().value).toBe('12:00');
    fireEvent.change(flightBox(), { target: { value: 'KE456' } });
    fireEvent.change(timeBox(), { target: { value: '15:30' } });
    fireEvent.change(flightBox(), { target: { value: 'KE123' } });
    fireEvent.blur(flightBox());
    await lookUp();
    expect(timeBox().value).toBe('15:30');
    fireEvent.click(screen.getByRole('button', { name: 'Use 12:00' }));
    expect(timeBox().value).toBe('12:00');
    expect(arrivalState()).toBe('12:00 / KE123');
  });

  it('asks for the terminal again when a looked-up terminal belongs to another flight, and keeps a terminal the guest picked', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '12:00' } }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    await waitFor(() => expect(airportOf().terminal).toBe('T1'));
    fireEvent.change(flightBox(), { target: { value: 'KE 0123' } });
    expect(airportOf().terminal).toBe('T1');
    fireEvent.change(flightBox(), { target: { value: 'OZ521' } });
    expect(airportOf().terminal).toBeUndefined();
    expect(screen.getByTestId('charter-step5-missing').textContent).toContain('Terminal');
    fireEvent.change(flightBox(), { target: { value: 'KE123' } });
    expect(airportOf().terminal).toBe('T1');
    fireEvent.click(screen.getByRole('button', { name: 'T2' }));
    fireEvent.change(flightBox(), { target: { value: 'OZ521' } });
    expect(airportOf().terminal).toBe('T2');
  });

  it('drops the previous day\'s lookup when the date changes and brings it back with the date', () => {
    render(<Harness />);
    expect(timeBox().value).toBe('12:00');
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(airportOf().arrival).toBeUndefined();
    expect(airportOf()).toEqual(expect.objectContaining({ flightNumber: 'KE123', terminal: 'T1' }));
    expect(timeBox().value).toBe('');
    expect(arrivalState()).toBe('- / -');
    fireEvent.change(dateBox(), { target: { value: '2099-06-15' } });
    expect(airportOf().arrival).toEqual(initialState.airport?.arrival);
    expect(timeBox().value).toBe('12:00');
  });

  it('keeps an arrival time the guest typed when the date changes', () => {
    render(<Harness />);
    fireEvent.change(timeBox(), { target: { value: '09:15' } });
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(timeBox().value).toBe('09:15');
  });

  it.each([
    ['flight', () => fireEvent.change(flightBox(), { target: { value: 'KE456' } }), { flightNumber: 'KE456' }],
    ['date', () => fireEvent.change(dateBox(), { target: { value: '2099-06-16' } }), { flightNumber: 'KE123' }],
  ] as Array<[string, () => void, object]>)('ignores a late response after leaving and reopening the step and changing the %s', async (_what, change, expected) => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123' }, flightArrivalTime: '09:15' }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    remount();
    fireEvent.click(counter('large').plus);
    change();
    await act(async () => { finish(Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '13:20' } })); await new Promise((r) => { setTimeout(r, 0); }); });
    expect(airportOf()).toEqual({ ...expected, luggage: { small: 0, medium: 0, large: 1 } });
    expect(timeBox().value).toBe('09:15');
  });

  it('a date change made under another service also clears the looked-up time', () => {
    const start: WizardState = { ...initialState, service: 'day_tour', flightArrivalTime: '12:00', flightArrivalFor: 'KE123', flightArrivalTyped: false };
    render(<Harness start={start} />);
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(arrivalState()).toBe('- / -');
    cleanup();
    render(<Harness start={{ ...start, flightArrivalTyped: true }} />);
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    expect(arrivalState()).toBe('12:00 / KE123');
  });

  it('ignores a late response for the previous date', async () => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123', terminal: 'T2' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    fireEvent.change(dateBox(), { target: { value: '2099-06-16' } });
    finish(Response.json({ ok: true, found: true, flight: { terminal: 'T1', scheduledTime: '13:20' } }));
    await waitFor(() => expect(screen.getByRole('button', { name: /look up arrival/i }).hasAttribute('disabled')).toBe(false));
    expect(airportOf()).toEqual({ flightNumber: 'KE123', terminal: 'T2' });
  });

  it('ignores a late response to an edited flight number', async () => {
    let finish!: (r: Response) => void;
    vi.mocked(fetch).mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    render(<Harness start={{ ...initialState, airport: { flightNumber: 'KE123', terminal: 'T2' } }} />);
    fireEvent.click(screen.getByRole('button', { name: /look up arrival/i }));
    fireEvent.change(screen.getByPlaceholderText(/KE5760|OZ521/i), { target: { value: 'KE456' } });
    finish(Response.json({ ok: true, found: true, flight: { terminal: 'T1' } }));
    await waitFor(() => expect(screen.getByRole('button', { name: /look up arrival/i }).hasAttribute('disabled')).toBe(false));
    expect(airportOf()).toEqual({ flightNumber: 'KE456', terminal: 'T2' });
  });
});
