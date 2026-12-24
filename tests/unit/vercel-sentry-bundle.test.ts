/**
 * 2026-12-25 Vercel 빌드 시간 줄이기: 서버 함수마다 @sentry/node(파일 약 1,300개)와 googleapis(약 900개)를
 * 다시 훑던 것을 줄였다. 잠그는 것:
 *  - 묶은 파일이 원본과 같은 기능을 내보내고, 묶을 때 밖에 두기로 한 두 패키지 말고는 npm 패키지를 부르지 않는다.
 *  - Vercel 이 아닌 곳에서는 저장소 파일을 건드리지 않는다.
 *  - api/ 의 다른 파일이 무거운 두 패키지를 직접 부르지 않는다(부르면 빌드가 다시 길어진다).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';

const ROOT = process.cwd();
const SDK = path.join(ROOT, 'api/_shared/sentry-sdk.js');
const SCRIPT = path.join(ROOT, 'scripts/bundle-sentry-for-vercel.mjs');
const NAMES = ['captureException', 'httpIntegration', 'init', 'requestDataIntegration', 'withScope'];
const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** 묶은 파일은 저장소의 node_modules 를 찾을 수 있는 자리에 둔다. */
function targetFile() {
  const dir = mkdtempSync(path.join(ROOT, 'node_modules/.sentry-bundle-test-'));
  dirs.push(dir);
  return path.join(dir, 'sentry-sdk.mjs');
}

function apiFiles(dir = path.join(ROOT, 'api')): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return apiFiles(full);
    return /\.m?js$/.test(entry.name) ? [full] : [];
  });
}

describe('Vercel 빌드용 Sentry 묶음', () => {
  it('원본과 같은 기능을 내보내고 밖의 패키지는 두 개만 부른다', async () => {
    const { EXTERNAL_PACKAGES, bundleSentrySdk } = await import('../../scripts/bundle-sentry-for-vercel.mjs');
    const target = targetFile();
    const before = readFileSync(SDK, 'utf8');
    await bundleSentrySdk({ target });
    expect(readFileSync(SDK, 'utf8')).toBe(before);

    // 새 프로세스에서 실제로 불러 본다(vitest 변환을 거치지 않게).
    const listed = execFileSync(process.execPath, ['--input-type=module', '-e',
      `const m = await import(${JSON.stringify(`file://${target}`)}); console.log(JSON.stringify(Object.keys(m).sort()))`], { encoding: 'utf8' });
    expect(JSON.parse(listed)).toEqual(NAMES);

    const code = readFileSync(target, 'utf8');
    // 글자 그대로의 import 가 있어야 Vercel 이 이 패키지를 함께 배포한다(없으면 Sentry 가 조용히 꺼진다).
    for (const name of EXTERNAL_PACKAGES) expect(code).toContain(`import '${name}';`);
    const specifiers = [...code.matchAll(/(?:\bfrom|\bimport|\brequire\()\s*["']([^"'./][^"']*)["']/g)].map((match) => match[1]);
    const packages = new Set(specifiers.filter((name) => !name.startsWith('node:') && !builtinModules.includes(name)));
    expect([...packages].sort()).toEqual(['import-in-the-middle', 'require-in-the-middle']);
  }, 60_000);

  it('Vercel 빌드가 아니면 아무것도 바꾸지 않는다', () => {
    const before = readFileSync(SDK, 'utf8');
    const output = execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8', env: { ...process.env, VERCEL: '' } });
    expect(output).toContain('건너뜀');
    expect(readFileSync(SDK, 'utf8')).toBe(before);
    expect(before).toContain(`export { ${NAMES.join(', ')} } from '@sentry/node';`);
  });

  it('npm run build 뒤에 이어서 돈다', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    expect(scripts.postbuild).toBe('node scripts/bundle-sentry-for-vercel.mjs');
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it('api/ 에서 무거운 두 패키지는 정해 둔 파일 하나씩만 부른다', () => {
    const users = (pattern: RegExp) => apiFiles()
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'));
    expect(users(/(?:from|import\(|require\()\s*['"]@sentry\/node/)).toEqual(['api/_shared/sentry-sdk.js']);
    expect(users(/(?:from|import\(|require\()\s*['"]googleapis['"]/)).toEqual([]);
    expect(users(/(?:from|import\(|require\()\s*['"]googleapis\//)).toEqual(['api/_shared/google-sheets-client.js']);
  });
});
