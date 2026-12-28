import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { EcEmpty, EcError, EcLoading } from '@/components/ui/states';
import { PageHead } from '@/components/page-head/PageHead';
import { useLanguage } from '@/hooks/useLanguage';
import { customerThemeClass } from '@/lib/customerNight';
import { sanitizeGuideHtml } from '@/lib/sanitizeGuideHtml';
import type { GuideTourLink } from './guideTours';
import { fill, readingMinutes, type GuideCopy, type GuideDoc, type GuideMeta } from './guideCopy';

/**
 * /guide/:slug — one article, on paper.
 *
 * Four states, all of which the previous version got wrong: while the article
 * chunk was in flight it rendered *nothing at all* (no skeleton, no live
 * region), and a failed chunk fetch fell through to the same "guide not found"
 * screen as a genuine 404 — so a dropped connection told the reader the article
 * did not exist and offered no way to retry. They are different problems with
 * different actions, so they are different states here.
 *
 * The byline carries the two things we can actually back: where the text came
 * from (our own English guide archive — the only origin in the code) and what
 * language it is written in. Fares and opening hours move and we have no live
 * source to cite, so the notice states the day the article was last updated —
 * the one date the archive gives us — and sends the reader to the official
 * operator. It never says we checked anything, because nothing here proves it.
 */

export type GuideArticleStatus = 'loading' | 'ready' | 'error' | 'missing';

interface Props {
  copy: GuideCopy;
  status: GuideArticleStatus;
  doc: GuideDoc | null;
  /** Word count from `_index.json`. Absent for a guide the index does not list,
   *  in which case the reading time is simply not shown. */
  words?: number;
  onRetry?: () => void;
  /** 같은 주제를 공유하는 다른 글. 없으면 섹션 자체를 그리지 않는다 — 자리를 채우려고
   *  관계없는 글을 넣는 것은 빈 자리보다 나쁘다. 선정 규칙은 `relatedGuides.ts`. */
  related?: readonly GuideMeta[];
  /** 같은 주제의 우리 투어. 없으면 그리지 않는다. 고른 까닭은 `guideTours.ts`. */
  tours?: readonly GuideTourLink[];
}

export function GuideArticleBody({ copy, status, doc, words, onRetry, related = [], tours = [] }: Props) {
  const c = copy.article;
  const { language } = useLanguage();
  const cream = customerThemeClass(useLocation().pathname) === 'ec-cream';
  const minutes = readingMinutes(words);
  const safeHtml = doc ? sanitizeGuideHtml(doc.html) : '';

  return (
    <main className={cream ? 'ec-root guide-document-editorial guide-cream min-h-screen' : 'ec-root guide-document-editorial min-h-screen'}>
      {cream && (
        <PageHead language={language}>
          {status === 'ready' && doc ? (
            <>
              {doc.labels.length > 0 && <p className="ph-eyebrow">{doc.labels[0]}</p>}
              <h1 className="ph-title guide-cream-title">{doc.title}</h1>
              {doc.updated && <p className="ph-lead">{fill(c.updated, { date: doc.updated })}</p>}
            </>
          ) : (
            <h1 className="ph-title">{copy.index.title}</h1>
          )}
          {/* "Not found" below carries the same button. */}
          {status !== 'missing' && (
            <div className="ph-actions">
              <Link to="/guide" className="ph-btn">
                <ArrowLeft className="h-4 w-4" aria-hidden />
                {c.back}
              </Link>
            </div>
          )}
        </PageHead>
      )}
      <div className="ec-container py-8 md:py-12">
        {/* One measured column, centred once the container is wider than it.
            Left-aligned it leaves ~470px of blank paper down one side at 1440,
            which reads as an unfinished page rather than an editorial one. */}
        <div className={cream ? 'guide-cream-column' : 'mx-auto max-w-[46rem]'}>
          {!cream && (
          <Link
            to="/guide"
            className="ec-btn ec-btn-quiet -ml-3 inline-flex text-[14px] font-semibold text-ec-brand"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            {c.back}
          </Link>
          )}

          {/* Before the article arrives — and on the two screens that never get
              one — the page still needs a top-level name, or the document has
              an h2 with nothing above it. The article's own h1 replaces this
              once the text is here. */}
          {!cream && status !== 'ready' && <h1 className="sr-only">{copy.index.title}</h1>}

          {status === 'loading' && <EcLoading label={c.loading} lines={8} className="mt-8" />}

          {status === 'error' && (
            <EcError
              title={c.error.title}
              body={c.error.body}
              retryLabel={c.error.retry}
              onRetry={onRetry}
            />
          )}

          {status === 'missing' && (
            <EcEmpty
              title={c.notFound.title}
              body={c.notFound.body}
              action={
                <Link to="/guide" className="ec-btn ec-btn-primary">
                  {c.notFound.cta}
                </Link>
              }
            />
          )}

          {/* `guide-article` = 이 글이 실제로 도착해 렌더됐다는 유일한 구조 신호.
              nav 스모크가 로딩·404·에러 화면과 구분하는 근거다(스타일 클래스로
              짚다가 `.guide-article` → `.ec-prose` 개편에서 조용히 끊겼다). */}
          {status === 'ready' && doc && (
            <article className={cream ? undefined : 'mt-6'} data-testid="guide-article">
              {!cream && doc.labels.length > 0 && <p className="ec-eyebrow text-ec-brand">{doc.labels[0]}</p>}
              {!cream && <h1 className="ec-h2 mt-3 text-[clamp(26px,3.4vw,40px)]">{doc.title}</h1>}

              {/* Byline: what we measured, where the text came from, and in what
                  language it is written. Anything we do not have is left out. */}
              <div className={cream ? 'flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-ec-line pb-3' : 'mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-ec-line py-3'}>
                {!cream && doc.updated && (
                  <span className="ec-figure text-[12px] font-semibold text-ec-ink-3">
                    {fill(c.updated, { date: doc.updated })}
                  </span>
                )}
                {minutes !== null && (
                  <span className="ec-figure text-[12px] font-semibold text-ec-ink-3">
                    {fill(copy.readTime, { n: String(minutes) })}
                  </span>
                )}
                <span className="ec-chip">{c.source}</span>
                <span className="ec-chip">{c.bodyLanguage}</span>
              </div>

              {/* `--ec-notice` is the semantic token for "this can change on
                  you"; a neutral hairline on sunken paper is invisible. */}
              {doc.updated && (
                <p className="ec-body-sm mt-5 border-l-2 border-ec-notice bg-ec-sunken px-4 py-3 text-ec-ink-2">
                  {fill(c.freshness, { date: doc.updated })}
                </p>
              )}

              {/* Defense in depth: import-time audit and this browser-time sanitizer
                  share one allowlist. A stale legacy JSON or compromised source still
                  cannot render scripts, handlers, unsafe URLs, forms, SVG or styles.
                  `.ec-prose` is defined in
                  src/styles/guide-editorial.css — deliberately a new class, so
                  the dark `.guide-article` rules in index.css simply stop
                  applying instead of being fought with specificity. */}
              <div className="ec-prose mt-8" dangerouslySetInnerHTML={{ __html: safeHtml }} />

              {doc.labels.length > 0 && (
                <section className="mt-12 border-t border-ec-line pt-6">
                  <h2 className="ec-eyebrow">{c.topics}</h2>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {doc.labels.map((label) => (
                      <span key={label} className="ec-chip">
                        {label}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* 평범한 앵커라 프리렌더 HTML 에 `<a href>` 로 그대로 실린다 — JS 를 돌리지 않는 크롤러도 건너간다.
                  `nav` + 자기 제목으로 이름표를 달아 스크린리더에서도 목록 하나로 읽힌다. */}
              <LinkList id="guide-tours" title={c.tours} items={tours.map((tour) => ({ to: `/tours/${tour.slug}`, title: tour.title }))} />
              <LinkList id="guide-related" title={c.related} items={related.map((item) => ({ to: `/guide/${item.slug}`, title: item.title }))} />

              <div className="mt-10">
                <Link to="/guide" className="ec-btn ec-btn-secondary">
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  {c.back}
                </Link>
              </div>
            </article>
          )}
        </div>
      </div>
    </main>
  );
}

function LinkList({ id, title, items }: { id: string; title: string; items: readonly { to: string; title: string }[] }) {
  if (items.length === 0) return null;
  return (
    <nav className="mt-12 border-t border-ec-line pt-6" aria-labelledby={id}>
      <h2 id={id} className="ec-eyebrow">{title}</h2>
      <ul className="mt-2">
        {items.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              className="group flex min-h-[44px] items-center gap-3 border-b border-ec-line py-3"
            >
              <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug text-ec-ink">
                {item.title}
              </span>
              <ArrowRight
                className="h-4 w-4 shrink-0 text-ec-ink-3 transition-transform duration-ec-base ease-ec-standard group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
