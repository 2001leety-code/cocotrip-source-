import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@/styles/editorial.css';
import '@/index.css';
import { LanguageProvider, useLanguage } from '@/hooks/useLanguage';
import { useAuth } from '@/hooks/useAuth';
import { PayPalBookingButton } from '@/components/PayPalBookingButton';
const q = new URLSearchParams(location.search);
function Panel() {
  const { language, t } = useLanguage(); const { user } = useAuth();
  return <main style={{ maxWidth: 520, margin: '24px auto', padding: 16 }}><h1>charter payment (harness)</h1>
    <PayPalBookingButton productType={q.get('product') || 'charter_seoul_city'} passengers={2} dateStart="2027-01-20" dateEnd="2027-01-20" priceKRW={Number(q.get('krw') || 300000)} p={{ paypalRetry: t.planner.paypalRetry }} lang={language}
      pickupLocation="Test Hotel Seoul" dropoffLocation="Test Hotel Seoul" vehicleType="staria" vehicle="staria" userEmail={user?.email || ''} bookerLastName="GUEST" bookerFirstName="TEST" bookerEmail={user?.email || 'guest@example.test'} termsAgreed pickupTime="09:00" durationDays={1} /></main>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><LanguageProvider><Panel /></LanguageProvider></BrowserRouter>);
