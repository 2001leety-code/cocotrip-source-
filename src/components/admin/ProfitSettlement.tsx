import { useState, useEffect, useMemo } from 'react';
import { TrendingUp, TrendingDown, DollarSign, Receipt, Edit3, Check, Loader2, ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react';
import { collection, query, where, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
// 손익 산수(매출/비용/순이익/마진/환율)는 순수 함수로 추출 — byte-identical (test/admin-financial-coverage).
import { type CostRow, EMPTY_COST, enrichBooking, summarizeSettlement, DEFAULT_KRW_PER_USD } from '@/lib/profitSettlement';
import { adminErrorText } from '@/lib/adminErrorText';
import { prettyProductLabel } from '@/lib/productLabel';
import { joinLive, liveCount, readConfirmed, type LiveState } from '@/lib/watchFresh';
import { watchBookings } from '@/lib/watchBookings';
import { StaleNote } from '@/components/admin/StaleNote';
import { bookingLabel, bookingState, keptAmount } from '../../../api/_shared/booking-state.js';

interface BookingRow {
  bookingId: string;
  tourName: string;
  date: string;
  customer: string;
  tourPriceUSD: number;
  // 회계 엑셀(거래일 환율 기준)용 — capture 시점 저장값 (PR #425). 구버전 booking 은 미보유 가능.
  capturedExchangeRate?: number;
  amountKRW?: number;
  status?: string;
  paymentMethod?: string;
  /** 캘린더의 운행 기록에 적은 초과 비용. 여기 비용 칸과 따로 저장되어 손익에 들어 있지 않다. */
  tripCost?: number;
}

function formatYM(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return formatYM(d);
}

export default function ProfitSettlement() {
  const { user } = useAuth();
  // 환율 기본값 = 실시간 (아래 useEffect 가 /api/exchange-rate 로 채움). fetch 전/실패 시 DEFAULT_KRW_PER_USD(정책 floor 1450).
  const [exchangeRate, setExchangeRate] = useState(DEFAULT_KRW_PER_USD);
  const [rateSource, setRateSource] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [leftOut, setLeftOut] = useState({ waiting: 0, held: 0 });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CostRow>(EMPTY_COST);
  // 고치기 시작할 때의 값. 저장할 때 이것과 달라진 칸만 보낸다.
  const [editBase, setEditBase] = useState<CostRow>(EMPTY_COST);
  const [costsReloadKey, setCostsReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [costs, setCosts] = useState<Map<string, CostRow>>(new Map());
  // 비용을 실제로 읽어 본 예약. 여기 없으면 비용이 0원인지 아직 안 읽은 것인지 모른다.
  const [costsRead, setCostsRead] = useState<Set<string>>(new Set());
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(() => formatYM(new Date()));
  // 예약과 비용을 둘 다 서버에서 확인해야 손익을 말하고, 비용 입력과 회계 엑셀을 연다.
  const [bookingsLive, setBookingsLive] = useState<LiveState>('checking');
  const [costsLive, setCostsLive] = useState<LiveState>('checking');
  const live = joinLive(bookingsLive, costsLive, bookings.every((b) => costsRead.has(b.bookingId)) ? 'live' : 'checking');
  const [requestedMonth, setRequestedMonth] = useState(month);
  if (requestedMonth !== month) {
    setRequestedMonth(month);
    setLoadedMonth(null);
    setError(null);
    setBookingsLive('checking');
    setCostsLive('checking');
  }
  const loading = loadedMonth !== month;

  // 실시간 환율 — 매출 대시보드(admin-sales)·결제(createPaypalOrder)와 동일 SSOT (backend _exchange-rate.js,
  // 운영자 floor 1450 정책 적용). 손익 정산은 운영자 내부 리포트라 기본값을 live 로 채우되,
  // 아래 input 으로 수동 덮어쓰기 가능. fetch 실패 시 DEFAULT_KRW_PER_USD 유지 (stale 1380 아님).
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
        }
      } catch (err) {
        console.error('[ProfitSettlement] exchange rate fetch failed:', err);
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
    const unsub = watchBookings(
      q,
      (rows) => {
        const list: BookingRow[] = [];
        let waiting = 0;
        let held = 0;
        rows.forEach(({ id, data }) => {
          // 실제로 취소·환불된 예약과 돈을 받은 적이 없는 예약을 뺀다. 캘린더 표시만 취소인 예약은 받은 돈이 그대로 있다.
          const state = bookingState(data);
          const { sale } = state;
          if (sale === 'unpaid') { waiting += 1; return; }
          if (sale === 'hold') { held += 1; return; }
          if (sale === 'none') return;
          const kept = keptAmount(data); // 일부 환불한 돈은 매출에서 뺀다
          list.push({
            bookingId: id,
            tourName: data.productType || '예약',
            date: (data.tourDate || '').slice(0, 10),
            customer: data.bookerName || data.payerName || data.userEmail || '-',
            tourPriceUSD: kept.usd,
            // 회계 엑셀용 거래일 환율/원화 (capturePaypalOrder.js 저장값, PR #425). 없으면 export 가 현재 환율로 추정.
            capturedExchangeRate: Number(data.capturedExchangeRate) || undefined,
            amountKRW: kept.krw || undefined,
            status: bookingLabel(state),
            paymentMethod: data.paymentMethod || 'PayPal',
            tripCost: Number(data.extraCost) || 0,
          });
        });
        list.sort((a, b) => (a.date < b.date ? 1 : -1));
        setBookings(list);
        setLeftOut({ waiting, held });
        setLoadedMonth(month);
      },
      setBookingsLive,
      (err) => {
        console.error('[ProfitSettlement] bookings listen error:', err);
        setError(adminErrorText(err));
        setLoadedMonth(month);
      },
    );
    return () => unsub();
  }, [month]);

  // booking_costs 1회 fetch (편집 시 별도 쓰기로 갱신)
  useEffect(() => {
    if (bookingsLive !== 'live') return;
    let current = true;
    const ids = bookings.map((b) => b.bookingId);
    // Firestore 'in' 쿼리는 30개 제한 — 청크 분할
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));

    Promise.all(
      chunks.map((chunk) =>
        readConfirmed(query(collection(db, 'booking_costs'), where('__name__', 'in', chunk)))
      ),
    ).then((snaps) => {
      if (!current) return;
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
      setCostsRead(new Set(ids));
      setCostsLive('live');
    }).catch((err) => {
      // 비용을 못 읽었는데 0원으로 계산하면 순이익이 부풀고, 저장된 비용을 0으로 덮어쓸 수 있다.
      console.error('[ProfitSettlement] costs load error:', err);
      if (current) setCostsLive('failed');
    });
    return () => { current = false; };
  }, [bookings, bookingsLive, costsReloadKey]);

  const enriched = useMemo(() => {
    return bookings.map((b) => {
      const c = costs.get(b.bookingId) || EMPTY_COST;
      // Bug #16 fix: 거래시점 KRW(amountKRW) 또는 거래시점 환율(capturedExchangeRate) 우선 사용.
      // 현재 라이브 환율(exchangeRate)은 두 값 모두 없는 구버전 booking 에만 폴백으로 사용됨.
      return { ...b, ...c, ...enrichBooking(b.tourPriceUSD, c, exchangeRate, b.amountKRW, b.capturedExchangeRate) };
    });
  }, [bookings, costs, exchangeRate]);

  const { totalRev, totalCost, totalProfit, avgMargin } = summarizeSettlement(enriched);

  function startEdit(bookingId: string) {
    if (live !== 'live') return;
    // 고치던 다른 줄의 값을 말없이 버리지 않는다.
    const unsaved = editingId && (Object.keys(editDraft) as (keyof CostRow)[]).some((key) => editDraft[key] !== editBase[key]);
    if (unsaved && !confirm('고치던 줄을 아직 저장하지 않았습니다. 저장하지 않고 다른 줄을 고칠까요?')) return;
    const base = { ...EMPTY_COST, ...costs.get(bookingId) };
    setEditBase(base);
    setEditDraft(base);
    setEditingId(bookingId);
  }

  async function saveCosts(bookingId: string) {
    // 손대지 않은 칸은 보내지 않는다. 화면이 옛 값이나 0을 들고 있어도 저장된 기사비를 덮지 않게.
    const changed = Object.fromEntries((Object.keys(editDraft) as (keyof CostRow)[]).filter((key) => editDraft[key] !== editBase[key]).map((key) => [key, editDraft[key]]));
    if (Object.keys(changed).length === 0) { setEditingId(null); return; }
    setSaving(true);
    try {
      await setDoc(doc(db, 'booking_costs', bookingId), {
        ...changed,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setCosts((now) => new Map(now).set(bookingId, { ...EMPTY_COST, ...now.get(bookingId), ...changed }));
      setEditingId(null);
      // 저장 전에 떠난 조회가 늦게 와서 옛 값을 보이지 않도록 다시 읽는다.
      setCostsReloadKey((key) => key + 1);
    } catch (err) {
      console.error('[ProfitSettlement] save error:', err);
      alert('저장 실패: ' + (err instanceof Error ? err.message : 'unknown'));
    } finally {
      setSaving(false);
    }
  }

  const kpis = [
    { label: '총 매출', value: `${totalRev.toLocaleString()}원`, icon: DollarSign, color: 'text-blue-400', bg: 'bg-blue-400/10' },
    { label: '총 비용', value: `${totalCost.toLocaleString()}원`, icon: Receipt, color: 'text-orange-400', bg: 'bg-orange-400/10' },
    { label: '순이익', value: `${totalProfit.toLocaleString()}원`, icon: totalProfit >= 0 ? TrendingUp : TrendingDown, color: totalProfit >= 0 ? 'text-emerald-400' : 'text-red-400', bg: totalProfit >= 0 ? 'bg-emerald-400/10' : 'bg-red-400/10' },
    { label: '평균 마진율', value: `${avgMargin}%`, icon: TrendingUp, color: 'text-purple-400', bg: 'bg-purple-400/10' },
  ];

  return (
    <div className="space-y-4">
      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-sm px-3 py-2 rounded-lg">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* Month nav */}
        <div className="flex items-center gap-2 bg-[#181b22] border border-white/[0.08] rounded-xl p-2">
          <button onClick={() => setMonth(shiftMonth(month, -1))} className="p-1 hover:bg-gray-800 rounded">
            <ChevronLeft className="w-4 h-4 text-gray-400" />
          </button>
          <span className="text-sm font-semibold min-w-[80px] text-center">
            {month} {loading && <Loader2 className="w-3 h-3 inline animate-spin ml-1" />}
          </span>
          <button onClick={() => setMonth(shiftMonth(month, 1))} className="p-1 hover:bg-gray-800 rounded">
            <ChevronRight className="w-4 h-4 text-gray-400" />
          </button>
        </div>

        {/* Exchange Rate */}
        <div className="flex items-center gap-2 bg-[#181b22] border border-white/[0.08] rounded-xl p-3">
          <DollarSign className="w-4 h-4 text-[#FBBF24]" />
          <span className="text-xs text-gray-400">환율:</span>
          <input
            type="number"
            value={exchangeRate}
            onChange={(e) => { setExchangeRate(Number(e.target.value)); setRateSource(null); }}
            className="w-20 bg-[#111318] border border-white/15 rounded px-2 py-1 text-xs text-white text-center focus:outline-none focus:border-[#FBBF24]"
          />
          <span className="text-xs text-slate-400">$1 = {exchangeRate.toLocaleString()}원</span>
          {rateSource && (
            <span className="text-xs text-emerald-400/80 bg-emerald-400/10 rounded px-1.5 py-0.5" title={`실시간 환율 (${rateSource})`}>
              실시간
            </span>
          )}
        </div>

        {/* 회계자료 엑셀 내보내기 (법인 세무사 제출용) — 거래일 환율 기준, 세무 판단은 잠정+세무사확인 */}
        <button
          onClick={async () => {
            if (bookings.length === 0 || exporting || live !== 'live') return;
            setExporting(true);
            try {
              const { exportAccountingXlsx } = await import('./accountingExport');
              await exportAccountingXlsx(
                bookings.map((b) => ({
                  bookingId: b.bookingId,
                  productType: b.tourName,
                  tourDate: b.date,
                  customer: b.customer,
                  amountUSD: b.tourPriceUSD,
                  amountKRW: b.amountKRW,
                  capturedExchangeRate: b.capturedExchangeRate,
                  status: b.status,
                  paymentMethod: b.paymentMethod,
                })),
                costs,
                { period: month, fallbackRate: exchangeRate },
              );
            } catch (err) {
              console.error('[ProfitSettlement] excel export failed:', err);
              alert('엑셀 생성 실패: ' + (err instanceof Error ? err.message : 'unknown'));
            } finally {
              setExporting(false);
            }
          }}
          disabled={exporting || bookings.length === 0 || live !== 'live'}
          title="법인 세무사 제출용 회계자료 (매출장/비용장/월별손익/환율). 원화는 결제 때 저장된 금액"
          className="flex items-center gap-2 bg-emerald-600/90 hover:bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-xl px-3 min-h-[44px] transition-colors"
        >
          {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4" />}
          {exporting ? '생성 중…' : '회계 엑셀'}
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpis.map((k, i) => (
          <div key={i} className="bg-[#181b22] border border-white/[0.08] rounded-xl p-4">
            <div className={`p-2 rounded-lg ${k.bg} inline-block mb-2`}>
              <k.icon className={`w-5 h-5 ${k.color}`} />
            </div>
            <p className="text-xs text-slate-400 mb-0.5">{k.label}</p>
            <p className={`text-lg font-bold ${k.color}`}>{live === 'live' ? k.value : liveCount(live, 0)}</p>
          </div>
        ))}
      </div>

      <p className="text-[13px] leading-5 text-slate-400">여행 날짜가 {Number(month.slice(5))}월인 예약입니다. 매출 화면은 예약이 들어온 날 기준이라 숫자가 다릅니다.</p>
      <StaleNote state={live} hasOld={false} />
      {live === 'live' && bookings.some((b) => b.tripCost) && <p className="text-[13px] leading-5 text-amber-100">캘린더의 운행 기록에 적은 비용({bookings.reduce((sum, b) => sum + (b.tripCost || 0), 0).toLocaleString()}원)은 손익과 회계 엑셀에 들어 있지 않습니다. 넣으려면 그 줄의 연필을 눌러 비용 칸에 적어 주세요.</p>}
      {live === 'live' && leftOut.waiting > 0 && <p className="text-[13px] leading-5 text-amber-100">입금 확인 전 예약 {leftOut.waiting}건은 매출과 회계 엑셀에서 뺐습니다.</p>}
      {live === 'live' && leftOut.held > 0 && <p className="text-[13px] leading-5 text-amber-100">결제나 환불 기록이 어긋난 예약 {leftOut.held}건은 확인할 때까지 매출과 회계 엑셀에서 뺐습니다. 예약 캘린더에서 '확인 필요'로 보입니다.</p>}

      {/* Settlement Table */}
      {live !== 'live' ? (
        <div role="status" className="rounded-2xl border border-white/[0.08] bg-[#181b22] p-8 text-center text-sm text-slate-300">
          <p>{live === 'failed' ? '예약이나 비용을 확인하지 못해 손익을 계산하지 않았습니다.' : '서버에 확인하는 중입니다.'}</p>
          {costsLive === 'failed' && (
            <button type="button" onClick={() => { setCostsLive('checking'); setCostsReloadKey((key) => key + 1); }} className="mt-3 min-h-[44px] rounded-lg border border-white/15 px-4 font-semibold text-violet-200">다시 불러오기</button>
          )}
        </div>
      ) : bookings.length === 0 && !loading ? (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl p-12 text-center text-slate-400 text-sm">
          {month} 예약 없음.
        </div>
      ) : (
        <div className="bg-[#181b22] border border-white/[0.08] rounded-2xl overflow-x-auto">
          <table className="w-full text-sm">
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
                const isEditing = editingId === row.bookingId;
                const draft = isEditing ? editDraft : null;
                return (
                  <tr key={row.bookingId} className="border-b border-white/[0.04] hover:bg-gray-800/20 transition-colors">
                    <td className="p-3">
                      <span className="text-xs text-slate-400 bg-gray-800 px-1.5 py-0.5 rounded">{row.bookingId.slice(0, 16)}</span>
                      <div className="text-xs text-slate-400 mt-0.5">{row.date}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-gray-200 text-xs">{prettyProductLabel(row.tourName, 'ko')}</div>
                      <div className="text-xs text-slate-400">{row.customer}</div>
                      {Boolean(row.tripCost) && <div className="mt-0.5 text-xs text-amber-200">운행 기록 비용 {row.tripCost?.toLocaleString()}원</div>}
                    </td>
                    <td className="p-3 text-right text-gray-300">${row.tourPriceUSD.toFixed(0)}</td>
                    <td className="p-3 text-right text-blue-400 font-medium">{row.revenueKRW.toLocaleString()}</td>
                    <td className="p-3 text-right text-orange-300">
                      {isEditing ? (
                        <input type="number" value={draft!.overtimeKRW} onChange={(e) => setEditDraft({ ...editDraft, overtimeKRW: Number(e.target.value) })} className="w-20 bg-[#111318] border border-white/15 rounded px-1 py-0.5 text-xs text-right" />
                      ) : (row.overtimeKRW > 0 ? `+${row.overtimeKRW.toLocaleString()}` : '-')}
                    </td>
                    <td className="p-3 text-right text-red-300">
                      {isEditing ? (
                        <input type="number" value={draft!.driverFee} onChange={(e) => setEditDraft({ ...editDraft, driverFee: Number(e.target.value) })} className="w-20 bg-[#111318] border border-white/15 rounded px-1 py-0.5 text-xs text-right" />
                      ) : `-${row.driverFee.toLocaleString()}`}
                    </td>
                    <td className="p-3 text-right text-red-300/70 text-xs">
                      {isEditing ? (
                        <div className="flex flex-col gap-0.5">
                          <input type="number" placeholder="유류" value={draft!.fuelCost} onChange={(e) => setEditDraft({ ...editDraft, fuelCost: Number(e.target.value) })} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" />
                          <input type="number" placeholder="톨" value={draft!.tollCost} onChange={(e) => setEditDraft({ ...editDraft, tollCost: Number(e.target.value) })} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" />
                          <input type="number" placeholder="주차" value={draft!.parkingCost} onChange={(e) => setEditDraft({ ...editDraft, parkingCost: Number(e.target.value) })} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" />
                        </div>
                      ) : `-${(row.fuelCost + row.tollCost + row.parkingCost).toLocaleString()}`}
                    </td>
                    <td className="p-3 text-right text-red-300/50">
                      {isEditing ? (
                        <div className="flex flex-col gap-0.5">
                          <input type="number" placeholder="식비" value={draft!.mealCost} onChange={(e) => setEditDraft({ ...editDraft, mealCost: Number(e.target.value) })} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" />
                          <input type="number" placeholder="기타" value={draft!.otherCost} onChange={(e) => setEditDraft({ ...editDraft, otherCost: Number(e.target.value) })} className="w-16 bg-[#111318] border border-white/15 rounded px-1 text-xs text-right" />
                        </div>
                      ) : ((row.mealCost + row.otherCost) > 0 ? `-${(row.mealCost + row.otherCost).toLocaleString()}` : '-')}
                    </td>
                    <td className={`p-3 text-right font-bold ${row.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {row.netProfit >= 0 ? '+' : ''}{row.netProfit.toLocaleString()}
                    </td>
                    <td className={`p-3 text-right font-medium text-xs ${row.margin >= 40 ? 'text-emerald-400' : row.margin >= 20 ? 'text-yellow-400' : 'text-red-400'}`}>
                      {row.margin}%
                    </td>
                    <td className="p-3">
                      {isEditing ? (
                        <button
                          disabled={saving}
                          onClick={() => saveCosts(row.bookingId)}
                          className="p-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 rounded transition-colors disabled:opacity-50"
                        >
                          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" /> : <Check className="w-3.5 h-3.5 text-emerald-400" />}
                        </button>
                      ) : (
                        <button
                          onClick={() => startEdit(row.bookingId)}
                          className="p-1.5 hover:bg-gray-800 rounded transition-colors text-slate-400 hover:text-white"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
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
                <td className="p-3 text-right text-blue-400 font-bold">{enriched.reduce((s, r) => s + r.revenueKRW, 0).toLocaleString()}</td>
                <td className="p-3 text-right text-orange-300 font-bold">+{enriched.reduce((s, r) => s + r.overtimeKRW, 0).toLocaleString()}</td>
                <td className="p-3 text-right text-red-300 font-bold">-{enriched.reduce((s, r) => s + r.driverFee, 0).toLocaleString()}</td>
                <td className="p-3 text-right text-red-300/70 font-bold">-{enriched.reduce((s, r) => s + r.fuelCost + r.tollCost + r.parkingCost, 0).toLocaleString()}</td>
                <td className="p-3 text-right text-red-300/50 font-bold">-{enriched.reduce((s, r) => s + r.mealCost + r.otherCost, 0).toLocaleString()}</td>
                <td className={`p-3 text-right font-bold text-lg ${totalProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                  {totalProfit >= 0 ? '+' : ''}{totalProfit.toLocaleString()}
                </td>
                <td className="p-3 text-right text-purple-400 font-bold">{avgMargin}%</td>
                <td className="p-3"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
