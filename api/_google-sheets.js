/**
 * CocoTripKR — Google Sheets 연동 모듈
 *
 * Google Sheets API v4 (서비스 계정 인증)
 * 시트명: "코코트립 예약 관리"
 *
 * CONTEXT: CocoTripKR 자동화 유틸리티
 * ENV: GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_KEY
 */

// Google Sheets API - 서비스 계정 JWT 인증
// googleapis 패키지 없이 fetch + JWT로 직접 구현 (Netlify Functions 경량화)

import { isPreviewSuppressed, sheetsSuppressedReceipt } from './_shared/preview-notification-policy.js';
import { concertVanDriverLines } from './_shared/concert-van.js';
import { sheetDateYmd } from './_shared/privacy-retention.js';

const SHEETS_BASE_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEET_NAME = '시트1';

// 컬럼 순서 (A~R)
const COLUMNS = [
  '예약일시',      // A
  '고객명',        // B
  '이메일',        // C
  '전화번호',      // D
  '상품',          // E
  '투어날짜',      // F
  '출발지',        // G
  '도착지',        // H
  '인원',          // I
  '차량',          // J
  '결제금액(USD)', // K
  '원화환산',      // L
  '쿠폰',          // M
  'PayPal거래ID',  // N
  '상태',          // O
  '드라이버',      // P
  '바우처발송',    // Q
  '메모',          // R
];

// B9-31 (2026-05-09): env 누락 시 1회만 info 로그 + caller 가 graceful skip 가능하도록
// SkippedError sentinel 던짐. 기존 throw 패턴은 booking-processor / daily-report 가
// catch 후 `err.message` 만 출력 → Vercel 로그에 매 호출마다 동일 메시지 누적되던 noise.
let _envWarnedOnce = false;
class SheetsEnvSkipped extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'SheetsEnvSkipped';
    this.skipped = true;
  }
}

/**
 * 서비스 계정 {email, key} 한 짝. 예약 시트·보관 정리·Leads 기록(emailNotifier)·구글 지갑 카드 서명(_create-wallet-pass)이 같이 쓴다.
 * 키: GOOGLE_PRIVATE_KEY(글자 \n 허용)가 먼저, 없으면 GOOGLE_SERVICE_ACCOUNT_KEY(base64 JSON 또는 PEM). 둘 다 없으면 ''.
 * 이메일: 키가 base64 JSON 에서 나오면 그 JSON 의 client_email(같은 파일 = 반드시 한 짝).
 *   키가 PEM 글자면 짝을 알 수 없어 env 이메일 — GOOGLE_SERVICE_ACCOUNT_EMAIL 먼저(예약 시트·보관 정리가
 *   운영에서 써 온 순서), 없으면 GOOGLE_CLIENT_EMAIL.
 */
export function sheetsCredentials(env = process.env) {
  const envEmail = (env.GOOGLE_SERVICE_ACCOUNT_EMAIL || env.GOOGLE_CLIENT_EMAIL || '').trim();
  const pem = (env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (pem) return { email: envEmail, key: pem };
  const raw = (env.GOOGLE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!raw) return { email: envEmail, key: '' };
  if (raw.includes('PRIVATE KEY')) return { email: envEmail, key: raw.replace(/\\n/g, '\n') };
  const json = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
  return { email: (json.client_email || envEmail).trim(), key: json.private_key || '' };
}

// ── JWT 토큰 생성 (서비스 계정용) ──────────────────────────────────────
async function getAccessToken() {
  // Preview has no approved Sheets data source. Block reads as well as writes
  // before parsing inherited credentials or contacting the token endpoint.
  if (isPreviewSuppressed('sheets')) {
    throw new SheetsEnvSkipped('PREVIEW_SHEETS_ACCESS_BLOCKED');
  }
  const { email: serviceAccountEmail, key: privateKey } = sheetsCredentials();

  if (!serviceAccountEmail || !privateKey) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] env not configured — skipping (set GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY to enable)');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('google-sheets env missing');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: serviceAccountEmail,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };

  // Base64URL 인코딩
  const base64url = (obj) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

  const signInput = `${base64url(header)}.${base64url(payload)}`;

  // Web Crypto API로 RS256 서명
  const pemContent = privateKey
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\n/g, '');
  const binaryKey = Uint8Array.from(atob(pemContent), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    binaryKey,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signInput)
  );

  const sigBase64 = Buffer.from(signature)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');

  const jwt = `${signInput}.${sigBase64}`;

  // JWT로 Access Token 교환
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    throw Object.assign(new Error(`Google 토큰 발급 실패: ${JSON.stringify(tokenData)}`), { code: 'SHEETS_TOKEN_FAILED' });
  }
  return tokenData.access_token;
}

// ── 고유 키(주문 ID)로 기존 행 찾기 ───────────────────────────────────
/**
 * N열(PayPal 거래/주문 ID)에서 key 를 찾아 **1-기반 행 번호**를 돌려준다. 없으면 null.
 * 조회 실패(네트워크·권한)는 throw 한다 — "못 찾았다" 로 취급해 중복 추가하면 안 된다.
 */
export async function findBookingRowByKey(spreadsheetId, key) {
  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!N:N`;
  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  if (data.error) throw new Error(`Sheets 조회 실패: ${data.error.message}`);
  const rows = data.values || [];
  const target = String(key).trim();
  for (let i = 0; i < rows.length; i += 1) {
    if (String((rows[i] || [])[0] || '').trim() === target) return i + 1;
  }
  return null;
}

// ── 예약 기록 추가 (행 추가) ──────────────────────────────────────────
/**
 * Google Sheets에 예약 정보 한 행 추가
 * @param {object} booking - 예약 데이터
 * @returns {object} API 응답
 */
export async function appendBooking(booking) {
  if (isPreviewSuppressed('sheets')) return sheetsSuppressedReceipt('append');
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  // 🔴 2026-07-29: 추가 전에 **고유 키로 조회**한다.
  //   시트 append 에는 멱등 키가 없다. append 는 성공했는데 그 직후 함수가 죽어
  //   "완료" 기록을 못 남기면, 재시도가 같은 예약을 한 줄 더 넣는다.
  //   N열 = PayPal 주문 ID(booking.transactionId = orderID) 라 그것이 곧 고유 키다.
  //   이미 있으면 추가하지 않고 기존 행 번호를 돌려준다 → 재시도해도 정확히 1행.
  const dedupeKey = String(booking.transactionId || '').trim();
  if (dedupeKey) {
    const existingRow = await findBookingRowByKey(spreadsheetId, dedupeKey);
    if (existingRow) {
      console.log('[google-sheets] 이미 기록된 예약 — 추가 생략:', dedupeKey, 'row', existingRow);
      return { deduped: true, appendedRow: `${SHEET_NAME}!A${existingRow}`, rowNumber: existingRow };
    }
  }

  const now = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });

  const row = [
    now,                                    // A: 예약일시
    booking.customerName || '',             // B: 고객명
    booking.customerEmail || '',            // C: 이메일
    // USER_ENTERED 라 "+82 10-…" 은 수식으로 계산되고 "01012345678" 은 숫자가 되어 첫 0 이 사라진다 → 앞에 ' 를 붙여 글자로 둔다(시트에는 안 보임).
    String(booking.customerPhone || '').replace(/^(?=[=+\-@0])/, "'"), // D: 전화번호
    booking.product || '',                  // E: 상품
    booking.tourDate || '',                 // F: 투어날짜
    booking.pickupLocation || '',           // G: 출발지
    booking.dropoffLocation || '',          // H: 도착지
    booking.paxCount || '',                 // I: 인원
    booking.vehicleType || '',              // J: 차량
    booking.amountUSD || '',                // K: 결제금액(USD)
    booking.amountKRW || '',                // L: 원화환산
    booking.couponApplied || '없음',        // M: 쿠폰
    booking.transactionId || '',            // N: PayPal거래ID
    '대기',                                 // O: 상태
    '',                                     // P: 드라이버 (미배정)
    '미발송',                               // Q: 바우처발송
    [...concertVanDriverLines(booking), booking.memo].filter(Boolean).join(' | '), // R: 메모 (공연 전용 밴 = 공연·공연장·시작 시각)
  ];

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [row] }),
    }
  );

  const data = await res.json();
  if (data.error) throw new Error(`Sheets 추가 실패: ${data.error.message}`);
  const updatedRange = data.updates && data.updates.updatedRange;
  // 🔴 2026-12-07: 운영 장부에서 예약 줄이 Q열부터 밀려 써진 것을 찾음(맨 위 시험 줄 P칸이 비어 Google 이
  //   "표"를 Q~R 로 잡음 → append 가 그 표의 첫 열부터 씀). 밀리면 자동 삭제(A:R)·중복 막기(N열)·
  //   상태 바꾸기가 다 빗나간다. 재시도(중복 줄 위험) 대신 큰 오류 로그로 바로 보이게 한다.
  //   고침 = 장부 1줄에 빈칸 없는 머리 줄(A~R).
  if (!isAppendAtColumnA(updatedRange)) {
    console.error('[google-sheets] SHEETS_APPEND_MISALIGNED — 예약 줄이 A열에서 시작하지 않음, 장부 머리 줄 확인:', updatedRange);
  } else {
    console.log('[google-sheets] 예약 기록 추가 완료:', updatedRange);
  }
  return data;
}

/** append 응답 updatedRange("'시트1'!A9:R9" 등)가 A열에서 시작하는지. 값이 없으면 false(확인 불가 = 경고). */
export function isAppendAtColumnA(updatedRange) {
  return typeof updatedRange === 'string' && /!\$?A\$?\d+(?::|$)/.test(updatedRange);
}

// ── 예약 상태 업데이트 ──────────────────────────────────────────────────
/**
 * PayPal 거래ID로 행을 찾아 상태 업데이트
 * @param {string} transactionId - PayPal 거래ID
 * @param {string} status - '확정'|'완료'|'취소'|'대기'
 * @returns {boolean}
 */
export async function updateBookingStatus(transactionId, status) {
  if (isPreviewSuppressed('sheets')) return sheetsSuppressedReceipt('update_status');
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  // 전체 데이터 읽기
  const readRes = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const readData = await readRes.json();
  const rows = readData.values || [];

  // N열(index 13) = PayPal거래ID로 행 찾기
  const rowIndex = rows.findIndex((row) => row[13] === transactionId);
  if (rowIndex === -1) {
    console.warn('[google-sheets] 거래ID를 찾을 수 없음:', transactionId);
    return false;
  }

  const updateRange = `${SHEET_NAME}!O${rowIndex + 1}`;
  const updateRes = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [[status]] }),
    }
  );
  const updateData = await updateRes.json();
  if (updateData.error) throw new Error(`상태 업데이트 실패: ${updateData.error.message}`);
  console.log('[google-sheets] 상태 업데이트:', transactionId, '→', status);
  return true;
}

// ── 투어날짜(F열) 고치기 ───────────────────────────────────────────────
/** 날짜 하나만 적힌 칸의 날짜. "12-01 ~ 12-03" 처럼 덧붙인 글이나 시각이 있으면 null(덮으면 그 글이 사라진다). */
const DATE_ONLY = /^\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}\.?$/;
const tourDateCell = (value) => (Number.isInteger(value) || DATE_ONLY.test(String(value ?? '').trim()) ? sheetDateYmd(value) : null);

/** F~R열만 읽는다(이름·메일·전화 칸은 빼고). 예약번호(N열)가 같은 줄 전부. 못 읽으면 throw. */
async function findTourDateRows(spreadsheetId, accessToken, transactionId, signal) {
  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(`${SHEET_NAME}!F:R`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal }
  );
  if (!res.ok) throw Object.assign(new Error(`SHEETS_READ_${res.status}`), { code: `SHEETS_READ_${res.status}` });
  const hits = [];
  ((await res.json()).values || []).forEach((cells, i) => { // cells: 0=F 투어날짜 · 8=N 예약번호 · 12=R 메모
    if (String(cells[8] || '').trim() === transactionId) hits.push({ row: i + 1, date: tourDateCell(cells[0]), memo: String(cells[12] || '') });
  });
  return hits;
}

/**
 * 예약번호가 딱 한 줄이고 그 줄 날짜가 oldDate 일 때만 F열을 newDate 로 바꾼다(appendBooking 과 같은 USER_ENTERED).
 * 쓴 뒤에 다시 읽어 새 날짜일 때만 updated. 다시 쓰지는 않는다 — 늦게 도착한 첫 쓰기와 겹치느니 사람이 한 번 본다.
 * @param {{ sent: boolean }} args.progress 쓰기를 보내는 순간 sent=true. 부르는 쪽이 늦음과 "안 바꿈" 을 가른다.
 * @returns {Promise<{ state: 'updated'|'not_found'|'duplicate'|'date_differs'|'write_failed'|'unknown', memoHasDate?: boolean }>} 읽기 실패는 throw.
 */
export async function updateBookingTourDate({ transactionId, oldDate, newDate, signal, progress }) {
  const spreadsheetId = sheetIdOrSkip();
  const key = String(transactionId || '').trim();
  if (!key) return { state: 'not_found' };
  const accessToken = await getAccessToken();
  const before = await findTourDateRows(spreadsheetId, accessToken, key, signal);
  if (before.length !== 1) return { state: before.length ? 'duplicate' : 'not_found' };
  const [{ row, date, memo }] = before;
  if (date !== oldDate) return { state: 'date_differs' };

  signal.throwIfAborted();
  progress.sent = true;
  try {
    const res = await fetch(
      `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(`${SHEET_NAME}!F${row}`)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [[newDate]] }),
        signal,
      }
    );
    if (res.status >= 400 && res.status < 500) return { state: 'write_failed' }; // 거절 = 안 바뀜
  } catch { /* 갔는지 모른다 → 아래에서 읽어 본다 */ }
  try {
    const after = await findTourDateRows(spreadsheetId, accessToken, key, signal);
    if (after.length === 1 && after[0].date === newDate) return { state: 'updated', memoHasDate: memo.includes(oldDate) || /Last day: /.test(memo) };
  } catch { /* 확인하지 못함 */ }
  return { state: 'unknown' };
}

// ── 어제 예약 데이터 읽기 (일일 리포트용) ────────────────────────────────
/**
 * 어제 날짜의 예약 행들을 반환
 * @returns {Array} 예약 행 배열
 */
export async function getYesterdayBookings() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  const rows = data.values || [];

  // 어제 날짜 (KST)
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yDateStr = yesterday.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });

  // 헤더 제외, 어제 날짜 행만 필터
  return rows.slice(1).filter((row) => {
    const rowDate = row[0] || '';
    return rowDate.startsWith(yDateStr);
  });
}

// ── 오늘 투어 일정 읽기 ──────────────────────────────────────────────────
/**
 * 오늘 투어 날짜(F열)인 예약 목록
 * @returns {Array}
 */
export async function getTodayTours() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  const rows = data.values || [];

  const todayStr = new Date().toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });

  return rows.slice(1).filter((row) => {
    const tourDate = row[5] || '';
    return tourDate.includes(todayStr) && (row[14] === '확정' || row[14] === '대기');
  });
}

// ── 내일 투어 일정 읽기 (날씨 확인용) ───────────────────────────────────
/**
 * 내일 투어 예약 목록
 * @returns {Array}
 */
export async function getTomorrowTours() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  const rows = data.values || [];

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });

  return rows.slice(1).filter((row) => {
    const tourDate = row[5] || '';
    return tourDate.includes(tomorrowStr) && (row[14] === '확정' || row[14] === '대기');
  });
}

// ── 이번 주 총 매출 ──────────────────────────────────────────────────────
/**
 * 이번 주 예약 데이터로 집계 반환
 * @returns {object} { totalUSD, count, byProduct }
 */
export async function getWeekSummary() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) {
    if (!_envWarnedOnce) {
      console.info('[google-sheets] GOOGLE_SHEETS_SPREADSHEET_ID not set — skipping');
      _envWarnedOnce = true;
    }
    throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  }

  const accessToken = await getAccessToken();
  const range = `${SHEET_NAME}!A:R`;

  const res = await fetch(
    `${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const data = await res.json();
  const rows = data.values || [];

  // 이번 주 월요일 기준
  const now = new Date();
  const dayOfWeek = now.getDay();
  const monday = new Date(now);
  monday.setDate(now.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1));
  monday.setHours(0, 0, 0, 0);

  const weekRows = rows.slice(1).filter((row) => {
    const rowDateStr = row[0] || '';
    // 날짜 파싱 시도
    try {
      const rowDate = new Date(rowDateStr);
      return rowDate >= monday;
    } catch {
      return false;
    }
  });

  const totalUSD = weekRows.reduce((sum, row) => sum + (parseFloat(row[10]) || 0), 0);
  const byProduct = {};
  weekRows.forEach((row) => {
    const product = row[4] || '기타';
    if (!byProduct[product]) byProduct[product] = { count: 0, totalUSD: 0 };
    byProduct[product].count += 1;
    byProduct[product].totalUSD += parseFloat(row[10]) || 0;
  });

  return { totalUSD: totalUSD.toFixed(2), count: weekRows.length, byProduct };
}

// SkippedError sentinel — caller 가 env 누락(skipped) 과 실제 API 오류를 구분.
// `err instanceof SheetsEnvSkipped` 또는 `err?.skipped === true` 둘 다 가능.
// ── 개인정보 보관 기간(api/_crons/privacy-retention-sweep.js) ────────────────
/** 여행 준비 열: D 전화번호 · G 출발지 · H 도착지 · R 메모 (0-기반 열 번호). 나머지 열은 결제·계약 기록. */
export const BOOKING_SHEET_TRIP_COLUMNS = Object.freeze({ D: 3, G: 6, H: 7, R: 17 });

function sheetIdOrSkip() {
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  if (!spreadsheetId) throw new SheetsEnvSkipped('GOOGLE_SHEETS_SPREADSHEET_ID missing');
  return spreadsheetId;
}

/** 시트 `Leads`(일정 만들 때마다 한 줄): B 이메일 · C 이름 · G 일정 번호 = 사람을 알아보는 칸. D 지역 · E 취향 · F 인원은 동향용으로 남김. */
export const LEADS_IDENTIFYING_COLUMNS = Object.freeze({ B: 1, C: 2, G: 6 });

const RETENTION_TABS = Object.freeze({ bookings: { sheet: SHEET_NAME, range: `${SHEET_NAME}!A:R` }, leads: { sheet: 'Leads', range: 'Leads!A:G' } });

/**
 * 실패 응답 → code(SHEETS_READ_400 등)가 달린 오류. 응답 글은 오류에 넣지 않는다(코드만 기록에 남게).
 * 없는 탭을 읽으면 400 "Unable to parse range" → tabMissing.
 */
async function retentionSheetsError(res, op) {
  const code = `SHEETS_${op}_${res.status}`;
  const body = await res.text().catch(() => '');
  return Object.assign(new Error(code), { code, status: res.status, tabMissing: res.status === 400 && body.includes('Unable to parse range') });
}

/**
 * 탭 전체(머리 줄 포함). 날짜 칸은 숫자(1899-12-30 부터 센 날)로 받는다 — 화면 글꼴(로캘)에 따라 꼴이 바뀌지 않게.
 * 읽기 실패는 throw — "빈 장부"로 취급하지 않는다.
 */
export async function readRetentionSheetRows(tab) {
  const { range } = RETENTION_TABS[tab];
  const spreadsheetId = sheetIdOrSkip();
  const accessToken = await getAccessToken();
  const res = await fetch(`${SHEETS_BASE_URL}/${spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
    { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw await retentionSheetsError(res, 'READ');
  return (await res.json()).values || [];
}

/** cells = [{ row: 1-기반 행, column: 'D', value: '' }] → 그 칸만 바꾼다(RAW: 글자 그대로, 날짜로 바뀌지 않음). */
export async function writeRetentionSheetCells(tab, cells) {
  if (!cells.length) return;
  const { sheet } = RETENTION_TABS[tab];
  const spreadsheetId = sheetIdOrSkip();
  const accessToken = await getAccessToken();
  const res = await fetch(`${SHEETS_BASE_URL}/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ valueInputOption: 'RAW', data: cells.map(c => ({ range: `${sheet}!${c.column}${c.row}`, values: [[c.value]] })) }),
  });
  if (!res.ok) throw await retentionSheetsError(res, 'WRITE');
}

export { SheetsEnvSkipped };

export default {
  appendBooking,
  updateBookingStatus,
  getYesterdayBookings,
  getTodayTours,
  getTomorrowTours,
  getWeekSummary,
  COLUMNS,
  SheetsEnvSkipped,
};
