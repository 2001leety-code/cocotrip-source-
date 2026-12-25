/**
 * 2026-12-25 Vercel 빌드 시간 줄이기: 서버 함수마다 @sentry/node(파일 약 1,300개)와 googleapis(약 900개)를
 * 다시 훑던 것을 줄였다. 잠그는 것:
 *  - 묶은 파일이 원본과 같은 기능을 내보내고, 묶을 때 밖에 두기로 한 두 패키지 말고는 npm 패키지를 부르지 않는다.
 *  - 배포 묶음처럼 저장소 밖에 떼어 놓아도 실제로 오류가 Sentry 로 간다(release·environment 포함). 빠진 파일이 있으면
 *    sentry.js 는 "not installed" 만 적고 조용히 꺼지므로, 이름만 보는 시험으로는 모자란다.
 *  - Vercel 이 아닌 곳에서는 저장소 파일을 건드리지 않는다.
 *  - api/ 의 다른 파일이 무거운 두 패키지를 직접 부르지 않는다(부르면 빌드가 다시 길어진다).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { builtinModules } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = process.cwd();
const SDK = path.join(ROOT, 'api/_shared/sentry-sdk.js');
const SCRIPT = path.join(ROOT, 'scripts/bundle-sentry-for-vercel.mjs');
const NAMES = ['captureException', 'flush', 'httpIntegration', 'init', 'requestDataIntegration', 'withScope'];
const dirs: string[] = [];
afterAll(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

/** 묶은 파일은 저장소의 node_modules 를 찾을 수 있는 자리에 둔다. */
function targetFile() {
  const dir = mkdtempSync(path.join(ROOT, 'node_modules/.sentry-bundle-test-'));
  dirs.push(dir);
  return path.join(dir, 'sentry-sdk.mjs');
}

/** 글자 그대로의 import 로 닿는 패키지와 그 의존만 옮긴다 = Vercel 이 함께 싣는 범위. */
function copyPackages(names: string[], from: string, to: string, done = new Set<string>()) {
  for (const name of names) {
    let base = from;
    while (!existsSync(path.join(base, 'node_modules', name, 'package.json'))) {
      const parent = path.dirname(base);
      if (parent === base) throw new Error(`${name} 을 찾지 못함`);
      base = parent;
    }
    const source = path.join(base, 'node_modules', name);
    if (done.has(source)) continue;
    done.add(source);
    cpSync(source, path.join(to, path.relative(ROOT, source)), { recursive: true });
    const pkg = JSON.parse(readFileSync(path.join(source, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    copyPackages(Object.keys(pkg.dependencies || {}), source, to, done);
  }
}

/** 저장소 밖(임시 폴더)에 함수 묶음 하나를 만든다. 저장소의 node_modules 는 보이지 않는다. */
async function isolatedPackage(packages: string[]) {
  const { bundleSentrySdk } = await import('../../scripts/bundle-sentry-for-vercel.mjs');
  const bundled = targetFile();
  await bundleSentrySdk({ target: bundled });
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'sentry-function-')));
  dirs.push(root);
  mkdirSync(path.join(root, 'api/_shared'), { recursive: true });
  copyFileSync(path.join(ROOT, 'api/_shared/sentry.js'), path.join(root, 'api/_shared/sentry.js'));
  copyFileSync(path.join(ROOT, 'api/_shared/after-response.js'), path.join(root, 'api/_shared/after-response.js'));
  copyFileSync(bundled, path.join(root, 'api/_shared/sentry-sdk.js'));
  writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  copyPackages(packages, ROOT, root);
  return root;
}

type SentryEvent = { release?: string; environment?: string; tags?: Record<string, string>; exception?: { values: { type: string; value: string }[] } };

/** 묶음 안의 captureError 를 새 프로세스에서 부르고, 가짜 Sentry 가 받은 오류를 돌려준다(없으면 빈 목록). */
async function reportOnce(root: string) {
  const events: SentryEvent[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const lines = (raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString('utf8').split('\n');
      lines.forEach((line, index) => {
        if (line.includes('"type":"event"')) events.push(JSON.parse(lines[index + 1]) as SentryEvent);
      });
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address() as AddressInfo;
  // 끝나는 때는 SDK 에 맡긴다: 보내기가 끝나면 프로세스가 스스로 끝난다(운영에서도 따로 기다리지 않는다).
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { captureError } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'api/_shared/sentry.js')).href)});
    await captureError(new TypeError('bundle probe'), { route: '/api/probe' });
    console.log('hook=' + globalThis._sentryEsmLoaderHookRegistered);
    await import('node:querystring'); // 고리를 건 뒤의 import 도 그대로 된다
    setTimeout(() => process.exit(0), 1500);
  `], {
    cwd: root,
    env: { PATH: process.env.PATH, SENTRY_DSN: `http://public@127.0.0.1:${port}/1`, VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_SHA: 'abc1234', SENTRY_TRACES_SAMPLE_RATE: '0' },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
  const code = await new Promise<number | null>((resolve) => { child.on('close', resolve); });
  await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  return { code, events, output };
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

  it('저장소 밖에 떼어 놓아도 오류 한 건이 release·environment 와 함께 실제로 간다', async () => {
    const { EXTERNAL_PACKAGES } = await import('../../scripts/bundle-sentry-for-vercel.mjs');
    const root = await isolatedPackage(EXTERNAL_PACKAGES);
    // SDK 가 이름으로 부르는 파일. 이 글자를 보고 Vercel 이 hook.mjs 를 싣는다.
    expect(readFileSync(path.join(root, 'api/_shared/sentry-sdk.js'), 'utf8')).toContain('register("import-in-the-middle/hook.mjs",import.meta.url');
    expect(existsSync(path.join(root, 'node_modules/import-in-the-middle/hook.mjs'))).toBe(true);
    expect(existsSync(path.join(root, 'node_modules/@sentry'))).toBe(false);

    const { code, events, output } = await reportOnce(root);
    expect(output).not.toMatch(/not installed|capture failed|Failed to register|ERR_/);
    expect(output).toContain('hook=true');
    expect(code).toBe(0);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ release: 'abc1234', environment: 'production', tags: { route: '/api/probe' } });
    expect(events[0].exception?.values.at(-1)).toMatchObject({ type: 'TypeError', value: 'bundle probe' });
  }, 60_000);

  it('실을 패키지가 하나 빠지면 오류가 가지 않는다 — 위 시험이 실제로 잡아내는지 확인', async () => {
    const { events, output } = await reportOnce(await isolatedPackage(['import-in-the-middle']));
    expect(events).toHaveLength(0);
    expect(output).toContain('not installed');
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
