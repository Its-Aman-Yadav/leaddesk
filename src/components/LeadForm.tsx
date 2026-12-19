'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { BUDGET_OPTIONS } from '@/lib/constants';
import { leadInputSchema, toFieldErrors } from '@/lib/validation';

type FieldName = 'name' | 'email' | 'phone' | 'company' | 'budget' | 'message';

interface SubmitSuccess {
  duplicate: boolean;
  message: string;
}

const INDIAN_PHONE_HTML_PATTERN =
  '(\\+?91[\\s\\-]?)?0?[6-9][0-9]{4}[\\s\\-]?[0-9]{5}|(\\+?91[\\s\\-]?)?0?[6-9][0-9]{9}';

const INITIAL_VALUES = {
  name: '',
  email: '',
  phone: '',
  company: '',
  budget: '',
  message: '',
  website: '',
};

const DEFAULT_MESSAGES: Record<FieldName, string> = {
  name: 'Please enter your full name (at least 2 characters).',
  email: 'Enter an email address in the format you@company.com.',
  phone: 'Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
  company: 'Company name must be 120 characters or fewer.',
  budget: 'Please select a budget range from the dropdown.',
  message: 'Please write at least 10 characters about your project.',
};

export function LeadForm({ initialSubmitted }: { initialSubmitted?: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const announcerRef = useRef<HTMLDivElement>(null);
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [values, setValues] = useState(INITIAL_VALUES);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [formBannerError, setFormBannerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<SubmitSuccess | null>(() => {
    if (initialSubmitted === 'updated') {
      return {
        duplicate: true,
        message: 'We updated your recent enquiry so nothing gets lost. Our team will reach out soon.',
      };
    }
    if (initialSubmitted === 'new') {
      return {
        duplicate: false,
        message: 'Thank you! Your enquiry has been received. Our team will reply within one business day.',
      };
    }
    return null;
  });

  // Synchronize aria-invalid and dynamic aria-describedby with CSS :user-invalid state
  // (also supports older browsers via fallback class + WeakMap interaction tracking).
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;

    const flagged = new WeakSet<Element>();
    const announced = new WeakSet<Element>();
    const supportsUserInvalid =
      typeof CSS !== 'undefined' && CSS.supports?.('selector(:user-invalid)');
    const dirtyState = new WeakMap<Element, { interacted: boolean; blurred: boolean }>();

    const linkError = (el: HTMLElement, shown: boolean) => {
      const errorId = el.dataset.error;
      if (!errorId) return;
      const ids = (el.getAttribute('aria-describedby') || '')
        .split(/\s+/)
        .filter((id) => id && id !== errorId);
      if (shown) ids.push(errorId);
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
      else el.removeAttribute('aria-describedby');
    };

    const announce = (el: HTMLElement) => {
      const errorId = el.dataset.error;
      if (!errorId || !announcerRef.current) return;
      const errorNode = document.getElementById(errorId);
      if (!errorNode) return;
      const labelText = el.getAttribute('data-label') ?? el.getAttribute('name') ?? '';
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
      announcerRef.current.textContent = '';
      announceTimerRef.current = setTimeout(() => {
        if (announcerRef.current) {
          announcerRef.current.textContent = `${labelText}: ${errorNode.textContent?.trim() ?? ''}`;
        }
      }, 450);
    };

    const syncAria = (el: EventTarget | null, shouldAnnounce = false) => {
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
        return;
      }
      if (el.name === 'website') return;

      const isServerInvalid = el.dataset.serverInvalid === 'true';
      const isNativeInvalid = supportsUserInvalid
        ? el.matches(':user-invalid')
        : el.classList.contains('user-invalid-fallback');
      const invalid = isServerInvalid || isNativeInvalid;

      if (invalid) {
        if (shouldAnnounce && !announced.has(el)) {
          announce(el);
          announced.add(el);
        }
        el.setAttribute('aria-invalid', 'true');
        linkError(el, true);
        flagged.add(el);
      } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
        el.setAttribute('aria-invalid', 'false');
        linkError(el, false);
        flagged.delete(el);
        announced.delete(el);
      }
    };

    const controls = form.querySelectorAll('input:not([name="website"]), select, textarea');
    controls.forEach((ctrl) => syncAria(ctrl));

    const handleBlur = (e: Event) => {
      const target = e.target;
      if (!supportsUserInvalid && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) {
        const state = dirtyState.get(target) ?? { interacted: false, blurred: false };
        state.blurred = true;
        dirtyState.set(target, state);
        if (state.interacted) {
          target.classList.toggle('user-invalid-fallback', !target.validity.valid);
        }
      }
      syncAria(target, true);
    };

    const handleInput = (e: Event) => {
      const target = e.target;
      if (!supportsUserInvalid && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) {
        const state = dirtyState.get(target) ?? { interacted: false, blurred: false };
        state.interacted = true;
        dirtyState.set(target, state);
        if (state.blurred) {
          target.classList.toggle('user-invalid-fallback', !target.validity.valid);
        }
      }
      syncAria(target);
    };

    const handleChange = (e: Event) => syncAria(e.target, true);

    const handleInvalid = (e: Event) => {
      const target = e.target;
      if (target instanceof HTMLElement) {
        if (!supportsUserInvalid && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) {
          dirtyState.set(target, { interacted: true, blurred: true });
          target.classList.add('user-invalid-fallback');
        }
        announced.add(target);
        syncAria(target);
      }
    };

    form.addEventListener('blur', handleBlur, true);
    form.addEventListener('input', handleInput);
    form.addEventListener('change', handleChange, true);
    form.addEventListener('invalid', handleInvalid, true);

    return () => {
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
      form.removeEventListener('blur', handleBlur, true);
      form.removeEventListener('input', handleInput);
      form.removeEventListener('change', handleChange, true);
      form.removeEventListener('invalid', handleInvalid, true);
    };
  }, [success]);

  function updateField(name: keyof typeof INITIAL_VALUES, value: string) {
    setValues((prev) => ({ ...prev, [name]: value }));
    if (name !== 'website') {
      if (errors[name]) {
        setErrors((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
      }
      if (serverErrors[name]) {
        setServerErrors((prev) => {
          const next = { ...prev };
          delete next[name];
          return next;
        });
      }
    }
    if (formBannerError) setFormBannerError(null);
  }

  function focusFirstError(fieldMap: Partial<Record<FieldName, string>>) {
    const order: FieldName[] = ['name', 'email', 'phone', 'company', 'budget', 'message'];
    for (const key of order) {
      if (fieldMap[key]) {
        const el = document.getElementById(`lead-${key}`);
        el?.focus();
        break;
      }
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormBannerError(null);
    setServerErrors({});

    // Client-side validation runs the exact same Zod schema used by the server.
    const parsed = leadInputSchema.safeParse(values);
    if (!parsed.success) {
      const nextErrors = toFieldErrors(parsed.error) as Partial<Record<FieldName, string>>;
      setErrors(nextErrors);
      setServerErrors(nextErrors);
      focusFirstError(nextErrors);
      if (announcerRef.current) {
        announcerRef.current.textContent = 'Please fix the highlighted errors before submitting.';
      }
      return;
    }

    setErrors({});
    setSubmitting(true);

    try {
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        duplicate?: boolean;
        message?: string;
        error?: string;
        fieldErrors?: Record<string, string>;
      };

      if (!res.ok || !data.ok) {
        if (data.fieldErrors) {
          setServerErrors(data.fieldErrors as Partial<Record<FieldName, string>>);
          focusFirstError(data.fieldErrors as Partial<Record<FieldName, string>>);
        }
        setFormBannerError(data.error ?? 'Could not submit your enquiry. Please try again.');
        return;
      }

      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
      if (announcerRef.current) announcerRef.current.textContent = '';
      setSuccess({
        duplicate: Boolean(data.duplicate),
        message:
          data.message ??
          'Thank you! Your enquiry has been received. Our team will reply soon.',
      });
      setValues(INITIAL_VALUES);
      setErrors({});
      setServerErrors({});
    } catch {
      setFormBannerError('Network error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (success) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="apple-sheet p-9 sm:p-11"
      >
        <div
          className="mb-6 inline-flex h-11 w-11 items-center justify-center rounded-full"
          style={{ backgroundColor: 'var(--success-bg)', color: 'var(--success)' }}
        >
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
        </div>
        <h2 className="font-display text-[1.5rem] font-semibold" style={{ color: 'var(--ink)' }}>
          {success.duplicate ? 'Enquiry updated' : 'Thank you. We’ve got it.'}
        </h2>
        <p className="mt-2.5 text-[0.9375rem] leading-[1.55]" style={{ color: 'var(--ink-muted)' }}>
          {success.message}
        </p>
        <div className="mt-7">
          <button
            type="button"
            className="ld-btn-secondary"
            onClick={() => setSuccess(null)}
          >
            Send another enquiry
          </button>
        </div>
      </div>
    );
  }

  const fieldMessage = (name: FieldName) =>
    serverErrors[name] ?? errors[name] ?? DEFAULT_MESSAGES[name];

  return (
    <div className="apple-sheet p-7 sm:p-9">
      <div className="mb-7">
        <h2
          id="enquiry-heading"
          className="font-display text-[1.375rem] font-semibold tracking-[-0.025em]"
          style={{ color: 'var(--ink)' }}
        >
          Project details
        </h2>
        <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--ink-muted)' }}>
          Fields marked <span aria-hidden="true">*</span> are required.
        </p>
      </div>

      {formBannerError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--danger-bg)',
            borderColor: 'var(--danger-border)',
            color: 'var(--danger)',
          }}
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{formBannerError}</span>
        </div>
      )}

      <form
        ref={formRef}
        action="/api/leads"
        method="POST"
        aria-labelledby="enquiry-heading"
        noValidate
        onSubmit={handleSubmit}
        className="space-y-5"
      >
        {/* Honeypot anti-spam field: hidden from humans & assistive tech */}
        <div className="ld-honeypot" aria-hidden="true">
          <label htmlFor="lead-website">Website</label>
          <input
            id="lead-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={values.website}
            onChange={(e) => updateField('website', e.target.value)}
          />
        </div>

        <div className="ld-field">
          <label htmlFor="lead-name" className="ld-label">
            Full name <span aria-hidden="true">*</span>
          </label>
          <input
            id="lead-name"
            name="name"
            type="text"
            required
            minLength={2}
            maxLength={100}
            autoComplete="name"
            enterKeyHint="next"
            className="ld-control"
            data-label="Full name"
            data-error="lead-name-error"
            data-server-invalid={serverErrors.name ? 'true' : undefined}
            aria-invalid={serverErrors.name ? 'true' : 'false'}
            value={values.name}
            onChange={(e) => updateField('name', e.target.value)}
            placeholder="Priya Sharma"
          />
          <div id="lead-name-error" className="ld-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{fieldMessage('name')}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="ld-field">
            <label htmlFor="lead-email" className="ld-label">
              Email address <span aria-hidden="true">*</span>
            </label>
            <span id="lead-email-hint" className="ld-hint">
              Format: you@company.com
            </span>
            <input
              id="lead-email"
              name="email"
              type="email"
              required
              maxLength={160}
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="next"
              className="ld-control"
              data-label="Email address"
              data-error="lead-email-error"
              data-server-invalid={serverErrors.email ? 'true' : undefined}
              aria-describedby="lead-email-hint"
              aria-invalid={serverErrors.email ? 'true' : 'false'}
              value={values.email}
              onChange={(e) => updateField('email', e.target.value)}
              placeholder="priya@acme.in"
            />
            <div id="lead-email-error" className="ld-error">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fieldMessage('email')}</span>
            </div>
          </div>

          <div className="ld-field">
            <label htmlFor="lead-phone" className="ld-label">
              Mobile number <span aria-hidden="true">*</span>
            </label>
            <span id="lead-phone-hint" className="ld-hint">
              10-digit Indian mobile (6–9)
            </span>
            <input
              id="lead-phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              required
              pattern={INDIAN_PHONE_HTML_PATTERN}
              autoComplete="tel-national"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              className="ld-control font-mono-data"
              data-label="Mobile number"
              data-error="lead-phone-error"
              data-server-invalid={serverErrors.phone ? 'true' : undefined}
              aria-describedby="lead-phone-hint"
              aria-invalid={serverErrors.phone ? 'true' : 'false'}
              value={values.phone}
              onChange={(e) => updateField('phone', e.target.value)}
              placeholder="9876543210"
            />
            <div id="lead-phone-error" className="ld-error">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fieldMessage('phone')}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div className="ld-field">
            <label htmlFor="lead-company" className="ld-label">
              Company <span className="font-normal" style={{ color: 'var(--ink-muted)' }}>(optional)</span>
            </label>
            <input
              id="lead-company"
              name="company"
              type="text"
              maxLength={120}
              autoComplete="organization"
              enterKeyHint="next"
              className="ld-control"
              data-label="Company"
              data-error="lead-company-error"
              data-server-invalid={serverErrors.company ? 'true' : undefined}
              aria-invalid={serverErrors.company ? 'true' : 'false'}
              value={values.company}
              onChange={(e) => updateField('company', e.target.value)}
              placeholder="Acme Solutions Pvt. Ltd."
            />
            <div id="lead-company-error" className="ld-error">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fieldMessage('company')}</span>
            </div>
          </div>

          <div className="ld-field">
            <label htmlFor="lead-budget" className="ld-label">
              Estimated budget <span aria-hidden="true">*</span>
            </label>
            <select
              id="lead-budget"
              name="budget"
              required
              className="ld-control"
              data-label="Estimated budget"
              data-error="lead-budget-error"
              data-server-invalid={serverErrors.budget ? 'true' : undefined}
              aria-invalid={serverErrors.budget ? 'true' : 'false'}
              value={values.budget}
              onChange={(e) => updateField('budget', e.target.value)}
            >
              <option value="" disabled>
                Select budget…
              </option>
              {BUDGET_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <div id="lead-budget-error" className="ld-error">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fieldMessage('budget')}</span>
            </div>
          </div>
        </div>

        <div className="ld-field">
          <label htmlFor="lead-message" className="ld-label">
            Project details <span aria-hidden="true">*</span>
          </label>
          <span id="lead-message-hint" className="ld-hint">
            Share your goal, timeline, or key features (10–2,000 characters).
          </span>
          <textarea
            id="lead-message"
            name="message"
            required
            minLength={10}
            maxLength={2000}
            enterKeyHint="send"
            className="ld-control"
            data-label="Project details"
            data-error="lead-message-error"
            data-server-invalid={serverErrors.message ? 'true' : undefined}
            aria-describedby="lead-message-hint"
            aria-invalid={serverErrors.message ? 'true' : 'false'}
            value={values.message}
            onChange={(e) => updateField('message', e.target.value)}
            placeholder="We need a customer portal to track service requests and notify clients via email…"
          />
          <div id="lead-message-error" className="ld-error">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{fieldMessage('message')}</span>
          </div>
        </div>

        <div className="pt-2">
          <button type="submit" disabled={submitting} className="ld-btn-primary w-full" style={{ minHeight: '48px' }}>
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Sending…
              </>
            ) : (
              'Send Enquiry'
            )}
          </button>
          <p className="mt-3.5 text-center text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
            Re-submitting within 24 hours updates your existing enquiry.
          </p>
        </div>
      </form>

      {/* Single polite live region for screen reader announcements on blur/validation */}
      <div ref={announcerRef} aria-live="polite" className="visually-hidden" />
    </div>
  );
}
