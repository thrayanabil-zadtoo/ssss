import { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { registerSW } from 'virtual:pwa-register';
import './index.css';

const App = lazy(() => import('./App.tsx'));
const VisitorPortalApp = lazy(() =>
  import('./portal/VisitorPortalApp.tsx').then((m) => ({ default: m.VisitorPortalApp }))
);

const isVisitorPortalRoute =
  typeof window !== 'undefined' && /^\/[zZ](\/|$)/.test(window.location.pathname);

if (import.meta.env.PROD) {
  registerSW({ immediate: true });
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <Suspense
      fallback={
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm"
        >
          جارٍ التحميل...
        </div>
      }
    >
      {isVisitorPortalRoute ? <VisitorPortalApp /> : <App />}
    </Suspense>
  </ErrorBoundary>
);
