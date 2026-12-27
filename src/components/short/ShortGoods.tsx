import { useState } from 'react';
import type { ReactNode } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { GoButton } from '@/components/glance/Feel';
import { Sheet } from '@/components/glance/Sheet';
import { ActStep, PagedRows, ShortFacts, ShortNote, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import type { Did } from '@/lib/didIt';
import { isGoing } from '@/lib/jobs';

export type GoodState = 'published' | 'draft' | 'archived';
export interface Good { id: string; name: string; sub: string; state: GoodState; pic?: string; /** 손님이 보는 주소. 공개 중일 때만 */ see?: string; keep?: boolean }
export interface BaseTour { id: string; name: string; sub: string; pic?: string; already: boolean }

type Tab = GoodState | 'base';
const GOOD_WORD: Record<GoodState, { word: string; tone: ShortTone }> = { published: { word: '공개 중', tone: 'good' }, draft: { word: '초안', tone: 'warn' }, archived: { word: '보관', tone: 'quiet' } };
const EMPTY: Record<GoodState, string> = { published: '공개한 것이 없어요.', draft: '쓰는 중인 초안이 없어요.', archived: '보관한 것이 없어요.' };

/** 상품과 지역 코스 목록: 손님께 보이는 것이 몇 개인지 먼저. 고치는 화면은 한 번 더 눌러 들어간다. */
export function ShortGoods({ title, name, goods, base, loading, failed, onReload, onNew, onEdit, onBring, onCheck, bar }: {
  title: string; name: string; goods: Good[]; base?: BaseTour[]; loading: boolean; failed: boolean; onReload: () => void; onNew: () => void; onEdit: (id: string) => void;
  /** 기본 투어를 초안으로 복사한다. 되면 고치는 화면으로 간다. */ onBring?: (id: string, /** 덮어쓰는 줄 알고 꾹 누른 것 */ already: boolean) => Promise<Did>; onCheck?: () => Promise<boolean>; bar?: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('published');
  const [open, setOpen] = useState<Good | null>(null);
  // 번호로만 기억한다. 목록을 새로 읽으면 이미 가져온 투어인지도 새로 안다.
  const [bringId, setBringId] = useState<string | null>(null);
  const bring = bringId && base ? base.find((item) => item.id === bringId) : undefined;
  const job = bring ? `bring:${bring.id}` : '';
  const unknown = loading || failed;
  const count = (state: GoodState) => (loading || failed ? null : goods.filter((item) => item.state === state).length);
  const list = tab === 'base' ? [] : goods.filter((item) => item.state === tab);
  return (
    <div className="cs min-h-screen text-slate-100">
      <AdminPageHeader title={title} onRefresh={onReload} refreshing={loading} actions={<button type="button" className="cs-new" onClick={onNew}>새 {name}</button>} />
      <main className="cs-main">
        <ShortTabs<Tab> label={`${title} 갈래`} value={tab} onChange={setTab} tabs={[
          { key: 'published', label: '공개 중', count: count('published') }, { key: 'draft', label: '초안', count: count('draft') }, { key: 'archived', label: '보관', count: count('archived') }, ...(base ? [{ key: 'base' as const, label: '기본 투어', count: base.length }] : []),
        ]} />
        {failed && <ShortWarn onRetry={onReload}>목록을 못 읽었어요. 없다는 뜻이 아니에요.</ShortWarn>}
        {tab === 'base' && base ? (
          <PagedRows key="base" label="기본 투어" items={base} rowHeight={66} keyOf={(item) => item.id} empty="기본 투어가 없어요." render={(item) => <ShortRow pic={item.pic} title={item.name} sub={item.sub} word={unknown ? '확인 중' : item.already ? '가져옴' : '아직'} tone={!unknown && item.already ? 'good' : 'quiet'} onOpen={() => setBringId(item.id)} />} />
        ) : (
          <PagedRows key={tab} label={title} items={list} rowHeight={66} keyOf={(item) => item.id} empty={loading ? '서버에 확인하는 중이에요.' : failed ? '못 읽었어요.' : EMPTY[tab as GoodState]} render={(item) => <ShortRow pic={item.pic} title={item.name} sub={item.sub} {...GOOD_WORD[item.state]} onOpen={() => setOpen(item)} />} />
        )}
        {(bar || base) && <div className="cs-bar border-t border-white/[0.09]">{bar}{base && <ShortNote title="기본 투어" label="기본 투어가 뭔가요"><p>홈페이지에 처음부터 들어 있는 투어예요. 초안으로 가져와 고친 뒤 공개하면, 그때부터 고친 내용이 손님께 보여요.</p></ShortNote>}</div>}
      </main>
      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          <h2 className="cg-sheet-title">{open.name}</h2>
          {open.pic && <img src={open.pic} alt="" className="cs-photo" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}
          <ShortFacts rows={[['지금', GOOD_WORD[open.state].word], ['내용', open.sub], ['지우기', open.keep ? '지우지 않기로 한 상품이에요' : '']]} />
          <div className="cs-acts"><button type="button" className="cg-button" onClick={() => setOpen(null)}>닫기</button>{open.see && <a href={open.see} target="_blank" rel="noopener noreferrer" className="cg-button">손님 화면</a>}<GoButton className="flex-[1.4]" onClick={() => onEdit(open.id)}>고치기</GoButton></div>
        </Sheet>
      )}
      {bring && onBring && (
        <Sheet title={bring.name} onClose={() => { if (!isGoing(job)) setBringId(null); }}>
          <ActStep key={`${bring.already}`} job={job} onCheck={onCheck} hold={bring.already} ask={unknown ? '이미 가져온 투어인지 확인하고 있어요' : bring.already ? '이미 가져온 투어예요. 다시 가져올까요?' : '초안으로 가져올까요?'} why={bring.name} disabled={unknown} label={bring.already ? '꾹 눌러 덮어쓰기' : '초안으로 가져오기'} busyText="가져오는 중" onBack={() => setBringId(null)} onDo={() => onBring(bring.id, bring.already)}
            warns={unknown ? ['목록을 다 읽기 전에는 이미 고친 투어인지 몰라요. 그래서 잠가 둬요.'] : [bring.already ? '다시 가져오면 지금까지 고친 초안이 기본 내용으로 바뀌어요. 되돌릴 수 없어요.' : '초안만 생겨요. 공개하기 전에는 손님 화면이 바뀌지 않아요.']} />
        </Sheet>
      )}
    </div>
  );
}
