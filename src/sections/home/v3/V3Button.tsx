import { useEffect, useRef, type AnchorHTMLAttributes, type MouseEvent, type PointerEvent } from 'react';
import { Link } from 'react-router-dom';
import { OPENED_HERE } from './details';

/**
 * The approved V3 button: one link with five motions, all drawn in CSS
 * (`.v3-btn` in src/styles/home-v3-base.css).
 *
 *   1. a pale wash grows from where the mouse came in and drains to where it leaves
 *   2. the label rolls up, 3. the arrow is swapped for a second one
 *   4. a press shrinks label and arrow a little, 5. a tap or key press sends one ring
 *
 * Script only writes the entry point (`--ex`, `--ey`, `--rd`) and the short `data-tap`
 * mark. With reduced motion the wash fades in place and nothing moves.
 */
const TAP_MS = 520;

function setOrigin(el: HTMLElement, clientX: number, clientY: number) {
  const r = el.getBoundingClientRect();
  const x = Math.max(0, Math.min(r.width, clientX - r.left));
  const y = Math.max(0, Math.min(r.height, clientY - r.top));
  const far = Math.max(
    Math.hypot(x, y),
    Math.hypot(r.width - x, y),
    Math.hypot(x, r.height - y),
    Math.hypot(r.width - x, r.height - y),
  );
  el.style.setProperty('--ex', `${x}px`);
  el.style.setProperty('--ey', `${y}px`);
  el.style.setProperty('--rd', `${far * 2 + 4}px`);
}

function Arrow({ path }: { path: string }) {
  return (
    <svg
      width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

const ARROW_PATH = { out: 'M7 17L17 7M9 7h8v8', in: 'M5 12h14M13 6l6 6-6 6' };

interface Props {
  /** A route (`/tours`), a place on this page (`#groups`), a detail panel (`?detail=…`) or an outside address (new tab). */
  to: string;
  label: string;
  /** `hero` sits on the film (phone: on the sand panel), `dark` and `light` on the page. */
  tone: 'hero' | 'dark' | 'light';
  /** The hero's first choice: a slightly clearer outline. */
  primary?: boolean;
  arrow?: keyof typeof ARROW_PATH;
}

export function V3Button({ to, label, tone, primary, arrow = 'out' }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const tap = (el: HTMLElement) => {
    el.removeAttribute('data-tap');
    void el.offsetWidth; // restart the ring when tapped twice
    el.setAttribute('data-tap', '');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => el.removeAttribute('data-tap'), TAP_MS);
  };

  const onMouseEdge = (e: PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType === 'mouse') setOrigin(e.currentTarget, e.clientX, e.clientY);
  };

  const props: AnchorHTMLAttributes<HTMLAnchorElement> = {
    'aria-label': label,
    className: `v3-btn v3-btn--${tone}${primary ? ' v3-btn--primary' : ''}`,
    onPointerEnter: onMouseEdge,
    onPointerLeave: onMouseEdge,
    onPointerDown: (e) => {
      if (!e.isPrimary || e.button !== 0 || e.pointerType === 'mouse') return;
      setOrigin(e.currentTarget, e.clientX, e.clientY);
      tap(e.currentTarget);
    },
    onPointerCancel: (e) => e.currentTarget.removeAttribute('data-tap'), // a swipe only scrolls
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (e.detail !== 0) return; // 0 = keyboard: the ring starts in the middle
      e.currentTarget.style.removeProperty('--ex');
      e.currentTarget.style.removeProperty('--ey');
      tap(e.currentTarget);
    },
  };

  const inside = (
    <>
      <span className="v3-btn__label"><span data-t={label}>{label}</span></span>
      <span className="v3-btn__arrow" data-arrow={arrow} aria-hidden="true">
        <Arrow path={ARROW_PATH[arrow]} />
        <Arrow path={ARROW_PATH[arrow]} />
      </span>
    </>
  );

  if (to.startsWith('/')) return <Link to={to} {...props}>{inside}</Link>;
  if (to.startsWith('?')) return <Link to={to} state={OPENED_HERE} aria-haspopup="dialog" {...props}>{inside}</Link>;
  if (to.startsWith('#')) return <a href={to} {...props}>{inside}</a>;
  return <a href={to} target="_blank" rel="noopener noreferrer" {...props}>{inside}</a>;
}
