import { useEffect } from 'react';
import { HashRouter } from 'react-router-dom';
import { AppProviders } from './providers/AppProviders';
import { AppRoutes } from './router';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { registerServiceWorker, watchPublishedBuild } from '../services/storage/registerSw';

function Boot() {
  useEffect(() => {
    registerServiceWorker();
    watchPublishedBuild();
  }, []);
  return <AppRoutes />;
}

export function App() {
  return (
    <ErrorBoundary>
      <AppProviders>
        <HashRouter>
          <Boot />
        </HashRouter>
      </AppProviders>
    </ErrorBoundary>
  );
}
