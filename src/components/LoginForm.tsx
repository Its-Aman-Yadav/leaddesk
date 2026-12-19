'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from '@/lib/firebase-client';
import { emailSchema } from '@/lib/validation';

function mapFirebaseSignInError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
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
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is disabled in Firebase Console.';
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
  const [submitting, setSubmitting] = useState(false);

  const firebaseReady = isFirebaseClientConfigured();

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

    setSubmitting(true);
    try {
      const credential = await signInWithEmailAndPassword(auth, parsedEmail.data, password);
      const idToken = await credential.user.getIdToken(true);

      const res = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });

      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        await signOut(auth).catch(() => undefined);
        setError(data.error ?? 'Could not start an admin session.');
        return;
      }

      router.push('/admin');
      router.refresh();
    } catch (err) {
      setError(mapFirebaseSignInError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="login-heading"
      noValidate
      className="space-y-4"
    >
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
          disabled={submitting}
          className="ld-btn-primary w-full"
          style={{ minHeight: '46px' }}
        >
          {submitting ? (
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
  );
}
