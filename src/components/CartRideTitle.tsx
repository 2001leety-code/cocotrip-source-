import type { Language } from '@/i18n';
import { bookingRoute } from '@/lib/bookingTravelLabel';

// Keep the destination catalogue out of the header until the cart has a route to display.
export default function CartRideTitle({ name, lang }: { name: string; lang: Language }) {
  return <>{bookingRoute(name, lang)}</>;
}
