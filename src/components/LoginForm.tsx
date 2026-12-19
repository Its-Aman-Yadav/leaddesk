'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from '@/lib/firebase-client';
import { emailSchema } from '@/lib/validation';

function mapFirebaseSignInError(err: unknown): string | null {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return null;
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Console (Authentication → Settings → Authorized domains).';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is disabled in Firebase Console (Authentication → Sign-in method).';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact your administrator.';
    case 'auth/too-many-requests':
      return 'Too many sign-in attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network error contacting Firebase. Check your connection and try again.';
    default:
      return 'Could not sign in right now. Please try again.';
  }
}

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<'email' | 'google' | null>(null);

  const firebaseReady = isFirebaseClientConfigured();

  async function exchangeIdToken(auth: Auth, idToken: string): Promise<boolean> {
    const res = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });

    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      // Clear client auth state so unauthorized Google/email accounts do not stay signed in locally.
      await signOut(auth).catch(() => undefined);
      setError(data.error ?? 'Could not start an admin session.');
      return false;
    }

    router.push('/admin');
    router.refresh();
    return true;
  }

  async function handleGoogleSignIn() {
    setError(null);
    const auth = getFirebaseClientAuth();
    if (!auth) {
      setError(
        'Firebase Authentication is not configured yet. Add the NEXT_PUBLIC_FIREBASE_* values from .env.example.'
      );
      return;
    }

    setSubmitting('google');
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      const credential = await signInWithPopup(auth, provider);
      const idToken = await credential.user.getIdToken(true);
      await exchangeIdToken(auth, idToken);
    } catch (err) {
      const message = mapFirebaseSignInError(err);
      if (message) setError(message);
    } finally {
      setSubmitting(null);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const parsedEmail = emailSchema.safeParse(email);
    if (!parsedEmail.success) {
      setError('Please enter a valid email address.');
      document.getElementById('admin-email')?.focus();
      return;
    }

    if (!password) {
      setError('Please enter your password.');
      document.getElementById('admin-password')?.focus();
      return;
    }

    const auth = getFirebaseClientAuth();
    if (!auth) {
      setError(
        'Firebase Authentication is not configured yet. Add the NEXT_PUBLIC_FIREBASE_* values from .env.example.'
      );
      return;
    }

    setSubmitting('email');
    try {
      const credential = await signInWithEmailAndPassword(auth, parsedEmail.data, password);
      const idToken = await credential.user.getIdToken(true);
      await exchangeIdToken(auth, idToken);
    } catch (err) {
      const message = mapFirebaseSignInError(err);
      if (message) setError(message);
    } finally {
      setSubmitting(null);
    }
  }

  const busy = submitting !== null;

  return (
    <div className="space-y-5">
      {!firebaseReady && (
        <div
          role="status"
          className="rounded-xl border px-3.5 py-3 text-[0.8125rem] leading-[1.45]"
          style={{
            backgroundColor: 'var(--warn-bg)',
            borderColor: 'var(--warn-border)',
            color: 'var(--warn)',
          }}
        >
          Firebase environment variables are not set yet. Copy the values from{' '}
          <code className="font-mono-data">.env.example</code> to enable sign-in and password reset.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[0.8125rem] font-medium"
          style={{
            backgroundColor: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger)',
          }}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={() => void handleGoogleSignIn()}
        className="ld-btn-secondary w-full"
        style={{ minHeight: '46px', fontSize: '0.9rem' }}
      >
        {submitting === 'google' ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Connecting to Google…
          </>
        ) : (
          <>
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" className="shrink-0">
              <path
                fill="#EA4335"
                d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
              />
              <path
                fill="#4285F4"
                d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
              />
              <path
                fill="#FBBC05"
                d="M10.53 28.59a14.5 14.5 0 0 1 0-9.18l-7.98-6.19a24.01 24.01 0 0 0 0 21.56l7.98-6.19z"
              />
              <path
                fill="#34A853"
                d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
              />
            </svg>
            Continue with Google
          </>
        )}
      </button>

      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1" style={{ backgroundColor: 'var(--hairline)' }} />
        <span className="text-[0.75rem]" style={{ color: 'var(--ink-tertiary)' }}>
          or
        </span>
        <span className="h-px flex-1" style={{ backgroundColor: 'var(--hairline)' }} />
      </div>

      <form
        onSubmit={handleSubmit}
        aria-labelledby="login-heading"
        noValidate
        className="space-y-4"
      >
        <div className="ld-field">
          <label htmlFor="admin-email" className="ld-label">
            Email
          </label>
          <input
            id="admin-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            className="ld-control"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            placeholder="admin@company.com"
          />
        </div>

        <div className="ld-field">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="admin-password" className="ld-label">
              Password
            </label>
            <Link
              href="/admin/forgot-password"
              className="ld-link rounded text-[0.78rem] font-medium no-underline hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="admin-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              enterKeyHint="done"
              className="ld-control pr-12"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter password"
            />
            <button
              type="button"
              aria-pressed={showPassword}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              aria-describedby="toggle-password-warning"
              onClick={() => setShowPassword((prev) => !prev)}
              className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl transition-colors"
              style={{ color: 'var(--ink-muted)' }}
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <span id="toggle-password-warning" className="visually-hidden">
              Warning: this displays your password on screen.
            </span>
          </div>
        </div>

        <div className="pt-1">
          <button
            type="submit"
            disabled={busy}
            className="ld-btn-primary w-full"
            style={{ minHeight: '46px' }}
          >
            {submitting === 'email' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Signing in…
              </>
            ) : (
              'Sign In'
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
