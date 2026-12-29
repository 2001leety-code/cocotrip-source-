import { useState } from 'react';
import type { ReactNode } from 'react';
import type { StuckRetry, SuspectBooking } from '@/pages/AdminReconciliation';
import { ReadSheet } from '@/components/glance/Sheet';
import { wonFirst } from '@/lib/booksRate';
import { PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs, ShortWarn } from '@/components/short/ShortParts';

type Tab = 'again' | 'stuck' | 'settle' | 'old';
const md = (date: string | null) => (date && /^\d{4}-\d{2}-\d{2}/.test(date) ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}` : '날짜\n없음');

/**
 * 정산과 복구 짧게 보기. 네 갈래의 수가 먼저 보이고, 고른 갈래만 넘겨 본다.
 * 다시 보내면 손님이 메일을 두 번 받을 수 있다는 말은 접지 않는다: 줄에도, 창에도, 단추 앞 확인에도 나온다.
 */
export function ShortReconciliation({ current, old, stuck, settle, scanned, range, failedCount, bulk, missingOf, statusOf, detailOf, seatOf }: {
  current: SuspectBooking[]; old: SuspectBooking[]; stuck: StuckRetry[] | null | undefined; settle: SuspectBooking[] | null; scanned: number; range: string;
  failedCount: number; bulk: ReactNode; missingOf: (b: SuspectBooking) => string; statusOf: (status: string) => string;
  /** 지금까지의 카드 그대로(빠진 일, 손님 메일, 경고, 다시 보내기 단추). */
  detailOf: (b: SuspectBooking, onPress: () => void) => ReactNode;
  /** 자리가 차서 멈춘 예약을 받을지 정하는 글과 단추(지금 것 그대로). */
  seatOf: (s: StuckRetry, onPress: () => void) => ReactNode;
}) {
  const [tab, setTab] = useState<Tab>(current.length || !stuck || !stuck.length ? 'again' : 'stuck');
  // 예약 번호로만 기억한다. 다시 읽어 상태나 경고가 바뀌면 열려 있는 창도 새것으로 바뀐다.
  const [openId, setOpenId] = useState<string | null>(null);
  const setOpen = (b: SuspectBooking | null) => setOpenId(b ? b.bookingId : null);
  const open = openId ? (tab === 'settle' ? settle || [] : [...current, ...old]).find((b) => b.bookingId === openId) : undefined;
  const unsureOld = old.some((b) => !b.pastTrip);
  const [haltedId, setHaltedId] = useState<string | null>(null);
  const halted = haltedId && stuck ? stuck.find((s) => s.bookingId === haltedId) : undefined;
  const row = (b: SuspectBooking) => (
    <ShortRow when={md(b.tourDate)} title={b.productLabel} sub={missingOf(b) ? `빠진 일: ${missingOf(b)}` : undefined} value={wonFirst(b)}
      word={b.pastTrip ? '다시 안 보냄' : b.state === 'unknown' ? '보냈는지 모름' : '실패'} tone={b.pastTrip ? 'quiet' : b.state === 'unknown' ? 'warn' : 'bad'} onOpen={() => setOpen(b)} />
  );
  return (
    <>
      <ShortTabs label="정산과 복구 갈래" value={tab} onChange={setTab} tabs={[
        { key: 'again', label: '다시 보낼 것', count: current.length }, { key: 'stuck', label: '멈춘 것', count: stuck ? stuck.length : null },
        { key: 'settle', label: '정산할 것', count: settle ? settle.length : null }, { key: 'old', label: '지난 것', count: old.length },
      ]} />
      {(!stuck || !settle) && <ShortWarn>{[!stuck ? '멈춘 일' : '', !settle ? '정산할 예약' : ''].filter(Boolean).join('과 ')}을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
      {(tab === 'again' ? current.some((b) => b.state === 'unknown') : tab === 'old' && unsureOld) && <ShortWarn>"보냈는지 모름"은 다시 보내면 손님이 메일을 두 번 받을 수 있어요</ShortWarn>}
      {tab === 'again' && failedCount > 0 && <div className="py-2">{bulk}</div>}
      {tab === 'again' && <PagedRows label="다시 보낼 예약" items={current} keyOf={(b) => b.bookingId} render={row} empty={<>지금 다시 보낼 예약이 없어요.<br />최근 예약 {scanned}건을 봤어요.</>} />}
      {tab === 'old' && <PagedRows label="지난 예약" items={old} keyOf={(b) => b.bookingId} render={row} empty="지난 예약이 없어요." />}
      {tab === 'stuck' && (
        <PagedRows label="멈춘 예약" items={stuck || []} keyOf={(s) => s.bookingId} empty={stuck ? '멈춘 일이 없어요.' : '못 읽었어요.'} render={(s) => (
          <ShortRow when={md(s.tourDate)} title={s.bookingFound ? (s.productLabel ? s.productLabel : '상품 기록 없음') : '예약 기록이 없어요'} sub={s.updatedAt ? `${md(new Date(Date.parse(s.updatedAt) + 9 * 3_600_000).toISOString())}에 멈춤${s.isTest ? ', 시험 결제' : ''}` : undefined}
            word={s.seatFull ? '자리 참, 정할 것' : s.bookingStatus ? statusOf(s.bookingStatus) : ''} tone={s.seatFull ? 'warn' : 'plain'} onOpen={() => setHaltedId(s.bookingId)} />
        )} />
      )}
      {tab === 'settle' && settle && settle.length > 0 && <ShortWarn>10% 넘게 다르면 운행 뒤 1영업일 안에, 내역서를 먼저 보내고 정산해요</ShortWarn>}
      {tab === 'settle' && <PagedRows label="정산할 예약" items={settle || []} keyOf={(b) => b.bookingId} empty={settle ? <>정산할 예약이 없어요.<br />최근 예약 {scanned}건을 봤어요.</> : '못 읽었어요.'} render={(b) => (
        <ShortRow when={md(b.tourDate)} title={b.productLabel} sub={b.bookingRef ? b.bookingRef : b.bookingId.slice(0, 12)} value={wonFirst(b)} onOpen={() => setOpen(b)} />
      )} />}
      <div className="cs-bar border-t border-white/[0.09]">
        {tab === 'settle' ? (
          <ShortNote title="정산할 예약" label="10% 넘게 다르면 정산해요">
            <p>예상 금액으로 받은 차터 예약입니다. 알림이 잘 갔는지와는 상관없이 보입니다.</p>
            <p><b>언제:</b> 운행한 거리나 시간이 예상과 10% 넘게 다르면 직접 정산합니다. 딱 10%는 정산이 없습니다. 운행 뒤 1영업일 안에, 내역서를 먼저 보냅니다.</p>
            <p><b>최저 요금:</b> 카드에 없는 곳의 하루 투어를 최저 요금(9인승 403,000원, 부산 쪽 출발 457,000원. 값을 올리기 전 예약은 343,200원과 450,000원)으로 받았으면 짧게 운행해도 환불하지 않습니다.</p>
            <p><b>예전 동의문:</b> 2026-12-14 동의문 개정 전 판으로 동의한 예약은 10% 언저리에서 손님에게 유리하게 정산합니다.</p>
          </ShortNote>
        ) : tab === 'stuck' ? (
          <ShortNote title="멈춘 예약" label="저절로 다시 하지 않아요">
            <p>결제 뒤 메일, 시트, 적립 처리가 저절로 다시 되지 않는 예약입니다. 여러 번 실패했거나, 자리가 차서 일부러 멈춘 것입니다. 모든 예약 화면에서 예약 상태를 확인하세요.</p>
          </ShortNote>
        ) : tab === 'old' ? (
          <ShortNote title="지난 예약" label={unsureOld ? '이용일이 지난 것만 막아 뒀어요' : '다시 보내기를 막아 뒀어요'}>
            <p>2026년 7월 26일 전에는 결제 뒤 처리가 서버 문제로 돌지 않아 확인 메일, 시트, 적립 기록이 없습니다. 이용일이 지난 예약은 손님에게 메일이 가지 않게 다시 보내기를 막았습니다.</p>
            <p><b>이용일이 없는 예약:</b> 만든 지 30일이 지나 여기에 있지만 다시 보낼 수 있습니다. 메일이 두 번 갈 수 있으니 손님이 받았는지 먼저 확인하세요.</p>
          </ShortNote>
        ) : (
          <ShortNote title="다시 보낼 예약" label={`최근 예약 ${scanned}건을 봤어요`}>
            <p>확정된 예약 가운데 시트 기록, 확인 메일, 적립이 실패했거나 결과를 알 수 없는 예약입니다. 본 기간은 {range}입니다. 만든 지 24시간이 안 된 처리 중 예약과 시험 결제는 뺐습니다.</p>
            <p><b>실패:</b> 끝나지 않은 일만 다시 합니다. 이미 끝난 일은 건너뜁니다.</p>
            <p><b>보냈는지 모름:</b> 보냈는지 기록이 없습니다. 다시 보내면 메일이 두 번 갈 수 있어, 손님이 받았는지 먼저 확인하세요. 한꺼번에 다시 하기에서는 빠집니다.</p>
          </ShortNote>
        )}
      </div>
      {open && (tab === 'settle' ? (
        <ReadSheet title={open.productLabel} onClose={() => setOpen(null)}>
          <ShortFacts rows={[['받은 금액', wonFirst(open)], ['이용일', open.tourDate ? open.tourDate : '없음'], ['손님', open.userEmail], ['예약번호', open.bookingRef ? open.bookingRef : open.bookingId]]} />
          <div className="cs-read mt-3 border-t border-white/[0.09] pt-3">
            <p className="text-amber-200">운행한 거리나 시간이 예상과 10% 넘게 다를 때만 정산합니다. 딱 10%는 정산이 없습니다.</p>
            <p>카드에 없는 곳의 하루 투어를 최저 요금(9인승 403,000원, 부산 쪽 출발 457,000원. 값을 올리기 전 예약은 343,200원과 450,000원)으로 받았으면 짧게 운행해도 환불하지 않습니다. 그 밖의 예약에는 해당하지 않습니다.</p>
            <p>2026-12-14 전에 동의한 예약은 10% 언저리에서 손님에게 유리하게 정산합니다.</p>
          </div>
        </ReadSheet>
      ) : <ReadSheet title="빠진 일이 있는 예약" onClose={() => setOpen(null)}><ul className="-mx-5">{detailOf(open, () => setOpen(null))}</ul></ReadSheet>)}
      {halted && (
        <ReadSheet title={halted.productLabel ? halted.productLabel : '멈춘 예약'} onClose={() => setHaltedId(null)} note={halted.seatFull ? undefined : '저절로 다시 하지 않아요. 모든 예약 화면에서 상태를 확인해 주세요.'}>
          <ShortFacts rows={[['상태', halted.bookingStatus ? statusOf(halted.bookingStatus) : '기록 없음'], ['이용일', halted.tourDate ? halted.tourDate : '없음'], ['예약번호', halted.bookingId], ['시험 결제', halted.isTest ? '예' : '']]} />
          <div className="text-sm">{seatOf(halted, () => setHaltedId(null))}</div>
        </ReadSheet>
      )}
    </>
  );
}
