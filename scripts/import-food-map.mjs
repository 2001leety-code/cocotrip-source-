#!/usr/bin/env node
/**
 * 맛집·카페 지도 유료 목록 넣기 (운영자 PC, 2026-12-23).
 *
 *   node scripts/import-food-map.mjs <저장소 밖의 목록.json>            검사만 한다(기본)
 *   node scripts/import-food-map.mjs <저장소 밖의 목록.json> --apply    Firestore food_map_places 에 쓴다
 *
 * - 저장소가 공개라 목록 파일이 저장소 안에 있으면 멈춘다.
 * - 한 집이라도 칸이 잘못되면 아무것도 쓰지 않는다. 맛보기 집과 id 가 겹쳐도 멈춘다(맛보기를 내리는 live:false 만 된다).
 * - 지우지 않는다. 뺄 집은 목록에 "live": false 로 적어 다시 넣는다.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOOD_MAP_COLLECTION, foodPlaceProblems } from '../api/_shared/food-map.js';
import { FOOD_MAP_SAMPLES } from '../api/_shared/food-map-samples.js';

const [file, flag] = process.argv.slice(2);
const stop = (message) => { console.error(message); process.exit(1); };
if (!file) stop('목록 파일 주소가 필요해요.');
if (flag && flag !== '--apply') stop(`모르는 선택이에요: ${flag}`);

const path = realpathSync(resolve(file));
const fromRepo = relative(realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..')), path);
if (!fromRepo.startsWith('..') && !isAbsolute(fromRepo)) stop('유료 목록은 공개 저장소 밖에 두어야 해요.');

const places = JSON.parse(readFileSync(path, 'utf8'));
if (!Array.isArray(places) || !places.length) stop('목록이 비어 있어요.');
const ids = new Set();
const sampleIds = new Set(FOOD_MAP_SAMPLES.map((p) => p.id));
const problems = places.flatMap((p) => {
  const bad = foodPlaceProblems(p);
  if (ids.has(p.id)) bad.push('id 중복');
  if (typeof p.live !== 'boolean') bad.push('live');
  if (sampleIds.has(p.id) && p.live !== false) bad.push('맛보기 집과 id 가 같음');
  ids.add(p.id);
  return bad.length ? [`${p.id || '(id 없음)'}: ${bad.join(', ')}`] : [];
});
if (problems.length) stop(`고칠 칸이 있어요. 아무것도 쓰지 않았어요.\n${problems.join('\n')}`);
console.log(`검사 통과: ${places.length}곳 (보임 ${places.filter((p) => p.live).length}곳)`);

if (flag !== '--apply') {
  console.log('검사만 했어요. 넣으려면 --apply 를 붙이세요.');
} else {
  const { initAdminDb } = await import('../api/_shared/firebase-admin.js');
  const { FieldValue } = await import('firebase-admin/firestore');
  const db = initAdminDb('import-food-map');
  if (!db) stop('Firebase 설정값이 없어서 쓰지 못했어요.');
  const batch = db.batch();
  for (const { id, ...rest } of places) {
    batch.set(db.collection(FOOD_MAP_COLLECTION).doc(id), { ...rest, updatedAt: FieldValue.serverTimestamp() });
  }
  await batch.commit();
  console.log(`${places.length}곳을 ${db.projectId} 에 넣었어요.`);
}
