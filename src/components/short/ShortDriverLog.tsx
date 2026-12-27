import { useState } from 'react';
import type { LogType, TelegramLogEntry } from '@/components/admin/TelegramLogs';
import { ReadSheet } from '@/components/glance/Sheet';
import { PagedRows, ShortFacts, ShortRow, ShortTabs, ShortWarn, type ShortTone } from '@/components/short/ShortParts';
import { StaleNote } from '@/components/admin/StaleNote';
import { type LiveState } from '@/lib/watchFresh';

type Tab = 'all' | LogType;
const WORD: Record<LogType, { word: string; tone: ShortTone }> = {
  dispatch_sent: { word: '답 기다림', tone: 'warn' }, inquiry_accepted: { word: '수락', tone: 'good' }, inquiry_rejected: { word: '거절', tone: 'bad' },
  inquiry_timeout: { word: '답 없음', tone: 'bad' }, pii_deleted: { word: '정보 지움', tone: 'quiet' },
};
const at = (ms: number) => new Date(ms + 9 * 3_600_000).toISOString();
const when = (ms: number) => { const iso = at(ms); return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}\n${iso.slice(11, 16)}`; };

/** 기사 연락 짧게 보기: 답 갈래마다 몇 건인지 먼저, 고른 갈래만 넘겨 본다. */
export function ShortDriverLog({ logs, drivers, live, loading, error, filter, onFilter, search, onSearch }: {
  logs: TelegramLogEntry[]; drivers: string[]; live: LiveState; loading: boolean; error: string | null;
  filter: string; onFilter: (driver: string) => void; search: string; onSearch: (text: string) => void;
}) {
  const [tab, setTab] = useState<Tab>('all');
  const [open, setOpen] = useState<TelegramLogEntry | null>(null);
  const count = (type: LogType) => (live === 'live' ? logs.filter((log) => log.type === type).length : null);
  const list = tab === 'all' ? logs : logs.filter((log) => log.type === tab);
  const narrowed = filter !== 'all' || search !== '';
  return (
    <>
      <ShortTabs label="기사님 답" value={tab} onChange={setTab} tabs={[
        { key: 'all', label: '모두', count: live === 'live' ? logs.length : null }, { key: 'dispatch_sent', label: '답 기다림', count: count('dispatch_sent') },
        { key: 'inquiry_accepted', label: '수락', count: count('inquiry_accepted') }, { key: 'inquiry_rejected', label: '거절', count: count('inquiry_rejected') },
        { key: 'inquiry_timeout', label: '답 없음', count: count('inquiry_timeout') },
      ]} />
      {error && <ShortWarn>기사 연락을 못 읽었어요. 없다는 뜻이 아니에요. {error}</ShortWarn>}
      <StaleNote state={live} hasOld={!loading} />
      <PagedRows label="기사 연락" items={list} keyOf={(log) => log.id}
        empty={live !== 'live' ? (live === 'failed' ? '못 읽었어요.' : '서버에 확인하는 중이에요.') : narrowed ? '찾는 기록이 없어요.' : tab === 'all' ? '아직 배차 기록이 없어요.' : '이 갈래에는 기록이 없어요.'}
        render={(log) => <ShortRow when={when(log.timestamp)} title={log.driver} sub={log.messagePreview} word={WORD[log.type].word} tone={WORD[log.type].tone} onOpen={() => setOpen(log)} />} />
      <div className="cs-bar border-t border-white/[0.09]">
        <input type="search" aria-label="예약번호나 내용으로 찾기" placeholder="예약번호로 찾기" className="cs-find" value={search} onChange={(event) => onSearch(event.target.value)} />
        <select aria-label="기사님" className="cs-pickbox max-w-[45%] shrink-0" value={filter} onChange={(event) => onFilter(event.target.value)}>
          <option value="all">모든 기사님</option>
          {drivers.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
      {open && (
        <ReadSheet title={`${open.driver} · ${WORD[open.type].word}`} onClose={() => setOpen(null)}>
          <ShortFacts rows={[['내용', open.messagePreview], ['예약번호', open.bookingId], ['때', new Date(open.timestamp).toLocaleString('ko-KR')]]} />
        </ReadSheet>
      )}
    </>
  );
}
