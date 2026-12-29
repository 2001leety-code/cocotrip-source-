import { Component, type ReactNode, type ErrorInfo } from 'react';
import { MessageCircle } from 'lucide-react';
import { translations } from '@/i18n';
import { customerLanguage, isKoreanAllowed } from '@/lib/languageAccess';
import { captureException } from '@/lib/sentry';
import { EcError, EcRouteFallback } from '@/components/ui/states';
import { WHATSAPP_URL } from '@/lib/contact';
import { isPaymentLikelyInProgress } from '@/lib/paymentOpen';
import { isMissingFileError, reloadForNewRelease } from '@/lib/staleRelease';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  /** A page file was missing: asking whether a new release replaced it, before the error screen is drawn. */
  checking: boolean;
}

/**
 * 전역 React Error Boundary.
 *
 * - componentDidCatch에서 Sentry로 자동 보고 (DSN 미설정 시 no-op)
 * - 4-lang fallback UI (title / description / contact / retry)
 * - 개발 환경(import.meta.env.DEV)에선 stack trace + 원문 메시지 노출
 * - WhatsApp 문의 링크 (번호는 src/lib/contactInfo.js)
 * - 새 배포로 옛 화면 파일이 사라져서 못 연 것이면 같은 주소를 한 번만 다시 연다 (lib/staleRelease.ts)
 *
 * SSR 무관 — class component는 클라이언트 hydration 후 동작.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, componentStack: null, checking: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    // Runs before the broken screen is taken away, so an open payment frame can still be seen here.
    // With one open, nothing reloads by itself: the guest gets the error screen and WhatsApp, as before.
    return { hasError: true, error, checking: isMissingFileError(error) && !isPaymentLikelyInProgress(document) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 콘솔 디버그 (개발/prod 공통)
    console.error('[ErrorBoundary]', error, info.componentStack);

    if (this.state.checking) {
      void reloadForNewRelease().then((reloading) => {
        if (!reloading) this.setState({ checking: false });
      });
    }

    // Sentry 자동 보고 — DSN 미설정 시 no-op
    captureException(error, {
      errorBoundary: true,
      componentStack: info.componentStack,
    });

    // 개발 환경에서만 stack trace UI 노출용으로 저장
    if (import.meta.env.DEV) {
      // `||` — the repo's mojibake guard rejects the nullish operator here.
      this.setState({ componentStack: info.componentStack || null });
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, componentStack: null });
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      const lang = customerLanguage(isKoreanAllowed(window.location.pathname));
      const t = translations[lang].errorBoundary;
      const isDev = import.meta.env.DEV;

      // The same quiet screen every page shows while it loads.
      if (this.state.checking) return <EcRouteFallback label={translations[lang].a11y.loadingPage} />;

      return (
        <div className="ec-root min-h-screen flex items-center justify-center">
          <div className="w-full max-w-xl">
            <EcError
              title={t.title}
              body={t.description}
              retryLabel={t.retry}
              onRetry={this.handleReset}
              secondary={
                <a
                  href={WHATSAPP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ec-btn ec-btn-quiet"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden />
                  {t.contact}
                </a>
              }
            />
            {isDev && this.state.error && (
              <div className="mx-6 mb-10 rounded-ec-sm border border-ec-line bg-ec-sunken p-4 text-left">
                <p className="ec-body-sm font-mono break-all text-ec-critical">
                  {this.state.error.message}
                </p>
                {this.state.componentStack && (
                  <pre className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-ec-ink-3">
                    {this.state.componentStack}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
