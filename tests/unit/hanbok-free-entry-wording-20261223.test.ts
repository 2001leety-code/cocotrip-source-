/**
 * "한복을 입으면 입장이 무료"가 일본어·중국어에서 "한복이 무료"(대여가 공짜)로 읽히던 문구를 막는다.
 * 손님이 보는 글이 있는 폴더 전체를 훑는다.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (
  e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|js|json)$/.test(e.name) ? [join(dir, e.name)] : []
));

/** 한 문장 안에서 한복과 무료를 함께 말하면 무엇이 무료인지(입장)도 말해야 한다. */
function misleading(text: string): string[] {
  return text.split(/[。；\n"'|]/).filter((s) => (
    (/韓服/.test(s) && /無料/.test(s) && !/入場/.test(s)) || (/韩服/.test(s) && /免费/.test(s) && !/入场|进入|门票/.test(s))
  ));
}

describe('한복 무료 입장 문구', () => {
  it('규칙이 옛 문구를 잡고 새 문구는 지나간다', () => {
    expect(misleading('韓服無料。火曜休み。')).toHaveLength(1);
    expect(misleading('穿韩服免费。守门将换岗10/14时。')).toHaveLength(1);
    expect(misleading('韓服着用で入場無料。穿韩服可免费入场。')).toEqual([]);
  });

  it('손님이 보는 글 어디에도 "한복이 무료"로 읽히는 문장이 없다', () => {
    const found = [...files('src'), ...files('scripts/plan-local/fixtures')]
      .flatMap((f) => misleading(readFileSync(f, 'utf8')).map((s) => `${f}: ${s.trim().slice(0, 80)}`));
    expect(found).toEqual([]);
  });
});
