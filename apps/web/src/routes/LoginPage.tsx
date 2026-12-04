import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '@zhicheng/shared';
import { XiaoZhiMascot } from '../components/XiaoZhiMascot';
import { useThemeMode } from '../components/theme';
import { ApiClientError } from '../lib/api';
import { useAuthSession, useLoginMutation, useRegisterMutation } from '../lib/auth';

type AuthMode = 'login' | 'register';

export function LoginPage() {
  const navigate = useNavigate();
  const { data: user } = useAuthSession();
  const { theme, toggleTheme } = useThemeMode();
  const login = useLoginMutation();
  const register = useRegisterMutation();

  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = mode === 'login' ? '登录 | 织程' : '注册 | 织程';
  }, [mode]);

  useEffect(() => {
    if (user) {
      void navigate({ to: '/' });
    }
  }, [user, navigate]);

  const trimmedUsername = username.trim();
  const usernameInvalid =
    attemptedSubmit &&
    (trimmedUsername.length < USERNAME_MIN_LENGTH ||
      trimmedUsername.length > USERNAME_MAX_LENGTH ||
      /\s/.test(trimmedUsername));

  const passwordInvalid =
    attemptedSubmit &&
    (mode === 'register'
      ? password.length < PASSWORD_MIN_LENGTH
      : password.length === 0);

  const isSubmitting = login.isPending || register.isPending;

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setServerError(null);
    setAttemptedSubmit(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerError(null);
    setAttemptedSubmit(true);

    const form = event.currentTarget;
    if (!form.checkValidity()) {
      if (usernameRef.current && !usernameRef.current.validity.valid) {
        usernameRef.current.focus();
      } else if (passwordRef.current && !passwordRef.current.validity.valid) {
        passwordRef.current.focus();
      }
      return;
    }

    try {
      if (mode === 'register') {
        await register.mutateAsync({ username: trimmedUsername, password });
      } else {
        await login.mutateAsync({ username: trimmedUsername, password });
      }
      await navigate({ to: '/' });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.message);
      } else {
        setServerError('网络异常，请稍后重试');
      }
    }
  }

  return (
    <div className="sw-subtle-grid sw-ambient-canvas flex min-h-[100dvh] flex-col items-center justify-center bg-bg px-4 py-8 text-ink">
      <main className="sw-enter w-full max-w-[440px]">
        <div className="rounded-[18px] border border-line bg-surface-1 p-2 shadow-card">
          <div className="rounded-[14px] border border-line bg-card p-6 shadow-card">
            <div className="mb-6 flex items-start justify-between gap-3 border-b border-line pb-5">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[12px] border border-line-field bg-bg-soft shadow-card">
                  <XiaoZhiMascot size={38} decorative={false} label="小织" />
                </div>
                <div>
                  <div className="font-mono text-[10px] font-medium tracking-[0.08em] text-ink-3 uppercase">
                    SCHOLARWEAVE · AI4S WORKSPACE
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <h1 className="sw-display-serif m-0 text-[24px] text-ink">
                      智阅织程
                    </h1>
                    <span className="rounded border border-line bg-surface-1 px-1.5 py-0.5 font-mono text-[9.5px] text-teal">
                      AI4S
                    </span>
                  </div>
                  <p className="m-0 mt-1 text-xs text-ink-2">
                    因果免疫抗幻觉科研工作台 · 同步文献库与培养方案
                  </p>
                </div>
              </div>
            </div>

            <div
              role="group"
              aria-label="选择登录或注册"
              className="mb-5 grid grid-cols-2 gap-1 rounded-[12px] border border-line bg-surface-1 p-1"
            >
              <button
                type="button"
                aria-pressed={mode === 'login'}
                onClick={() => switchMode('login')}
                className={
                  mode === 'login'
                    ? 'min-h-10 rounded-[9px] bg-cta text-xs font-semibold text-cta-ink transition-colors duration-150'
                    : 'min-h-10 rounded-[9px] text-xs font-medium text-ink-2 transition-colors duration-150 hover:bg-bg-soft hover:text-ink'
                }
              >
                登录已有账号
              </button>
              <button
                type="button"
                aria-pressed={mode === 'register'}
                onClick={() => switchMode('register')}
                className={
                  mode === 'register'
                    ? 'min-h-10 rounded-[9px] bg-cta text-xs font-semibold text-cta-ink transition-colors duration-150'
                    : 'min-h-10 rounded-[9px] text-xs font-medium text-ink-2 transition-colors duration-150 hover:bg-bg-soft hover:text-ink'
                }
              >
                注册新账号
              </button>
            </div>

            {serverError ? (
              <div
                role="alert"
                className="mb-5 flex items-center gap-2 rounded-[10px] border border-danger/35 bg-danger-wash px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                <span>{serverError}</span>
              </div>
            ) : null}

            <form onSubmit={handleSubmit} noValidate aria-label={mode === 'login' ? '登录' : '注册'}>
              <div className="mb-4">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <label htmlFor="auth-username" className="block text-xs font-semibold text-ink">
                    用户名 <span aria-hidden="true" className="text-danger">*</span>
                  </label>
                  <span id="username-hint" className="font-mono text-[10.5px] text-ink-3 tabular-nums">
                    {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} 位，不含空格
                  </span>
                </div>
                <input
                  ref={usernameRef}
                  id="auth-username"
                  name="username"
                  type="text"
                  className={`zhicheng-field ${usernameInvalid ? 'user-invalid-fallback' : ''}`}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (serverError) setServerError(null);
                  }}
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  minLength={USERNAME_MIN_LENGTH}
                  maxLength={USERNAME_MAX_LENGTH}
                  pattern="^\S{2,32}$"
                  required
                  aria-invalid={usernameInvalid ? 'true' : 'false'}
                  aria-describedby={usernameInvalid ? 'username-hint username-error' : 'username-hint'}
                />
                <div id="username-error" className="zhicheng-field-error tabular-nums">
                  请输入 {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} 位不含空格的用户名
                </div>
              </div>

              <div className="mb-6">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-ink">
                    密码 <span aria-hidden="true" className="text-danger">*</span>
                  </label>
                  <span id="password-hint" className="font-mono text-[10.5px] text-ink-3 tabular-nums">
                    {mode === 'register'
                      ? `至少 ${PASSWORD_MIN_LENGTH} 位，支持粘贴`
                      : '请输入账号密码'}
                  </span>
                </div>
                <div className="zhicheng-input-wrap relative flex items-center">
                  <input
                    ref={passwordRef}
                    id="auth-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    className={`zhicheng-field pr-20 ${passwordInvalid ? 'user-invalid-fallback' : ''}`}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (serverError) setServerError(null);
                    }}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    enterKeyHint="done"
                    minLength={mode === 'register' ? PASSWORD_MIN_LENGTH : 1}
                    maxLength={128}
                    required
                    aria-invalid={passwordInvalid ? 'true' : 'false'}
                    aria-describedby={
                      passwordInvalid ? 'password-hint password-error' : 'password-hint'
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-pressed={showPassword}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-1.5 min-h-8 rounded-[8px] border border-transparent px-2.5 text-xs font-medium text-ink-2 transition-colors duration-150 hover:border-line-field hover:bg-surface-hover hover:text-ink"
                  >
                    {showPassword ? '隐藏' : '显示'}
                  </button>
                </div>
                <div id="password-error" className="zhicheng-field-error tabular-nums">
                  {mode === 'register'
                    ? `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`
                    : '请输入密码'}
                </div>
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                aria-busy={isSubmitting}
                className="min-h-11 w-full rounded-[10px] bg-cta px-6 text-sm font-semibold text-cta-ink transition-all duration-150 hover:bg-cta-hover active:scale-[0.985] disabled:opacity-60"
              >
                {isSubmitting
                  ? mode === 'register'
                    ? '正在创建账号…'
                    : '正在登录…'
                  : mode === 'register'
                    ? '创建账号并进入织程'
                    : '登录织程'}
              </button>
            </form>

            <div className="mt-5 flex items-center justify-between border-t border-line pt-3.5 text-[11px] text-ink-3">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-teal" />
                <span>本地零幻觉内核就绪</span>
              </span>
              <button
                type="button"
                onClick={toggleTheme}
                className="rounded-md border border-line bg-bg-soft px-2 py-0.5 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
              >
                {theme === 'obsidian' ? '暗夜黑曜石' : '晨光宣纸'}
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
