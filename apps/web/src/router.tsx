import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { AuthenticatedLayout } from './components/AuthenticatedLayout';
import { AcademicKernelPage } from './routes/AcademicKernelPage';
import { CopilotVizPage } from './routes/CopilotVizPage';
import { DiscoveryGraphPage } from './routes/DiscoveryGraphPage';
import { IngestDedupPage } from './routes/IngestDedupPage';
import { LoginPage } from './routes/LoginPage';
import { ReaderRagPage } from './routes/ReaderRagPage';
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
  component: ResearchHomePage,
});

const ingestRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/ingest',
  component: IngestDedupPage,
});

const readerRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/reader',
  component: ReaderRagPage,
});

const discoveryRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/discovery',
  component: DiscoveryGraphPage,
});

const copilotRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/copilot',
  component: CopilotVizPage,
});

const planRoute = createRoute({
  getParentRoute: () => protectedLayoutRoute,
  path: '/plan',
  component: AcademicKernelPage,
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
