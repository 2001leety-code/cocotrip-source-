// @vitest-environment jsdom
// 컨트롤 화면에는 보라가 없다(2026-12-29 태윤 님 "바꿔, 바꿔."). 무드의 색은 그대로 둔다.
import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { AdminBottomNav } from '@/components/admin/AdminBottomNav';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
  .flatMap((item) => (item.isDirectory() ? files(join(dir, item.name)) : [join(dir, item.name)]));
const control = [...files('src/components/admin'), ...files('src/components/short'), ...files('src/components').filter((path) => /components[\\/](Admin|Owner)[^\\/]*\.tsx$/.test(path)), ...files('src/pages').filter((path) => /pages[\\/]Admin[^\\/]*\.tsx$/.test(path))];
const skin = readFileSync('src/styles/control-skin.css', 'utf8');

const PURPLE = /[^\s'"`{}]*(?:(?:violet|purple|fuchsia|indigo)-\d|#(?:[789a-f][0-9a-f][3-9a-d][0-9a-f][ef][4-9a-f]\b))[^\s'"`{}]*/gi;
/** control-skin.css 가 바꾸는 이름들. 여기 없는 보라를 새로 쓰면 그대로 보라로 보인다. */
const COVERED = [
  /^text-(?:violet|purple|indigo)-\d+$/, /^text-\[#(?:7C5CFC|B9A4FF|B668FC|D9CCFF|D9A8FF|E4CCFF)\]$/,
  /^bg-(?:violet-(?:300|500|600|700)|purple-600|\[#(?:7C5CFC|B668FC|6d28d9)\])$/,
  /^bg-(?:violet-4\d\d(?:\/.+)?|violet-(?:300|500)\/.+|purple-4\d\d(?:\/.+)?|purple-500\/.+|\[#(?:7C5CFC|B668FC)\]\/.+)$/,
  /^border(?:-[lrtb]|-l-2)?-(?:violet|purple)-/, /^border-\[#(?:7C5CFC|B668FC)\]/, /^accent-violet-/, /^max-md:border-violet-/,
  /^hover:bg-(?:violet-(?:[34]\d\d|500)|\[#7C5CFC\]\/)/, /^hover:bg-violet-200$/, /^hover:text-(?:violet-|\[#(?:7C5CFC|B9A4FF)\])/, /^hover:border-\[#7C5CFC\]/,
  /^#7C5CFC\)$/, // 무드 관리 창의 단추: 분홍에서 보라로 가는 바탕을 skin 이 통째로 노랑으로 바꾼다
  /^focus(?:-visible)?:(?:ring|border)-(?:violet-|purple-|\[#(?:7C5CFC|B668FC)\])/,
];

afterEach(cleanup);

describe('컨트롤의 색', () => {
  it('예전 화면(자세히 보기)도 새 색을 입고, 컨트롤을 나가면 벗는다', () => {
    const view = render(<MemoryRouter initialEntries={['/admin/payments?view=long']}><AdminBottomNav /></MemoryRouter>);
    expect(document.documentElement.hasAttribute('data-warm')).toBe(true);
    expect(view.container.innerHTML).not.toMatch(/violet|purple/);
    view.unmount();
    expect(document.documentElement.hasAttribute('data-warm')).toBe(false);
  });

  it('새 색이 바꾸지 못하는 보라는 컨트롤 코드에 없다', () => {
    expect(control.length).toBeGreaterThan(100);
    const left = control.flatMap((path) => [...readFileSync(path, 'utf8').matchAll(PURPLE)].map(([word]) => word.replace(/^[([]+(?!#)/, ''))
      .filter((word) => !COVERED.some((rule) => rule.test(word))).map((word) => `${path} ${word}`));
    expect(left).toEqual([]);
  });

  it('누를 것 하나는 노랑, 글자는 크림, 옅은 바탕은 짙은 회색이다', () => {
    const rule = (name: string) => skin.split('\n').find((line) => line.startsWith(':where') && line.includes(name)) || '';
    expect(rule('.bg-violet-600')).toContain('background-color: #ffc917');
    expect(rule("' text-violet-'")).toContain('color: #f4efe7');
    expect(rule("' bg-[#7C5CFC]/'")).toContain('background-color: #3a3733');
  });

  it('신고된 글 창의 종이는 어두운 바탕으로 덮지 않는다(글자가 짙은 색이라 안 읽힌다)', () => {
    const dark = skin.split('\n').filter((line) => /community-mod-card/.test(line) && /#2b2926/.test(line));
    expect(dark).toHaveLength(1);
    expect(dark[0]).toContain('.community-mod-card:not(.cg-sheet *)');
  });

  it('밀기 막대와 끌어 고른 자리도 보라가 아니다(사이트 전체의 기본은 보라다)', () => {
    for (const part of ['::-webkit-scrollbar-track', '::-webkit-scrollbar-thumb', '::-webkit-scrollbar-thumb:hover', '::selection']) {
      expect(skin).toContain(`html[data-warm]${part}, html[data-warm] ${part} {`);
    }
  });
});
