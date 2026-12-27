// 가상 폰 확인(2026-12-27): "전체 일정 보기"를 처음 눌러도 안 열렸다.
// index.css 는 폰에서 누르는 동안 button 의 transform 을 scale 로 바꾼다. 자리를 transform 으로 잡은 단추는 그 순간 옆으로 비켜나 누름이 아래 종이로 간다.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(`${process.cwd()}/src/${path}`, 'utf8');
const css = read('pages/PlanDetailPage/guide/guide.css').replace(/\/\*[\s\S]*?\*\//g, '');
const view = read('pages/PlanDetailPage/guide/view.ts');

describe('하루 안내의 단추는 누르는 동안 제자리에 있다', () => {
  it('폰에서 누르면 button 의 transform 을 바꾸는 규칙이 아직 있다', () => {
    expect(read('index.css')).toMatch(/button:not\(:disabled\):active,[\s\S]{0,120}transform: scale/);
  });

  it('단추와 링크는 transform 으로 자리를 잡지 않는다', () => {
    const names = new Set([...view.matchAll(/tag: '(?:button|a)', cls: [`']([^`'$]+)/g)].flatMap((found) => found[1].trim().split(/\s+/)));
    expect(names.has('pg-full')).toBe(true);
    expect(names.size).toBeGreaterThan(5);
    const moved = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, , body]) => /(^|[\s;])transform:\s*(?!none)/.test(body))
      .flatMap(([, selector]) => selector.split(','))
      .map((selector) => selector.trim().split(/\s+/).at(-1) || '')
      .filter((last) => [...names].some((name) => new RegExp(`\\.${name}(?![\\w-])`).test(last)));
    expect(moved).toEqual([]);
  });
});
