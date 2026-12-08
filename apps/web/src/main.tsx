import '@fontsource-variable/nunito';
import '@fontsource/press-start-2p';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './styles.css';
// After the classic stylesheet: the Koala style re-dresses its classes while <html data-ui="koala">.
import './styles/koala.css';
import { App } from './App';

if (import.meta.env.VITE_PERF_HOOKS === '1') {
  void import('./perf/hooks').then((m) => m.installPerfHooks());
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
