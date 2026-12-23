// 손님 정보가 있는 차터 화면을 30분 넘게 비우면 통째로 덮는다 — 같은 기기를 쓰는 다음 손님에게 앞 손님의 연락처·호텔·편명·결제 결과가 보이지 않게(2026-12-23).
//   지우지 않고 덮기만 한다: 적던 손님은 "이어서 하기"로 그대로 이어 가고, 진행 중인 결제와 24시간 보관 기한(tripExpiry)도 밑에서 그대로 돈다.
//   다른 손님은 "새로 시작하기" — 앞 손님이 로그인해 두었으면 로그아웃부터 하고(그 계정의 이름이 채워지거나 그 계정으로 예약되지 않게) 처음 화면을 연다.
//   잠그는 것은 아니다: "이어서 하기"는 누구나 누를 수 있다. 전에는 덮개 없이 바로 보였고, 적던 손님이 진행 중인 결제와 적은 것을 잃지 않는 쪽을 골랐다.
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { signOutUser } from '@/lib/firebase-auth';
import { useAuth } from '@/hooks/useAuth';

const AWAY_MS = 30 * 60 * 1000;

const TEXT: Record<string, { title: string; body: string; mine: string; other: string; otherOut: string; failed: string }> = {
  ko: {
    title: '아직 보고 계신가요?', body: '30분 넘게 움직임이 없어 적으신 내용을 가려 두었어요. 내용은 그대로 있어요.',
    mine: '제가 적던 화면이에요, 이어서 하기', other: '다른 사람이에요, 새로 시작하기', otherOut: '다른 사람이에요, 로그아웃하고 새로 시작하기', failed: '로그아웃하지 못했어요. 다시 눌러 주세요.',
  },
  en: {
    title: 'Are you still there?', body: 'Nothing happened here for over 30 minutes, so we covered the details on this screen. Nothing was lost.',
    mine: 'This is my booking, continue', other: 'I am someone else, start new', otherOut: 'I am someone else, sign out and start new', failed: 'Sign-out did not work. Please try again.',
  },
  ja: {
    title: 'まだご覧になっていますか？', body: '30分以上操作がなかったため、入力内容を隠しました。内容はそのまま残っています。',
    mine: '私の予約です。続ける', other: '別の利用者です。新しく始める', otherOut: '別の利用者です。ログアウトして新しく始める', failed: 'ログアウトできませんでした。もう一度お試しください。',
  },
  zh: {
    title: '您还在吗？', body: '页面超过30分钟没有操作，我们已遮住您填写的内容。内容仍然保留。',
    mine: '这是我的预订，继续', other: '我是其他人，重新开始', otherOut: '我是其他人，退出登录并重新开始', failed: '退出登录失败，请重试。',
  },
};

type Props = {
  /** 손님이 누구인지 알 수 있는 것이 화면에 있는가 */
  on: boolean;
  language: string;
  /** 다른 손님이 새로 시작한다 — 이 화면이 든 것과 이 화면의 저장본을 모두 버린다. */
  onStartNew: () => void;
};

export function AwayCover({ on, language, onStartNew }: Props) {
  const [covered, setCovered] = useState(false);
  if (covered && !on) setCovered(false);

  useLayoutEffect(() => {
    if (!on || covered) return;
    let last = Date.now();
    let away = false;
    const check = () => {
      if (!away && Date.now() - last > AWAY_MS) { away = true; setCovered(true); }
      return away;
    };
    // 컴퓨터가 잠들었다 깨자마자 누른 것은 덮기만 하고 밑의 단추에 닿지 않는다.
    const onPress = (e: Event) => { if (check()) { e.preventDefault(); e.stopImmediatePropagation(); } else last = Date.now(); };
    const timer = window.setInterval(check, 1_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    for (const press of ['pointerdown', 'click', 'keydown']) window.addEventListener(press, onPress, true);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      for (const press of ['pointerdown', 'click', 'keydown']) window.removeEventListener(press, onPress, true);
    };
  }, [on, covered]);

  return covered && on ? <Cover language={language} onMine={() => setCovered(false)} onStartNew={onStartNew} /> : null;
}

function Cover({ language, onMine, onStartNew }: { language: string; onMine: () => void; onStartNew: () => void }) {
  const text = TEXT[language] || TEXT.en;
  const { user } = useAuth();
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDialogElement>(null);
  // 브라우저의 맨 위 층(showModal)이라 결제 완료 창·QR 화면·PayPal 틀까지 모두 가리고, 밑의 것은 누를 수도 읽힐 수도 없다.
  const open = useCallback(() => {
    const el = box.current;
    if (!el || el.open) return;
    if (el.showModal) el.showModal();
    else el.setAttribute('open', '');
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    open();
    // 밑에 열려 있던 창은 바깥을 누르거나 Esc 를 누르면 닫힌다 → 이 화면에서 누른 것을 알리지 않는다.
    const keep = (e: Event) => e.stopPropagation();
    const noEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); } };
    el?.addEventListener('pointerdown', keep);
    el?.addEventListener('focusin', keep);
    window.addEventListener('keydown', noEscape, true);
    return () => {
      el?.removeEventListener('pointerdown', keep);
      el?.removeEventListener('focusin', keep);
      window.removeEventListener('keydown', noEscape, true);
      if (el?.open && el.close) el.close();
    };
  }, [open]);

  const startNew = async () => {
    setFailed(false);
    if (user) {
      try {
        await signOutUser();
      } catch (e) {
        console.warn('[AwayCover] sign-out failed:', e);
        setFailed(true);
        return;
      }
    }
    onStartNew();
  };

  const button = 'charter-funnel-action-secondary min-h-[48px] w-full rounded-xl border border-white/12 bg-white/[0.05] px-4 py-2 text-sm font-semibold text-white/85';
  return (
    <dialog ref={box} aria-labelledby="charter-away-title" onCancel={(e) => e.preventDefault()} onClose={open}
      className="fixed inset-0 z-[9999] m-0 h-full max-h-none w-full max-w-none border-0 p-0" style={{ background: 'var(--charter-ground, #0a0b14)', pointerEvents: 'auto' }}>
      <div className="mx-auto flex min-h-full max-w-md flex-col justify-center gap-3 px-5 py-10">
        <h2 id="charter-away-title" className="charter-funnel-heading text-xl font-bold text-white">{text.title}</h2>
        <p className="charter-funnel-body mb-2 text-sm text-white/80">{text.body}</p>
        <button type="button" onClick={onMine} className={button}>{text.mine}</button>
        <button type="button" onClick={startNew} className={button}>{user ? text.otherOut : text.other}</button>
        {failed && <p role="alert" className="charter-funnel-note text-xs text-amber-300/80">{text.failed}</p>}
      </div>
    </dialog>
  );
}
