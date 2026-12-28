import { useState } from 'react';
import type { TranslationItem } from '@/pages/AdminTranslations';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { useOpened } from '@/lib/openedRow';
import { ActStep, NotSure, PagedRows, ShortNote, ShortRow, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing, useAct } from '@/lib/jobs';

const FROM: Record<TranslationItem['source'], { word: string; tone: ShortTone }> = { mapping: { word: '정해 둔 이름', tone: 'quiet' }, gemini: { word: 'AI가 옮김', tone: 'plain' }, manual: { word: '직접 고침', tone: 'good' } };

/** 번역 고치기: 한국 이름이 먼저, 손님께 보이는 이름이 아래. 누르면 그 자리에서 고친다. */
export function ShortTranslations({ items, total, limit, loading, error, lang, onLang, source, onSource, langs, onSearch, onReload, onCheck, onSave, onDelete }: {
  items: TranslationItem[]; total: number; limit: number; loading: boolean; error: string | null; lang: string; onLang: (lang: string) => void; source: string; onSource: (source: string) => void; langs: Record<string, string>;
  onSearch: (words: string) => void; onReload: () => void; /** 이 번역 하나를 서버에서 새로 읽는다 */ onCheck: (item: TranslationItem) => Promise<boolean>; onSave: (item: TranslationItem, text: string) => Promise<Did>; onDelete: (item: TranslationItem) => Promise<Did>;
}) {
  const { open: picked, show, done, stamp } = useOpened<TranslationItem>((item) => item.id);
  const open = picked && !stamp ? items.find((item) => item.id === picked.id) || picked : picked;
  const [words, setWords] = useState('');
  const [text, setText] = useState('');
  const [step, setStep] = useState<'edit' | 'delete'>('edit');
  const job = open ? `translation:${open.id}` : ''; // 글은 넣지 않는다: 저장하는 사이 목록의 글이 바뀌어도 잠겨 있어야 한다
  const { busy, unsure, error: problem, run, forget } = useAct(job);
  /** 이 창에서 마지막으로 본 서버의 글. 새로 읽어 달라졌으면, 손대지 않은 칸은 새 글로 바꾸고 고치던 글은 두고 알린다. */
  const [seen, setSeen] = useState('');
  const [other, setOther] = useState('');
  if (open && !stamp && open.translatedText !== seen) { setSeen(open.translatedText); if (text === seen || text.trim() === open.translatedText) { setText(open.translatedText); setOther(''); } else setOther(open.translatedText); }
  const look = (item: TranslationItem | null) => { if (isGoing(job)) return; setStep('edit'); forget(); setText(item ? item.translatedText : ''); setSeen(item ? item.translatedText : ''); setOther(''); show(item); };
  const same = !open || !text.trim() || text.trim() === open.translatedText;
  const save = async () => {
    if (!open || same || busy) return;
    const words = text.trim();
    await run(async () => { const did = await onSave(open, words); if (did.ok && done({ ...open, translatedText: words, source: 'manual' }, '고침')) { setText(words); setOther(''); } return did; });
  };
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title="번역 고치기" onRefresh={onReload} refreshing={loading} />
      <main className="cs-main">
        <form className="cs-bar border-b border-white/[0.13]" onSubmit={(event) => { event.preventDefault(); if (words.trim()) onSearch(words.trim()); }}>
          <input type="search" aria-label="장소 이름으로 찾기" placeholder="장소 이름으로 찾기" className="cs-find" value={words} onChange={(event) => { setWords(event.target.value); if (!event.target.value) onSearch(''); }} />
          <button type="submit" disabled={!words.trim()} className="min-h-[44px] min-w-[44px] shrink-0 text-right text-[15px] font-bold text-violet-200 disabled:opacity-40">찾기</button>
        </form>
        {error && <ShortWarn onRetry={onReload}>번역을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        <PagedRows key={`${lang}:${source}`} label="번역" items={error ? [] : items} keyOf={(item) => item.id} empty={loading ? '서버에 확인하는 중이에요.' : error ? '못 읽었어요.' : '찾는 번역이 없어요.'}
          render={(item) => <ShortRow title={item.originalText} sub={item.translatedText} value={langs[item.lang] || item.lang} {...FROM[item.source]} onOpen={() => look(item)} />} />
        <div className="cs-bar border-t border-white/[0.09]">
          <div className="flex min-w-0 gap-2">
            <select aria-label="언어" className="cs-pickbox" value={lang} onChange={(event) => onLang(event.target.value)}><option value="">모든 언어</option>{Object.entries(langs).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
            <select aria-label="누가 옮겼는지" className="cs-pickbox" value={source} onChange={(event) => onSource(event.target.value)}><option value="">모두</option>{Object.entries(FROM).map(([key, from]) => <option key={key} value={key}>{from.word}</option>)}</select>
          </div>
          <ShortNote title="번역 고치기" label={loading || error ? '알아 둘 것' : `모두 ${total}건`}><p>외국인 손님께 보이는 한국 장소 이름이에요. 직접 고치면 AI가 다시 바꾸지 않아요.</p><p>한 번에 {limit}건까지 읽어요. 안 보이면 이름으로 찾아 주세요.</p></ShortNote>
        </div>
      </main>
      {open && (
        <Sheet key={open.id} title={open.originalText} onClose={() => look(null)}>
          {step === 'delete' && !stamp ? (
            <ActStep job={job} onCheck={() => onCheck(open)} hold ask="이 번역을 지울까요?" why={`${open.originalText}, ${open.translatedText}`} warns={['지우면 다음에 쓸 때 AI가 새로 옮겨요. 고쳐 두신 이름은 사라져요.']} label="꾹 눌러 지우기" busyText="지우는 중" onBack={() => setStep('edit')} onDo={async () => { const did = await onDelete(open); if (did.ok) done(open, '지움', 'back'); return did; }} />
          ) : (
            <>
              <h2 className="cg-sheet-title">{open.originalText}</h2>
              <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
                <label className="cs-tag block">손님께 보이는 이름 ({langs[open.lang] || open.lang})<textarea rows={2} className="cs-field-paper" value={text} disabled={busy || unsure || Boolean(stamp)} onChange={(event) => setText(event.target.value)} /></label>
                <p className="cs-tag mt-2">{FROM[open.source].word}</p>
                {stamp && <Stamp text={stamp.text} tone={stamp.tone} />}
              </div>
              {unsure && <NotSure job={job} onCheck={() => onCheck(open)}>저장됐는지 답을 못 받았어요. 적으신 글은 이 창에 그대로 있어요.</NotSure>}
              {other && !stamp && <div role="status" className="cs-warns"><p>지금 손님께는 "{other}"로 보여요. 적으신 글과 달라요.</p><button type="button" className="cs-link" disabled={busy || unsure} onClick={() => { setText(other); setOther(''); }}>지금 글로 두기</button></div>}
              {problem && <div role="alert" className="cs-warns"><p>안 됐어요. {problem}</p></div>}
              {!stamp && !unsure && <div className="cs-acts"><button type="button" className="cg-button is-minor" disabled={busy} onClick={() => setStep('delete')}>지우기</button><GoButton className="flex-[1.7]" disabled={same} busy={busy} busyText="고치는 중" onClick={() => { void save(); }}>이대로 고치기</GoButton></div>}
              <button type="button" className="cg-button mt-3 w-full" disabled={busy} onClick={() => look(null)}>닫기</button>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
