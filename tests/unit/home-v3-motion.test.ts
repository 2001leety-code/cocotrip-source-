import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Home V3, package 3: scroll motion may move things, never hide them for good. */
const css = (name: string) =>
  readFileSync(resolve(__dirname, `../../src/styles/${name}.css`), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const motion = css('home-v3-motion');
const sections = css('home-v3-sections');

describe('home-v3-motion.css', () => {
  it('runs only where motion is wanted and scroll timelines exist', () => {
    const outside = motion.slice(motion.indexOf('@keyframes'));
    expect(motion.trim()).toMatch(/^@media \(prefers-reduced-motion: no-preference\) \{\s*@supports \(animation-timeline: view\(\)\)/);
    expect(outside).not.toMatch(/animation\s*:|animation-timeline/);
  });

  it('animates transform and opacity alone, and only away from the finished page', () => {
    const frames = motion.slice(motion.indexOf('@keyframes'));
    const props = [...frames.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    expect(new Set(props)).toEqual(new Set(['opacity', 'transform']));
    expect(frames).not.toMatch(/to \{[^}]*opacity/);
    for (const line of motion.match(/animation: [^;]+;/g) as string[]) expect(line).toMatch(/^animation: v3-[a-z-]+ linear both;$/);
  });
});

describe('home-v3-sections.css', () => {
  it('never turns an ancestor of a moving part into a scroller, which would freeze it unseen', () => {
    expect(sections).not.toMatch(/overflow: hidden/);
    for (const block of ['.v3-idea ', '.v3-dark ', '.v3-onroad ']) {
      expect(sections).toMatch(new RegExp(`\\${block}\\{[^}]*overflow: clip`));
    }
  });

  it('names what it transitions, with nothing longer than a second', () => {
    for (const rule of sections.match(/transition: [^;]+;/g) as string[]) {
      expect(rule).toMatch(/^transition: (transform|border-color) /);
      for (const [, seconds] of rule.matchAll(/([\d.]+)s/g)) expect(Number(seconds)).toBeLessThanOrEqual(1);
    }
  });

  it('every rule belongs to V3', () => {
    const selectors = sections.replace(/@media[^{]*\{/g, '').match(/[^{}]+(?=\{)/g) as string[];
    for (const list of selectors) {
      for (const selector of list.replace(/\([^)]*\)/g, '()').split(',')) {
        if (selector.trim()) expect(selector).toMatch(/\.v3-|\.home-v3/);
      }
    }
  });
});
