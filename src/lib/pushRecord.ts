// 이 폰의 알림 기록(push_subscriptions/{uid}_{폰 이름})을 읽고 쓴다.
// 첫 화면을 무겁게 하지 않게 usePushSubscription 과 마이페이지가 쓸 때만 받는다.
import { doc, getDoc, getDocFromServer, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase.js';
import { phoneName } from '@/lib/pushSubscriptionKey';

const recordOf = (uid: string, phone: string) => doc(db, 'push_subscriptions', `${uid}_${phone}`);

export const saveRecord = (uid: string, phone: string, address: { endpoint: string; keys: object; vapidPublicKey: string }) =>
  setDoc(recordOf(uid, phone), {
    uid, ...address, userAgent: navigator.userAgent, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });

/** 폰 주소와 기기 이름이 없는 기록으로 덮는다. */
export const clearRecord = (uid: string, phone: string) => setDoc(recordOf(uid, phone), { uid, updatedAt: serverTimestamp() });

/** 주소를 비운 기록은 꺼진 것이다. */
export const hasRecord = async (uid: string, phone: string, serverOnly?: boolean) =>
  Boolean((await (serverOnly ? getDocFromServer : getDoc)(recordOf(uid, phone))).data()?.endpoint);

const thisPhone = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();

/** 이 손님이 이 브라우저로 일정 완성 알림을 받고 있나. 예전 열쇠로 켠 주소도 끌 수 있게 열쇠는 보지 않는다. */
export async function isGuestAlertOn(uid: string): Promise<boolean> {
  const sub = await thisPhone();
  return Boolean(sub) && hasRecord(uid, phoneName(sub!), true);
}

/**
 * 일정 완성 알림만 끈다. 브라우저의 알림 주소는 그대로 둔다: 같은 주소로 배차 알림을 받는 기사님이 있다(DriverHome.tsx).
 * 서버는 주소가 없는 기록에는 보내지 않는다(api/_send-push.js). 서버가 받았을 때만 꺼졌다고 한다.
 */
export async function stopGuestAlerts(uid: string, waitMs = 10_000): Promise<void> {
  const sub = await thisPhone();
  if (!sub) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), waitMs); });
  try { await Promise.race([clearRecord(uid, phoneName(sub)), late]); } finally { clearTimeout(timer); }
}
