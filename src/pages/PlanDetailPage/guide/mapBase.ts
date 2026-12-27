// 하루 안내 지도의 바탕. 지도 엔진은 무거워서 지도 화면을 열 때만 받고, 오기 전과 못 받았을 때는 종이색 바탕만 보인다(길과 점은 그대로 보인다).
import type { PaperMap, PaperView } from '@/lib/maps/paperMap';
import { make } from './engine';
import type { GuideLang } from './types';

export interface MapBase {
  node: HTMLElement;
  look: (view: PaperView) => void;
  destroy: () => void;
}

/** 지도 화면이 곧 열릴 때 미리 받아 둔다. */
export const loadPaperMap = () => import('@/lib/maps/paperMap');

export function createMapBase(lang: GuideLang): MapBase {
  const node = make(null, { cls: 'pg-map-base' });
  const host = make(node, { cls: 'pg-map-canvas' });
  let map: PaperMap | null = null;
  let view: PaperView | null = null;
  let size = '';
  let closed = false;
  const open = () => {
    if (map || closed || !engine || !view || !node.isConnected) return;
    try { map = engine.createPaperMap(host, lang, view, () => host.classList.add('pg-ready')); } catch { closed = true; } // 지도를 못 그리는 폰은 종이 바탕으로
  };
  let engine: Awaited<ReturnType<typeof loadPaperMap>> | null = null;
  loadPaperMap().then((loaded) => { engine = loaded; open(); }).catch(() => undefined);
  return {
    node,
    look(next) {
      view = next;
      const now = `${next.w}x${next.h}`;
      if (now !== size) { size = now; host.style.width = `${next.w}px`; host.style.height = `${next.h}px`; map?.size(); }
      if (map) map.look(next); else open();
    },
    destroy() { closed = true; map?.destroy(); map = null; },
  };
}
