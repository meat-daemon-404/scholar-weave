import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { PASSWORD_MIN_LENGTH, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '@zhicheng/shared';
import { XiaoZhiMascot } from '../components/XiaoZhiMascot';
import { ApiClientError } from '../lib/api';
import { useAuthSession, useLoginMutation, useRegisterMutation } from '../lib/auth';

type AuthMode = 'login' | 'register';

export function LoginPage() {
  const navigate = useNavigate();
  const { data: user } = useAuthSession();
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
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-bg px-4 py-8">
      <main className="w-full max-w-md">
        <div className="zhicheng-card">
          <div className="mb-6 flex items-center gap-4">
            <XiaoZhiMascot size={60} decorative={false} label="小织" />
            <div>
              <h1 className="brand-wordmark m-0 text-3xl font-bold text-ink">织程</h1>
              <p className="m-0 mt-1 text-sm text-ink-2">
                把四年课程与经历织成完整学程的伙伴
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label="选择登录或注册"
            className="mb-6 grid grid-cols-2 gap-2 rounded-[var(--r-md)] bg-bg-soft p-1.5"
          >
            <button
              type="button"
              aria-pressed={mode === 'login'}
              onClick={() => switchMode('login')}
              className={
                mode === 'login'
                  ? 'min-h-11 rounded-[var(--r-sm)] bg-card text-sm font-semibold text-gold-ink shadow-sm'
                  : 'min-h-11 rounded-[var(--r-sm)] text-sm font-medium text-ink-2 hover:text-ink'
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
                  ? 'min-h-11 rounded-[var(--r-sm)] bg-card text-sm font-semibold text-gold-ink shadow-sm'
                  : 'min-h-11 rounded-[var(--r-sm)] text-sm font-medium text-ink-2 hover:text-ink'
              }
            >
              注册新账号
            </button>
          </div>

          {serverError ? (
            <div
              role="alert"
              className="mb-5 rounded-[var(--r-sm)] border border-danger/30 bg-danger-wash px-4 py-3 text-sm font-medium text-danger"
            >
              {serverError}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} noValidate aria-label={mode === 'login' ? '登录' : '注册'}>
            <div className="mb-5">
              <label htmlFor="auth-username" className="mb-1.5 block text-sm font-semibold text-ink">
                用户名 <span aria-hidden="true">*</span>
              </label>
              <span id="username-hint" className="mb-1.5 block text-xs text-ink-3">
                {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} 位字符，不包含空格
              </span>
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
              <div id="username-error" className="zhicheng-field-error">
                请输入 {USERNAME_MIN_LENGTH}–{USERNAME_MAX_LENGTH} 位不含空格的用户名
              </div>
            </div>

            <div className="mb-6">
              <label htmlFor="auth-password" className="mb-1.5 block text-sm font-semibold text-ink">
                密码 <span aria-hidden="true">*</span>
              </label>
              <span id="password-hint" className="mb-1.5 block text-xs text-ink-3">
                {mode === 'register'
                  ? `至少 ${PASSWORD_MIN_LENGTH} 位字符，支持粘贴密码`
                  : '请输入账号密码'}
              </span>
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
                  className="absolute right-2 min-h-10 rounded-[var(--r-sm)] px-2.5 text-xs font-medium text-teal hover:bg-teal-wash"
                >
                  {showPassword ? '隐藏' : '显示'}
                </button>
              </div>
              <div id="password-error" className="zhicheng-field-error">
                {mode === 'register'
                  ? `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`
                  : '请输入密码'}
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              className="min-h-12 w-full rounded-[var(--r-pill)] bg-gold-fill-deep px-6 text-base font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-70"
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
        </div>
      </main>
    </div>
  );
}
