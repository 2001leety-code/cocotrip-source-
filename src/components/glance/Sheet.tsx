import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { holdBack } from '@/lib/sheetBack';

/** 폰에서는 아래에서 올라오고, 넓은 화면에서는 가운데 뜨는 창. 긴 것은 이 안에서만 내려 본다. show 를 끄면 안에 적던 글을 둔 채로 감춘다. 폰의 뒤로 단추는 이 창만 닫는다. */
export function Sheet({ title, show = true, onClose, children }: { title: string; show?: boolean; onClose: () => void; children: ReactNode }) {
  const node = useRef<HTMLDialogElement>(null);
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    const el = node.current;
    if (!el || !show) return;
    let here = true;
    // 글자를 크게 쓰는 폰에서는 창이 맨 아래 '닫기'로 내려간 채 뜬다. 치는 칸이 없으면 제목부터 보인다.
    const open = () => {
      if (el.open || typeof el.showModal !== 'function') return;
      el.showModal();
      if (!el.querySelector('input, textarea, select')) el.scrollTop = 0;
    };
    // 폰 크롬은 뒤로 단추로 묻지 않고 창을 닫을 때가 있다. 그때도 화면이 닫힌 줄 알게 하고, 닫으면 안 되는 창(보내는 중)은 다시 띄운다.
    const forced = () => {
      if (el.open) return;
      latest.current();
      window.setTimeout(() => { if (here) open(); }, 0);
    };
    open();
    el.addEventListener('close', forced);
    const release = holdBack(() => latest.current());
    return () => {
      here = false;
      el.removeEventListener('close', forced);
      release();
      if (el.open) el.close();
    };
  }, [show]);
  return (
    <dialog ref={node} className="cg-sheet" aria-label={title}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="cg-sheet-body">{children}</div>
    </dialog>
  );
}

/** 제목과 닫기가 있는 창. 고르는 단계가 없는, 읽기만 하는 내용에 쓴다. */
export function ReadSheet({ title, note, show, onClose, children }: { title: string; note?: string; show?: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet title={title} show={show} onClose={onClose}>
      <h2 className="cg-sheet-title">{title}</h2>
      {note && <p className="cg-why mt-1">{note}</p>}
      <div className="mt-3">{children}</div>
      <button type="button" className="cg-button mt-3 w-full" onClick={onClose}>닫기</button>
    </Sheet>
  );
}
