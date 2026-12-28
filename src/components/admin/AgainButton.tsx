import { useSyncExternalStore } from 'react';
import { onReadAgain, pressReadAgain, readingAgain } from '@/lib/readAgain';

/** 못 읽은 것을 다시 읽는 단추. 바로 또 못 읽으면 화면이 그대로라 안 눌린 것처럼 보인다. 누르면 잠깐이라도 '읽는 중'이 된다. 그사이 다시 눌러도 막지 않고, 이름은 그대로 둔다. */
export function AgainButton({ onClick, className, children = '다시 읽기' }: { onClick: () => void; className: string; children?: string }) {
  const going = useSyncExternalStore(onReadAgain, readingAgain, () => false);
  return <button type="button" className={className} aria-label={children} aria-busy={going} onClick={() => { pressReadAgain(); onClick(); }}>{going ? '읽는 중' : children}</button>;
}
