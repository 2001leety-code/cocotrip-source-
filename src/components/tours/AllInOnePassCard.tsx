import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { PASS_PATH } from '@/data/allInOnePass';
import { passCopy } from '@/pages/allInOnePassCopy';
import type { Language } from '@/i18n';
import '@/styles/all-in-one-pass.css';

/** /tours 목록 위의 올인원 패스 입구. 값은 인원에 따라 달라서 여기에는 적지 않는다. */
export function AllInOnePassCard({ language }: { language: Language }) {
  const c = passCopy[language];
  return (
    <section className="ec-container pass-entry">
      <Link to={PASS_PATH} className="pass-entry__link" data-testid="all-in-one-pass-entry">
        <span className="pass-entry__copy">
          <span className="ec-eyebrow">{c.eyebrow}</span>
          <strong>{c.title} <span className="pass-badge">{c.hotelBadge}</span></strong>
          <span>{c.route}</span>
          <span>{c.cardLine}</span>
        </span>
        <span className="pass-entry__cta">{c.cardCta}<ChevronRight aria-hidden /></span>
      </Link>
    </section>
  );
}
