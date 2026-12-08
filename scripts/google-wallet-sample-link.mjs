#!/usr/bin/env node
/**
 * Google Wallet 시험 카드 링크 2개 만들기 (운영 배포·메일 없이, 가짜 예약으로).
 * 쓰는 곳: docs/GOOGLE-WALLET-OPERATOR-CHECKLIST-2026-11-21.md 의 "4. 시험".
 *
 *   node scripts/google-wallet-sample-link.mjs <서비스계정-키.json> <발급자 ID> <클래스 이름>
 *
 * 찍는 것 = 저장 링크 3개뿐(가짜 이름·가짜 예약 번호, 돌릴 때마다 새 번호). 키·이메일은 찍지 않는다.
 *   링크 1 = 보통 카드 (처음이면 클래스도 이때 생김)
 *   링크 2 = 보통 카드, 이미 있는 클래스를 다시 넣은 경우
 *   링크 3 = 추정가 정산 안내가 붙은 가장 긴 카드
 */
import { readFileSync } from 'node:fs';
import { createWalletPass } from '../api/_create-wallet-pass.js';

const [keyPath, issuerId, classId] = process.argv.slice(2);
if (!keyPath || !issuerId || !classId) {
  console.error('사용법: node scripts/google-wallet-sample-link.mjs <서비스계정-키.json> <발급자 ID> <클래스 이름>');
  process.exit(1);
}
const key = JSON.parse(readFileSync(keyPath, 'utf8'));
process.env.GOOGLE_WALLET_ISSUER_ID = issuerId;
process.env.GOOGLE_WALLET_CLASS_ID = classId;
process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = key.client_email;
process.env.GOOGLE_PRIVATE_KEY = key.private_key;

const run = Date.now().toString(36).toUpperCase();
const fake = { customerName: 'Test Guest', product: 'Seoul Private Charter (TEST)', tourDate: '2026-12-31', paxCount: 2 };
const card = (n, extra = {}) => createWalletPass({ ...fake, bookingRef: `CT-WALLET-TEST-${run}-${n}`, transactionId: `WALLET-TEST-${run}-${n}`, ...extra });
const links = [await card(1), await card(2), await card(3, { requiresReconciliation: true })];
if (links.includes(null)) process.exit(1);
links.forEach((url, i) => console.log(`\n링크 ${i + 1} (길이 ${url.length}자):\n${url}`));
