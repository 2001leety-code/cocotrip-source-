// 이 폰의 알림 기록(push_subscriptions/{uid}_{폰 이름})을 읽고 쓴다.
// 첫 화면을 무겁게 하지 않게 usePushSubscription 이 쓸 때만 받는다.
import { doc, getDoc, getDocFromServer, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase.js';

const recordOf = (uid: string, phone: string) => doc(db, 'push_subscriptions', `${uid}_${phone}`);

export const saveRecord = (uid: string, phone: string, address: { endpoint: string; keys: object; vapidPublicKey: string }) =>
  setDoc(recordOf(uid, phone), {
    uid, ...address, userAgent: navigator.userAgent, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });

/** 폰 주소와 기기 이름이 없는 기록으로 덮는다. */
export const clearRecord = (uid: string, phone: string) => setDoc(recordOf(uid, phone), { uid, updatedAt: serverTimestamp() });

export const hasRecord = async (uid: string, phone: string, serverOnly?: boolean) =>
  (await (serverOnly ? getDocFromServer : getDoc)(recordOf(uid, phone))).exists();
