import { useRef, useState, type FormEvent } from 'react';
import { ArrowRightRegular, PersonRegular } from '@fluentui/react-icons';
import { useAuthStore } from '../../store/useAuthStore';
import { DEFAULT_PERSONALIZATION_SETTINGS } from '../../store/useDesktopStore';

const inputClass = 'h-10 min-w-0 w-full px-3 bg-black/55 border border-white/40 text-white placeholder:text-white/75 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#69bfff] disabled:opacity-70';
const buttonClass = 'min-h-10 px-4 border border-white/40 font-medium focus-visible:outline-2 focus-visible:outline-[#69bfff] disabled:opacity-60';
const secondaryButton = `${buttonClass} bg-white/15 hover:bg-white/25`;

export function LoginScreen() {
  const { status, error, setupError, setupBlocked, isSubmitting, login, signUp, initialize, clearError } = useAuthStore();
  const [registering, setRegistering] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const usernameInput = useRef<HTMLInputElement>(null);

  if (status === 'authenticated') return null;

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
      className="fixed inset-0 z-[9990] flex overflow-y-auto bg-cover bg-center text-white"
      style={{ backgroundImage: `url(${DEFAULT_PERSONALIZATION_SETTINGS.wallpaper})` }}
    >
      <div className="absolute inset-0 bg-black/65 backdrop-blur-xl" />
      <section aria-labelledby="sign-in-heading" className="relative z-10 m-auto w-full max-w-[356px] px-6 py-8 text-sm">
        <div className="mx-auto mb-5 flex size-24 items-center justify-center rounded-full border border-white/30 bg-white/15 sm:size-28">
          <PersonRegular aria-hidden="true" className="size-12 text-white/90 sm:size-14" />
        </div>
        <h2 id="sign-in-heading" className="mb-2 text-center text-2xl font-light tracking-wide">
          {registering ? 'Create your account' : 'Windows 10 Sign-in'}
        </h2>

        {status === 'checking' ? (
          <div className="mt-5 space-y-3 text-center" role="status">
            <p>{setupBlocked ? 'Close other tabs running this app. Setup will resume automatically.' : setupError ?? 'Getting ready…'}</p>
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
                    <ArrowRightRegular aria-hidden="true" className="size-4" />
                  </button>
                )}
              </div>
              {registering && (
                <button type="submit" disabled={isSubmitting} className={`${buttonClass} w-full bg-[#0069b9] hover:bg-[#0877c9]`}>
                  {isSubmitting ? 'Creating account…' : 'Create account'}
                </button>
              )}
            </form>
            {!registering && isSubmitting && <p role="status" className="mt-3 text-center">Signing in…</p>}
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
