import { useState } from 'react';
import type { PointerEvent, ReactNode } from 'react';
import type { DailyEntry, RecentEntry, SalesResponse } from '@/pages/AdminSales';
import { AffiliatePerformance } from '@/components/admin/AffiliatePerformance';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs } from '@/components/short/ShortParts';
import { money } from '@/lib/controlGlance';

type Tab = 'daily' | 'product' | 'recent' | 'partner';
const won = (n: number) => `₩${Math.round(n).toLocaleString()}`;
const dayName = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
const STATUS: Record<string, string> = { CONFIRMED: '확정', CANCELED: '취소', CANCELLED: '취소', REFUNDED: '환불' };

/** 날마다 막대. 손가락을 대면 그날 금액이 위 줄에 나온다. */
function Chart({ daily, rate, period }: { daily: DailyEntry[]; rate: number; period: ReactNode }) {
  const [picked, setPicked] = useState<number | null>(null);
  const at = picked !== null && picked < daily.length ? daily[picked] : null;
  const total = daily.reduce((sum, day) => sum + day.usd, 0);
  const count = daily.reduce((sum, day) => sum + day.count, 0);
  const top = Math.max(1, ...daily.map((day) => day.usd));
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width) setPicked(Math.min(daily.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * daily.length))));
  };
  const move = (step: number) => setPicked((now) => Math.min(daily.length - 1, Math.max(0, (now === null ? daily.length - (step < 0 ? 0 : 1) : now) + step)));
  return (
    <div className="cs-chart">
      <div className="cs-bar">
        <p className="min-w-0 text-[15px] font-semibold text-white" aria-live="polite">{at ? `${dayName(at.date)} ${money(at.usd, 2)}` : `모두 ${money(total, 2)}`}
          <span className="block text-[13px] font-normal text-slate-400">{at ? `예약 ${at.count}건` : `예약 ${count}건 · 참고 ${won(total * rate)}`}</span></p>
        {period}
      </div>
      <div className="cs-bars mt-2" role="slider" tabIndex={0} aria-label="날짜 고르기" aria-valuemin={1} aria-valuemax={daily.length} aria-valuenow={picked === null ? daily.length : picked + 1}
        aria-valuetext={at ? `${dayName(at.date)} ${money(at.usd, 2)}, 예약 ${at.count}건` : `모두 ${money(total, 2)}`}
        onPointerDown={pick} onPointerMove={(event) => { if (event.pointerType === 'mouse' || event.buttons > 0) pick(event); }} onPointerLeave={(event) => { if (event.pointerType === 'mouse') setPicked(null); }} onBlur={() => setPicked(null)}
        onKeyDown={(event) => { const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]; if (step) { event.preventDefault(); move(step); } }}>
        {daily.map((day, i) => <span key={day.date} className="cg-day">{day.usd > 0 && <b className={i === picked ? 'is-picked' : i === daily.length - 1 ? 'is-today' : ''} style={{ height: `${Math.max(3, (day.usd / top) * 100)}%` }} />}</span>)}
      </div>
      {daily.length > 0 && <div className="cs-ends border-t border-white/20 pt-1"><span>{dayName(daily[0].date)}</span><span>오늘</span></div>}
    </div>
  );
}

export function ShortSales({ data, labels, period, days, late }: {
  data: SalesResponse; labels: [string, string, string, string]; period: ReactNode; days: number;
  /** 고른 기간을 아직 못 읽었다. 앞 기간의 금액을 새 기간 아래에 두지 않는다. */
  late?: 'reading' | 'failed';
}) {
  const [tab, setTab] = useState<Tab>('daily');
  const [open, setOpen] = useState<RecentEntry | null>(null);
  const rate = data.exchangeRate;
  const kpis = [data.kpi.today, data.kpi.week, data.kpi.month, data.kpi.ytd];
  const products = Object.entries(data.byProduct).sort((a, b) => b[1].usd - a[1].usd);
  const sum = products.reduce((all, [, bucket]) => all + bucket.usd, 0);
  const most = Math.max(1, ...products.map(([, bucket]) => bucket.usd));
  const out = data.excluded;
  const left = out ? [out.adminBypass > 0 ? `본인 시험 결제 ${out.adminBypass}건` : '', out.canceled > 0 ? `취소 ${out.canceled}건` : ''].filter(Boolean).join(', ') : '';
  return (
    <>
      <div className="cs-four">
        {kpis.map((bucket, i) => <div key={labels[i]}><span>{labels[i]} · {bucket.count.toLocaleString()}건</span><b>{money(bucket.usd, 2)}</b><span>{won(bucket.usd * rate)}</span></div>)}
      </div>
      <ShortTabs label="매출 보기" value={tab} onChange={setTab} tabs={[
        { key: 'daily', label: '날마다', count: late ? null : `${data.daily.reduce((all, day) => all + day.count, 0)}건` }, { key: 'product', label: '상품별', count: `${products.length}개` },
        { key: 'recent', label: '최근 예약', count: `${data.recent.length}건` }, { key: 'partner', label: '제휴', count: '보기' },
      ]} />
      {tab === 'daily' && (late
        ? <><div className="cs-bar justify-end">{period}</div><div className="cs-empty">{late === 'failed' ? <>최근 {days}일 매출을 못 읽었어요.<br />0원이라는 뜻이 아니에요.</> : `최근 ${days}일 매출을 읽는 중이에요.`}</div></>
        : <Chart daily={data.daily} rate={rate} period={period} />)}
      {tab === 'product' && (
        <PagedRows label="이번 달 상품별 매출" items={products} keyOf={([name]) => name} rowHeight={54} empty="이번 달에는 아직 팔린 상품이 없어요." render={([name, bucket]) => (
          <div className="cs-share"><span><strong>{name}</strong><span className="shrink-0 tabular-nums">{money(bucket.usd, 2)} · {bucket.count}건 · {sum > 0 ? Math.round((bucket.usd / sum) * 100) : 0}%</span></span><i style={{ width: `${(bucket.usd / most) * 100}%` }} /></div>
        )} />
      )}
      {tab === 'recent' && (
        <PagedRows label="최근 예약" items={data.recent} keyOf={(row) => row.bookingRef} empty="아직 예약이 없어요." render={(row) => (
          <ShortRow when={row.tourDate ? `${Number(row.tourDate.slice(5, 7))}/${Number(row.tourDate.slice(8, 10))}` : '날짜\n없음'} title={row.productLabel ? row.productLabel : row.productType} sub={`손님 ${row.paxCount}명`}
            value={money(row.amountUSD, 2)} word={STATUS[row.status] ? STATUS[row.status] : row.status} tone={row.status === 'CONFIRMED' ? 'plain' : 'quiet'} onOpen={() => setOpen(row)} />
        )} />
      )}
      {tab === 'partner' && <AffiliatePerformance days={days} short />}
      <div className="cs-bar border-t border-white/[0.09]">
        <ShortNote title="매출을 세는 법" label={left ? `${left}은 뺐어요` : '세는 법'}>
          <p>취소를 뺀 예약 기준입니다.{left ? ` ${left}은 매출에서 뺐어요.` : ''} 전체 예약(취소 포함)은 {data.totalBookings.toLocaleString()}건입니다.</p>
          <p>원화는 참고 환산이고 결제하거나 정산하는 금액이 아닙니다. 적용 환율은 1달러 {rate.toLocaleString('ko-KR')}원이고, 앞서 받아 둔 값이나 정해 둔 최저 환율이 쓰일 수 있습니다.</p>
        </ShortNote>
        {(tab === 'partner') && period}
      </div>
      {open && (
        <ReadSheet title={open.productLabel ? open.productLabel : open.productType} onClose={() => setOpen(null)}>
          <ShortFacts rows={[['이용일', open.tourDate], ['인원', `${open.paxCount}명`], ['금액', money(open.amountUSD, 2)], ['상태', STATUS[open.status] ? STATUS[open.status] : open.status], ['손님', open.customerEmail], ['예약번호', open.bookingRef]]} />
        </ReadSheet>
      )}
    </>
  );
}
