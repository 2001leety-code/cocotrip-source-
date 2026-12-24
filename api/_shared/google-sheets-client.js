/**
 * api/_shared/google-sheets-client.js — googleapis 에서 시트 하나만 꺼낸다.
 *
 * `import('googleapis')` 는 구글 API 전부(파일 약 900개)를 읽는다. 쓰는 것은 시트와 JWT 뿐인데,
 * Vercel 이 함수마다 그 파일을 다시 훑어 빌드가 길어지고 첫 실행도 느려진다(2026-12-25).
 * 같은 패키지 안의 시트 모듈이라 동작은 `google.sheets` / `google.auth.JWT` 와 같다.
 */
import { auth, sheets } from 'googleapis/build/src/apis/sheets/index.js';

export const google = { auth, sheets };
