// @vitest-environment jsdom
/** 아래 메뉴가 없는 화면에는 메뉴 자리(72px)도 없다. 기사님 화면은 짧은데도 아래로 내려갔다 (2026-12-26, 가상 폰에서 봄). */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ t: { nav: {} } }) }));
import { MobileBottomSpacer } from '../../src/components/MobileBottomNav';

afterEach(cleanup);
it.each([['/driver', 0], ['/admin', 0], ['/tours', 1]])('%s: 메뉴 자리 %i개', (path, count) => {
  const { container } = render(<MemoryRouter initialEntries={[path]}><MobileBottomSpacer /></MemoryRouter>);
  expect(container.childElementCount).toBe(count);
});
