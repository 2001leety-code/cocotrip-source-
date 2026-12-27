/**
 * 마이페이지의 "일정 완성 알림" 끄기 (2026-12-27).
 * 8월에 손님 화면에서 내려받기 단추가 빠지며 스위치도 사라져, 그전에 켠 손님이 끌 곳이 없었다.
 *
 * 켜 둔 브라우저에만 보이고 끄기만 된다. 새로 켜면 알림을 받을 주소를 받는데 처리방침(src/pages/Privacy.tsx)에
 * 손님 알림 주소가 없다. 켜기는 처리방침에 넣고 시행한 뒤에 더한다.
 */
import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';

const COPY = {
  ko: { label: '일정 완성 알림', on: '켜짐', off: '꺼짐', onHint: '여행 일정이 다 되면 알려 드려요. 끄면 아직은 다시 켤 수 없어요.', offHint: '이 브라우저로는 일정 알림을 더 보내지 않아요.', failed: '끄지 못했어요. 다시 눌러 주세요.' },
  en: { label: 'Itinerary alerts', on: 'On', off: 'Off', onHint: 'We alert you when your itinerary is ready. Once off, they cannot be turned back on yet.', offHint: 'We no longer send itinerary alerts to this browser.', failed: 'Could not turn it off. Please try again.' },
  ja: { label: '旅程完成のお知らせ', on: 'オン', off: 'オフ', onHint: '旅程が完成したらお知らせします。オフにすると、今のところ再びオンにはできません。', offHint: 'このブラウザには旅程のお知らせを送りません。', failed: 'オフにできませんでした。もう一度お試しください。' },
  zh: { label: '行程完成提醒', on: '已开启', off: '已关闭', onHint: '行程完成后会提醒您。关闭后暂时无法重新开启。', offHint: '不再向此浏览器发送行程提醒。', failed: '未能关闭，请重试。' },
} as const;

type Language = keyof typeof COPY;

export function GuestAlertRow({ language, on, busy = false, failed = false, onTurnOff }: {
  language: Language; on: boolean; busy?: boolean; failed?: boolean; onTurnOff: () => void;
}) {
  const copy = COPY[language];
  const Icon = on ? Bell : BellOff;
  const hint = failed ? copy.failed : on ? copy.onHint : copy.offHint;
  return (
    <>
      <button type="button" role="switch" aria-checked={on} aria-label={copy.label} aria-describedby="guest-alert-hint"
        aria-disabled={busy || !on} onClick={() => { if (on && !busy) onTurnOff(); }} className="mypage-editorial-nav-item mypage-editorial-alert">
        <Icon aria-hidden />
        <span className="mypage-editorial-nav-item-label">
          {copy.label}
          <span id="guest-alert-hint" className="mypage-editorial-alert-hint">{hint}</span>
        </span>
        <span className="mypage-editorial-alert-state" aria-hidden>{on ? copy.on : copy.off}</span>
        <span className="mypage-editorial-alert-track" aria-hidden />
      </button>
      {/* 스위치 안의 글이 바뀐 것은 화면 읽기 프로그램이 읽지 않는다 */}
      <span role="status" className="sr-only">{failed || !on ? hint : ''}</span>
    </>
  );
}

const records = () => import('@/lib/pushRecord');

/** 계정이 바뀌면 새로 만든다: 부르는 쪽이 key={uid} 를 준다. */
export function GuestAlertSwitch({ uid, language }: { uid: string; language: Language }) {
  const [on, setOn] = useState<boolean | null>(null); // null = 켜졌는지 모르거나 켠 적이 없다
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    records().then(({ isGuestAlertOn }) => isGuestAlertOn(uid))
      .then((enabled) => { if (live && enabled) setOn(true); }, () => { /* 확인하지 못하면 아무 말도 하지 않는다 */ });
    return () => { live = false; };
  }, [uid]);

  if (on === null) return null;
  const turnOff = async () => {
    setBusy(true); setFailed(false);
    try { await (await records()).stopGuestAlerts(uid); setOn(false); } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <GuestAlertRow language={language} on={on} busy={busy} failed={failed} onTurnOff={() => { void turnOff(); }} />;
}
