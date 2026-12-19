import { useLocation, useNavigate } from 'react-router-dom';
import { TOURS } from '@/data/tours';
import type { HomeLang } from '../homeCopy';

/** Page and name of a real tour. */
export const tourPage = (id: string, lang: HomeLang) => {
  const tour = TOURS.find((item) => item.id === id);
  return tour ? { to: `/tours/${tour.slug}`, title: tour.title[lang] || tour.title.en } : null;
};

/** The detail panels, and how each stands in the address: `/?detail=old-seoul`. */
export const DETAILS = {
  old: 'old-seoul',
  taste: 'taste-table',
  sea: 'sea-stone',
  seoul: 'seoul-3-days',
  busan: 'busan-2-days',
} as const;
export type DetailKey = keyof typeof DETAILS;

/** Kept with a history entry made by a click on this page: closing then goes back one step. */
export const OPENED_HERE = { detailOpenedHere: true };

/** The open panel lives in the address, so the back button closes it and a link opens it. */
export function useDetail() {
  const { search, state } = useLocation();
  const navigate = useNavigate();
  const asked = new URLSearchParams(search).get('detail');

  return {
    open: (Object.keys(DETAILS) as DetailKey[]).find((key) => DETAILS[key] === asked),
    /** Address of a panel; everything else in the query stays. */
    detailTo(key: DetailKey) {
      const params = new URLSearchParams(search);
      params.set('detail', DETAILS[key]);
      return `?${params}`;
    },
    close() {
      if ((state as Partial<typeof OPENED_HERE> | null)?.detailOpenedHere) {
        navigate(-1);
        return;
      }
      const params = new URLSearchParams(search);
      params.delete('detail');
      navigate({ search: params.toString() }, { replace: true });
    },
  };
}
