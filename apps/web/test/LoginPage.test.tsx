import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from '../src/routes/LoginPage';

function renderLoginPage() {
  const rootRoute = createRootRoute();
  const loginRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/login',
    component: LoginPage,
  });
  const homeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <div>Home Mock</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([loginRoute, homeRoute]),
    history: createMemoryHistory({ initialEntries: ['/login'] }),
  });

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('LoginPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toggles password visibility and validates short registration passwords before network call', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '请先登录' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderLoginPage();

    const registerSwitch = await screen.findByRole('button', { name: '注册新账号' });
    fireEvent.click(registerSwitch);

    const usernameInput = screen.getByLabelText(/^用户名/);
    const passwordInput = screen.getByLabelText(/^密码/) as HTMLInputElement;
    const toggleBtn = screen.getByRole('button', { name: '显示密码' });

    expect(passwordInput.type).toBe('password');
    fireEvent.click(toggleBtn);
    expect(passwordInput.type).toBe('text');
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(usernameInput, { target: { value: '光电子25' } });
    fireEvent.change(passwordInput, { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: '创建账号并进入织程' }));

    expect(usernameInput).toHaveAttribute('aria-invalid', 'false');
    expect(passwordInput).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only /api/auth/me
  });

  it('submits registration payload and navigates on success', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/me') {
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: '请先登录' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/auth/register') {
        return new Response(
          JSON.stringify({
            user: {
              id: '01JTESTUSER000000000000000',
              username: '光电子25',
              createdAt: '2026-11-16T00:00:00.000Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    renderLoginPage();

    fireEvent.click(await screen.findByRole('button', { name: '注册新账号' }));
    fireEvent.change(screen.getByLabelText(/^用户名/), { target: { value: '光电子25' } });
    fireEvent.change(screen.getByLabelText(/^密码/), { target: { value: 'StrongPass2025' } });
    fireEvent.click(screen.getByRole('button', { name: '创建账号并进入织程' }));

    await waitFor(() => {
      expect(screen.getByText('Home Mock')).toBeInTheDocument();
    });
  });
});
