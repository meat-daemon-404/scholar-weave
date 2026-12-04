import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import { AuthenticatedLayout } from './components/AuthenticatedLayout';
import { LoginPage } from './routes/LoginPage';
import { ResearchHomePage } from './routes/ResearchHomePage';

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});

const protectedLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'protected',
  component: AuthenticatedLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/',
  component: () => <ResearchHomePage />,
});

const ingestRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/ingest',
  component: () => <ResearchHomePage initialStudioTab="dedup" initialExpanded />,
});

const readerRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/reader',
  component: () => <ResearchHomePage initialStudioTab="reader" initialExpanded />,
});

const discoveryRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/discovery',
  component: () => <ResearchHomePage initialStudioTab="graph" initialExpanded />,
});

const copilotRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/copilot',
  component: () => <ResearchHomePage initialStudioTab="viz" initialExpanded />,
});

const planRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/plan',
  beforeLoad: () => {
    throw redirect({ to: '/' });
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  protectedLayoutRoute.addChildren([
    indexRoute,
    ingestRoute,
    readerRoute,
    discoveryRoute,
    copilotRoute,
    planRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
