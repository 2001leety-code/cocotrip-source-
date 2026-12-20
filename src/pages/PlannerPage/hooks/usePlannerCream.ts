import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { customerThemeClass } from '@/lib/customerNight';
import { focusAndReveal } from '@/lib/motion';

/**
 * Whether this visit is cream. While it is, the result takes the form's place, so the page moves
 * to its top and focus lands on its title. A revision submit swaps the content without any scroll
 * of its own (handleRevisionSubmit).
 */
export function usePlannerCream(status: string): boolean {
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  useEffect(() => {
    if (!cream || status !== 'quickSuccess') return;
    const result = document.getElementById('planner-quick-result');
    const title = result?.querySelector<HTMLElement>('h2, h3');
    if (!result || !title) return;
    title.tabIndex = -1;
    focusAndReveal(title);
    result.scrollIntoView({ behavior: 'auto', block: 'start' });
  }, [cream, status]);
  return cream;
}
