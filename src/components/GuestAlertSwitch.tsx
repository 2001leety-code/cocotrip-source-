/**
 * 마이페이지의 "일정 완성 알림" 스위치 (2026-12-27).
 * 8월에 손님 화면에서 내려받기 단추가 빠지며 이 스위치도 사라져, 그전에 켠 손님이 끌 곳이 없었다.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { usePushSubscription } from '@/hooks/usePushSubscription';

/**
 * 새로 켜기는 아직 열지 않는다: 켜면 알림을 받을 주소를 받는데, 처리방침(src/pages/Privacy.tsx)에 손님 알림 주소가 없다.
 * 처리방침에 넣고 시행한 뒤 true 로 바꾼다. 그전까지는 켜 둔 폰에만 보이고 끄기만 된다.
 */
export const GUESTS_CAN_TURN_ON = false;

const COPY = {
  ko: { label: '일정 완성 알림', on: '켜짐', off: '꺼짐', onHint: '여행 일정이 다 되면 이 폰으로 알려 드려요.', offHint: '이 폰으로는 알림이 가지 않아요.', failed: '바꾸지 못했어요. 다시 눌러 주세요.' },
  en: { label: 'Itinerary alerts', on: 'On', off: 'Off', onHint: 'We alert this device when your itinerary is ready.', offHint: 'No alerts are sent to this device.', failed: 'That did not work. Please try again.' },
  ja: { label: '旅程完成のお知らせ', on: 'オン', off: 'オフ', onHint: '旅程が完成したら、この端末にお知らせします。', offHint: 'この端末にはお知らせが届きません。', failed: '変更できませんでした。もう一度お試しください。' },
  zh: { label: '行程完成提醒', on: '已开启', off: '已关闭', onHint: '行程完成后，我们会提醒这台设备。', offHint: '这台设备不会收到提醒。', failed: '未能更改，请重试。' },
} as const;

type Language = keyof typeof COPY;

export function GuestAlertRow({ language, on, busy = false, locked = false, failed = false, onToggle }: {
  language: Language; on: boolean; busy?: boolean; locked?: boolean; failed?: boolean; onToggle: () => void;
}) {
  const copy = COPY[language];
  const Icon = on ? Bell : BellOff;
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={copy.label} aria-describedby="guest-alert-hint"
      disabled={busy || locked} onClick={onToggle} className="mypage-editorial-nav-item mypage-editorial-alert">
      <Icon aria-hidden />
      <span className="mypage-editorial-nav-item-label">
        {copy.label}
        <span id="guest-alert-hint" role="status" className="mypage-editorial-alert-hint">{failed ? copy.failed : on ? copy.onHint : copy.offHint}</span>
      </span>
      <span className="mypage-editorial-alert-state" aria-hidden>{on ? copy.on : copy.off}</span>
      <span className="mypage-editorial-alert-track" aria-hidden />
    </button>
  );
}

export function GuestAlertSwitch({ language, canTurnOn = GUESTS_CAN_TURN_ON }: { language: Language; canTurnOn?: boolean }) {
  const { state, busy, enable, disable, isEnabled } = usePushSubscription();
  const [on, setOn] = useState<boolean | null>(null); // null = 아직 모르거나 보일 것이 없음
  const [failed, setFailed] = useState(false);
  const touched = useRef(false); // 누른 뒤에 늦게 온 확인이 스위치를 되돌리지 않게

  useEffect(() => {
    if (touched.current || state === 'unsupported' || state === 'denied') return;
    let live = true;
    const show = (enabled: boolean) => { if (live && !touched.current && (enabled || canTurnOn)) setOn(enabled); };
    if (state !== 'granted') { show(false); return () => { live = false; }; }
    isEnabled().then(show, () => { /* 확인하지 못하면 켜졌다고도 꺼졌다고도 하지 않는다 */ });
    return () => { live = false; };
  }, [state, isEnabled, canTurnOn]);

  if (on === null) return null;
  const toggle = async () => {
    touched.current = true;
    setFailed(false);
    if (await (on ? disable() : enable())) setOn(!on); else setFailed(true);
  };
  return <GuestAlertRow language={language} on={on} busy={busy} locked={!on && !canTurnOn} failed={failed} onToggle={() => { void toggle(); }} />;
}
