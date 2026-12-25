import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

/** 폰에서는 아래에서 올라오고, 넓은 화면에서는 가운데 뜨는 창. 긴 것은 이 안에서만 내려 본다. show 를 끄면 안에 적던 글을 둔 채로 감춘다. */
export function Sheet({ title, show = true, onClose, children }: { title: string; show?: boolean; onClose: () => void; children: ReactNode }) {
  const node = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = node.current;
    if (!el) return;
    if (show && !el.open && typeof el.showModal === 'function') el.showModal();
    return () => { if (el.open) el.close(); };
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
