#!/usr/bin/env node
/**
 * 코스 문서의 verified_by 이메일을 역할 이름 'operator' 로 바꾼다 (2026-12-03).
 *
 * 왜: 게시된 zone_courses 문서는 누구나 읽는다(firestore.rules). verified_by 에 운영자 이메일이 들어 있었다.
 *   저장소 JSON 은 같은 PR 에서 고쳤고, 이 스크립트는 운영 Firestore 에 이미 올라간 문서를 고친다.
 *
 * 운영자 PC 에서만 실행 (서비스 계정 키 필요: FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY).
 * 기본은 "보기만"(아무것도 안 바꿈, 개수만 출력). 바꾸려면 --apply.
 *
 *   node --env-file=<운영자 env 파일> scripts/scrub-zone-course-verified-by.mjs
 *   node --env-file=<운영자 env 파일> scripts/scrub-zone-course-verified-by.mjs --apply
 *
 * 값(이메일)은 출력하지 않는다 — 개수만. verified_by 칸 하나만 바꾸고 다른 칸은 그대로.
 * --apply 전에 어드민 코스 편집 화면을 닫을 것(열린 초안을 저장하면 옛 값이 되돌아올 수 있다).
 */
import { pathToFileURL } from 'node:url';

export const ROLE = 'operator';
export const COLLECTIONS = Object.freeze(['zone_courses', 'zone_courses_drafts']);

/** 'email' = 바꿀 대상, 'none' = 비었음, 'operator' = 역할 이름, 'other' = 그 밖 글자(실명 등 — 눈으로 볼 것) */
export const kindOf = (v) => (typeof v !== 'string' || !v.trim() ? 'none' : v.includes('@') ? 'email'
  : v.trim() === ROLE ? 'operator' : 'other');

/** 한 컬렉션 셈 — { total, email, none, operator, other } 와 바꿀 문서 ref 목록 */
export async function scan(db, name) {
  const snap = await db.collection(name).select('verified_by').get();
  const counts = { total: snap.size, email: 0, none: 0, operator: 0, other: 0 };
  const targets = [];
  for (const doc of snap.docs) {
    const kind = kindOf((doc.data() || {}).verified_by);
    counts[kind] += 1;
    if (kind === 'email') targets.push(doc.ref);
  }
  return { counts, targets };
}

function bootstrap(initializeApp, getApps, cert) {
  if (getApps().length) return;
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    console.error('FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY 가 없음 (--env-file 로 넘길 것)');
    process.exit(1);
  }
  initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
}

async function main() {
  const apply = process.argv.includes('--apply');
  const { initializeApp, getApps, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  bootstrap(initializeApp, getApps, cert);
  const db = getFirestore();
  // 미리보기·개발용 env 로 돌려 "email 0" 을 운영으로 착각하지 않게 — 프로젝트 번호는 비밀값 아님.
  console.log(`프로젝트: ${process.env.FIREBASE_PROJECT_ID}`);

  for (const name of COLLECTIONS) {
    const { counts, targets } = await scan(db, name);
    console.log(`${name}: ${JSON.stringify(counts)}`);
    if (!apply || !targets.length) continue;
    // ponytail: 하나씩 update — 코스는 수십 개뿐. 수백 개 넘으면 batch 로.
    for (const ref of targets) await ref.update({ verified_by: ROLE });
    const after = (await scan(db, name)).counts;
    console.log(`${name} 바뀐 뒤: ${JSON.stringify(after)}`);
    if (after.email) { console.error(`❌ ${name} 에 이메일이 아직 ${after.email}개`); process.exitCode = 1; }
  }
  if (!apply) console.log('보기만 — 바꾸려면 --apply.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error('실패:', e.code || e.message); process.exit(1); });
}
