import { useState } from 'react';
import { GoButton, Stamp } from '@/components/glance/Feel';
import { FOREIGN, isLearned, isTeachDraft, teach, teachTrouble, type Taught, type TeachDraft, type TeachItem, type TeachOther, type TeachQuestion } from '@/lib/botTeach';
import '@/styles/control-teach.css';

/** 세 언어의 한글 뜻. 누르면 손님이 받을 글이 그 아래 보인다. */
export function Meanings({ item }: { item: Pick<TeachItem, 'answer' | 'meaning'> }) {
  return (
    <div className="ct-meanings">
      {FOREIGN.map(([lang, name]) => (
        <details key={lang}>
          <summary><b>{name}</b><span>{item.meaning ? item.meaning[lang] : ''}</span></summary>
          <p lang={lang === 'zh' ? 'zh-CN' : lang}>{item.answer[lang]}</p>
        </details>
      ))}
    </div>
  );
}

/**
 * 한 답을 가르치는 두 걸음: 적기 → "다음부터 이렇게 답할까요?". 확인을 누르기 전에는 아무것도 저장되지 않는다.
 * question = 봇이 못 답한 질문, taught = 이미 배운 답을 고칠 때, 둘 다 없으면 질문부터 직접 적는다.
 */
export function TeachFlow({ token, question, taught, enabled, onDone, onSkip, onClose }: {
  token: () => Promise<string>; question?: TeachQuestion; taught?: Taught; enabled: boolean; /** 저장된 답. 도장을 찍은 뒤 부른다 */ onDone: (saved: Taught) => void; onSkip?: () => Promise<boolean>; onClose: () => void;
}) {
  const [ask, setAsk] = useState(taught ? taught.ask : question?.original || question?.question || '');
  const [said, setSaid] = useState(taught ? taught.answer.ko : question ? question.reply : '');
  const [draft, setDraft] = useState<TeachDraft | null>(null);
  const [draftId, setDraftId] = useState('');
  const [ticks, setTicks] = useState<string[]>([]);
  const [busy, setBusy] = useState<'' | 'make' | 'save' | 'skip'>('');
  const [trouble, setTrouble] = useState('');
  const [stamp, setStamp] = useState('');
  const left = draft?.ticks.filter(tick => !ticks.includes(tick.key || tick.code)).length || 0;
  const ready = said.trim() !== '' && ask.trim() !== '' && !left;
  const resetChecks = () => { setDraft(null); setTicks([]); setTrouble(''); };
  const confirmations = draft?.ticks.map(tick => {
    const key = tick.key || tick.code;
    return (
      <label key={key} className="ct-tick"><input type="checkbox" checked={ticks.includes(key)} disabled={Boolean(busy)} onChange={(event) => setTicks((now) => (event.target.checked ? [...now, key] : now.filter(value => value !== key)))} /><span>{tick.say}</span></label>
    );
  });

  const make = async () => {
    setBusy('make'); setTrouble('');
    const did = await teach(token, { action: 'make', said: said.trim(), question: ask.trim(), inputTicks: ticks, ...(question ? { key: question.key } : {}), ...(taught ? { id: taught.id } : {}) });
    setBusy('');
    if (!did.ok || !isTeachDraft(did.json?.data)) { setTrouble(teachTrouble(did)); return; }
    setDraft(did.json.data); setTicks([]);
    if (!did.json.data.item) { setTrouble(did.json.data.blocks.map(block => block.say).join(' ')); return; }
    setDraftId(crypto.randomUUID());
  };
  const save = async (use: 'answer' | 'manual', replace?: TeachOther[]) => {
    if (!draft?.item || left || draft.blocks.length) return;
    setBusy('save'); setTrouble('');
    const other = replace ? { replacements: replace.map(({ id, revision }) => ({ id, revision })) } : {};
    const did = await teach(token, taught && use === 'answer'
      ? { action: 'edit', id: taught.id, revision: taught.revision, item: draft.item, ticks, ...other }
      : { action: 'save', draftId, item: draft.item, ticks, use, ...(question ? { key: question.key } : {}), ...other });
    setBusy('');
    // 답을 못 들었어도 같은 확인은 한 번만 저장된다(draftId). 그래서 다시 눌러도 된다.
    if (!did.ok) { setTrouble(did.unsure ? '저장됐는지 답을 못 받았어요. 다시 눌러도 두 번 저장되지 않아요.' : teachTrouble(did)); return; }
    setStamp(use === 'manual' ? '남겼어요' : '배웠어요');
    const saved = (did.json?.data as { taught: Taught }).taught;
    window.setTimeout(() => onDone(saved), 1400);
  };
  const skip = async () => {
    if (!onSkip) return;
    setBusy('skip'); setTrouble('');
    const ok = await onSkip();
    setBusy('');
    if (!ok) setTrouble('넘기지 못했어요. 잠시 뒤 다시 눌러 주세요.');
  };
  const wrong = trouble && <div role="alert" className="cs-warns"><p>{trouble}</p></div>;

  if (draft?.item) {
    const { item, blocks } = draft;
    const against = draft.against || [];
    const manual = against.filter((other) => !isLearned(other.id));
    const old = against.filter((other) => isLearned(other.id));
    return (
      <>
        <h2 className="cs-ask">{blocks.length ? '이대로는 가르칠 수 없어요' : against.length ? '다른 답이 이미 있어요' : '다음부터 이렇게 답할까요?'}</h2>
        {blocks.length > 0 && <ul role="alert" className="ct-blocks">{blocks.map((block) => <li key={block.code}>{block.say}</li>)}</ul>}
        {item && (
          <div className={`cs-paper ${stamp ? 'is-done' : ''}`}>
            <p className="cs-tag">이렇게 물으면</p>
            <p className="ct-ask">{item.ask}</p>
            {item.askEn && <p lang="en">{item.askEn}</p>}
            <hr />
            <p className="cs-tag">봇의 답</p>
            <p className="cs-say">{item.answer.ko}</p>
            {item.meaning && <Meanings item={item} />}
            {stamp && <Stamp text={stamp} />}
          </div>
        )}
        {!stamp && against.map((other) => <p key={other.id} className="ct-other"><b>{isLearned(other.id) ? '전에 배운 답' : '매뉴얼 답'}</b>{other.ko}</p>)}
        {!stamp && !blocks.length && draft.compared === false && <p className="cs-warns">매뉴얼과 어긋나는지는 확인하지 못했어요. 다시 만들면 또 확인해요.</p>}
        {!stamp && !blocks.length && confirmations}
        {wrong}
        {!stamp && (
          <>
            {manual.length > 0 && <button type="button" className="cg-button mt-3 w-full" disabled={Boolean(busy) || left > 0} onClick={() => { void save('manual'); }}>매뉴얼을 이 답으로 고쳐 달라고 남기기</button>}
            {old.length > 0 && <button type="button" className="cg-button mt-3 w-full" disabled={Boolean(busy) || left > 0} onClick={() => { void save('answer', old); }}>{old.length > 1 ? `전에 배운 답 ${old.length}개를 모두 이 답으로 바꾸기` : '전에 배운 답을 이 답으로 바꾸기'}</button>}
            <div className="cs-acts">
              <button type="button" className={`cg-button ${blocks.length ? 'is-filled' : ''}`} disabled={Boolean(busy)} onClick={resetChecks}>고쳐 쓰기</button>
              {!blocks.length && item && (against.length
                ? <button type="button" className="cg-button" disabled={Boolean(busy) || left > 0} onClick={() => { void save('answer'); }}>둘 다 맞아요, 저장</button>
                : <GoButton className="flex-[1.7]" busy={busy === 'save'} busyText="저장하는 중" disabled={left > 0} onClick={() => { void save('answer'); }}>{left > 0 ? '위를 확인해 주세요' : '네, 이렇게 답해요'}</GoButton>)}
            </div>
            <button type="button" className="cg-button mt-3 w-full" disabled={Boolean(busy)} onClick={onClose}>{manual.length ? '매뉴얼 답 그대로 두고 닫기' : '저장하지 않고 닫기'}</button>
          </>
        )}
      </>
    );
  }
  return (
    <>
      <h2 className="cg-sheet-title">{taught ? '배운 답 고치기' : '봇에게 가르치기'}</h2>
      <div className="cs-paper">
        {question?.original && <p className="ct-ask">{question.question}</p>}
        <label className="cs-tag block">{question ? '손님이 물은 것' : '손님이 물을 말'}<textarea rows={2} maxLength={1000} className="cs-field-paper" placeholder="예) 차에 우산이 있나요?" value={ask} disabled={Boolean(busy)} onChange={(event) => { resetChecks(); setAsk(event.target.value); }} /></label>
        <label className="cs-tag mt-3 block">{question && question.reply ? '내가 쓴 답' : '봇이 할 답'}<textarea rows={4} maxLength={4000} className="cs-field-paper" placeholder="한국어로 편하게 적어 주세요" value={said} disabled={Boolean(busy)} onChange={(event) => { resetChecks(); setSaid(event.target.value); }} /></label>
      </div>
      <p className="cg-why mt-3">이름, 연락처, 날짜, 예약 번호와 건강 이야기는 먼저 빼 주세요. {enabled ? '다음 화면에서 한글 뜻을 보고 정하세요.' : '스위치를 켠 뒤부터 이 답을 써요.'}</p>
      {draft && draft.ticks.length > 0 && <p className="cg-why mt-3">AI에 보내기 전에 확인해 주세요. 사람 이름이면 위에서 빼 주세요.</p>}
      {confirmations}
      {wrong}
      <div className="cs-acts">
        {onSkip && <button type="button" className="cg-button is-minor" disabled={Boolean(busy)} onClick={() => { void skip(); }}>{busy === 'skip' ? '넘기는 중' : '안 가르치기'}</button>}
        <GoButton className="flex-[1.7]" busy={busy === 'make'} busyText="네 언어로 옮기는 중" disabled={!ready || busy === 'skip'} onClick={() => { void make(); }}>네 언어로 만들기</GoButton>
      </div>
      <button type="button" className="cg-button mt-3 w-full" disabled={Boolean(busy)} onClick={onClose}>닫기</button>
    </>
  );
}
