import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ActStep, ShortFacts } from '@/components/short/ShortParts';
import type { DepositQuote, QuoteDay } from '@/lib/depositQuotes';
import type { Did } from '@/lib/didIt';
import { CASH_RECEIPT_KRW, collectedKRW, nextDay, quoteLetter, usdText } from '../../../api/_shared/deposit-quote.js';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const dayWord = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
const LANGUAGE = { en: '영어', ja: '일본어', zh: '중국어' };
const CHECKS = ['날짜와 금액이 맞아요', '차와 기사님을 정했어요', '계약 서류를 봤어요'];
const DAY_WORD: Record<QuoteDay['state'], string> = { due: '받을 돈', got: '받음', missed: '못 받음', none: '없음' };

type Step = { kind: 'look' } | { kind: 'deposit'; from?: 'link' | 'other' } | { kind: 'twice' | 'seen' | 'arranged' | 'allow' } | { kind: 'cancel' } | { kind: 'collect'; day: QuoteDay; method: 'card' | 'cash' } | { kind: 'missed'; day: QuoteDay } | { kind: 'undo'; day: QuoteDay };

/** 견적 하나의 창. 지금 할 일 하나만 노랗게 보인다. */
export function QuoteSheet({ quote, today, onAct, onRead, onClose }: { quote: DepositQuote; today: string; onAct: (body: Record<string, unknown>) => Promise<Did>; onRead: () => Promise<boolean>; onClose: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'look' });
  const [seenRev, setSeenRev] = useState(quote.rev);
  const [ticks, setTicks] = useState<boolean[]>(() => CHECKS.map(() => false));
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  const [stamp, setStamp] = useState('');
  // 창을 열어 둔 사이에도 기한과 출발 시각은 지난다. 누르는 그때의 시각으로 본다.
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setOpenedAt(Date.now()), 15_000); return () => window.clearInterval(timer); }, []);
  const [checking, setChecking] = useState(false);
  const late = Boolean((quote.payByMs && quote.payByMs < openedAt) || (quote.leavesAtMs && quote.leavesAtMs <= openedAt)); // 글 속의 기한이 지났거나 첫 차가 떠나 그 링크로는 낼 수 없다
  const own = quoteLetter(quote, quote.payLink ? quote.payLink : '') as { guest: { text: string }; korean: { text: string } };
  const letter = quote.letter ? { guest: { text: quote.letter.guest }, korean: { text: quote.letter.korean } } : own;
  const day = nextDay(quote) as QuoteDay | null;
  const back = () => setStep({ kind: 'look' });
  const act = (action: string, done: string, extra: Record<string, unknown> = {}) => async () => {
    // 창을 연 때 본 판으로 보낸다. 그사이 목록이 새로 읽혀도 옛 화면의 되돌리기가 다른 기기에서 방금 적은 것을 지우지 않는다.
    const did = await onAct({ action, id: quote.id, rev: step.kind === 'look' ? quote.rev : seenRev, ...extra });
    if (did.ok) { setStamp(done); setStep({ kind: 'look' }); }
    return did;
  };
  const go = (next: Step) => { setStamp(''); setSeenRev(quote.rev); setStep(next); };
  const jobOf = (kind: string, date = '') => `quote:${quote.id}:${quote.rev}:${kind}:${date}`;
  const copy = () => { void navigator.clipboard.writeText(letter.guest.text).then(() => setCopied('yes'), () => setCopied('no')); };
  const copyLink = () => { void navigator.clipboard.writeText(quote.payLink || '').then(() => setCopied('yes'), () => setCopied('no')); };
  const title = `${quote.guestName} ${quote.pax}명`;
  const shut = <button type="button" className="cg-button" onClick={onClose}>닫기</button>;
  const money: [string, ReactNode][] = [
    ['전체', won(quote.totalKRW)],
    [quote.depositAtMs ? 'PayPal 보증금, 받음' : 'PayPal 보증금', `${won(quote.depositKRW)} (${usdText(quote.depositUsdCents)})`],
    ['돌려준 돈', quote.refundedUsdCents ? usdText(quote.refundedUsdCents) : ''],
  ];

  if (step.kind === 'deposit') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('deposit')} ask={`보증금 ${won(quote.depositKRW)}, 들어왔나요?`} why={step.from === 'other' ? '다른 길로 받은 돈을 눈으로 보고 눌러 주세요. 링크로도 들어오면 따로 알려 드려요.' : `PayPal에서 ${usdText(quote.depositUsdCents)}를 눈으로 보고 눌러 주세요.`} hold label="꾹 눌러 확인" busyText="적는 중"
          warns={[...(quote.status === 'canceled' ? ['그만둔 견적을 다시 살려요. 취소된 예약도 다시 확정으로 바뀌어요. 차와 기사님이 되는지 먼저 봐 주세요.'] : []), `예약 캘린더에 ${quote.days.map((item) => dayWord(item.date)).join(', ')} 예약이 들어가요.`]} onBack={back} onCheck={onRead} onDo={act('deposit', '보증금 받음', step.from ? { from: step.from } : {})} />
      </Sheet>
    );
  }
  if (step.kind === 'twice') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('twice')} ask="보증금을 다른 길로도 받았나요?" why="두 번 받은 것으로 적어요. 링크로 들어온 돈을 PayPal에서 돌려줘도 예약은 그대로예요." hold label="꾹 눌러 확인" busyText="적는 중"
          warns={[]} onBack={back} onCheck={onRead} onDo={act('deposit', '두 번 받음', { from: 'other' })} />
      </Sheet>
    );
  }
  if (step.kind === 'allow') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('allow')} ask="그날 괜찮으면 결제를 다시 열까요?" why="손님이 같은 링크로 다시 낼 수 있어요. 손님께 따로 알려 주세요." label="네, 받을게요" busyText="적는 중" onBack={back} onCheck={onRead} onDo={act('allow', '다시 엶')} />
      </Sheet>
    );
  }
  if (step.kind === 'arranged') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('arranged')} ask="차와 기사님을 정했나요?" why="예약 캘린더에서 정하고 계약 서류까지 봤으면 눌러 주세요. 손님께는 아무것도 안 나가요." label="네, 정했어요" busyText="적는 중" onBack={back} onCheck={onRead} onDo={act('arranged', '정함')} />
      </Sheet>
    );
  }
  if (step.kind === 'seen') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('seen')} ask="돌려주지 않고 그대로 둘까요?" why="환불이 실패했다는 말만 사라져요. 돈과 예약은 지금 그대로예요." label="그대로 둘게요" busyText="적는 중"
          warns={[]} onBack={back} onCheck={onRead} onDo={act('seen', '그대로 둠')} />
      </Sheet>
    );
  }
  if (step.kind === 'cancel') {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('cancel')} ask="이 견적을 그만둘까요?" why="손님께는 아무것도 안 나가요." hold label="꾹 눌러 그만두기" busyText="적는 중"
          warns={quote.status === 'sent' ? ['이미 글을 보낸 견적이에요. 손님께는 따로 알려 주세요.'] : []} onBack={back} onCheck={onRead} onDo={act('cancel', '그만둠')} />
      </Sheet>
    );
  }
  if (step.kind === 'collect') {
    const cash = step.method === 'cash' && step.day.balanceKRW >= CASH_RECEIPT_KRW;
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('collect', step.day.date)} ask={`${won(step.day.balanceKRW)}, ${step.method === 'card' ? '카드로' : '현금으로'} 받았나요?`} why={`${dayWord(step.day.date)} 잔금이에요.`} label="네, 받았어요" busyText="적는 중"
          warns={cash ? ['현금영수증을 5일 안에 끊어 주세요. 손님이 말하지 않아도 끊어야 해요.'] : []} onBack={back} onCheck={onRead} onDo={act('collect', '잔금 받음', { date: step.day.date, method: step.method })} />
      </Sheet>
    );
  }
  if (step.kind === 'missed' || step.kind === 'undo') {
    const undo = step.kind === 'undo';
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf(step.kind, step.day.date)} ask={undo ? `${dayWord(step.day.date)} 잔금을 다시 받을 돈으로 되돌릴까요?` : `${won(step.day.balanceKRW)}을 못 받았나요?`} why={undo ? '기록만 되돌려요. 돈은 움직이지 않아요.' : '손님이 안 오셨을 때 눌러요. 나중에 되돌릴 수 있어요.'}
          label={undo ? '되돌리기' : '못 받았어요'} busyText="적는 중" onBack={back} onCheck={onRead} onDo={act(step.kind, undo ? '되돌림' : '못 받음', { date: step.day.date })} />
      </Sheet>
    );
  }

  if (quote.status === 'draft' && quote.sendWait) {
    return (
      <Sheet title={title} onClose={onClose}>
        <h2 className="cg-sheet-title">아직 손님께 안 갔어요</h2>
        <p role="status" className="cg-why">메일 서버가 답하지 않아 몇 분 뒤 저절로 다시 보내요. 나가면 보증금 칸으로 옮겨요.</p>
        <div className="cs-paper"><p className="cs-tag">한국어 뜻</p><p className="cs-quote-letter">{letter.korean.text}</p></div>
        <div className="cs-acts">{shut}</div>
      </Sheet>
    );
  }
  if (quote.status === 'draft' && quote.maybeSent && copied === 'yes' && !checking) {
    return (
      <Sheet title={title} onClose={onClose}>
        <ActStep job={jobOf('sent')} ask="손님 대화에서 글을 보셨나요?" why="누르면 보증금을 기다리는 견적으로 옮겨요." label="네, 갔어요" busyText="적는 중" onBack={() => setCopied('')} onCheck={onRead} onDo={act('sent', '보냄')} />
      </Sheet>
    );
  }
  if (quote.status === 'draft' && !checking) {
    return (
      <Sheet title={title} onClose={onClose}>
        <h2 className="cg-sheet-title">손님께 갈 글</h2>
        {quote.maybeSent && <div role="alert" className="cs-warns"><p>이 글이 갔는지 확인하지 못했어요. 손님 대화를 먼저 봐 주세요.</p></div>}
        {quote.sendFailed && <div role="alert" className="cs-warns"><p>메일이 끝내 안 나갔어요. 손님은 아직 못 받았어요.</p></div>}
        {late && <div role="alert" className="cs-warns"><p>글에 적힌 결제 기한이 지났어요. 이 링크로는 낼 수 없으니 그만두고 새 견적을 만들어 주세요.</p></div>}
        <div className="cs-paper"><p className="cs-tag">한국어 뜻</p><p className="cs-quote-letter">{letter.korean.text}</p>
          <details><summary className="cs-tag flex min-h-[44px] cursor-pointer items-center underline underline-offset-4">{LANGUAGE[quote.language]}로 이렇게 나가요</summary><p className="cs-quote-letter">{letter.guest.text}</p></details></div>
        <div className="cs-acts">
          <button type="button" className="cg-button" onClick={() => go({ kind: 'cancel' })}>그만두기</button>
          {quote.maybeSent ? <GoButton className="flex-[1.7]" onClick={() => setCopied('yes')}>갔어요</GoButton> : late ? shut : <GoButton className="flex-[1.7]" onClick={() => setChecking(true)}>글이 맞아요</GoButton>}
        </div>
        {quote.maybeSent && !late && <button type="button" className="cs-link" onClick={() => setChecking(true)}>안 갔어요, 직접 보낼게요</button>}
      </Sheet>
    );
  }
  if (quote.status === 'draft' && copied === 'yes') {
    return (
      <Sheet title={title} onClose={onClose}>
        <p role="status" className="mb-3 text-sm font-semibold text-emerald-300">복사한 글을 손님 대화에 붙여 보내 주세요.</p>
        <ActStep job={jobOf('sent')} ask="손님께 보내셨나요?" why="누르면 보증금을 기다리는 견적으로 옮겨요." label="네, 보냈어요" busyText="적는 중" onBack={() => setCopied('')} onCheck={onRead} onDo={act('sent', '보냄')} />
      </Sheet>
    );
  }
  if (quote.status === 'draft' && copied === 'no') {
    return (
      <Sheet title={title} onClose={onClose}>
        <h2 className="cg-sheet-title">글을 길게 눌러 복사해 주세요</h2>
        <p role="alert" className="cg-why">이 폰에서는 단추로 복사가 안 돼요.</p>
        <div className="cs-paper"><p className="cs-quote-letter select-text">{letter.guest.text}</p></div>
        <div className="cs-acts">
          <button type="button" className="cg-button" onClick={copy}>다시 해 보기</button>
          <GoButton className="flex-[1.7]" onClick={() => setCopied('yes')}>직접 복사했어요</GoButton>
        </div>
      </Sheet>
    );
  }
  if (quote.status === 'draft') {
    return (
      <Sheet title={title} onClose={onClose}>
        <div className="cs-step-in">
          <h2 className="cs-ask">보내기 전에 봐 주세요</h2>
          <p className="cg-why mt-1">세 가지를 다 눌러야 보낼 수 있어요.</p>
          <ul className="cs-ticks">{CHECKS.map((check, i) => <li key={check}><button type="button" role="checkbox" aria-checked={ticks[i]} onClick={() => setTicks((all) => all.map((on, at) => (at === i ? !on : on)))}><i aria-hidden="true">{ticks[i] && <Check />}</i>{check}</button></li>)}</ul>
          <div className="cs-acts">
            <button type="button" className="cg-button" onClick={() => setChecking(false)}>뒤로</button>
            <GoButton className="flex-[1.7]" disabled={!ticks.every(Boolean)} onClick={copy}>글 복사하기</GoButton>
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={title} onClose={onClose}>
      <h2 className="cg-sheet-title">{title}</h2>
      <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
        {quote.status === 'sent' && <p className="cs-big">{won(quote.depositKRW)}<small>기다리는 보증금</small></p>}
        {quote.status === 'paid' && day && <p className="cs-big">{won(day.balanceKRW)}<small>{day.date === today ? '오늘' : dayWord(day.date)} 받을 잔금</small></p>}
        {quote.status === 'done' && <p className="cs-big">{won(quote.depositKRW + collectedKRW(quote))}<small>모두 받은 돈</small></p>}
        {quote.status === 'canceled' && <p className="cs-say">그만둔 견적이에요.</p>}
        {quote.refundFailed && <p role="alert" className="cs-say !text-[#a3271f]">환불이 실패했어요. 손님께 돈이 안 갔어요. PayPal에서 다시 돌려주세요.{quote.pay === 'review' ? ' 여행을 그대로 가면 아래에서 받은 것으로 눌러 주세요.' : !stamp && <button type="button" className="ml-2 underline underline-offset-4" onClick={() => go({ kind: 'seen' })}>그대로 두기</button>}</p>}
        {quote.pay === 'review' && !quote.refundFailed && <p role="alert" className="cs-say !text-[#a3271f]">PayPal을 열어 봐 주세요. 이 견적의 보증금을 눈으로 확인해야 해요.</p>}
        {quote.pay === 'twice' && !quote.refundFailed && <p role="alert" className="cs-say !text-[#a3271f]">보증금이 두 번 들어왔어요. 링크로 들어온 돈 한 번치를 PayPal에서 돌려주세요.</p>}
        {quote.pay === 'refunded' && <p className="cs-say">보증금을 손님께 모두 돌려줬어요.</p>}
        {quote.pay === 'extra' && <p className="cs-say">링크로 들어온 보증금은 돌려줬어요.</p>}
        {quote.refunding && <p role="status" className="cs-say">PayPal이 보증금을 돌려주는 중이에요.</p>}
        {quote.status === 'paid' && quote.fromInquiry && !quote.arranged && !stamp && <p role="status" className="cs-say">차와 기사님을 아직 안 정했어요.<button type="button" className="ml-2 underline underline-offset-4" onClick={() => go({ kind: 'arranged' })}>정했어요</button></p>}
        {quote.status === 'sent' && late && <p role="status" className="cs-say">{quote.leavesAtMs && quote.leavesAtMs <= openedAt ? '첫 차가 떠날 시각이 지나' : '결제 기한이 지나'} 링크로는 낼 수 없어요. 손님이 다시 원하시면 새 견적을 만들어 주세요.</p>}
        {quote.held && <p role="alert" className="cs-say !text-[#a3271f]">손님이 내려고 했는데 그날이 막혔거나 다른 예약이 있어 멈췄어요. 손님께 답해 주세요.{!stamp && !late && <button type="button" className="ml-2 underline underline-offset-4" onClick={() => go({ kind: 'allow' })}>그날 괜찮아요</button>}</p>}
        {quote.pay === 'busy' && <p role="status" className="cs-say">손님이 지금 내는 중이에요. 끝나면 저절로 바뀌어요.</p>}
        <hr />
        <ShortFacts rows={money} />
        <dl className="cs-facts">{quote.days.map((item) => (
          <div key={item.date}><dt>{dayWord(item.date)} {quote.status === 'canceled' && item.state === 'due' ? '잔금, 안 받아요' : DAY_WORD[item.state]}{item.method && `, ${item.method === 'card' ? '카드' : '현금'}`}</dt>
            <dd>{won(item.balanceKRW)}{(item.state === 'got' || item.state === 'missed') && !stamp && <button type="button" className="ml-2 underline underline-offset-4" onClick={() => go({ kind: 'undo', day: item })}>고치기</button>}</dd></div>
        ))}</dl>
        {quote.letter && quote.status !== 'canceled' && <details><summary className="cs-tag flex min-h-[44px] cursor-pointer items-center underline underline-offset-4">{quote.auto ? '저절로 보낸 글 보기' : '보낸 글 보기'}</summary><p className="cs-quote-letter">{quote.letter.korean}</p></details>}
        {stamp && <Stamp text={stamp} tone={stamp === '그만둠' || stamp === '못 받음' || stamp === '되돌림' ? 'back' : 'done'} />}
      </div>
      {stamp ? <div className="cs-acts"><GoButton onClick={() => { setStamp(''); if (stamp === '보냄' || !day) onClose(); }}>{stamp === '보냄' || !day ? '닫기' : '확인'}</GoButton></div>
        : quote.pay === 'busy' ? <div className="cs-acts">{shut}</div>
        : quote.status === 'sent' && quote.payLink && quote.pay !== 'review' ? (
          <>
            {!late && <p className="cg-why mt-2" role="status">{copied === 'yes' ? '링크를 복사했어요. 손님 대화에 붙여 주세요.' : copied === 'no' ? '복사하지 못했어요. 다시 눌러 주세요.' : '손님이 링크로 내면 저절로 확인되고 예약이 들어가요.'}</p>}
            <div className="cs-acts">{shut}{!late && <GoButton className="flex-[1.7]" onClick={copyLink}>결제 링크 복사</GoButton>}</div>
            <div className="flex justify-between"><button type="button" className="cs-link" onClick={() => go({ kind: 'deposit', from: 'other' })}>다른 길로 받았어요</button><button type="button" className="cs-link" onClick={() => go({ kind: 'cancel' })}>그만두기</button></div>
          </>
        ) : quote.pay === 'review' ? (
          <>
            <div className="cs-acts"><button type="button" className="cg-button" onClick={onClose}>닫기</button><GoButton className="flex-[1.7]" onClick={() => go({ kind: 'deposit', from: 'link' })}>링크로 들어왔어요</GoButton></div>
            <div className="flex justify-between"><button type="button" className="cs-link" onClick={() => go({ kind: 'deposit', from: 'other' })}>다른 길로 받았어요</button>{quote.status === 'sent' && <button type="button" className="cs-link" onClick={() => go({ kind: 'cancel' })}>그만두기</button>}</div>
          </>
        ) : quote.status === 'sent' ? (
          <div className="cs-acts">
            <button type="button" className="cg-button" onClick={() => go({ kind: 'cancel' })}>그만두기</button>
            <GoButton className="flex-[1.7]" onClick={() => go({ kind: 'deposit' })}>보증금 들어왔어요</GoButton>
          </div>
        ) : quote.status === 'paid' && day ? (
          <>
            <div className="cs-acts">
              <GoButton onClick={() => go({ kind: 'collect', day, method: 'card' })}>카드로 받음</GoButton>
              <GoButton onClick={() => go({ kind: 'collect', day, method: 'cash' })}>현금으로 받음</GoButton>
            </div>
            <div className="flex justify-between"><button type="button" className="cs-link" onClick={() => go({ kind: 'missed', day })}>못 받았어요</button>{quote.pay === 'link' && <button type="button" className="cs-link" onClick={() => go({ kind: 'twice' })}>보증금을 또 받았어요</button>}<button type="button" className="cs-link" onClick={onClose}>닫기</button></div>
          </>
        ) : <><div className="cs-acts">{shut}</div>{quote.status === 'canceled' && <button type="button" className="cs-link" onClick={() => go({ kind: 'deposit', ...(quote.pay === 'refunded' ? { from: 'other' as const } : {}) })}>{quote.pay === 'refunded' ? '다른 길로 다시 받았어요' : '늦게 보증금이 들어왔어요'}</button>}</>}
    </Sheet>
  );
}
