import { useState, useEffect, useMemo, useRef, type ChangeEvent } from 'react';
import { TrendingUp, TrendingDown, DollarSign, Receipt, Edit3, Check, Loader2, ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react';
import { collection, query, where, doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
// 손익 산수(매출/비용/순이익/마진/환율)는 순수 함수로 추출 — byte-identical (test/admin-financial-coverage).
import { type CostRow, EMPTY_COST, enrichBooking, paidUnknown, summarizeSettlement, needsRate } from '@/lib/profitSettlement';
import { AMOUNT_UNKNOWN } from '@/lib/booksRate';
import { adminErrorText } from '@/lib/adminErrorText';
import { LoadFailed } from '@/components/admin/LoadFailed';
import { StaleNote } from '@/components/admin/StaleNote';
import { ShortProfit } from '@/components/short/ShortProfit';
import { joinLive, readConfirmed, watchFresh, type LiveState } from '@/lib/watchFresh';
import { isClosedBooking, shownStatus } from '../../../api/_shared/admin-cancelled.js';
import { kstDatePlusDays } from '@/lib/bookingDateChange';
import { paidMethodText, paidReceiptState, receiptState } from '../../../api/_shared/hand-amount.js';
import { balanceKRW, dueKRW, paidInWon, recordedUSD } from '../../../api/_shared/booking-amount.js';

export interface BookingRow {
  bookingId: string;
  tourName: string;
  date: string;
  customer: string;
  tourPriceUSD: number;
  // 회계 엑셀(거래일 환율 기준)용 — capture 시점 저장값 (PR #425). 구버전 booking 은 미보유 가능.
  capturedExchangeRate?: number;
  amountKRW?: number;
  /** 받은 돈이 어디에도 안 적혔다. tourPriceUSD 는 0 이지만 0원이라는 뜻이 아니다 */
  paidUnknown?: boolean;
  /** 원화로만 적힌 예약. 달러 칸에 $0 이라고 하지 않는다 */
  wonOnly?: boolean;
  /** 만나는 날 원화로 받는 잔금과, 그 가운데 아직 안 받은 것. 잔금은 매출에 들어 있다 */
  balanceKRW: number;
  dueKRW: number;
  balanceMethod: string;
  cashReceipt: string;
  paidReceipt: string;
  paidOnIsEntry: boolean;
  balancePaidAtMs: number;
  status?: string;
  paymentMethod?: string;
  closed: boolean; // 취소·전액 환불. 매출은 0원이고, 운영자가 적어 둔 금액이 있을 때만 줄을 보인다
}

function formatYM(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return formatYM(d);
}

/** 결제한 때의 원화가 없는 예약인데 오늘 환율도 못 받았다. 틀린 원화 대신 보인다. */
const RATE_NEEDED = '환율 필요';

/** 고치는 사이 같은 칸이 다른 곳에서 바뀌었다. */
class CostChangedElsewhere extends Error {}

export default function ProfitSettlement({ short = false }: { short?: boolean }) {
  const { user } = useAuth();
  // 실제 환율(아래 useEffect 가 /api/exchange-rate 로 채움). 0 = 아직 모름. 지어낸 값으로 채우지 않는다.
  const [exchangeRate, setExchangeRate] = useState(0);
  const [rateSource, setRateSource] = useState<string | null>(null);
  const [rateDay, setRateDay] = useState('');
  const [rateAsked, setRateAsked] = useState(false); // 물어본 답이 왔는가. 오기 전에는 '못 받았다' 고 하지 않는다
  const [exporting, setExporting] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Partial<CostRow>>({}); // 건드린 칸만 담는다. 나머지 칸은 늘 방금 읽은 값을 보인다
  const [editBase, setEditBase] = useState<Partial<CostRow>>({}); // 그 칸을 처음 건드릴 때 보이던 값. 저장할 때 서버 값과 견준다
  const [saving, setSaving] = useState(false);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [bookingState, setBookingState] = useState<LiveState>('checking');
  const [costs, setCosts] = useState<Map<string, CostRow>>(new Map());
  // 비용을 서버에서 확인한 예약 번호. 비용을 못 읽은 예약을 '비용 0' 으로 계산하면 순이익이 부풀고, 그대로 회계 엑셀에 들어간다.
  const [costIds, setCostIds] = useState<ReadonlySet<string>>(new Set());
  const [costsFailed, setCostsFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 7)); // 투어 날짜와 같은 한국 달력의 이번 달
  const monthShown = useRef(month);
  useEffect(() => { monthShown.current = month; }, [month]);
  const [requestedMonth, setRequestedMonth] = useState(month);
  if (requestedMonth !== month) {
    setRequestedMonth(month);
    setLoadedMonth(null);
    setBookings([]); // 지난번에 보던 달의 예약이 새 달 이름 아래에 남지 않게 한다
    setBookingState('checking');
    setCostIds(new Set()); // 다시 돌아온 달의 비용도 새로 읽어 확인한다. 그사이 다른 기기에서 고쳤을 수 있다
    setCostsFailed(false);
    setError(null);
    setEditingId(null);
  }
  const loading = loadedMonth !== month;

  // 실제 환율 — 매출 화면과 같은 값(api/_exchange-rate.js getBooksRate). 아래 칸에서 손으로 바꿀 수 있다.
  // 못 받으면 0 으로 둔다. 환율이 필요한 예약이 있으면 합계 대신 '환율 필요' 를 보이고 회계 엑셀을 잠근다.
  useEffect(() => {
    if (!user) return;
    let alive = true;
    (async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/exchange-rate', { headers: { Authorization: `Bearer ${idToken}` } });
        if (!res.ok) return;
        const data = await res.json();
        if (alive && Number.isFinite(data?.krwPerUsd) && data.krwPerUsd > 0) {
          setExchangeRate(data.krwPerUsd);
          setRateSource(typeof data.source === 'string' ? data.source : 'live');
          if (data.fetchedAt) setRateDay(new Date(data.fetchedAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' }));
        }
      } catch (err) {
        console.error('[ProfitSettlement] exchange rate fetch failed:', err);
      } finally {
        if (alive) setRateAsked(true);
      }
    })();
    return () => { alive = false; };
  }, [user]);

  // bookings 실시간
  useEffect(() => {
    const monthStart = `${month}-01`;
    const monthEnd = shiftMonth(month, 1) + '-01';

    const q = query(
      collection(db, 'bookings'),
      where('tourDate', '>=', monthStart),
      where('tourDate', '<', monthEnd),
    );
    const unsub = watchFresh(
      q,
      (snap) => {
        const list: BookingRow[] = [];
        snap.forEach((d) => {
          const data = d.data();
          const closed = isClosedBooking(data);
          const usd = recordedUSD(data);
          list.push({
            bookingId: d.id,
            tourName: data.productType || '예약',
            date: (data.tourDate || '').slice(0, 10),
            customer: data.bookerName || data.payerName || data.userEmail || '-',
            tourPriceUSD: closed || usd === null || paidInWon(data) ? 0 : usd, // 돌려준 돈은 매출이 아니다. 원화로 받은 돈은 amountKRW 가 진짜 금액이다
            wonOnly: !closed && (usd === null || paidInWon(data)),
            balanceKRW: closed ? 0 : balanceKRW(data),
            dueKRW: closed ? 0 : dueKRW(data),
            balanceMethod: String(data.balancePaidMethod || ''),
            balancePaidAtMs: closed ? 0 : Number(data.balancePaidAtMs) || 0,
            paidReceipt: closed ? '' : paidReceiptState(data),
            paidOnIsEntry: Boolean(data.quoteId),
            cashReceipt: closed ? '' : receiptState(data),
            paidUnknown: !closed && usd === null && !(Number(data.amountKRW) > 0),
            // 회계 엑셀용 거래일 환율/원화 (capturePaypalOrder.js 저장값, PR #425). 없으면 export 가 현재 환율로 추정.
            capturedExchangeRate: Number(data.capturedExchangeRate) || undefined,
            amountKRW: closed ? undefined : Number(data.amountKRW) || undefined,
            status: shownStatus(data),
            paymentMethod: data.createdBy === 'admin' && !data.quoteId ? paidMethodText(data) : data.paymentMethod || 'PayPal', // 직접 넣은 예약은 PayPal 이라고 짐작하지 않는다
            closed,
          });
        });
        list.sort((a, b) => (a.date < b.date ? 1 : -1));
        setBookings(list);
        setCostIds(new Set()); // 예약이 바뀌면 비용도 다시 읽는다. 그 답이 올 때까지 앞서 읽은 비용으로 계산하지 않는다
        setError(null);
        setLoadedMonth(month);
      },
      setBookingState,
      (err) => {
        console.error('[ProfitSettlement] bookings listen error:', err);
        setError(adminErrorText(err));
        setLoadedMonth(month);
      },
    );
    return () => unsub();
  }, [month, reloadKey]);

  // booking_costs 1회 fetch (편집 시 별도 쓰기로 갱신)
  useEffect(() => {
    if (bookings.length === 0) return;
    const ids = bookings.map((b) => b.bookingId);
    if (ids.length === 0) return;
    // Firestore 'in' 쿼리는 30개 제한 — 청크 분할
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));

    let cancelled = false;
    Promise.all(
      chunks.map((chunk) =>
        readConfirmed(query(collection(db, 'booking_costs'), where('__name__', 'in', chunk)))
      ),
    ).then((snaps) => {
      if (cancelled) return;
      const next = new Map<string, CostRow>();
      snaps.forEach((snap) => {
        snap.forEach((d) => {
          const data = d.data() as Partial<CostRow>;
          next.set(d.id, {
            overtimeKRW: data.overtimeKRW || 0,
            driverFee: data.driverFee || 0,
            fuelCost: data.fuelCost || 0,
            tollCost: data.tollCost || 0,
            parkingCost: data.parkingCost || 0,
            mealCost: data.mealCost || 0,
            otherCost: data.otherCost || 0,
          });
        });
      });
      setCosts(next);
      setCostIds(new Set(ids));
      setCostsFailed(false);
    }).catch((err) => {
      console.error('[ProfitSettlement] costs load error:', err);
      if (cancelled) return;
      setCostIds(new Set()); // 앞서 확인한 값도 지금 값인지 모른다
      setCostsFailed(true);
    });
    return () => { cancelled = true; };
  }, [bookings, reloadKey]);

  const costState: LiveState = bookings.every((b) => costIds.has(b.bookingId)) ? 'live' : costsFailed ? 'failed' : 'checking';
  const allState = joinLive(bookingState, costState);
  const shown = (state: LiveState, value: string) => (state === 'live' ? value : state === 'failed' ? '확인 실패' : '확인 중');
  const retry = () => { setError(null); setCostsFailed(false); setCostIds(new Set()); if (bookingState === 'failed') { setBookingState('checking'); setLoadedMonth(null); } setReloadKey((key) => key + 1); };

  // 운행을 마치고 기사비까지 적은 뒤 전액 환불하면 매출은 사라져도 이미 쓴 돈은 남는다. 화면과 회계 엑셀이 같은 줄을 쓴다.
  const rows = useMemo(
    () => bookings.filter((b) => !b.closed || Object.values(costs.get(b.bookingId) || EMPTY_COST).some((won) => won !== 0)),
    [bookings, costs],
  );
  // 추가 요금은 받은 돈(매출)이라 돌려준 예약에서는 0원으로 센다. 적어 둔 값은 지우지 않는다(수정을 누르면 보인다).
  const counted = useMemo(() => {
    const out = new Map(costs);
    for (const b of rows) if (b.closed) out.set(b.bookingId, { ...(costs.get(b.bookingId) || EMPTY_COST), overtimeKRW: 0 });
    return out;
  }, [rows, costs]);

  const enriched = useMemo(() => {
    return rows.map((b) => {
      const c = counted.get(b.bookingId) || EMPTY_COST;
      // Bug #16 fix: 거래시점 KRW(amountKRW) 또는 거래시점 환율(capturedExchangeRate) 우선 사용.
      // 현재 라이브 환율(exchangeRate)은 두 값 모두 없는 구버전 booking 에만 폴백으로 사용됨.
      return { ...b, ...c, ...enrichBooking(b.tourPriceUSD, c, exchangeRate, b.amountKRW, b.capturedExchangeRate, b.balanceKRW) };
    });
  }, [rows, counted, exchangeRate]);

  const { totalRev, totalCost } = summarizeSettlement(enriched);
  const priced = enriched.filter((row) => !paidUnknown(row)); // 순이익과 마진은 받은 돈을 아는 예약으로만
  const { totalProfit, avgMargin } = summarizeSettlement(priced);
  const unknownCount = enriched.length - priced.length;
  const unknownNote = bookingState === 'live' && unknownCount > 0 ? `받은 돈이 안 적힌 예약 ${unknownCount}건은 순이익과 마진에서 뺐어요. 회계 엑셀에도 금액 모름으로 적혀요.` : null;
  const leftWord = bookingState === 'live' && unknownCount > 0 ? ` (${unknownCount}건 뺌)` : '';
  /** 받은 돈을 아는 예약이 하나도 없다. 매출과 순이익을 0원이라고 하지 않는다. */
  const noneKnown = unknownCount > 0 && !priced.some((row) => !row.closed);
  const noRate = !(exchangeRate > 0);
  const wonUnknown = noRate && rows.some(needsRate);
  // 회계 엑셀은 결제한 때의 환율이 없는 예약을 지금 환율로 어림한다(accountingExport.ts).
  const exportLocked = noRate && rows.some((b) => b.tourPriceUSD > 0 && !((b.capturedExchangeRate || 0) > 0));

  function startEdit(bookingId: string) {
    setEditBase({});
    setEditDraft({});
    setEditingId(bookingId);
  }

  function editCell(key: keyof CostRow, before: number, value: number) {
    setEditBase((base) => (key in base ? base : { ...base, [key]: before }));
    setEditDraft((edits) => ({ ...edits, [key]: value }));
  }

  async function saveCosts(bookingId: string) {
    if (costState !== 'live') return;
    // 바꾼 칸만 적는다. 통째로 적으면 그사이 다른 기기에서 고친 다른 칸을 옛 값으로 덮는다.
    const changed = Object.fromEntries(Object.entries(editDraft).filter(([key, value]) => value !== editBase[key as keyof CostRow])) as Partial<CostRow>;
    if (Object.keys(changed).length === 0) { setEditingId(null); return; }
    setSaving(true);
    try {
      const ref = doc(db, 'booking_costs', bookingId);
      await runTransaction(db, async (tx) => {
        // 고치기를 연 뒤 다른 기기에서 같은 칸을 바꿨으면 덮지 않는다. 옛 값을 보고 더하거나 뺀 숫자다.
        const saved = (await tx.get(ref)).data() as Partial<CostRow> | undefined;
        if ((Object.keys(changed) as (keyof CostRow)[]).some((key) => (saved?.[key] || 0) !== editBase[key])) throw new CostChangedElsewhere();
        tx.set(ref, { ...changed, updatedAt: serverTimestamp() }, { merge: true });
      });
      setCosts((prev) => new Map(prev).set(bookingId, { ...(prev.get(bookingId) || EMPTY_COST), ...changed })); // 저장하는 사이 달을 넘겼어도 새 달의 비용을 덮지 않는다
      setEditingId((open) => (open === bookingId ? null : open));
    } catch (err) {
      console.error('[ProfitSettlement] save error:', err);
      if (err instanceof CostChangedElsewhere) {
        setEditingId((open) => (open === bookingId ? null : open));
        if (monthShown.current === month) retry(); // 그사이 다른 달로 넘어갔으면 그 달을 건드리지 않는다
        alert('그 사이 다른 곳에서 비용이 바뀌어 저장하지 않았습니다. 지금 값을 확인하고 다시 고쳐 주세요.');
        return;
      }
      alert('저장 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setSaving(false);
    }
  }

  const kpis = [
    { label: '총 매출', value: noneKnown && !totalRev ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : shown(bookingState, `${totalRev.toLocaleString()}원`), icon: DollarSign, color: 'text-blue-400', bg: 'bg-blue-400/10' },
    { label: '총 비용', value: shown(allState, `${totalCost.toLocaleString()}원`), icon: Receipt, color: 'text-orange-400', bg: 'bg-orange-400/10' },
    { label: `순이익${leftWord}`, value: noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : shown(allState, `${totalProfit.toLocaleString()}원`), icon: totalProfit >= 0 ? TrendingUp : TrendingDown, color: totalProfit >= 0 ? 'text-emerald-400' : 'text-red-400', bg: totalProfit >= 0 ? 'bg-emerald-400/10' : 'bg-red-400/10' },
    { label: `평균 마진율${leftWord}`, value: noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : shown(allState, `${avgMargin}%`), icon: TrendingUp, color: 'text-purple-400', bg: 'bg-purple-400/10' },
  ];

  const exportButton = (
    <button
      onClick={async () => {
        if (rows.length === 0 || exporting || saving || exportLocked || allState !== 'live') return; // 저장이 끝나기 전에 만들면 고친 비용이 빠진 자료가 나간다
        setExporting(true);
        try {
          const { exportAccountingXlsx } = await import('./accountingExport');
          await exportAccountingXlsx(
            rows.map((b) => ({
              bookingId: b.bookingId,
              productType: b.tourName,
              tourDate: b.date,
              customer: b.customer,
              amountUSD: b.tourPriceUSD,
              amountKRW: b.amountKRW,
              wonOnly: b.wonOnly,
              balanceKRW: b.balanceKRW,
              dueKRW: b.dueKRW,
              balanceMethod: b.balanceMethod,
              cashReceipt: b.cashReceipt,
              paidReceipt: b.paidReceipt,
              paidOnIsEntry: b.paidOnIsEntry,
              balancePaidAtMs: b.balancePaidAtMs,
              paidUnknown: b.paidUnknown,
              capturedExchangeRate: b.capturedExchangeRate,
              status: b.status,
              paymentMethod: b.paymentMethod,
              closed: b.closed,
            })),
            counted,
            { period: month, fallbackRate: exchangeRate, today: kstDatePlusDays(0) },
          );
        } catch (err) {
          console.error('[ProfitSettlement] excel export failed:', err);
          alert('엑셀 생성 실패: ' + (err instanceof Error ? err.message : 'unknown'));
        } finally {
          setExporting(false);
        }
      }}
      disabled={exporting || saving || exportLocked || rows.length === 0 || allState !== 'live'}
      title="법인 세무사 제출용 회계자료 (매출장/비용장/월별손익/환율) — 결제한 날 환율 기준"
      className="flex items-center gap-2 bg-emerald-600/90 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-xl px-3 min-h-[44px] transition-colors"
    >
      {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
      {exporting ? '생성 중…' : '회계 엑셀'}
    </button>
  );

  if (short) {
    return (
      <ShortProfit month={month} onMonth={(step) => setMonth(shiftMonth(month, step))} loading={loading} rows={enriched} bookingState={bookingState} costState={costState} allState={allState}
        problem={error ? `예약을 못 읽었어요. 없다는 뜻이 아니에요. ${error}` : costState === 'failed' ? '비용을 못 읽었어요. 확인할 때까지 비용과 순이익, 회계 엑셀을 잠가 둬요.' : null} onRetry={retry}
        unknownNote={unknownNote} noneKnown={noneKnown} leftWord={leftWord} totals={{ revenue: totalRev, cost: totalCost, profit: totalProfit, margin: avgMargin }} rate={exchangeRate} rateWord={noRate ? (rateAsked ? '환율을 못 받았어요' : '환율 확인 중') : `1달러 ${exchangeRate.toLocaleString('ko-KR')}원${rateSource ? ` (${rateDay ? `${rateDay}에 ` : ''}받음)` : ''}`}
        wonUnknown={wonUnknown} askRate={noRate && rateAsked && (wonUnknown || exportLocked)} onRate={(rate) => { setExchangeRate(rate); setRateSource(null); }} exportButton={exportButton}
        editing={{ saved: (id) => costs.get(id) || EMPTY_COST, id: costState === 'live' ? editingId : null, draft: editDraft, saving, start: startEdit, change: editCell, save: saveCosts, stop: () => setEditingId(null) }} />
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <LoadFailed title="예약을 읽지 못했습니다." detail={`이 달에 예약이 없다는 뜻이 아닙니다. ${error}`} onRetry={retry} />
      )}
      {!error && costState === 'failed' && (
        <LoadFailed title="비용을 읽지 못했습니다." detail="비용과 순이익, 회계 엑셀은 비용을 확인할 때까지 잠가 둡니다." onRetry={retry} />
      )}
      <StaleNote state={error || costState === 'failed' ? 'failed' : bookingState} hasOld={!loading} />
      {unknownNote && <p role="status" className="text-[13px] leading-5 text-amber-200">{unknownNote}</p>}

      <div className="flex flex-wrap items-center gap-3">
        {/* Month nav */}
        <div className="flex items-center gap-2 bg-[#181b22] border border-white/[0.08] rounded-xl p-1">
          <button onClick={() => setMonth(shiftMonth(month, -1))} aria-label="지난달" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded">
            <ChevronLeft className="w-4 h-4 text-gray-400" />
          </button>
          <span className="text-sm font-semibold min-w-[80px] text-center">
            {month} {loading && <Loader2 className="w-3 h-3 inline animate-spin ml-1" />}
          </span>
          <button onClick={() => setMonth(shiftMonth(month, 1))} aria-label="다음 달" className="flex h-11 w-11 items-center justify-center hover:bg-gray-800 rounded">
            <ChevronRight className="w-4 h-4 text-gray-400" />
          </button>
        </div>

        {/* Exchange Rate */}
        <div className="flex items-center gap-2 bg-[#181b22] border border-white/[0.08] rounded-xl p-3">
          <DollarSign className="w-4 h-4 text-[#FBBF24]" />
          <span className="text-xs text-gray-400">환율:</span>
          <input
            type="number"
            value={exchangeRate || ''}
            aria-label="환율"
            onChange={(e) => { setExchangeRate(Number(e.target.value)); setRateSource(null); }}
            className="w-20 bg-[#111318] border border-white/15 rounded px-2 py-1 text-xs text-white text-center focus:outline-none focus:border-[#FBBF24]"
          />
          <span className="text-xs text-slate-400">{noRate ? (rateAsked ? '환율을 못 받았어요. 직접 적어 주세요.' : '환율 확인 중') : `$1 = ${exchangeRate.toLocaleString()}원`}</span>
          {rateSource && (
            <span className="text-xs text-emerald-400/80 bg-emerald-400/10 rounded px-1.5 py-0.5" title={rateSource}>
              {rateDay ? `${rateDay}에 받은 환율` : '받은 환율'}
            </span>
          )}
        </div>

        {/* 회계자료 엑셀 내보내기 (법인 세무사 제출용) — 거래일 환율 기준, 세무 판단은 잠정+세무사확인 */}
        {exportButton}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k, i) => (
          <div key={i} className="bg-[#181b22] border border-white/[0.08] rounded-xl p-4">
            <div className={`p-2 rounded-lg ${k.bg} inline-block mb-2`}>
              <k.icon className={`w-5 h-5 ${k.color}`} />
            </div>
            <p className="text-xs text-slate-400 mb-0.5">{k.label}</p>
            <p className={`text-lg font-bold ${k.color}`}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Settlement Table */}
      {rows.length === 0 && allState !== 'live' ? (
        allState === 'checking' && <p className="py-8 text-center text-sm text-slate-400">예약을 확인하는 중입니다.</p>
      ) : rows.length === 0 ? (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-12 text-center text-slate-400 text-sm">
          {month} 예약 없음.
        </div>
      ) : (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl overflow-x-auto">
          <table className="w-full text-sm admin-phone-cards">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#181b22]">
                <th className="text-left p-3 text-gray-400 font-medium text-xs">예약</th>
                <th className="text-left p-3 text-gray-400 font-medium text-xs">투어</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">매출(USD)</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">매출(KRW)</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">OT수금</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">기사비</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">유류/톨/주차</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">기타</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">순이익</th>
                <th className="text-right p-3 text-gray-400 font-medium text-xs">마진</th>
                <th className="p-3 text-gray-400 font-medium text-xs w-10"></th>
              </tr>
            </thead>
            <tbody>
              {enriched.map((row) => {
                const isEditing = editingId === row.bookingId && costState === 'live'; // 다시 읽는 동안에는 열어 둔 칸도 옛 금액을 보이지 않는다
                const saved = costs.get(row.bookingId) || EMPTY_COST; // 고치는 칸은 센 값이 아니라 저장된 값
                const cell = (key: keyof CostRow) => ({ value: editDraft[key] === undefined ? saved[key] : editDraft[key], onChange: (e: ChangeEvent<HTMLInputElement>) => editCell(key, saved[key], Number(e.target.value)) });
                return (
                  <tr key={row.bookingId} className="border-b border-white/[0.04] hover:bg-gray-800/20 transition-colors">
                    <td data-label="예약" className="p-3">
                      <div className="min-w-0">
                        <span className="text-xs text-slate-400 bg-gray-800 px-1.5 py-0.5 rounded">{row.bookingId.slice(0, 16)}</span>
                        <div className="text-xs text-slate-400 mt-0.5">{row.date}</div>
                      </div>
                    </td>
                    <td data-label="투어" className="p-3">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-200 text-xs">{row.tourName}</div>
                        <div className="text-xs text-slate-400">{row.customer}</div>
                        {row.closed && <div className="text-xs text-amber-300">취소·환불: 매출 0원, 적어 둔 비용만</div>}
                        {row.balanceKRW > 0 && <div className="text-xs text-slate-300">만나는 날 {row.dueKRW > 0 ? '받을' : '받은'} 잔금 {row.balanceKRW.toLocaleString('ko-KR')}원 포함</div>}
                      </div>
                    </td>
                    <td data-label="매출(달러)" className="p-3 text-right text-gray-300">{paidUnknown(row) ? AMOUNT_UNKNOWN : row.wonOnly ? '-' : `$${row.tourPriceUSD.toFixed(0)}`}</td>
                    <td data-label="매출(원)" className="p-3 text-right text-blue-400 font-medium">{paidUnknown(row) ? AMOUNT_UNKNOWN : noRate && needsRate(row) ? RATE_NEEDED : row.revenueKRW.toLocaleString()}</td>
                    <td data-label="추가 요금" className="p-3 text-right text-orange-300">
                      {isEditing ? (
                        <input type="number" {...cell('overtimeKRW')} className="w-20 bg-[#111318] border border-white/15 rounded px-1 py-0.5 text-xs text-right" />
                      ) : shown(costState, row.overtimeKRW > 0 ? `+${row.overtimeKRW.toLocaleString()}` : '-')}
                    </td>
                    <td data-label="기사비" className="p-3 text-right text-red-300">
                      {isEditing ? (
                        <input type="number" {...cell('driverFee')} className="w-20 bg-[#111318] border border-white/15 rounded px-1 py-0.5 text-xs text-right" />
                      ) : shown(costState, `-${row.driverFee.toLocaleString()}`)}
                    </td>
                    <td data-label="유류·톨·주차" className="p-3 text-right text-red-300/70 text-xs">
                      {isEditing ? (
                        <div className="flex flex-col gap-0.5">
                          <label className="max-md:flex max-md:items-center max-md:justify-end max-md:gap-2"><span className="text-xs text-slate-300 md:hidden">유류</span><input type="number" placeholder="유류" {...cell('fuelCost')} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" /></label>
                          <label className="max-md:flex max-md:items-center max-md:justify-end max-md:gap-2"><span className="text-xs text-slate-300 md:hidden">톨</span><input type="number" placeholder="톨" {...cell('tollCost')} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" /></label>
                          <label className="max-md:flex max-md:items-center max-md:justify-end max-md:gap-2"><span className="text-xs text-slate-300 md:hidden">주차</span><input type="number" placeholder="주차" {...cell('parkingCost')} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" /></label>
                        </div>
                      ) : shown(costState, `-${(row.fuelCost + row.tollCost + row.parkingCost).toLocaleString()}`)}
                    </td>
                    <td data-label="식비·기타" className="p-3 text-right text-red-300/80">
                      {isEditing ? (
                        <div className="flex flex-col gap-0.5">
                          <label className="max-md:flex max-md:items-center max-md:justify-end max-md:gap-2"><span className="text-xs text-slate-300 md:hidden">식비</span><input type="number" placeholder="식비" {...cell('mealCost')} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" /></label>
                          <label className="max-md:flex max-md:items-center max-md:justify-end max-md:gap-2"><span className="text-xs text-slate-300 md:hidden">기타</span><input type="number" placeholder="기타" {...cell('otherCost')} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" /></label>
                        </div>
                      ) : shown(costState, (row.mealCost + row.otherCost) > 0 ? `-${(row.mealCost + row.otherCost).toLocaleString()}` : '-')}
                    </td>
                    <td data-label="순이익" className={`p-3 text-right font-bold ${row.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {paidUnknown(row) ? AMOUNT_UNKNOWN : noRate && needsRate(row) ? RATE_NEEDED : shown(costState, `${row.netProfit >= 0 ? '+' : ''}${row.netProfit.toLocaleString()}`)}
                    </td>
                    <td data-label="마진" className={`p-3 text-right font-medium text-xs ${row.margin >= 40 ? 'text-emerald-400' : row.margin >= 20 ? 'text-yellow-400' : 'text-red-400'}`}>
                      {paidUnknown(row) ? AMOUNT_UNKNOWN : noRate && needsRate(row) ? RATE_NEEDED : shown(costState, `${row.margin}%`)}
                    </td>
                    <td className="p-3 max-md:block max-md:px-0 max-md:pb-0 max-md:pt-2">
                      {isEditing ? (
                        <button
                          disabled={saving}
                          onClick={() => saveCosts(row.bookingId)}
                          aria-label="비용 저장"
                          className="p-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 rounded transition-colors disabled:opacity-50 max-md:flex max-md:min-h-[44px] max-md:w-full max-md:items-center max-md:justify-center max-md:gap-2"
                        >
                          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" /> : <Check className="w-3.5 h-3.5 text-emerald-400" />}
                          <span className="text-sm font-bold text-emerald-300 md:hidden">비용 저장</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => startEdit(row.bookingId)}
                          disabled={costState !== 'live'}
                          aria-label="비용 고치기"
                          className="p-1.5 hover:bg-gray-800 rounded transition-colors text-slate-400 hover:text-white disabled:opacity-40 max-md:flex max-md:min-h-[44px] max-md:w-full max-md:items-center max-md:justify-center max-md:gap-2 max-md:border max-md:border-white/15"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span className="text-sm font-bold md:hidden">비용 고치기</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[#181b22] border-t border-white/15">
                <td colSpan={3} className="p-3 text-xs text-gray-400 font-bold">합계</td>
                <td data-label="매출(원)" className="p-3 text-right text-blue-400 font-bold">{noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : enriched.reduce((s, r) => s + r.revenueKRW, 0).toLocaleString()}</td>
                <td data-label="추가 요금" className="p-3 text-right text-orange-300 font-bold">{shown(costState, `+${enriched.reduce((s, r) => s + r.overtimeKRW, 0).toLocaleString()}`)}</td>
                <td data-label="기사비" className="p-3 text-right text-red-300 font-bold">{shown(costState, `-${enriched.reduce((s, r) => s + r.driverFee, 0).toLocaleString()}`)}</td>
                <td data-label="유류·톨·주차" className="p-3 text-right text-red-300/70 font-bold">{shown(costState, `-${enriched.reduce((s, r) => s + r.fuelCost + r.tollCost + r.parkingCost, 0).toLocaleString()}`)}</td>
                <td data-label="식비·기타" className="p-3 text-right text-red-300/80 font-bold">{shown(costState, `-${enriched.reduce((s, r) => s + r.mealCost + r.otherCost, 0).toLocaleString()}`)}</td>
                <td data-label="순이익" className={`p-3 text-right font-bold text-lg ${totalProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : shown(costState, `${totalProfit >= 0 ? '+' : ''}${totalProfit.toLocaleString()}`)}
                </td>
                <td data-label="마진" className="p-3 text-right text-purple-400 font-bold">{noneKnown ? AMOUNT_UNKNOWN : wonUnknown ? RATE_NEEDED : shown(costState, `${avgMargin}%`)}</td>
                <td className="p-3 max-md:hidden"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
