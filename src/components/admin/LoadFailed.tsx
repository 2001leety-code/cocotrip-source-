import { AgainButton } from '@/components/admin/AgainButton';

/** 자료를 읽지 못했을 때. 빈 화면이나 0 대신, 없다는 뜻이 아니라는 것과 다시 읽는 단추를 보여 준다. */
export function LoadFailed({ title, detail, onRetry }: { title: string; detail?: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-4">
      <p className="text-sm font-semibold text-rose-200">{title}</p>
      {detail && <p className="mt-1 text-[13px] leading-5 text-slate-300">{detail}</p>}
      <AgainButton onClick={onRetry} className="mt-3 min-h-[44px] rounded-lg border border-rose-300/30 px-4 text-sm font-semibold text-rose-100 hover:bg-rose-400/15" />
    </div>
  );
}
