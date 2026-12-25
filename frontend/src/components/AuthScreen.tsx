import { useState, type FormEvent } from 'react';
import { Code2, Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthResponse } from '../shared/types';

interface AuthScreenProps {
  onAuthenticated: (auth: AuthResponse) => void;
  pendingRoomCode: string | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export function AuthScreen({
  onAuthenticated,
  pendingRoomCode,
  theme,
  onToggleTheme,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === 'register') {
        const res = await apiFetch<AuthResponse>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            displayName: displayName.trim(),
            username: username.trim() || undefined,
            email: email.trim(),
            password,
          }),
        });
        onAuthenticated(res);
      } else {
        const res = await apiFetch<AuthResponse>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim(),
            password,
          }),
        });
        onAuthenticated(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 dark:bg-[#0D1117] dark:text-[#E6EDF3] flex flex-col">
      {/* Top Bar Contract: clean single row */}
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 h-16 border-b border-slate-200 dark:border-[#1E2532]">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Code2 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          <span className="font-display text-lg font-bold tracking-tight">WeCode</span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm text-slate-600 dark:text-slate-400">
          <span className="whitespace-nowrap shrink-0">Editor</span>
          <span className="whitespace-nowrap shrink-0">Collaboration</span>
          <span className="whitespace-nowrap shrink-0">Execution</span>
          <span className="whitespace-nowrap shrink-0">Assistant</span>
        </nav>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-[#273041] dark:text-slate-300 dark:hover:bg-white/5 transition-colors shrink-0"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      {/* Main Split Grid */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Editorial Left Panel */}
        <section className="lg:col-span-7 flex flex-col justify-between p-8 lg:p-14 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-[#1E2532]">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Collaborative Software Engineering
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-tight leading-[1.12] text-balance">
              Build, run, and review code together in real time.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-400 max-w-lg">
              A shared development environment combining Monaco Editor, conflict-free Yjs synchronization, live cursors, room messaging, event-driven notifications, and contextual AI assistance.
            </p>
          </div>

          {/* Generated Hero Image with Resilient Fallback */}
          <div className="mt-8 lg:mt-10 overflow-hidden rounded-xl border border-slate-200 dark:border-[#273041] bg-[#151A23] aspect-[16/9] max-h-[360px] w-full">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/hero_wecode_workspace_1798119500078.jpg"
                alt="WeCode collaborative developer workstation"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="h-full w-full flex flex-col items-center justify-center bg-gradient-to-br from-[#0F172A] to-[#1E293B] text-slate-400">
                <Code2 className="h-10 w-10 text-blue-400/70 mb-2" />
                <span className="text-sm font-medium">WeCode Shared Workspace</span>
              </div>
            )}
          </div>

          {/* Clean Unboxed Capability Row */}
          <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-6 pt-6 border-t border-slate-200 dark:border-[#1E2532]">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Conflict-free sync</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Concurrent editing powered by Yjs CRDTs and live cursor presence.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Event notifications</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Topic-routed alerts for invitations, @mentions, and room updates.
              </p>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Sandbox & AI help</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Isolated JS/TS runner, HTML preview, and streaming code assistance.
              </p>
            </div>
          </div>
        </section>

        {/* Auth Form Right Panel */}
        <section className="lg:col-span-5 flex items-center justify-center p-8 lg:p-14">
          <div className="w-full max-w-md">
            {pendingRoomCode && (
              <div className="mb-6 rounded-lg border border-blue-500/30 bg-blue-500/5 px-4 py-3 text-xs text-blue-700 dark:text-blue-300">
                Sign in or create an account to join room <span className="font-mono font-semibold tabular-nums">{pendingRoomCode}</span>.
              </div>
            )}

            <div className="mb-6">
              <h2 className="font-display text-2xl font-bold tracking-tight">
                {mode === 'register' ? 'Create your workspace account' : 'Sign in to WeCode'}
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                {mode === 'register'
                  ? 'Start with a collaborative starter project and shareable coding room.'
                  : 'Access your saved projects, active rooms, and notifications.'}
              </p>
            </div>

            {/* Segmented Mode Switch */}
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/70 p-1 dark:bg-[#151A23] mb-6 border border-slate-200 dark:border-[#273041]">
              <button
                type="button"
                onClick={() => { setMode('register'); setError(null); }}
                className={`rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232B3B] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Create account
              </button>
              <button
                type="button"
                onClick={() => { setMode('login'); setError(null); }}
                className={`rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-[#232B3B] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Sign in
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Full name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      required
                      minLength={2}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#151A23] dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-username" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      Handle (optional)
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="arivera"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#151A23] dark:text-slate-100"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {mode === 'login' ? 'Email or username' : 'Email address'}
                </label>
                <input
                  id="auth-email"
                  type={mode === 'register' ? 'email' : 'text'}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="developer@example.com"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#151A23] dark:text-slate-100"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' ? 6 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'At least 6 characters' : 'Enter password'}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-[#2B3445] dark:bg-[#151A23] dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/5 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-blue-600 py-2.5 px-4 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {submitting
                  ? mode === 'register'
                    ? 'Creating account...'
                    : 'Signing in...'
                  : mode === 'register'
                    ? 'Create account and open workspace'
                    : 'Sign in'}
              </button>
            </form>

            <p className="mt-6 text-xs text-slate-500 dark:text-slate-500 leading-relaxed">
              Your credentials are hashed on the server and session tokens remain in memory. All projects, collaborative rooms, Yjs edits, chat messages, and notifications persist across restarts.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
