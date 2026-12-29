import { useState } from 'react';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ActStep, ShortFacts } from '@/components/short/ShortParts';
import type { RideBalance } from '@/lib/depositQuotes';
import type { Did } from '@/lib/didIt';
import { CASH_RECEIPT_KRW } from '../../../api/_shared/deposit-quote.js';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const dayWord = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;

/** 사이트에서 보증금만 낸 예약의 잔금 창. 받은 것을 적기만 한다. 돈은 움직이지 않는다. */
export function RideBalanceSheet({ ride, today, onAct, onRead, onClose }: { ride: RideBalance; today: string; onAct: (body: Record<string, unknown>) => Promise<Did>; onRead: () => Promise<boolean>; onClose: () => void }) {
  const [method, setMethod] = useState<'card' | 'cash' | 'undo' | null>(null);
  const [stamp, setStamp] = useState('');
  const act = (body: Record<string, unknown>, done: string) => async () => {
    const did = await onAct({ id: ride.id, balanceKRW: ride.balanceKRW, ...body });
    if (did.ok) { setStamp(done); setMethod(null); }
    return did;
  };
  const job = `quote:ride:${ride.id}:${ride.state}:${method}`;
  const back = () => setMethod(null);
  if (method === 'undo') {
    return <Sheet title={ride.guestName} onClose={onClose}><ActStep job={job} ask="잔금을 다시 받을 돈으로 되돌릴까요?" why="기록만 되돌려요. 돈은 움직이지 않아요." label="되돌리기" busyText="적는 중" onBack={back} onCheck={onRead} onDo={act({ action: 'ride-undo' }, '되돌림')} /></Sheet>;
  }
  if (method) {
    return (
      <Sheet title={ride.guestName} onClose={onClose}>
        <ActStep job={job} ask={`${won(ride.balanceKRW)}, ${method === 'card' ? '카드로' : '현금으로'} 받았나요?`} why={`${dayWord(ride.date)} 잔금이에요.`} label="네, 받았어요" busyText="적는 중"
          warns={method === 'cash' && ride.balanceKRW >= CASH_RECEIPT_KRW ? ['현금영수증을 5일 안에 끊어 주세요. 손님이 말하지 않아도 끊어야 해요.'] : []} onBack={back} onCheck={onRead} onDo={act({ action: 'ride-got', method }, '잔금 받음')} />
      </Sheet>
    );
  }
  return (
    <Sheet title={ride.guestName} onClose={onClose}>
      <h2 className="cg-sheet-title">{ride.guestName}</h2>
      <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
        <p className="cs-big">{won(ride.balanceKRW)}<small>{ride.state === 'got' ? '받은 잔금' : `${ride.date === today ? '오늘' : dayWord(ride.date)} 받을 잔금`}</small></p>
        <hr />
        <ShortFacts rows={[['산 곳', '우리 사이트'], ['상품', ride.product], ['인원', `${ride.pax}명`], ['전체', won(ride.totalKRW)], ['PayPal 보증금, 받음', won(ride.totalKRW - ride.balanceKRW)]]} />
        {stamp && <Stamp text={stamp} tone={stamp === '되돌림' ? 'back' : 'done'} />}
      </div>
      {stamp ? <div className="cs-acts"><GoButton onClick={onClose}>닫기</GoButton></div>
        : ride.state === 'got' ? <div className="cs-acts"><button type="button" className="cg-button" onClick={() => setMethod('undo')}>고치기</button><button type="button" className="cg-button" onClick={onClose}>닫기</button></div>
          : <div className="cs-acts"><GoButton onClick={() => setMethod('card')}>카드로 받음</GoButton><GoButton onClick={() => setMethod('cash')}>현금으로 받음</GoButton></div>}
    </Sheet>
  );
}
