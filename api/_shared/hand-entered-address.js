/**
 * 손으로 넣은 예약의 메일 주소가 그 손님 것인지 (2026-12-25).
 *
 * 운영자가 다른 손님의 주소를 잘못 붙여 넣으면 그 사람에게 호텔과 기사님 번호가 간다. 그래서 손님이 직접 쓴 기록과 맞을 때만 보낸다:
 * 사이트 문의(charter_inquiries)에 같은 주소가 있고 이름도 같다. 맞는 기록이 없으면 보내지 않고 운영자에게 직접 알려 달라고 한다.
 */
const SCAN = 20;

/** 이름 견주기: 대소문자·띄어쓰기·성과 이름 순서는 보지 않는다. */
const nameKey = (name) => (typeof name === 'string' ? name : '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{M}]+/u).filter(Boolean).sort().join(' ');

/** @returns {Promise<boolean>} 조회가 실패하면 던진다 — 모르는 것을 맞다고 하지 않는다. */
export async function isGuestsOwnAddress(db, email, name) {
  const want = nameKey(name);
  if (!email || want.length < 2) return false;
  const snap = await db.collection('charter_inquiries').where('email', '==', email).limit(SCAN).get();
  return snap.docs.some((doc) => nameKey(doc.data().name) === want);
}
