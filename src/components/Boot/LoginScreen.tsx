import { useRef, useState, type FormEvent } from 'react';
import { useAuthStore } from '../../store/useAuthStore';
import { DEFAULT_PERSONALIZATION_SETTINGS } from '../../utils/wallpaper';

const inputClass = 'h-10 min-w-0 w-full px-3 bg-black/55 border border-white/40 text-white placeholder:text-white/75 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#69bfff] disabled:opacity-70';
const buttonClass = 'min-h-10 px-4 border border-white/40 font-medium focus-visible:outline-2 focus-visible:outline-[#69bfff] disabled:opacity-60';
const secondaryButton = `${buttonClass} bg-white/15 hover:bg-white/25`;

export function LoginScreen({ desktopLoadFailed = false }: { desktopLoadFailed?: boolean }) {
  const { status, error, setupError, setupBlocked, isSubmitting, login, signUp, initialize, clearError } = useAuthStore();
  const [registering, setRegistering] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const usernameInput = useRef<HTMLInputElement>(null);

  function changeMode() {
    clearError();
    setPassword('');
    setRegistering((current) => !current);
    usernameInput.current?.focus();
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void (registering ? signUp : login)(username, password);
  }

  return (
    <div
      className="fixed inset-0 z-[9990] flex overflow-y-auto bg-[#0a2342] bg-cover bg-center text-white"
      style={{ backgroundImage: `url(${DEFAULT_PERSONALIZATION_SETTINGS.wallpaper})` }}
    >
      <div className="absolute inset-0 bg-black/65 backdrop-blur-xl" />
      <section aria-labelledby="sign-in-heading" className="relative z-10 m-auto w-full max-w-[356px] px-6 py-8 text-sm">
        <div className="mx-auto mb-5 flex size-24 items-center justify-center rounded-full border border-white/30 bg-white/15 sm:size-28">
          <svg aria-hidden="true" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth="2.8" className="size-12 text-white/90 sm:size-14">
            <circle cx="32" cy="21" r="11" />
            <path d="M12 52C12 40.5 21 34 32 34C43 34 52 40.5 52 52" strokeLinecap="round" />
          </svg>
        </div>
        <h2 id="sign-in-heading" className="mb-2 text-center text-2xl font-light tracking-wide">
          {registering ? 'Create your account' : 'Windows 10 Sign-in'}
        </h2>

        {desktopLoadFailed ? (
          <div role="alert" className="mt-5 space-y-3 text-center">
            <p>The desktop could not load.</p>
            <button type="button" className={secondaryButton} onClick={() => window.location.reload()}>Reload page</button>
          </div>
        ) : status === 'authenticated' || status === 'checking' || isSubmitting ? (
          <div className="mt-5 space-y-3 text-center" role="status">
            <div className="flex items-center justify-center gap-3">
              {(status === 'authenticated' || isSubmitting) && (
                <span className="relative inline-block size-[22px] shrink-0" aria-hidden="true">
                  {[0, 1, 2, 3, 4].map((dot) => (
                    <span key={dot} className="win10-ring-dot" style={{ animationDelay: `${dot * 170}ms` }} />
                  ))}
                </span>
              )}
              <p>{status === 'authenticated' ? 'Welcome'
              : isSubmitting ? (registering ? 'Creating account…' : 'Signing in…')
              : setupBlocked ? 'Close other tabs running this app. Setup will resume automatically.'
              : setupError ?? 'Getting ready…'}</p>
            </div>
            {setupError && <button className={secondaryButton} type="button" onClick={() => void initialize()}>Try again</button>}
          </div>
        ) : (
          <>
            <p className="mb-5 text-center text-white/85">
              {registering ? 'Choose a username and a password with at least 8 characters.' : 'Sign in to open your desktop.'}
            </p>
            <form aria-busy={isSubmitting} onSubmit={handleSubmit} className="space-y-2.5">
              <label className="sr-only" htmlFor="account-username">Username</label>
              <input
                id="account-username" ref={usernameInput} type="text" autoComplete="username"
                autoCapitalize="none" spellCheck={false}
                placeholder="Username" value={username} required disabled={isSubmitting}
                onChange={(event) => { clearError(); setUsername(event.target.value); }} className={inputClass}
              />
              <div className="flex">
                <label className="sr-only" htmlFor="account-password">Password</label>
                <input
                  id="account-password" type="password" autoComplete={registering ? 'new-password' : 'current-password'}
                  placeholder="Password" value={password} required disabled={isSubmitting}
                  onChange={(event) => { clearError(); setPassword(event.target.value); }} className={inputClass}
                />
                {!registering && (
                  <button type="submit" aria-label="Sign in" disabled={isSubmitting} className="grid size-10 shrink-0 place-items-center border border-white/40 bg-[#0069b9] hover:bg-[#0877c9] focus-visible:outline-2 focus-visible:outline-[#69bfff] disabled:opacity-60">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="size-4">
                      <path d="M4 12h15m-7-7 7 7-7 7" />
                    </svg>
                  </button>
                )}
              </div>
              {registering && (
                <button type="submit" disabled={isSubmitting} className={`${buttonClass} w-full bg-[#0069b9] hover:bg-[#0877c9]`}>
                  {isSubmitting ? 'Creating account…' : 'Create account'}
                </button>
              )}
            </form>
            {error && <p role="alert" className="mt-3 border border-red-200/50 bg-[#811e20] px-3 py-2">{error}</p>}
            <button className={`${secondaryButton} mt-5 w-full`} type="button" onClick={changeMode} disabled={isSubmitting}>
              {registering ? 'Back to sign in' : 'Sign up'}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
