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

  /** 알림을 허락받고 이 브라우저의 주소를 만든다. 어디에도 적지 않는다: 적는 곳은 부르는 쪽이 정한다(enable, 배차 화면). 안 되면 null. */
  const subscribe = useCallback(async () => {
    if (state === 'unsupported' || !user?.uid) return null;
    const configured = getConfiguredVapidPublicKey();
    if (!configured) {
      console.error('[push] VITE_VAPID_PUBLIC_KEY not set');
      return null;
    }
    const perm = await Notification.requestPermission();
    setState(perm as PushState);
    if (perm !== 'granted') return null;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toArrayBuffer(configured.bytes) });
    } else {
      const existingKey = getPushSubscriptionApplicationServerKeyBytes(sub.options?.applicationServerKey);
      if (!existingKey) return null;
      if (!isSameVapidPublicKey(existingKey, configured.bytes)) {
        if (await sub.unsubscribe() !== true) return null;
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toArrayBuffer(configured.bytes) });
      }
    }
    const { endpoint = '', keys = {} } = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    return { endpoint, keys, vapidPublicKey: configured.value };
  }, [state, user]);

  const enable = useCallback(async (): Promise<boolean> => {
    if (state === 'unsupported' || !user?.uid) return false;
    setBusy(true);
    try {
      const phone = await subscribe();
      if (!phone) return false;
      const subId = btoa(phone.endpoint).slice(-32);
      const [{ doc, setDoc, serverTimestamp }, { db }] = await Promise.all([
        import('firebase/firestore'), import('@/lib/firebase.js'),
      ]);
      await setDoc(doc(db, 'push_subscriptions', `${user.uid}_${subId}`), {
        uid: user.uid, endpoint: phone.endpoint, keys: phone.keys, vapidPublicKey: phone.vapidPublicKey,
        userAgent: navigator.userAgent, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      return true;
    } catch {
      console.error('[push] enable failed');
      return false;
    } finally { setBusy(false); }
  }, [state, user, subscribe]);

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

  const isEnabled = useCallback(async (options?: { serverOnly?: boolean }): Promise<boolean> => {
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
    return snap.exists();
  }, [state, user]);

  /** 이 브라우저의 알림 주소를 가리키는 이름. 배차 화면이 이 폰에서 켰는지 서버의 목록과 견준다(api/_shared/dispatch-members.js phoneIdOf). 주소가 없거나 지금 열쇠로 만든 것이 아니면 ''. */
  const phoneId = useCallback(async (): Promise<string> => {
    const configured = getConfiguredVapidPublicKey();
    if (state === 'unsupported' || !configured) return '';
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    const key = sub && getPushSubscriptionApplicationServerKeyBytes(sub.options?.applicationServerKey);
    return key && isSameVapidPublicKey(key, configured.bytes) ? btoa((sub.toJSON() as { endpoint?: string }).endpoint || '').slice(-32) : '';
  }, [state]);

  return { state, busy, enable, disable, isEnabled, subscribe, phoneId };
}
