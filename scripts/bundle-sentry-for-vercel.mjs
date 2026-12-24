#!/usr/bin/env node
/**
 * Vercel 빌드에서만: api/_shared/sentry-sdk.js 를 한 파일로 묶은 @sentry/node 로 바꿔 쓴다.
 *
 * 왜: `vercel build` 는 api/ 함수를 하나씩 묶으면서 함수마다 의존 파일을 처음부터 다시 읽고 분석한다(사이 기억 없음).
 * Sentry 를 쓰는 함수가 60개가 넘고 SDK 파일이 약 1,300개라, 이 반복이 빌드의 큰 몫이었다(2026-12-25 측정).
 * 같은 날 Vercel 미리보기로 잰 결과: 함수 묶는 단계 451~460초 → 282초. 빌드 기록의 [sentry-bundle] 줄이 없거나
 * 그 단계가 다시 7분대로 돌아가면 묶기가 실패해 원본으로 돌아간 것이다(배포는 정상, 요금만 예전대로).
 *
 * 안전: 다른 곳(PC·CI·시험)에서는 아무것도 하지 않는다. 묶기나 확인이 실패하면 원본을 그대로 두고 0 으로 끝난다
 * — 빌드가 예전처럼 느릴 뿐 배포는 막지 않는다.
 *
 * import-in-the-middle 은 묶지 않는다: SDK 가 module.register("import-in-the-middle/hook.mjs") 로
 * 파일을 직접 부르므로, 같은 패키지 하나를 함께 써야 한다. require-in-the-middle 도 묶지 않는다: require 를 감싸는
 * 코드가 node_modules 밖에 있으면 Node 가 남의 패키지의 오래된 기능 경고(punycode)까지 운영 로그에 찍는다.
 */
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SDK_FILE = path.join(ROOT, 'api/_shared/sentry-sdk.js');

/** 묶지 않고 배포에 따로 실어 보낼 패키지. */
export const EXTERNAL_PACKAGES = ['import-in-the-middle', 'require-in-the-middle'];

// 맨 위의 import 줄이 꼭 있어야 한다: Vercel 은 글자 그대로의 import 만 보고 실어 보낼 파일을 정한다.
// 묶은 코드 안의 require 만으로는 못 알아봐서, 패키지가 빠진 채 배포되고 Sentry 가 조용히 꺼진다.
const BANNER = [
  ...EXTERNAL_PACKAGES.map((name) => `import '${name}';`),
  "import { createRequire as __sentryCreateRequire } from 'node:module';",
  'const require = __sentryCreateRequire(import.meta.url);',
].join('\n');

export async function bundleSentrySdk({ source = SDK_FILE, target = SDK_FILE } = {}) {
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [source],
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minifySyntax: true,
    minifyWhitespace: true,
    legalComments: 'none',
    external: EXTERNAL_PACKAGES,
    banner: { js: BANNER },
    metafile: true,
    logLevel: 'warning',
  });
  const wanted = (await readFile(source, 'utf8')).match(/export \{([^}]+)\} from '@sentry\/node'/);
  if (!wanted) throw new Error('sentry-sdk.js 의 export 줄을 찾지 못함 (이미 묶인 파일?)');

  const outside = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((item) => item.external && !isBuiltin(item.path) && !EXTERNAL_PACKAGES.includes(item.path));
  if (outside.length) throw new Error(`묶이지 않은 패키지가 남음: ${outside.map((item) => item.path).join(', ')}`);

  // 같은 폴더에 임시로 쓰고 실제로 불러 본 다음에만 바꾼다 — 반쯤 쓴 파일이 배포되지 않게.
  const temp = `${target}.${process.pid}.tmp.mjs`;
  try {
    await writeFile(temp, result.outputFiles[0].contents);
    const loaded = await import(pathToFileURL(temp).href);
    for (const name of wanted[1].split(',').map((part) => part.trim()).filter(Boolean)) {
      if (typeof loaded[name] !== 'function') throw new Error(`묶은 파일에 ${name} 이 없음`);
    }
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  return result.outputFiles[0].contents.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.env.VERCEL !== '1') {
    console.log('[sentry-bundle] Vercel 빌드가 아님 → 건너뜀');
  } else {
    try {
      const bytes = await bundleSentrySdk();
      console.log(`[sentry-bundle] @sentry/node 를 한 파일로 묶음 (${Math.round(bytes / 1024)} kB)`);
    } catch (error) {
      console.warn('[sentry-bundle] 묶기 실패 → 원본 그대로 씀:', error?.message || error);
    }
  }
}
