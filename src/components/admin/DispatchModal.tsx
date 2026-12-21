import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Loader2, Send, X, Copy, MessageCircle } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/moodBookingShare';

/**
 * 배차 창 — 서버가 만든 배차 글을 고쳐서 카카오톡으로 보내고, 기사 이름을 적어 저장한다.
 * 글은 서버(`dispatch-text`)가 만든 것만 쓴다. 공유한다고 자동 저장하지 않는다.
 */
export interface DispatchModalBooking {
  id: string;
  tourName: string;
  date: string;
  driver?: string;
  driverVehicle?: string;
  dispatchMemo?: string;
  actualEndTime?: string;
  extraCost?: number;
}

interface Props {
  booking: DispatchModalBooking;
  getIdToken: () => Promise<string>;
  onClose: () => void;
}

type Notice = { kind: 'success' | 'error' | 'info'; message: string };

const API = '/api/admin-update-booking';
const INPUT = 'w-full bg-[#0a0b14] border border-gray-800 rounded-lg p-3 text-white text-base focus:outline-none focus:border-emerald-400';

async function callApi(getIdToken: () => Promise<string>, body: Record<string, unknown>) {
  const idToken = await getIdToken();
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.ok) {
    const serverMsg = typeof json?.error === 'string' ? json.error : '';
    throw new Error(serverMsg || `요청 실패 (HTTP ${res.status})`);
  }
  return json;
}

/** 고칠 수 있는 글 하나 + 카톡으로 보내기·복사. 아직 안 채운 자리("(가격)"·"(지역)"·"(내릴 곳)" 들)가 있으면 못 보낸다. */
function ShareBox({ id, label, rows, text, onChange, hint }: { id: string; label: string; rows: number; text: string; onChange: (v: string) => void; hint: string }) {
  const [notice, setNotice] = useState<string | null>(null);
  const missing = /\((가격|지역|시간|날짜|인원|상품|이름|픽업 장소|내릴 곳)\)/.exec(text)?.[1];
  const blocked = !text.trim() || Boolean(missing);

  const copyText = async () => {
    const ok = await copyTextWithFallback(text);
    setNotice(ok
      ? '글을 복사했습니다. 카톡 대화방에 붙여 넣으세요.'
      : '복사하지 못했습니다. 글 칸을 눌러 직접 복사해 주세요.');
  };

  // 누른 순간 바로 share 를 부른다 (아이폰은 await 뒤에는 공유창을 막는다 → 여기서 서버를 부르지 않는다).
  const share = async () => {
    setNotice(null);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return; // 공유창을 그냥 닫음
        // 다른 오류는 복사로 넘어간다
      }
    }
    await copyText();
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-gray-300">{label}</label>
      <textarea id={id} rows={rows} value={text} onChange={(e) => onChange(e.target.value)} className={`${INPUT} resize-y`} />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={share}
          disabled={blocked}
          className="flex-1 py-3 bg-yellow-400 hover:bg-yellow-300 disabled:opacity-50 text-black font-bold rounded-lg transition-colors flex items-center justify-center gap-2 min-h-[44px]"
        >
          <MessageCircle className="w-5 h-5" />
          카톡으로 보내기
        </button>
        <button
          type="button"
          onClick={copyText}
          disabled={blocked}
          className="px-4 py-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 rounded-lg text-white text-sm transition-colors flex items-center gap-1.5 min-h-[44px]"
        >
          <Copy className="w-4 h-4" />
          복사
        </button>
      </div>
      {missing && <p className="text-xs text-amber-300">글 속의 ({missing}) 자리를 채우면 보낼 수 있습니다.</p>}
      {notice && (
        <div role="status" className="text-sm p-3 rounded-lg border bg-emerald-500/10 border-emerald-500/30 text-emerald-300">
          {notice}
        </div>
      )}
      <p className="text-xs text-gray-400">{hint}</p>
    </div>
  );
}

export default function DispatchModal({ booking, getIdToken, onClose }: Props) {
  const [text, setText] = useState('');
  const [textState, setTextState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [textError, setTextError] = useState('');
  const [loadKey, setLoadKey] = useState(0);
  const [roomText, setRoomText] = useState('');
  const [price, setPrice] = useState('');

  const [driverName, setDriverName] = useState(booking.driver || '');
  const [driverVehicle, setDriverVehicle] = useState(booking.driverVehicle || '');
  const [dispatchMemo, setDispatchMemo] = useState(booking.dispatchMemo || '');
  const [actualEndAt, setActualEndAt] = useState(booking.actualEndTime || '');
  const [extraCost, setExtraCost] = useState(booking.extraCost ? String(booking.extraCost) : '');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<Notice | null>(null);
  const savingRef = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 부모가 다시 그려져 getIdToken 이 새 함수가 되어도 글을 다시 불러오지 않는다 (고치던 글이 지워지고 서버를 되풀이해 부른다).
  const getIdTokenRef = useRef(getIdToken);
  useEffect(() => { getIdTokenRef.current = getIdToken; }, [getIdToken]);

  // 창이 열리면(또는 다시 시도하면) 서버가 만든 배차 글을 불러온다.
  useEffect(() => {
    let cancelled = false;
    callApi(() => getIdTokenRef.current(), { orderID: booking.id, action: 'dispatch-text' })
      .then((json) => {
        if (cancelled) return;
        setText(String(json.data?.text || ''));
        setRoomText(String(json.data?.roomText || ''));
        setPrice('');
        setTextState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setTextError(err instanceof Error ? err.message : '알 수 없는 오류');
        setTextState('error');
      });
    return () => { cancelled = true; };
  }, [booking.id, loadKey]);

  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  // 가격 칸에 적으면 단체방 글의 "(가격)k무" 자리만 바꾼다 — 손으로 고친 다른 글자는 그대로.
  const changePrice = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPrice(digits);
    setRoomText((t) => t.replace(/(?:\(가격\)|\d+)k(?=[무후])/, `${digits || '(가격)'}k`));
  };

  const retryText = () => {
    setTextState('loading');
    setTextError('');
    setLoadKey((k) => k + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    const name = driverName.trim();
    if (!name) {
      setToast({ kind: 'error', message: '기사 이름을 적어 주세요.' });
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setToast(null);
    try {
      await callApi(getIdToken, {
        orderID: booking.id,
        action: 'dispatch-manual',
        driverName: name,
        driverVehicle: driverVehicle.trim() || undefined,
        dispatchMemo: dispatchMemo || undefined,
        actualEndAt: actualEndAt || undefined,
        extraCost: extraCost ? Number(extraCost) : undefined,
      });
      setToast({ kind: 'success', message: '✓ 배차를 저장했습니다' });
      closeTimer.current = setTimeout(onClose, 1500);
      // 저장이 끝난 창은 닫힐 때까지 다시 눌리지 않게 saving 을 유지한다.
    } catch (err) {
      setToast({ kind: 'error', message: `❌ 저장 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}` });
      savingRef.current = false;
      setSaving(false);
    }
  };

  const toastTone = (kind: Notice['kind']) => (kind === 'success'
    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
    : 'bg-red-500/10 border-red-500/30 text-red-300');

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[60] flex items-end md:items-center justify-center md:p-4"
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }}
        className="bg-[#12131C] border border-gray-800 md:rounded-2xl rounded-t-2xl p-5 md:p-6 w-full md:max-w-lg shadow-2xl max-h-[92vh] overflow-y-auto"
      >
        <div className="flex justify-between items-start mb-5">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Send className="w-5 h-5 text-emerald-400" />
              배차 상세 입력
            </h2>
            <p className="text-xs text-gray-400 mt-1">
              <code className="bg-[#0a0b14] px-1.5 py-0.5 rounded">{booking.id}</code>
              {' · '}{booking.tourName}{' · '}{booking.date}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-white p-1" aria-label="닫기">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 기사님께 보낼 글 둘 */}
        <div className="space-y-5 mb-5">
          {textState === 'loading' && (
            <div className="w-full bg-[#0a0b14] border border-gray-800 rounded-lg p-3 text-gray-400 text-sm flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              배차 글을 불러오는 중...
            </div>
          )}
          {textState === 'error' && (
            <div className="text-sm p-3 rounded-lg border bg-red-500/10 border-red-500/30 text-red-300 space-y-2">
              <p>배차 글을 불러오지 못했습니다: {textError}</p>
              <button type="button" onClick={retryText} className="px-3 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg text-white text-sm min-h-[44px]">
                다시 시도
              </button>
            </div>
          )}
          {textState === 'ready' && (
            <>
              <div className="space-y-2">
                <label htmlFor="dispatch-price" className="block text-sm font-medium text-gray-300">기사님 가격 <span className="text-gray-400 text-xs">(천 원 · 8만 원이면 80)</span></label>
                <input id="dispatch-price" type="text" inputMode="numeric" placeholder="80" value={price} onChange={(e) => changePrice(e.target.value)} className={INPUT} />
              </div>
              <ShareBox
                id="dispatch-room-text"
                label="단체방에 올릴 글"
                rows={4}
                text={roomText}
                onChange={setRoomText}
                hint="예약번호·호텔 이름·편명은 뺐습니다. 무 = 수수료 없음. 나중에 주는 돈이면 '후.무'로 고쳐 주세요."
              />
              <ShareBox
                id="dispatch-text"
                label="맡은 기사님께만 보낼 글"
                rows={12}
                text={text}
                onChange={setText}
                hint="전화번호·이메일 꼴은 자동으로 가리지만 다 잡지는 못합니다. 픽업·요청사항은 손님이 쓴 글이라, 번호·이름·메신저 아이디가 남아 있으면 지우고 보내 주세요. 보낸 뒤에는 아래에 기사님을 적고 저장해 주세요."
              />
            </>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dispatch-driver" className="block text-sm font-medium text-gray-300 mb-1.5">
                기사 이름 <span className="text-red-400">*</span>
              </label>
              <input id="dispatch-driver" type="text" value={driverName} onChange={(e) => setDriverName(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label htmlFor="dispatch-vehicle" className="block text-sm font-medium text-gray-300 mb-1.5">
                차량 <span className="text-gray-400 text-xs">(선택)</span>
              </label>
              <input id="dispatch-vehicle" type="text" value={driverVehicle} onChange={(e) => setDriverVehicle(e.target.value)} className={INPUT} />
            </div>
          </div>

          <div>
            <label htmlFor="dispatch-memo" className="block text-sm font-medium text-gray-300 mb-1.5">
              배차 메모 <span className="text-gray-400 text-xs">(선택 · 우리만 보는 메모)</span>
            </label>
            <textarea
              id="dispatch-memo"
              rows={3}
              placeholder="특이사항 등"
              value={dispatchMemo}
              onChange={(e) => setDispatchMemo(e.target.value)}
              className={`${INPUT} resize-none`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="dispatch-end" className="block text-sm font-medium text-gray-300 mb-1.5">
                실제 종료 시간 <span className="text-gray-400 text-xs">(운영 후)</span>
              </label>
              <input id="dispatch-end" type="datetime-local" value={actualEndAt} onChange={(e) => setActualEndAt(e.target.value)} className={INPUT} />
            </div>
            <div>
              <label htmlFor="dispatch-cost" className="block text-sm font-medium text-gray-300 mb-1.5">
                추가 비용 <span className="text-gray-400 text-xs">(원)</span>
              </label>
              <input
                id="dispatch-cost"
                type="number"
                min="0"
                step="1000"
                placeholder="톨비, 야간할증 등"
                value={extraCost}
                onChange={(e) => setExtraCost(e.target.value)}
                className={INPUT}
              />
            </div>
          </div>

          {toast && (
            <div role="alert" className={`text-sm p-3 rounded-lg border ${toastTone(toast.kind)}`}>
              {toast.message}
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-3 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 rounded-lg text-white font-medium transition-colors"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-[2] py-3 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-white font-bold transition-colors flex items-center justify-center gap-2"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              배차 저장
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
