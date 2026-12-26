import { FluentProvider } from '@fluentui/react-components';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Skeleton, SkeletonItem } from '@fluentui/react-components';
import { AppShell } from './components/AppShell';
import { useThemeMode } from './hooks/useThemeMode';
import { darkTheme, lightTheme } from './theme';
import './styles.css';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((module) => ({ default: module.OverviewPage })));
const ExplorerPage = lazy(() => import('./pages/ExplorerPage').then((module) => ({ default: module.ExplorerPage })));
const SnapshotsPage = lazy(() => import('./pages/SnapshotsPage').then((module) => ({ default: module.SnapshotsPage })));
const DeploymentsPage = lazy(() => import('./pages/DeploymentsPage').then((module) => ({ default: module.DeploymentsPage })));

function RouteLoading(): React.ReactNode {
  return (
    <div className="loading-stack" aria-label="Loading page">
      <Skeleton><SkeletonItem size={24} /><SkeletonItem size={16} /><SkeletonItem size={64} /></Skeleton>
    </div>
  );
}

function SysMapApp(): React.ReactNode {
  const { resolvedTheme, toggleTheme } = useThemeMode();
  return (
    <FluentProvider
      theme={resolvedTheme === 'dark' ? darkTheme : lightTheme}
      className={`sysmap-theme sysmap-theme--${resolvedTheme}`}
    >
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell themeMode={resolvedTheme} toggleTheme={toggleTheme} />}>
            <Route index element={<Suspense fallback={<RouteLoading />}><OverviewPage /></Suspense>} />
            <Route path="explorer" element={<Suspense fallback={<RouteLoading />}><ExplorerPage /></Suspense>} />
            <Route path="snapshots" element={<Suspense fallback={<RouteLoading />}><SnapshotsPage /></Suspense>} />
            <Route path="deployments" element={<Suspense fallback={<RouteLoading />}><DeploymentsPage /></Suspense>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </FluentProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SysMapApp />
  </StrictMode>,
);
