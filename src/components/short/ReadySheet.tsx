import { useState } from 'react';
import { GoButton, HoldButton } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ActStep, NotSure, ShortFacts } from '@/components/short/ShortParts';
import type { ReadyQuote } from '@/lib/depositQuotes';
import type { Did } from '@/lib/didIt';
import { useAct } from '@/lib/jobs';
import { plainTrouble } from '@/lib/plainTrouble';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const dayWord = (date: string) => (date ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일` : '날짜 없음');
const LANGUAGE = { en: '영어', ja: '일본어', zh: '중국어' };
const LINE: Record<string, string> = { ride: '이동', tour: '투어', night: '밤 시간', childSeat: '카시트' };
const VEHICLES: [string, string][] = [['staria_9', '스타리아'], ['sprinter', '스프린터'], ['bus', '버스']];
const numberOf = (text: string) => Number(text.replace(/\D/g, '')) || 0;

type Act = (body: Record<string, unknown>) => Promise<Did>;
type Look = 'look' | 'edit' | 'skip';

/** 문의에서 채운 견적 하나. 한국어 뜻을 먼저 보고, 한 번 누르면 그 글 그대로 손님께 나간다. */
export function ReadySheet({ row, today, onAct, onRead, onSent, onClose }: { row: ReadyQuote; today: string; onAct: Act; onRead: () => Promise<boolean>; onSent: (quoteId: string, later: boolean) => void; onClose: () => void }) {
  const [look, setLook] = useState<Look>(row.kind === 'fill' ? 'edit' : 'look');
  const title = `${row.guestName ? row.guestName : '이름 모름'}${row.pax ? ` ${row.pax}명` : ''}`;
  const [newer, setNewer] = useState(false); // 손님이 그 뒤에 글을 더 보낸 것을 알고 보낸다
  const job = `quote:ready:${row.id}:${row.rev}:send`;
  const { busy, unsure, error, run } = useAct(job);
  const back = () => setLook('look');
  const send = async () => {
    const did = await run(() => onAct({ action: 'ready-send', id: row.id, rev: row.rev, ...(newer ? { newer: true } : {}) }));
    if (did?.ok) onSent(String(did.json?.quoteId || ''), did.json?.later === true);
    else if (did?.json?.code === 'NEWER') setNewer(true);
  };

  if (look === 'edit') return <ReadyEdit row={row} today={today} title={title} onAct={onAct} onRead={onRead} onBack={row.kind === 'fill' ? onClose : back} onSaved={back} onSkip={() => setLook('skip')} onClose={onClose} />;
  if (look === 'skip') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={`quote:ready:${row.id}:${row.rev}:skip`} ask="이 견적을 보내지 않을까요?" why="목록에서 치워요. 손님께는 아무것도 안 나가요. 문의는 그대로 남아 있어요." label="치우기" busyText="치우는 중" onBack={back} onCheck={onRead} onDo={async () => { const did = await onAct({ action: 'ready-skip', id: row.id, rev: row.rev }); if (did.ok) onClose(); return did; }} />
      </Sheet>
    );
  }
  return (
    <Sheet title={title} onClose={() => { if (!busy) onClose(); }}>
      <h2 className="cg-sheet-title">{row.kind === 'ask' ? '되물을 글' : '손님께 갈 견적'}</h2>
      {row.reasons.length > 0 && <div className="cs-warns" role="note" aria-label="보고 보낼 까닭">{row.reasons.map((reason) => <p key={reason}>{reason}</p>)}</div>}
      {row.problem && <div role="alert" className="cs-warns"><p>{row.problem}</p></div>}
      {row.letter && (
        <div className="cs-paper"><p className="cs-tag">한국어 뜻</p><p className="cs-quote-letter">{row.letter.korean}</p>
          <details><summary className="cs-tag flex min-h-[44px] cursor-pointer items-center underline underline-offset-4">{LANGUAGE[row.language]}로 이렇게 나가요</summary><p className="cs-quote-letter">{row.letter.guest}</p></details></div>
      )}
      {row.kind === 'quote' && (
        <details><summary className="cs-link flex min-h-[44px] items-center">금액을 어떻게 셌는지</summary>
          <div className="cs-paper">{row.rides.map((ride, i) => (
            <ShortFacts key={i} rows={[[`${dayWord(ride.date)} ${ride.time}`, ride.priceKRW ? won(ride.priceKRW) : ''], ...ride.lines.map((line) => [LINE[line.key] || '더한 것', won(line.krw)] as [string, string]),
              ['잰 길', ride.km ? `${ride.km}km` : ''], ['지도에서 찾은 곳', ride.found.join(' → ')]]} />
          ))}</div>
        </details>
      )}
      <p className="cg-why mt-2">{row.channel === '사이트 문의' ? '사이트 문의에 적힌 메일로 나가요.' : `${row.channel} 답장으로 나가요.`}{row.kind === 'quote' && ' 손님이 내면 예약이 저절로 들어가요. 그날 차와 기사님이 되는지 보고 눌러 주세요.'}</p>
      {unsure && <NotSure job={job} onCheck={onRead}>갔는지 확인하지 못했어요. 손님 대화를 먼저 봐 주세요. 다시 보내지 마세요.</NotSure>}
      {error && <div role="alert" className="cs-warns"><p>{error}</p></div>}
      <div className="cs-acts">
        <button type="button" className="cg-button" disabled={busy || unsure} onClick={() => setLook('edit')}>고치기</button>
        {!unsure && <HoldButton busy={busy} busyText="보내는 중" disabled={!row.letter} onDone={() => { void send(); }}>{newer ? '그래도 꾹 눌러 보내기' : '꾹 눌러 이대로 보내기'}</HoldButton>}
      </div>
      <div className="flex justify-between"><a className="cs-link" href={row.source}>문의 읽기</a><button type="button" className="cs-link" onClick={() => setLook('skip')}>보내지 않기</button></div>
    </Sheet>
  );
}

interface Draft { date: string; time: string; from: string; to: string; krw: string }
function ReadyEdit({ row, today, title, onAct, onRead, onBack, onSaved, onSkip, onClose }: { row: ReadyQuote; today: string; title: string; onAct: Act; onRead: () => Promise<boolean>; onBack: () => void; onSaved: () => void; onSkip: () => void; onClose: () => void }) {
  const [guestName, setName] = useState(row.guestName);
  const [pax, setPax] = useState(row.pax ? String(row.pax) : '');
  const [bags, setBags] = useState(row.bags === null ? '' : String(row.bags));
  const [vehicle, setVehicle] = useState(row.vehicle);
  const [rides, setRides] = useState<Draft[]>(row.rides.map((ride) => ({ date: ride.date, time: ride.time, from: ride.from, to: ride.to, krw: ride.priceKRW ? String(ride.priceKRW) : '' })));
  const job = `quote:ready:${row.id}:${row.rev}:edit`;
  const { busy, unsure, error, run } = useAct(job);
  const [empty, setEmpty] = useState(false); // 저장은 됐지만 아직 보낼 글이 안 된다
  const change = (i: number, patch: Partial<Draft>) => setRides((all) => all.map((ride, at) => (at === i ? { ...ride, ...patch } : ride)));
  const save = async () => {
    const quote = { guestName, pax: numberOf(pax) || null, bags: bags === '' ? null : numberOf(bags), vehicle, rides: rides.map((ride) => ({ date: ride.date, time: ride.time, from: ride.from, to: ride.to, priceKRW: numberOf(ride.krw) || null })) };
    const did = await run(() => onAct({ action: 'ready-edit', id: row.id, rev: row.rev, quote }));
    const fill = (did?.json?.ready as ReadyQuote | undefined)?.kind === 'fill';
    setEmpty(Boolean(did?.ok) && fill);
    if (did?.ok && !fill) onSaved();
  };
  return (
    <Sheet title={title} onClose={() => { if (!busy) onClose(); }}>
      <div className="cs-step-in">
        <h2 className="cs-ask">{row.kind === 'fill' ? '금액과 차를 넣어 주세요' : '어디를 고칠까요?'}</h2>
        {row.reasons.length > 0 && <div className="cs-warns">{row.reasons.map((reason) => <p key={reason}>{reason}</p>)}</div>}
        {row.missing.length > 0 && <p className="cg-why mt-1">손님이 안 적은 것: {row.missing.join(', ')}</p>}
        <fieldset className="contents" disabled={busy || unsure}>
          <label className="cs-input">손님 이름 (모르면 비워 두세요)<input value={guestName} autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label className="cs-input">몇 명<input value={pax} inputMode="numeric" onChange={(event) => setPax(event.target.value)} /></label>
            <label className="cs-input">캐리어 몇 개<input value={bags} inputMode="numeric" onChange={(event) => setBags(event.target.value)} /></label>
          </div>
          <div className="cs-choice" role="group" aria-label="차">{VEHICLES.map(([key, label]) => <button key={key} type="button" aria-pressed={vehicle === key} onClick={() => setVehicle(key)}>{label}</button>)}</div>
          {rides.map((ride, i) => (
            <fieldset key={i} className="cs-paper mt-2" aria-label={`${i + 1}번째 이동`}>
              <div className="grid grid-cols-2 gap-2">
                <label className="cs-input">날짜<input type="date" min={today} value={ride.date} onChange={(event) => change(i, { date: event.target.value })} /></label>
                <label className="cs-input">{row.rides[i]?.arrival ? '비행기 도착 시각' : '시각'}<input type="time" value={ride.time} onChange={(event) => change(i, { time: event.target.value })} /></label>
              </div>
              <label className="cs-input">타는 곳 (손님 글에 그대로 나가요)<input value={ride.from} maxLength={60} onChange={(event) => change(i, { from: event.target.value })} /></label>
              {!row.tour && <label className="cs-input">내리는 곳<input value={ride.to} maxLength={60} onChange={(event) => change(i, { to: event.target.value })} /></label>}
              <label className="cs-input">금액 (원, 세금 포함)<input value={numberOf(ride.krw) ? numberOf(ride.krw).toLocaleString('ko-KR') : ''} inputMode="numeric" onChange={(event) => change(i, { krw: event.target.value })} /></label>
            </fieldset>
          ))}
        </fieldset>
        <p className="cg-why mt-2">날짜나 장소를 바꿔도 금액은 저절로 안 바뀌어요. 금액도 함께 봐 주세요.</p>
        {unsure && <NotSure job={job} onCheck={onRead}>저장됐는지 답을 못 받았어요. 닫고 목록을 새로 읽어 주세요.</NotSure>}
        {empty && <div role="alert" className="cs-warns"><p>아직 보낼 글이 안 돼요. 비어 있는 칸: {[!vehicle && '차', rides.some((ride) => !numberOf(ride.krw)) && '금액', rides.some((ride) => !ride.date) && '날짜'].filter(Boolean).join(', ')}. 채우고 다시 눌러 주세요.</p></div>}
        {error && <div role="alert" className="cs-warns"><p>안 됐어요. {plainTrouble(error)}</p></div>}
        <div className="cs-acts">
          <button type="button" className="cg-button" disabled={busy} onClick={onBack}>{row.kind === 'fill' ? '닫기' : '뒤로'}</button>
          {!unsure && <GoButton className="flex-[1.7]" busy={busy} busyText="저장하는 중" onClick={() => { void save(); }}>고친 글 보기</GoButton>}
        </div>
        <div className="flex justify-between"><a className="cs-link" href={row.source}>문의 읽기</a><button type="button" className="cs-link" onClick={onSkip}>보내지 않기</button></div>
      </div>
    </Sheet>
  );
}
