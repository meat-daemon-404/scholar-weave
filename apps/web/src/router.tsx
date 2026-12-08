import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import { AppShell } from './components/AppShell';
import { ResearchHomePage } from './routes/ResearchHomePage';

const rootRoute = createRootRoute({
  component: () => (
    <AppShell>
      <Outlet />
    </AppShell>
  ),
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <ResearchHomePage />,
});

const ingestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ingest',
  component: () => <ResearchHomePage initialStudioTab="dedup" initialExpanded />,
});

const readerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reader',
  component: () => <ResearchHomePage initialStudioTab="reader" initialExpanded />,
});

const discoveryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/discovery',
  component: () => <ResearchHomePage initialStudioTab="graph" initialExpanded />,
});

const copilotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/copilot',
  component: () => <ResearchHomePage initialStudioTab="viz" initialExpanded />,
});

const planRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/plan',
  beforeLoad: () => {
    throw redirect({ to: '/' });
  },
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  ingestRoute,
  readerRoute,
  discoveryRoute,
  copilotRoute,
  planRoute,
]);

export const router = createRouter({
  routeTree,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
