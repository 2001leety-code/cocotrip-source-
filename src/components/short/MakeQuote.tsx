import { useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { GoButton } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { NotSure } from '@/components/short/ShortParts';
import { newQuoteId, type QuoteLanguage, type QuoteSeed } from '@/lib/depositQuotes';
import type { Did } from '@/lib/didIt';
import { useAct } from '@/lib/jobs';
import { plainTrouble } from '@/lib/plainTrouble';
import { DEPOSIT_PERCENTS, MAX_QUOTE_DAYS, depositOf, readQuote, splitBalance, usdCentsOf, usdText } from '../../../api/_shared/deposit-quote.js';

const LANGUAGES: [QuoteLanguage, string][] = [['en', '영어'], ['ja', '일본어'], ['zh', '중국어']];
const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const numberOf = (text: string) => Number(text.replace(/\D/g, '')) || 0;
const nextDate = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
const dayWord = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
interface Row { date: string; place: string; krw: string }

/** 견적 만들기 두 걸음: 누구인지, 언제 얼마인지. 보증금과 날마다의 잔금은 저절로 나뉜다. */
export function MakeQuote({ today, seed, onAct, onMade, onClose }: { today: string; seed?: QuoteSeed; onAct: (body: Record<string, unknown>) => Promise<Did>; onMade: (id: string) => void; onClose: () => void }) {
  const [id] = useState(newQuoteId);
  const [step, setStep] = useState<'who' | 'when'>('who');
  const [guestName, setName] = useState(seed?.guestName || '');
  const [guestEmail, setEmail] = useState(seed?.guestEmail || '');
  const [language, setLanguage] = useState<QuoteLanguage>('en');
  const [pax, setPax] = useState(seed?.pax && seed.pax > 0 ? Math.min(45, seed.pax) : 2);
  const [rows, setRows] = useState<Row[]>([{ date: seed?.date && seed.date >= today ? seed.date : '', place: '', krw: '' }]);
  const [total, setTotal] = useState('');
  const [percent, setPercent] = useState<number>(DEPOSIT_PERCENTS[0]);
  const [apart, setApart] = useState(false);
  const [stopWait, setStopWait] = useState(false);
  const { busy, unsure, error, run } = useAct(`quote:${id}:create`);

  const totalKRW = numberOf(total);
  const depositKRW = depositOf(totalKRW, percent);
  const even = splitBalance(totalKRW - depositKRW, rows.length);
  const balances = rows.map((row, i) => (apart ? numberOf(row.krw) : even[i] || 0));
  const quote = { guestName, guestEmail, language, pax, totalKRW, depositKRW, stopWait, days: rows.map((row, i) => ({ date: row.date, place: row.place, balanceKRW: balances[i] })) };
  const read = readQuote(quote, { today }) as { ok: boolean; code?: string; error?: string };
  const whoProblem = !read.ok && (read.code === 'NAME' || read.code === 'EMAIL') ? read.error : '';
  const change = (i: number, patch: Partial<Row>) => setRows((all) => all.map((row, at) => (at === i ? { ...row, ...patch } : row)));
  const addDay = () => setRows((all) => { const last = all[all.length - 1].date; return [...all, { date: last ? nextDate(last) : '', place: '', krw: '' }]; });
  const save = async () => { const did = await run(() => onAct({ action: 'create', id, quote })); if (did && did.ok) onMade(id); };
  const left = totalKRW - depositKRW - balances.reduce((sum, value) => sum + value, 0);

  return (
    <Sheet title="견적 만들기" onClose={() => { if (!busy) onClose(); }}>
      {step === 'who' ? (
        <div className="cs-step-in">
          <h2 className="cs-ask">누구 견적이에요?</h2>
          <label className="cs-input">손님 이름<input value={guestName} autoComplete="off" onChange={(event) => setName(event.target.value)} /></label>
          <label className="cs-input">손님 메일 (없으면 비워 두세요)<input value={guestEmail} inputMode="email" autoCapitalize="none" autoComplete="off" onChange={(event) => setEmail(event.target.value)} /></label>
          <div className="cs-choice" role="group" aria-label="손님 말">{LANGUAGES.map(([key, label]) => <button key={key} type="button" aria-pressed={language === key} onClick={() => setLanguage(key)}>{label}</button>)}</div>
          <div className="cs-count" role="group" aria-label="몇 명">
            <button type="button" className="cg-button" aria-label="한 명 빼기" disabled={pax <= 1} onClick={() => setPax(pax - 1)}><Minus className="h-5 w-5" aria-hidden="true" /></button>
            <output>{pax}명</output>
            <button type="button" className="cg-button" aria-label="한 명 더하기" disabled={pax >= 45} onClick={() => setPax(pax + 1)}><Plus className="h-5 w-5" aria-hidden="true" /></button>
          </div>
          {guestName.trim() && whoProblem && <div role="alert" className="cs-warns"><p>{whoProblem}</p></div>}
          <div className="cs-acts">
            <button type="button" className="cg-button" onClick={onClose}>닫기</button>
            <GoButton className="flex-[1.7]" disabled={Boolean(whoProblem)} onClick={() => setStep('when')}>다음</GoButton>
          </div>
        </div>
      ) : (
        <div className="cs-step-in">
          <h2 className="cs-ask">언제, 모두 얼마예요?</h2>
          <fieldset className="contents" disabled={busy || unsure}>
            {rows.map((row, i) => (
              <div key={i} className="cs-quote-day">
                <input type="date" aria-label={`${i + 1}일째 날짜`} min={today} value={row.date} onChange={(event) => change(i, { date: event.target.value })} />
                <input aria-label={`${i + 1}일째 어디`} placeholder="어디 (우리만 봐요)" maxLength={40} value={row.place} onChange={(event) => change(i, { place: event.target.value })} />
                {rows.length > 1 && <button type="button" aria-label={`${i + 1}일째 빼기`} onClick={() => setRows((all) => all.filter((_, at) => at !== i))}><X className="h-5 w-5" aria-hidden="true" /></button>}
              </div>
            ))}
            <div className="flex items-center justify-between">
              {rows.length < MAX_QUOTE_DAYS ? <button type="button" className="cs-link" onClick={addDay}>하루 더</button> : <span />}
              <button type="button" role="switch" aria-checked={stopWait} className="cs-link !no-underline" onClick={() => setStopWait(!stopWait)}>들르는 곳 30분 안내 <b className={stopWait ? 'text-emerald-300' : ''}>{stopWait ? '넣음' : '안 넣음'}</b></button>
            </div>
            <label className="cs-input !mt-1">전체 금액 (원, 세금 포함)<input value={totalKRW ? totalKRW.toLocaleString('ko-KR') : ''} inputMode="numeric" autoComplete="off" onChange={(event) => setTotal(event.target.value)} /></label>
            <div className="cs-choice" role="group" aria-label="보증금">{DEPOSIT_PERCENTS.map((value) => <button key={value} type="button" aria-pressed={percent === value} onClick={() => setPercent(value)}>보증금 {value}%</button>)}</div>
            {totalKRW > 0 && (
              <div className="cs-paper">
                <dl className="cs-facts">
                  <div><dt>PayPal 보증금</dt><dd>{won(depositKRW)} ({usdText(usdCentsOf(depositKRW))})</dd></div>
                  {rows.map((row, i) => <div key={i}><dt>{row.date ? dayWord(row.date) : `${i + 1}일째`} 현장</dt><dd>{apart ? <input aria-label={`${i + 1}일째 잔금`} inputMode="numeric" value={numberOf(row.krw) ? numberOf(row.krw).toLocaleString('ko-KR') : ''} onChange={(event) => change(i, { krw: event.target.value })} /> : won(balances[i])}</dd></div>)}
                </dl>
                {rows.length > 1 && <button type="button" className="cs-tag min-h-[44px] underline underline-offset-4" onClick={() => { setRows((all) => all.map((row, i) => ({ ...row, krw: String(even[i] || 0) }))); setApart(!apart); }}>{apart ? '똑같이 나누기' : '날마다 다르게'}</button>}
                {apart && left !== 0 && <p role="alert" className="cs-tag !text-[#a3271f]">{left > 0 ? `${won(left)}을 더 넣어 주세요.` : `${won(-left)}이 넘어요.`}</p>}
              </div>
            )}
          </fieldset>
          {unsure && <NotSure job={`quote:${id}:create`}>저장됐는지 답을 못 받았어요. 닫고 목록을 새로 읽어 주세요.</NotSure>}
          {error && <div role="alert" className="cs-warns"><p>안 됐어요. {plainTrouble(error)}</p></div>}
          {totalKRW > 0 && !read.ok && read.code !== 'SUM' && <div className="cs-warns"><p>{read.error}</p></div>}
          <div className="cs-acts">
            <button type="button" className="cg-button" disabled={busy} onClick={() => setStep('who')}>뒤로</button>
            {!unsure && <GoButton className="flex-[1.7]" busy={busy} busyText="저장하는 중" disabled={!read.ok} onClick={() => { void save(); }}>보낼 글 보기</GoButton>}
          </div>
        </div>
      )}
    </Sheet>
  );
}
