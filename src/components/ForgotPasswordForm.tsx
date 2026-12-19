'use client';

import { useState } from 'react';
import Link from 'next/link';
import { sendPasswordResetEmail } from 'firebase/auth';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from '@/lib/firebase-client';
import { emailSchema } from '@/lib/validation';

export function ForgotPasswordForm() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const firebaseReady = isFirebaseClientConfigured();

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setError('Enter a valid email address (for example admin@company.com).');
      document.getElementById('reset-email')?.focus();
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
      await sendPasswordResetEmail(auth, parsed.data, {
        url: `${window.location.origin}/admin/login`,
      });
      setSentTo(parsed.data);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      // Avoid account enumeration: treat unknown email identically to success.
      if (code === 'auth/user-not-found') {
        setSentTo(parsed.data);
      } else if (code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (code === 'auth/too-many-requests') {
        setError('Too many reset requests. Please wait a few minutes and try again.');
      } else if (code === 'auth/network-request-failed') {
        setError('Network error contacting Firebase. Check your connection and try again.');
      } else {
        setError('Could not send a reset email right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (sentTo) {
    return (
      <div role="status" aria-live="polite" className="space-y-5 text-center">
        <div
          className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full"
          style={{ backgroundColor: 'var(--success-bg)', color: 'var(--success)' }}
        >
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h2
            className="font-display text-[1.25rem] font-semibold"
            style={{ color: 'var(--ink)' }}
          >
            Check your inbox
          </h2>
          <p className="text-[0.875rem] leading-[1.55]" style={{ color: 'var(--ink-muted)' }}>
            If an admin account exists for <strong style={{ color: 'var(--ink)' }}>{sentTo}</strong>, a password reset link has been sent. Check spam if it does not arrive within a minute.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/admin/login"
            className="ld-btn-primary w-full"
            style={{ minHeight: '46px' }}
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="forgot-heading"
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
          <code className="font-mono-data">.env.example</code> to enable password reset emails.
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
        <label htmlFor="reset-email" className="ld-label">
          Admin email
        </label>
        <input
          id="reset-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="send"
          className="ld-control"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) setError(null);
          }}
          placeholder="admin@company.com"
        />
      </div>

      <div className="pt-1 space-y-3">
        <button
          type="submit"
          disabled={submitting}
          className="ld-btn-primary w-full"
          style={{ minHeight: '46px' }}
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Sending link…
            </>
          ) : (
            'Send Reset Link'
          )}
        </button>

        <div className="text-center">
          <Link
            href="/admin/login"
            className="ld-link rounded text-[0.8125rem] font-medium no-underline hover:underline"
            style={{ color: 'var(--ink-muted)' }}
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    </form>
  );
}
