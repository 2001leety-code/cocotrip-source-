/**
 * api/_shared/sentry-sdk.js — sentry.js 가 쓰는 @sentry/node 기능만 다시 내보낸다.
 *
 * Vercel 빌드에서는 `scripts/bundle-sentry-for-vercel.mjs`(npm 의 postbuild)가 이 파일을 한 파일로 묶은 같은 SDK 로 바꾼다.
 * Vercel 은 서버 함수마다 @sentry/node 의 파일 약 1,300개를 처음부터 다시 훑어서, 그대로 두면 빌드가 몇 분 길어진다.
 * 묶기에 실패하면 이 파일이 그대로 쓰인다(빌드만 느려지고 동작은 같다).
 * sentry.js 에서 새 기능을 쓰려면 여기에도 적는다.
 */
export { captureException, flush, httpIntegration, init, requestDataIntegration, withScope } from '@sentry/node';
