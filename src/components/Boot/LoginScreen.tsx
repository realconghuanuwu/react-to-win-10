import { useState, type FormEvent } from 'react';
import { ArrowRightRegular, PersonRegular } from '@fluentui/react-icons';
import { useAuthStore } from '../../store/useAuthStore';
import { useDesktopStore } from '../../store/useDesktopStore';

export function LoginScreen() {
  const status = useAuthStore((s) => s.status);
  const error = useAuthStore((s) => s.error);
  const isSubmitting = useAuthStore((s) => s.isSubmitting);
  const login = useAuthStore((s) => s.login);
  const loginAsGuest = useAuthStore((s) => s.loginAsGuest);
  const clearError = useAuthStore((s) => s.clearError);
  const wallpaper = useDesktopStore((s) => s.personalizationSettings.wallpaper);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  if (status === 'authenticated') return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    await login(username, password);
  };

  return (
    <div
      className="fixed inset-0 z-[9990] flex flex-col items-center justify-center select-none text-white"
      style={{
        backgroundImage: `url(${wallpaper})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div className="absolute inset-0 bg-black/55 backdrop-blur-xl" />

      <div className="relative z-10 w-full max-w-[340px] px-6 flex flex-col items-center">
        <div className="w-28 h-28 rounded-full bg-white/15 border border-white/25 flex items-center justify-center mb-5 shadow-2xl">
          <PersonRegular className="w-14 h-14 text-white/90" />
        </div>

        <h2 className="text-[24px] font-light tracking-wide mb-1">
          {status === 'checking' ? 'Signing in...' : 'Windows 10 Sign-in'}
        </h2>
        <p className="text-[12.5px] text-white/70 mb-6 text-center">
          Enter your account credentials or continue as Guest
        </p>

        {status === 'checking' ? (
          <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin my-6" />
        ) : (
          <>
            <form onSubmit={handleSubmit} className="w-full flex flex-col gap-2.5">
              <input
                type="text"
                autoComplete="username"
                placeholder="Username"
                value={username}
                onChange={(e) => {
                  clearError();
                  setUsername(e.target.value);
                }}
                disabled={isSubmitting}
                className="w-full h-9 px-3 bg-black/45 border border-white/35 focus:border-[#0078d7] outline-none text-[13px] text-white placeholder:text-white/55"
              />

              <div className="flex items-stretch">
                <input
                  type="password"
                  autoComplete="current-password"
                  placeholder="Password"
                  value={password}
                  onChange={(e) => {
                    clearError();
                    setPassword(e.target.value);
                  }}
                  disabled={isSubmitting}
                  className="flex-1 h-9 px-3 bg-black/45 border border-white/35 border-r-0 focus:border-[#0078d7] outline-none text-[13px] text-white placeholder:text-white/55"
                />
                <button
                  type="submit"
                  aria-label="Sign in"
                  disabled={isSubmitting}
                  className="w-9 h-9 bg-[#0078d7] hover:bg-[#198ae0] disabled:opacity-60 border border-white/35 flex items-center justify-center transition-colors"
                >
                  <ArrowRightRegular className="w-4 h-4 text-white" />
                </button>
              </div>
            </form>

            {error && (
              <div className="w-full mt-3 px-3 py-2 bg-[#c42b1c]/85 border border-[#ff99a4]/40 text-[12px] text-white text-center">
                {error}
              </div>
            )}

            <div className="w-full flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-white/20" />
              <span className="text-[11px] uppercase tracking-wider text-white/55">or</span>
              <div className="flex-1 h-px bg-white/20" />
            </div>

            <button
              type="button"
              onClick={() => {
                clearError();
                void loginAsGuest();
              }}
              disabled={isSubmitting}
              className="w-full h-9 bg-white/15 hover:bg-white/25 disabled:opacity-60 border border-white/30 text-[13px] font-medium transition-colors"
            >
              Sign in as Guest
            </button>
          </>
        )}
      </div>
    </div>
  );
}
