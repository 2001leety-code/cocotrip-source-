import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Map as MapIcon } from 'lucide-react';
import { loadFoodMap, shortDate, type FoodMapView } from '@/lib/foodMap';
import { fill, foodMapCopy } from '@/pages/foodMapCopy';
import type { Language } from '@/i18n';

/**
 * One line that points at /food-map. It never blocks the page it sits on: no answer, a closed map or an
 * error draws nothing.
 *   checkout  — "the map is included", only once enough places are confirmed (onSale).
 *   my-plans  — "your map is open until …", only for an account whose pass is live.
 */
export function FoodMapNote({ where, language, uid }: { where: 'checkout' | 'my-plans'; language: Language; uid: string | null }) {
  const [view, setView] = useState<{ uid: string | null; data: FoodMapView } | null>(null);
  useEffect(() => {
    let stale = false;
    loadFoodMap().then(
      (data) => { if (!stale && data !== 'not-open') setView({ uid, data }); },
      () => { /* optional line */ },
    );
    return () => { stale = true; };
  }, [uid]);

  if (!view || view.uid !== uid) return null;
  const copy = foodMapCopy[language];
  const { onSale, passUntil } = view.data;
  if (where === 'checkout' ? !onSale : !passUntil) return null;
  return (
    <p className="ec-body-sm mt-4 flex items-start gap-2 text-ec-ink-2" data-testid={`food-map-note-${where}`}>
      <MapIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>
        {where === 'checkout' ? copy.checkoutNote : fill(copy.myPlansNote, { date: shortDate(passUntil as string, language) })}{' '}
        <Link to="/food-map" className="underline underline-offset-4">{copy.checkoutLink}</Link>
      </span>
    </p>
  );
}
