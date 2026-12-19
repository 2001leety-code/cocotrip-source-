// @vitest-environment jsdom
/** Plan result in cream: where the page stands after a day change and after the wait for a plan ran out. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { SectionTabs } from '../../src/pages/PlanDetailPage/components/SectionTabs';
import { PlanDocumentState } from '../../src/pages/PlanDetailPage/components/PlanDocumentState';
import type { Slide } from '../../src/pages/PlanDetailPage/lib/buildSlides';

void React;
vi.mock('@/lib/homeV3Flag', () => ({ HOME_V3: true }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', t: {}, changeLanguage: () => {} }) }));

const SLIDES: Slide[] = [{ type: 'intro' }, { type: 'day', dayIndex: 0 }, { type: 'day', dayIndex: 1 }];
const scrollTo = vi.fn();
const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.stubGlobal('scrollTo', scrollTo);
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); scrollTo.mockClear(); scrollIntoView.mockClear(); });

/** The section starts 600px down the page; the strip is 46px high and rests 56px from the top. */
function page(scrollY: number, current: number) {
  vi.stubGlobal('scrollY', scrollY);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(46);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top: 600 - scrollY }) as DOMRect);
  return <><style>{'nav { top: 56px; }'}</style><SectionTabs slides={SLIDES} current={current} onJump={() => {}} /><div>section</div></>;
}

describe('cream plan result', () => {
  it('a new day starts at its top, right under the tab strip', () => {
    const { rerender } = render(page(3000, 1));
    expect(scrollTo).not.toHaveBeenCalled();
    rerender(page(3000, 2));
    expect(scrollTo).toHaveBeenCalledWith({ top: 600 - 46 - 56, behavior: 'instant' });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('a reader who still sees the tab strip in its place is not moved', () => {
    const { rerender } = render(page(120, 1));
    rerender(page(120, 2));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('"taking longer than expected" comes into view with its button focused', () => {
    const action = <button type="button">Refresh page</button>;
    const { rerender } = render(<PlanDocumentState kind="partial" ui={{}} busy />);
    expect(scrollIntoView).not.toHaveBeenCalled();
    rerender(<PlanDocumentState kind="partial" ui={{}} title="Late" body="Refresh" action={action} />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Refresh page' }));
  });

  it('a plan that opens as partial does not move the page', () => {
    render(<PlanDocumentState kind="partial" ui={{}} action={<button type="button">Refresh page</button>} />);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });
});
