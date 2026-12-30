/** 알림을 받을 이 브라우저의 주소. 어디에도 적지 않는다: 적는 곳은 부르는 쪽이 정한다(usePushSubscription, 배차 화면, 예약 손님 메신저). */
import {
  getConfiguredVapidPublicKey,
  getPushSubscriptionApplicationServerKeyBytes,
  isSameVapidPublicKey,
  phoneName,
  toArrayBuffer,
} from '@/lib/pushSubscriptionKey';

export type PhoneAddress = { endpoint: string; keys: { p256dh?: string; auth?: string }; vapidPublicKey: string };

/** 허락을 묻고 주소를 만든다. 단추를 누른 그 순간에만 부른다(아이폰의 규칙). 안 되면 null. */
export async function askForPhone(onPermission: (permission: NotificationPermission) => void = () => {}): Promise<PhoneAddress | null> {
  const configured = getConfiguredVapidPublicKey();
  if (!configured) {
    console.error('[push] VITE_VAPID_PUBLIC_KEY not set');
    return null;
  }
  const permission = await Notification.requestPermission();
  onPermission(permission);
  if (permission !== 'granted') return null;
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
  return addressOf(sub, configured.value);
}

const addressOf = (sub: PushSubscription, vapidPublicKey: string): PhoneAddress => {
  const { endpoint = '', keys = {} } = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint, keys, vapidPublicKey };
};

/** 이미 만든 주소. 허락을 묻지 않는다. 없거나 지금 열쇠로 만든 것이 아니면 null. */
export async function currentPhone(): Promise<(PhoneAddress & { id: string }) | null> {
  const configured = getConfiguredVapidPublicKey();
  if (!configured || !phoneAlertsSupported()) return null;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  const key = sub && getPushSubscriptionApplicationServerKeyBytes(sub.options?.applicationServerKey);
  return sub && key && isSameVapidPublicKey(key, configured.bytes) ? { ...addressOf(sub, configured.value), id: phoneName(sub) } : null;
}

export const phoneAlertsSupported = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
