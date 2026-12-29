import { useEffect, useRef, type ReactNode } from 'react';
import { EcEmpty, EcError, EcLoading } from '@/components/ui/states';
import { HOME_V3 } from '@/lib/homeV3Flag';

export type PlanDocumentStateKind = 'loading' | 'empty' | 'error' | 'not-found' | 'closed' | 'permission' | 'session' | 'partial';

interface PlanDocumentStateProps {
  kind: PlanDocumentStateKind;
  ui: Record<string, string>;
  onRetry?: () => void;
  action?: ReactNode;
  secondary?: ReactNode;
  busy?: boolean;
  title?: string;
  body?: string;
}

export function PlanDocumentState({
  kind,
  ui,
  onRetry,
  action,
  secondary,
  busy = false,
  title,
  body,
}: PlanDocumentStateProps) {
  const testId = `plan-detail-${kind}`;
  const card = useRef<HTMLElement>(null);
  // Cream look: a reader further down the page has to learn that the wait ended, so the
  // "taking longer than expected" card comes into view with its refresh button focused. Only when
  // a wait ends: a plan that opens as partial leaves the page where it is.
  const waited = useRef(busy);
  const late = HOME_V3 && kind === 'partial' && !busy;
  useEffect(() => {
    if (busy) waited.current = true;
    if (!late || !waited.current) return;
    card.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' });
    card.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [late, busy]);

  if (kind === 'loading') {
    return (
      <main data-testid={testId} className="ec-container py-12 md:py-20">
        <div className="ec-card">
          <EcLoading label={ui.loadingPlan} lines={7} />
        </div>
      </main>
    );
  }

  if (kind === 'partial') {
    return (
      <aside ref={card} data-testid={testId} className="ec-card" role="status" aria-live="polite" aria-busy={busy || undefined}>
        <p className="ec-eyebrow text-ec-brand">{title || ui.documentPartial}</p>
        <p className="ec-body-sm mt-2">{body || ui.partialPlanBody}</p>
        {busy && <EcLoading label={ui.partialPlanBody} lines={2} className="mt-5" />}
        {action && <div className="mt-5">{action}</div>}
      </aside>
    );
  }

  if (kind === 'empty' || kind === 'not-found' || kind === 'closed') {
    return (
      <main data-testid={testId} className="ec-container py-12 md:py-20">
        <EcEmpty
          title={title || (kind === 'not-found' ? ui.planNotFound : ui.emptyPlanTitle)}
          body={body || (kind === 'not-found' ? ui.planNotFoundDesc : ui.emptyPlanBody)}
          action={action}
        />
      </main>
    );
  }

  const defaultTitle = kind === 'permission'
    ? ui.accessDenied
    : kind === 'session'
      ? ui.sessionExpiredTitle
      : ui.planErrorTitle;
  const defaultBody = kind === 'permission'
    ? ui.accessDeniedDesc
    : kind === 'session'
      ? ui.sessionExpiredBody
      : ui.planErrorDesc;

  return (
    <main data-testid={testId} className="ec-container py-12 md:py-20">
      <EcError
        title={title || defaultTitle}
        body={body || defaultBody}
        retryLabel={onRetry ? ui.refreshPage : undefined}
        onRetry={onRetry}
        secondary={action || secondary ? <>{action}{secondary}</> : undefined}
      />
    </main>
  );
}
