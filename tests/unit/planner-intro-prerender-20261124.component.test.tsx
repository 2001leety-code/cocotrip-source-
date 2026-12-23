// @vitest-environment jsdom
//
// 2026-11-24: the planner "How the planner works" dialog was baked into the production
// /planner HTML, because it opened by itself 350 ms after mount on wide screens.
// 2026-12-23: the dialog no longer opens by itself at all. A guest who came to fill in the
// form had the first click taken by a window nobody asked for (same fix as the charter
// intro, 2026-08-01). It opens from a button.
//
// Locked here:
//   1) nothing opens on its own — first visit, wide screen, or prerender capture
//   2) the button opens it, Esc closes it, and focus goes back to the button
//   3) vite.config still gives the prerenderer its flag (other widgets read it)
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';

const dict = new Proxy({}, { get: (_t, k) => (typeof k === 'string' ? k : '') });
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ t: { planner: dict }, language: 'en' }),
}));

import { AIIntroModal } from '@/components/AIIntroModal';

describe('AIIntroModal opens only when asked', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('stays closed for a first-time desktop visitor', () => {
    render(<AIIntroModal />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens from its button, closes on Esc and returns focus to the button', () => {
    render(<AIIntroModal />);
    const trigger = screen.getByTestId('planner-how-it-works');
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('planner-how-it-works'));
  });

  it('keeps Tab and Shift+Tab inside the dialog', () => {
    render(<AIIntroModal />);
    fireEvent.click(screen.getByTestId('planner-how-it-works'));
    const [close, start] = Array.from(screen.getByRole('dialog').querySelectorAll('button'));
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(start);
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    screen.getByTestId('planner-how-it-works').focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
  });

  it('vite.config passes the capture flag to the prerenderer', () => {
    const config = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf8');
    const renderer = config.slice(config.indexOf('rendererOptions'), config.indexOf('postProcess'));
    // Line must start with `inject:` so a commented-out `// inject: true` does not pass.
    expect(renderer).toMatch(/^\s*inject:\s*true\b/m);
  });
});
