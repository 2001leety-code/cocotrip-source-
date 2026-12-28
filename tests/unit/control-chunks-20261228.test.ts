// 관리 화면의 두 묶음(control-lib, control-ui)이 서로를 부르면 화면이 열리다 멈춘다. 단추 하나를 옮겼다가 관리 화면 전체가 안 열릴 뻔했다(2026-12-28).
// 시험은 묶지 않은 코드로 돌아 이것을 못 본다. 그래서 control-lib 에 든 파일이 무엇을 부르는지 본다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const config = readFileSync('vite.config.ts', 'utf8');
const line = config.split('\n').find((row) => row.includes("return 'control-lib'")) || '';
const rules = [...line.matchAll(/\/((?:\\\/|[^/\s])+)\/\.test\(id\)/g)].map((m) => new RegExp(m[1]));
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? files(`${dir}/${item.name}`) : [`${dir}/${item.name}`]));
const inLib = (file: string) => rules.some((rule) => rule.test(file));
/** 묶은 뒤에도 남는 부름만. type 만 가져오는 것은 사라진다. */
const calls = (file: string) => [...readFileSync(file, 'utf8').matchAll(/^import (?!type )[^;]*?from '([^']+)'/gm)].map((m) => m[1]).filter((from) => /^[@.]/.test(from) && (from.startsWith('@/') || from.startsWith('.')))
  .map((from) => { const base = from.startsWith('@/') ? `src/${from.slice(2)}` : path.posix.join(path.posix.dirname(file), from); return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((end) => base + end).find((name) => /\.\w+$/.test(name) && existsSync(name)) || base; });

describe('관리 화면 묶음', () => {
  const lib = files('src').filter(inLib);
  it('규칙을 읽었고, 다시 읽는 단추도 그 묶음에 있다', () => {
    expect(rules).toHaveLength(3);
    expect(lib).toEqual(expect.arrayContaining(['src/lib/sheetBack.ts', 'src/lib/readAgain.ts', 'src/components/admin/AgainButton.tsx', 'src/components/admin/LoadFailed.tsx']));
  });
  it('control-lib 는 자기 묶음과 haptic 말고는 부르지 않는다', () => {
    const out = lib.flatMap((file) => calls(file).filter((to) => !inLib(to) && to !== 'src/lib/haptic.ts').map((to) => `${file} → ${to}`));
    expect(out).toEqual([]);
  });
});
