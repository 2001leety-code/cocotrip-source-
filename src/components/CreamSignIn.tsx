import type { ReactNode } from 'react';
import type { Language } from '@/i18n';
import { PageHead } from '@/components/page-head/PageHead';
import { planHeadPhoto } from '@/pages/PlanDetailPage/lib/planHeadPhoto';
import '@/lib/creamFonts';
import '@/styles/cream-page.css';
import '@/styles/cream-account.css';

const HEAD_PHOTO = planHeadPhoto({ destination: 'gyeongju' });

interface Props {
  language: Language;
  state: 'loading' | 'error' | 'signed-out';
  text: { account: string; title: string; desc: string; benefits: string[]; checking: string };
  /** The card with the sign-in buttons, drawn by AuthRequired, which also owns what they do. */
  children: ReactNode;
}

/**
 * Cream frame of the sign-in wall. A file of its own, loaded lazily: AuthRequired is in the first
 * paint of every page and must not bring the cream sheets, the head or the fonts along.
 */
export default function CreamSignIn({ language, state, text, children }: Props) {
  if (state === 'loading') {
    return (
      <main className="signin-cream signin-cream--loading ec-root" data-testid="auth-required-shell" data-state="loading" lang={language} aria-busy="true">
        <div className="auth-required-loading" role="status" aria-live="polite">
          <span className="auth-required-spinner" aria-hidden="true" />
          <span>{text.checking}</span>
        </div>
      </main>
    );
  }

  return (
    <main className="signin-cream ec-root" data-testid="auth-required-shell" data-state={state} lang={language} aria-labelledby="auth-required-title">
      {/* This screen has no site header to lie on the photo. */}
      <PageHead language={language} photo={HEAD_PHOTO} overlay={false}>
        <p className="ph-eyebrow">{text.account}</p>
        <h1 id="auth-required-title" className="ph-title">{text.title}</h1>
        <p className="ph-lead">{text.desc}</p>
      </PageHead>
      <div className="ec-container signin-cream-body">
        {children}
        <ul className="signin-cream-benefits">
          {text.benefits.map((benefit) => <li key={benefit}>{benefit}</li>)}
        </ul>
      </div>
    </main>
  );
}
