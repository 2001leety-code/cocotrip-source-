// FaqTab — 탭 ⑧ FAQ (Q&A array, max 20)
import { Plus, Trash2, ChevronUp, ChevronDown } from 'lucide-react';
import type { Tour, FAQ } from '@/data/tours';
import { I18nField, I18nTextarea } from './I18nField';

interface Props {
  draft: Partial<Tour>;
  onChange: (patch: Partial<Tour>) => void;
}

const MAX_FAQS = 20;

function genFaqId(): string {
  return `faq_${Math.random().toString(36).slice(2, 8)}`;
}

export function FaqTab({ draft, onChange }: Props) {
  const faqs = draft.faqs || [];
  const setFaqs = (next: FAQ[]) => onChange({ faqs: next });

  const sorted = [...faqs].sort((a, b) => (a.order || 0) - (b.order || 0));

  const add = () => {
    if (faqs.length >= MAX_FAQS) return;
    const nextOrder = faqs.length > 0 ? Math.max(...faqs.map((f) => f.order || 0)) + 1 : 0;
    setFaqs([...faqs, {
      id: genFaqId(),
      question: { ko: '', en: '', ja: '', zh: '' },
      answer: { ko: '', en: '', ja: '', zh: '' },
      order: nextOrder,
    }]);
  };

  const remove = (id: string) => {
    if (!window.confirm('이 FAQ 를 삭제할까요?')) return;
    setFaqs(faqs.filter((f) => f.id !== id));
  };

  const update = (id: string, patch: Partial<FAQ>) => {
    setFaqs(faqs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  };

  const move = (id: string, dir: -1 | 1) => {
    const idx = sorted.findIndex((f) => f.id === id);
    if (idx < 0) return;
    const j = idx + dir;
    if (j < 0 || j >= sorted.length) return;
    // swap order values
    const a = sorted[idx];
    const b = sorted[j];
    const aOrder = a.order == null ? idx : a.order;
    const bOrder = b.order == null ? j : b.order;
    setFaqs(faqs.map((f) => {
      if (f.id === a.id) return { ...f, order: bOrder };
      if (f.id === b.id) return { ...f, order: aOrder };
      return f;
    }));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs text-slate-300">자주 묻는 질문. 최대 {MAX_FAQS}개.</p>
          <p className="text-xs text-slate-400">현재 {faqs.length}/{MAX_FAQS}개</p>
        </div>
        <button
          type="button"
          onClick={add}
          disabled={faqs.length >= MAX_FAQS}
          className="flex items-center gap-1.5 text-xs font-bold text-violet-200 bg-violet-400/15 px-3 py-1.5 rounded-lg hover:bg-violet-400/25 disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
          Q&A 추가
        </button>
      </div>

      {sorted.length === 0 && (
        <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-white/15 rounded-lg">
          등록된 FAQ 없음
        </div>
      )}

      {sorted.map((faq, idx) => (
        <div key={faq.id} className="border border-white/15 rounded-xl p-4 bg-white/[0.03]">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-200">Q&A {idx + 1}</span>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => move(faq.id, -1)} disabled={idx === 0}
                aria-label="위로" className="flex h-11 w-11 items-center justify-center rounded hover:bg-white/10 disabled:opacity-30">
                <ChevronUp className="w-3.5 h-3.5 text-slate-300" />
              </button>
              <button type="button" onClick={() => move(faq.id, 1)} disabled={idx === sorted.length - 1}
                aria-label="아래로" className="flex h-11 w-11 items-center justify-center rounded hover:bg-white/10 disabled:opacity-30">
                <ChevronDown className="w-3.5 h-3.5 text-slate-300" />
              </button>
              <button type="button" onClick={() => remove(faq.id)} aria-label="지우기" className="flex h-11 w-11 items-center justify-center rounded hover:bg-rose-400/15">
                <Trash2 className="w-3.5 h-3.5 text-rose-300" />
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <I18nField label="질문" value={faq.question} onChange={(v) => update(faq.id, { question: v })} required />
            <I18nTextarea label="답변" value={faq.answer} onChange={(v) => update(faq.id, { answer: v })} rows={3} required />
          </div>
        </div>
      ))}
    </div>
  );
}
