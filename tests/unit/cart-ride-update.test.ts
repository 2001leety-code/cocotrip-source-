// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createElement } from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { CartItem } from '@/lib/cart-types';
import { addToLocalCart, getLocalCart, CART_LS_KEY, charterRideDetailsChanged } from '@/lib/cart-storage';

const cartMock = vi.hoisted(() => ({
  add: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  isInCart: vi.fn(() => true),
  items: [] as CartItem[] | undefined,
}));
vi.mock('@/hooks/useCart', () => ({ useCart: () => cartMock }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: {}, language: 'en' }) }));
vi.mock('@/lib/cart-types', async (orig) => ({
  ...(await orig<typeof import('@/lib/cart-types')>()),
  isCartEnabled: () => true,
}));

import { CartAddButton } from '@/components/CartButton';

const ID = 'charter-airport_pickup-icn-gangnam-0900';

function ride(over: Partial<CartItem['booking']> = {}, id = ID): CartItem {
  return {
    id,
    booking: {
      productType: 'airport_pickup',
      pickupLocation: 'Synthetic Hotel A',
      airport: { terminal: 'T1', luggage: { small: 1, medium: 0, large: 2 } },
      ...over,
    },
    displayName: 'Synthetic ride',
    priceKRW: 100000,
    addedAt: 1,
  };
}

beforeEach(() => {
  localStorage.removeItem(CART_LS_KEY);
  cleanup();
  vi.clearAllMocks();
});

describe('guest addToLocalCart — charter ride details', () => {
  it('replaces the same-id line in place when bags/terminal/pickup change', () => {
    addToLocalCart(ride({}, 'tour-x'));
    addToLocalCart(ride());
    const next = ride({ pickupLocation: 'Synthetic Hotel B', airport: { terminal: 'T2', luggage: { small: 0, medium: 3, large: 2 } } });
    const list = addToLocalCart(next);
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual(next);
    expect(list[0].priceKRW).toBe(100000);
    expect(list[1].id).toBe('tour-x');
  });

  it('treats cleared details as a change', () => {
    addToLocalCart(ride());
    const cleared = ride({ pickupLocation: undefined, airport: undefined });
    const list = addToLocalCart(cleared);
    expect(list).toHaveLength(1);
    expect(list[0].booking.pickupLocation).toBeUndefined();
    expect(list[0].booking.airport).toBeUndefined();
  });

  it('exact repeat is a no-op (no duplicate, no write)', () => {
    addToLocalCart(ride());
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    const list = addToLocalCart(ride());
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual(ride());
  });

  it('leaves non-charter duplicates ignored and different productType ignored', () => {
    addToLocalCart(ride({}, 'tour-x'));
    addToLocalCart(ride({ pickupLocation: 'Changed' }, 'tour-x'));
    expect(getLocalCart()).toEqual([ride({}, 'tour-x')]);
    expect(charterRideDetailsChanged(ride(), ride({ productType: 'airport_sending', pickupLocation: 'Changed' }))).toBe(false);
  });
});

describe('CartAddButton — changed charter line', () => {
  it('shows add (not remove) when the matching line has changed details', async () => {
    cartMock.items = [ride()];
    const next = ride({ airport: { terminal: 'T2', luggage: { small: 1, medium: 0, large: 2 } } });
    render(createElement(CartAddButton, { id: ID, booking: next.booking, displayName: 'Synthetic ride' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    await Promise.resolve();
    expect(cartMock.remove).not.toHaveBeenCalled();
    expect(cartMock.add).toHaveBeenCalledWith(expect.objectContaining({ id: ID, booking: next.booking }));
  });

  it('keeps remove for an unchanged line and tolerates doubles without items', async () => {
    cartMock.items = undefined;
    render(createElement(CartAddButton, { id: ID, booking: ride().booking, displayName: 'Synthetic ride' }));
    fireEvent.click(screen.getByRole('button', { name: 'In cart' }));
    await Promise.resolve();
    expect(cartMock.remove).toHaveBeenCalledWith(ID);
    expect(cartMock.add).not.toHaveBeenCalled();
  });
});
