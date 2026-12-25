// usePushSubscription — Web Push 권한 요청 + Service Worker subscribe + Firestore 저장.
// Cocotrip plan-ready 알림용. iOS 16.4+ 는 PWA 홈 화면 추가 후에만 동작.
import { useState, useCallback } from 'react';
import { useAuth } from './useAuth';
import {
  getConfiguredVapidPublicKey,
  getPushSubscriptionApplicationServerKeyBytes,
  isSameVapidPublicKey,
  toArrayBuffer,
} from '@/lib/pushSubscriptionKey';

type PushState = 'unsupported' | 'denied' | 'default' | 'granted';

function initialPushState(): PushState {
  if (typeof window === 'undefined') return 'default';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return Notification.permission as PushState;
}

export function usePushSubscription() {
  const { user } = useAuth();
  const [state, setState] = useState<PushState>(initialPushState);
  const [busy, setBusy] = useState(false);

  /** dispatchOnly = 배차 화면(/driver)에서 켰다. 초대가 끝나면 서버가 이 주소를 지운다. 이 폰에서 사이트의 다른 알림도 켰으면 그 주소는 두고 배차도 받는다고만 적는다(dispatchToo). 어느 쪽을 먼저 켜도 같다. */
  const enable = useCallback(async (options?: { dispatchOnly?: boolean }): Promise<boolean> => {
    if (state === 'unsupported' || !user?.uid) return false;
    const configured = getConfiguredVapidPublicKey();
    if (!configured) {
      console.error('[push] VITE_VAPID_PUBLIC_KEY not set');
      return false;
    }
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setState(perm as PushState);
      if (perm !== 'granted') return false;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toArrayBuffer(configured.bytes) });
      } else {
        const existingKey = getPushSubscriptionApplicationServerKeyBytes(sub.options?.applicationServerKey);
        if (!existingKey) return false;
        if (!isSameVapidPublicKey(existingKey, configured.bytes)) {
          if (await sub.unsubscribe() !== true) return false;
          sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toArrayBuffer(configured.bytes) });
        }
      }
      const subJson = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const endpoint = subJson.endpoint || '';
      const subId = btoa(endpoint).slice(-32);
      const [{ doc, getDoc, setDoc, serverTimestamp }, { db }] = await Promise.all([
        import('firebase/firestore'), import('@/lib/firebase.js'),
      ]);
      const reference = doc(db, 'push_subscriptions', `${user.uid}_${subId}`);
      // 앞서 켠 것을 읽고 적는다. 사이트의 알림을 켜면서 이 폰에서 받던 배차 알림을 끄지 않게
      const before = await getDoc(reference);
      const old = before.exists() ? before.data() : null;
      const dispatchOnly = !!options?.dispatchOnly && (!old || old.dispatchOnly === true);
      const dispatchToo = !dispatchOnly && (!!options?.dispatchOnly || old?.dispatchOnly === true || old?.dispatchToo === true);
      await setDoc(reference, {
        uid: user.uid, endpoint, keys: subJson.keys || {}, vapidPublicKey: configured.value,
        userAgent: navigator.userAgent, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...(dispatchOnly ? { dispatchOnly } : dispatchToo ? { dispatchToo } : {}),
      });
      return true;
    } catch {
      console.error('[push] enable failed');
      return false;
    } finally { setBusy(false); }
  }, [state, user]);

  const disable = useCallback(async (): Promise<boolean> => {
    if (!user?.uid) return false;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const subId = btoa((sub.toJSON() as { endpoint?: string }).endpoint || '').slice(-32);
        const [{ doc, deleteDoc }, { db }] = await Promise.all([
          import('firebase/firestore'), import('@/lib/firebase.js'),
        ]);
        await deleteDoc(doc(db, 'push_subscriptions', `${user.uid}_${subId}`));
        await sub.unsubscribe();
      }
      return true;
    } catch (err) {
      console.error('[push] disable failed', err);
      return false;
    } finally { setBusy(false); }
  }, [user]);

  /** 배차 화면에서만 켠 폰은 다른 화면에는 꺼진 것으로 보인다 — 거기서 켜면 배차도 함께 받는 폰(dispatchToo)이 되어 초대가 끝나도 주소는 남고 배차만 꺼진다. */
  const isEnabled = useCallback(async (options?: { serverOnly?: boolean; forDispatch?: boolean }): Promise<boolean> => {
    const configured = getConfiguredVapidPublicKey();
    if (!configured) return false;
    const permission = typeof Notification !== 'undefined' ? Notification.permission : state;
    if (permission !== 'granted' || !user?.uid) return false;
    const reg = options?.serverOnly ? await navigator.serviceWorker.getRegistration() : await navigator.serviceWorker.ready;
    if (!reg) return false;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return false;
    const existingKey = getPushSubscriptionApplicationServerKeyBytes(sub.options?.applicationServerKey);
    if (!existingKey || !isSameVapidPublicKey(existingKey, configured.bytes)) return false;
    const subId = btoa((sub.toJSON() as { endpoint?: string }).endpoint || '').slice(-32);
    const [{ doc, getDoc, getDocFromServer }, { db }] = await Promise.all([
      import('firebase/firestore'), import('@/lib/firebase.js'),
    ]);
    const reference = doc(db, 'push_subscriptions', `${user.uid}_${subId}`);
    const snap = options?.serverOnly ? await getDocFromServer(reference) : await getDoc(reference);
    if (!snap.exists()) return false;
    const { dispatchOnly, dispatchToo } = snap.data();
    return options?.forDispatch ? dispatchOnly === true || dispatchToo === true : dispatchOnly !== true;
  }, [state, user]);

  /** 이 폰의 알림 주소 문서 이름에서 계정 번호 뒤쪽. 배차 알림만 끌 때 서버에 준다(api/driver-home.js). 알림을 켠 적이 없으면 ''. */
  const phoneId = useCallback(async (): Promise<string> => {
    if (state === 'unsupported') return '';
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    return sub ? btoa((sub.toJSON() as { endpoint?: string }).endpoint || '').slice(-32) : '';
  }, [state]);

  return { state, busy, enable, disable, isEnabled, phoneId };
}
