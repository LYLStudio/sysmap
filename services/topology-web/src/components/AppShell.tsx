import {
  AnimatePresence,
  motion,
} from 'motion/react';
import {
  Avatar,
  Button,
  Divider,
  Tab,
  TabList,
  Toolbar,
  ToolbarButton,
  Tooltip,
} from '@fluentui/react-components';
import {
  AppsRegular,
  DataUsageRegular,
  DocumentRegular,
  HomeRegular,
  WeatherMoonRegular,
  WeatherSunnyRegular,
} from '@fluentui/react-icons';
import { useCallback } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAsyncData } from '../hooks/useAsyncData';

const routes = [
  { path: '/', label: 'Overview', icon: <HomeRegular /> },
  { path: '/explorer', label: 'Process Explorer', icon: <DataUsageRegular /> },
  { path: '/snapshots', label: 'Snapshots', icon: <DocumentRegular /> },
];

interface AppShellProps {
  themeMode: 'light' | 'dark';
  toggleTheme: () => void;
}

export function AppShell({ themeMode, toggleTheme }: AppShellProps): React.ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const selectedRoute = location.pathname === '/' ? '/' : location.pathname;
  const loadHealth = useCallback(() => api.getHealth(), []);
  const healthRequest = useAsyncData(loadHealth);
  const health = healthRequest.data;
  const collectorStatus = healthRequest.status === 'error'
    ? 'Collector unavailable'
    : healthRequest.status === 'success'
      ? health?.status === 'healthy' ? 'Collector online' : 'Collector unhealthy'
      : 'Connecting collector';

  return (
    <div className="app-frame">
      <header className="app-header">
        <Toolbar className="app-header__toolbar" aria-label="SysMap toolbar">
          <Link className="brand-lockup" to="/" aria-label="SysMap overview">
            <span className="brand-lockup__mark"><AppsRegular /></span>
            <span className="brand-lockup__name">SysMap</span>
          </Link>
          <div className="app-header__status">
            <span className="status-pill"><span className="status-pill__dot" />{collectorStatus}</span>
            <span className="local-tag">Local host · read only</span>
          </div>
          <div className="app-header__tools">
            <Tooltip content={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} theme`} relationship="label">
              <ToolbarButton
                aria-label={`Switch to ${themeMode === 'dark' ? 'light' : 'dark'} theme`}
                icon={themeMode === 'dark' ? <WeatherSunnyRegular /> : <WeatherMoonRegular />}
                onClick={toggleTheme}
              />
            </Tooltip>
            <Avatar name="Local operator" size={32} color="brand" />
          </div>
        </Toolbar>
      </header>

      <nav className="primary-nav" aria-label="Primary navigation">
        <TabList
          selectedValue={selectedRoute}
          onTabSelect={(_, data) => {
            if (typeof data.value === 'string') navigate(data.value);
          }}
        >
          {routes.map((route) => (
            <Tab key={route.path} value={route.path} icon={route.icon}>
              {route.label}
            </Tab>
          ))}
        </TabList>
      </nav>

      <div className="workspace">
        <aside className="workspace-sidebar" aria-label="Workspace navigation">
          <span className="sidebar-label">Workspace</span>
          <TabList
            vertical
            selectedValue={selectedRoute}
            onTabSelect={(_, data) => {
              if (typeof data.value === 'string') navigate(data.value);
            }}
          >
            {routes.map((route) => (
              <Tab key={route.path} value={route.path} icon={route.icon}>
                {route.label}
              </Tab>
            ))}
          </TabList>
          <Divider className="sidebar-divider" />
          <span className="sidebar-label">Collector</span>
          <Button className="collector-link" appearance="subtle" icon={<DataUsageRegular />}>
            localhost · read only
          </Button>
          <section className="collector-summary" aria-label="Collector status">
            <div className="collector-summary__top">
              <span className="status-pill status-pill--small"><span className="status-pill__dot" />{health?.status ?? 'Checking'}</span>
            </div>
            <p><strong>Host</strong><br />{health?.host ?? 'Local host'}</p>
            <span className="local-tag">Read-only process discovery</span>
          </section>
          <div className="sidebar-spacer" />
          <p className="privacy-note">Read-only collection<br />No data leaves this host</p>
        </aside>
        <div className="page-region">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              className="route-motion"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <footer className="app-footer">
        <span>SysMap · Local process topology</span>
        <span>Read-only inspection · Snapshots stay on this device</span>
        <span>{health?.host ?? 'Local host'}</span>
      </footer>
    </div>
  );
}
