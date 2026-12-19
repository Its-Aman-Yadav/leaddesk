'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ChevronRight,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  BUDGET_OPTIONS,
  LEAD_STATUSES,
  STATUS_LABELS,
  type LeadStatus,
} from '@/lib/constants';
import { formatIstTimestamp } from '@/lib/dates';
import type { LeadDTO, WebhookDeliveryDTO } from '@/lib/types';
import { signOut } from 'firebase/auth';
import { getFirebaseClientAuth } from '@/lib/firebase-client';
import { BrandMark } from './BrandMark';

interface Counts {
  total: number;
  new: number;
  contacted: number;
  qualified: number;
  lost: number;
}

interface OpsInfo {
  webhookConfigured: boolean;
  failedWebhookCount: number;
  recentWebhooks: WebhookDeliveryDTO[];
  lastCronRun: {
    targetDate: string;
    totalLeads: number;
    failedWebhooks: number;
    ranAt: string;
  } | null;
}

interface ToastState {
  tone: 'success' | 'error' | 'warn';
  message: string;
}

export function AdminDashboard({ adminEmail }: { adminEmail?: string }) {
  const router = useRouter();
  const detailDialogRef = useRef<HTMLDialogElement>(null);
  const opsDialogRef = useRef<HTMLDialogElement>(null);

  const [leads, setLeads] = useState<LeadDTO[]>([]);
  const [counts, setCounts] = useState<Counts>({
    total: 0,
    new: 0,
    contacted: 0,
    qualified: 0,
    lost: 0,
  });
  const [ops, setOps] = useState<OpsInfo | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [budgetFilter, setBudgetFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [retryingLeadId, setRetryingLeadId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [selectedLead, setSelectedLead] = useState<LeadDTO | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [modalStatus, setModalStatus] = useState<LeadStatus>('new');

  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchInput.trim()), 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const showToast = useCallback((next: ToastState) => {
    setToast(next);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const filterParams = useMemo(() => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (budgetFilter) params.set('budget', budgetFilter);
    if (statusFilter) params.set('status', statusFilter);
    return params.toString();
  }, [query, budgetFilter, statusFilter]);

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const url = filterParams ? `/api/admin/leads?${filterParams}` : '/api/admin/leads';
      const res = await fetch(url, { cache: 'no-store' });
      if (res.status === 401) {
        router.push('/admin/login');
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        leads?: LeadDTO[];
        counts?: Counts;
        ops?: OpsInfo;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setFetchError(data.error ?? 'Could not load leads.');
        return;
      }
      setLeads(data.leads ?? []);
      if (data.counts) setCounts(data.counts);
      if (data.ops) setOps(data.ops);

      setSelectedLead((prev) =>
        prev ? (data.leads?.find((item) => item.id === prev.id) ?? prev) : null
      );
    } catch {
      setFetchError('Network error while loading leads.');
    } finally {
      setLoading(false);
    }
  }, [filterParams, router]);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  async function handleStatusChange(
    leadId: string,
    nextStatus: LeadStatus,
    note?: string
  ) {
    setUpdatingId(leadId);
    try {
      const res = await fetch(`/api/admin/leads/${leadId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus, ...(note ? { note } : {}) }),
      });

      if (res.status === 401) {
        router.push('/admin/login');
        return;
      }

      const data = (await res.json()) as {
        ok?: boolean;
        lead?: LeadDTO;
        webhook?: WebhookDeliveryDTO | null;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.lead) {
        showToast({ tone: 'error', message: data.error ?? 'Could not update lead status.' });
        return;
      }

      setLeads((prev) => prev.map((l) => (l.id === leadId ? data.lead! : l)));
      if (selectedLead?.id === leadId) {
        setSelectedLead(data.lead);
        setModalStatus(data.lead.status);
        setNoteDraft('');
      }

      if (data.webhook?.status === 'delivered') {
        showToast({
          tone: 'success',
          message: `Marked ${data.lead.name} as Qualified. Webhook delivered.`,
        });
      } else if (data.webhook?.status === 'failed') {
        showToast({
          tone: 'warn',
          message: `Marked ${data.lead.name} as Qualified, but the webhook failed after ${data.webhook.attempts} attempt(s).`,
        });
      } else if (data.webhook?.status === 'skipped') {
        showToast({
          tone: 'warn',
          message: `Marked ${data.lead.name} as Qualified. Webhook URL is not configured.`,
        });
      } else {
        showToast({
          tone: 'success',
          message: `Updated ${data.lead.name} to ${STATUS_LABELS[data.lead.status]}.`,
        });
      }

      void fetchLeads();
    } catch {
      showToast({ tone: 'error', message: 'Network error while updating status.' });
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleRetryWebhook(leadId: string) {
    setRetryingLeadId(leadId);
    try {
      const res = await fetch('/api/admin/webhooks/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId }),
      });
      if (res.status === 401) {
        router.push('/admin/login');
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        webhook?: WebhookDeliveryDTO;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.webhook) {
        showToast({ tone: 'error', message: data.error ?? 'Webhook retry failed.' });
        return;
      }
      if (data.webhook.status === 'delivered') {
        showToast({ tone: 'success', message: 'Webhook delivered successfully on retry.' });
      } else {
        showToast({
          tone: 'error',
          message: `Webhook retry finished with status "${data.webhook.status}": ${data.webhook.lastError ?? 'Unknown error'}`,
        });
      }
      void fetchLeads();
    } catch {
      showToast({ tone: 'error', message: 'Network error while retrying webhook.' });
    } finally {
      setRetryingLeadId(null);
    }
  }

  async function handleLogout() {
    const auth = getFirebaseClientAuth();
    if (auth) {
      await signOut(auth).catch(() => undefined);
    }
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/admin/login');
    router.refresh();
  }

  function openLeadDetails(lead: LeadDTO) {
    setSelectedLead(lead);
    setModalStatus(lead.status);
    setNoteDraft('');
    detailDialogRef.current?.showModal();
  }

  const exportUrl = filterParams
    ? `/api/admin/leads/export?${filterParams}`
    : '/api/admin/leads/export';

  const hasFilters = Boolean(query || budgetFilter || statusFilter);

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--bg)' }}>
      {/* Frosted macOS-style top bar */}
      <header className="apple-nav sticky top-0 z-10">
        <div className="mx-auto flex h-[54px] max-w-7xl items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <span
              className="text-[0.8125rem] font-medium"
              style={{ color: 'var(--ink-muted)' }}
            >
              Admin
            </span>
          </div>

          <div className="flex items-center gap-2">
            {adminEmail && (
              <span
                className="hidden text-[0.75rem] sm:inline"
                style={{ color: 'var(--ink-muted)' }}
                title={`Signed in as ${adminEmail}`}
              >
                {adminEmail}
              </span>
            )}
            <Link href="/" className="ld-btn-ghost">
              Public Form
            </Link>
            <button type="button" onClick={handleLogout} className="ld-btn-ghost">
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-5 pt-9 pb-16 sm:px-8">
        {/* Page title & primary CTA */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1
              className="font-display text-[2rem] font-semibold tracking-[-0.035em] sm:text-[2.25rem]"
              style={{ color: 'var(--ink)', lineHeight: 1.1 }}
            >
              Enquiries
            </h1>
            <p className="mt-1 text-[0.9375rem]" style={{ color: 'var(--ink-muted)' }}>
              Newest leads first, with full timestamped status history.
            </p>
          </div>
          <a href={exportUrl} className="ld-btn-primary">
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV{hasFilters ? ' (Filtered)' : ''}
          </a>
        </div>

        {/* Transient notification */}
        {toast && (
          <div
            role={toast.tone === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-[0.875rem] font-medium"
            style={{
              backgroundColor:
                toast.tone === 'success'
                  ? 'var(--success-bg)'
                  : toast.tone === 'warn'
                    ? 'var(--warn-bg)'
                    : 'var(--danger-bg)',
              borderColor:
                toast.tone === 'success'
                  ? 'var(--success-border)'
                  : toast.tone === 'warn'
                    ? 'var(--warn-border)'
                    : 'var(--danger-border)',
              color:
                toast.tone === 'success'
                  ? 'var(--success)'
                  : toast.tone === 'warn'
                    ? 'var(--warn)'
                    : 'var(--danger)',
            }}
          >
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="rounded-full p-1 transition-opacity hover:opacity-70"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Single grouped Apple KPI strip */}
        <section aria-label="Lead summary" className="apple-group kpi-strip">
          {[
            { label: 'Total', value: counts.total, filter: '' },
            { label: 'New', value: counts.new, filter: 'new' },
            { label: 'Contacted', value: counts.contacted, filter: 'contacted' },
            { label: 'Qualified', value: counts.qualified, filter: 'qualified' },
            { label: 'Lost', value: counts.lost, filter: 'lost' },
          ].map((item) => {
            const active = statusFilter === item.filter;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => setStatusFilter(item.filter)}
                className="kpi-cell"
                aria-pressed={active}
              >
                <div
                  className="text-[0.75rem] font-medium tracking-[-0.005em]"
                  style={{ color: active ? 'var(--accent)' : 'var(--ink-muted)' }}
                >
                  {item.label}
                </div>
                <div
                  className="font-display tabular mt-1 text-[1.875rem] font-semibold leading-none tracking-[-0.03em]"
                  style={{ color: 'var(--ink)' }}
                >
                  {item.value}
                </div>
              </button>
            );
          })}
        </section>

        {/* Quiet operations status line */}
        {ops && (
          <section
            aria-label="Automation status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-2.5 text-[0.8125rem]"
            style={{
              backgroundColor: ops.failedWebhookCount > 0 ? 'var(--warn-bg)' : 'var(--surface)',
              borderColor: ops.failedWebhookCount > 0 ? 'var(--warn-border)' : 'var(--hairline)',
              boxShadow: 'var(--shadow-group)',
            }}
          >
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--ink)' }}>
                {ops.failedWebhookCount > 0 && (
                  <AlertTriangle className="h-3.5 w-3.5" style={{ color: 'var(--warn)' }} aria-hidden="true" />
                )}
                <span className="font-medium">Webhook</span>
                <span style={{ color: ops.failedWebhookCount > 0 ? 'var(--warn)' : 'var(--ink-muted)' }}>
                  {ops.failedWebhookCount > 0
                    ? `${ops.failedWebhookCount} failed`
                    : ops.webhookConfigured
                      ? 'Active'
                      : 'Not configured'}
                </span>
              </span>

              <span style={{ color: 'var(--hairline)' }} aria-hidden="true">·</span>

              <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--ink)' }}>
                <span className="font-medium">Daily summary</span>
                <span style={{ color: 'var(--ink-muted)' }}>
                  {ops.lastCronRun
                    ? `${ops.lastCronRun.targetDate} (${ops.lastCronRun.totalLeads} leads)`
                    : 'Not triggered yet'}
                </span>
              </span>
            </div>

            <button
              type="button"
              className="ld-btn-ghost -mr-2"
              style={{ color: 'var(--accent)', fontWeight: 500 }}
              onClick={() => opsDialogRef.current?.showModal()}
            >
              Delivery log ({ops.recentWebhooks.length})
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </section>
        )}

        {/* Finder-style filter toolbar */}
        <search>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(searchInput.trim());
            }}
            className="apple-group grid grid-cols-1 gap-2.5 p-2.5 md:grid-cols-[1fr_210px_170px_auto]"
          >
            <div>
              <label htmlFor="admin-search" className="visually-hidden">
                Search by name, email, or phone
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--ink-tertiary)' }}
                  aria-hidden="true"
                />
                <input
                  id="admin-search"
                  type="search"
                  enterKeyHint="search"
                  autoCorrect="off"
                  spellCheck={false}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search name, email, or phone…"
                  className="ld-control ld-control-subtle pl-10"
                  style={{ minHeight: '42px', borderRadius: '11px' }}
                />
              </div>
            </div>

            <div>
              <label htmlFor="admin-budget-filter" className="visually-hidden">
                Filter by budget
              </label>
              <select
                id="admin-budget-filter"
                value={budgetFilter}
                onChange={(e) => setBudgetFilter(e.target.value)}
                className="ld-control ld-control-subtle"
                style={{ minHeight: '42px', borderRadius: '11px' }}
              >
                <option value="">All budgets</option>
                {BUDGET_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="admin-status-filter" className="visually-hidden">
                Filter by status
              </label>
              <select
                id="admin-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="ld-control ld-control-subtle"
                style={{ minHeight: '42px', borderRadius: '11px' }}
              >
                <option value="">All statuses</option>
                {LEAD_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              {hasFilters && (
                <button
                  type="button"
                  className="ld-btn-ghost"
                  onClick={() => {
                    setSearchInput('');
                    setQuery('');
                    setBudgetFilter('');
                    setStatusFilter('');
                  }}
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                className="ld-btn-secondary"
                onClick={() => void fetchLeads()}
                disabled={loading}
                aria-label="Refresh leads"
                style={{ minHeight: '42px', width: '42px', padding: 0 }}
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </form>
        </search>

        {/* Leads table */}
        {fetchError ? (
          <div
            role="alert"
            className="rounded-2xl border p-6 text-sm font-medium"
            style={{
              backgroundColor: 'var(--danger-bg)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger)',
            }}
          >
            {fetchError}
          </div>
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-labelledby="leads-table-caption"
            className="leads-table-wrapper"
          >
            <table className="leads-table">
              <caption id="leads-table-caption" className="visually-hidden">
                Customer enquiries sorted newest first
              </caption>
              <thead>
                <tr>
                  <th scope="col">Lead</th>
                  <th scope="col">Contact</th>
                  <th scope="col">Company</th>
                  <th scope="col">Budget</th>
                  <th scope="col">Status</th>
                  <th scope="col">Received</th>
                  <th scope="col">History</th>
                </tr>
              </thead>
              <tbody>
                {loading && leads.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-16 text-center" style={{ color: 'var(--ink-muted)' }}>
                      Loading enquiries…
                    </td>
                  </tr>
                ) : leads.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-16 text-center" style={{ color: 'var(--ink-muted)' }}>
                      {hasFilters
                        ? 'No enquiries match your current search and filter.'
                        : 'No enquiries yet. Share the public form to receive your first lead.'}
                    </td>
                  </tr>
                ) : (
                  leads.map((lead) => {
                    const [datePart, timePart] = formatIstTimestamp(lead.createdAt).split(', ');
                    return (
                      <tr key={lead.id}>
                        <th scope="row" className="whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            <span style={{ color: 'var(--ink)' }}>{lead.name}</span>
                            {lead.submissionCount > 1 && (
                              <span
                                className="inline-flex w-fit items-center rounded-full px-2 py-0.5 text-[0.6875rem] font-medium"
                                style={{
                                  backgroundColor: 'var(--accent-soft)',
                                  color: 'var(--accent)',
                                }}
                              >
                                Updated {lead.submissionCount}×
                              </span>
                            )}
                          </div>
                        </th>
                        <td data-label="Contact">
                          <div className="flex flex-col gap-0.5">
                            <span style={{ color: 'var(--ink)' }}>{lead.email}</span>
                            <span className="font-mono-data text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
                              +91 {lead.phone}
                            </span>
                          </div>
                        </td>
                        <td data-label="Company" style={{ color: lead.company ? 'var(--ink)' : 'var(--ink-tertiary)' }}>
                          {lead.company || '—'}
                        </td>
                        <td data-label="Budget" className="tabular whitespace-nowrap">
                          {lead.budget}
                        </td>
                        <td data-label="Status">
                          <div className="flex items-center gap-2">
                            <span className={`status-pill status-${lead.status}`}>
                              {STATUS_LABELS[lead.status]}
                            </span>
                            <label htmlFor={`status-${lead.id}`} className="visually-hidden">
                              Change status for {lead.name}
                            </label>
                            <select
                              id={`status-${lead.id}`}
                              value={lead.status}
                              disabled={updatingId === lead.id}
                              onChange={(e) =>
                                void handleStatusChange(lead.id, e.target.value as LeadStatus)
                              }
                              className="rounded-lg border px-2 py-1 text-[0.75rem] font-medium transition-colors"
                              style={{
                                backgroundColor: 'var(--surface-control)',
                                borderColor: 'var(--hairline)',
                                color: 'var(--ink)',
                                minHeight: '30px',
                              }}
                            >
                              {LEAD_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          </div>
                        </td>
                        <td data-label="Received" className="font-mono-data whitespace-nowrap text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
                          <div className="flex flex-col gap-0.5">
                            <span style={{ color: 'var(--ink)' }}>{datePart}</span>
                            <span>{timePart}</span>
                          </div>
                        </td>
                        <td data-label="History">
                          <button
                            type="button"
                            onClick={() => openLeadDetails(lead)}
                            className="ld-btn-secondary"
                            style={{ minHeight: '32px', padding: '0.25rem 0.75rem', fontSize: '0.78rem' }}
                          >
                            Details ({lead.statusHistory.length})
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
          Showing {leads.length} enquiry(ies){hasFilters ? ' matching your filters' : ''}. CSV export downloads the exact rows currently matched.
        </p>
      </main>

      {/* Lead details & status history sheet */}
      <dialog ref={detailDialogRef} className="ld-dialog" aria-labelledby="lead-detail-title">
        {selectedLead && (
          <div className="flex flex-col">
            <div
              className="flex items-start justify-between gap-4 border-b px-7 py-5"
              style={{ borderColor: 'var(--hairline)' }}
            >
              <div>
                <h2
                  id="lead-detail-title"
                  className="font-display text-[1.25rem] font-semibold tracking-[-0.025em]"
                  style={{ color: 'var(--ink)' }}
                >
                  {selectedLead.name}
                </h2>
                <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--ink-muted)' }}>
                  {selectedLead.email} · <span className="font-mono-data">+91 {selectedLead.phone}</span>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close details"
                onClick={() => detailDialogRef.current?.close()}
                className="rounded-full p-1.5 transition-colors"
                style={{ backgroundColor: 'var(--surface-control)', color: 'var(--ink-muted)' }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-6 overflow-y-auto px-7 py-6 text-[0.875rem]">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
                <div>
                  <dt className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                    Company
                  </dt>
                  <dd className="mt-0.5 font-medium" style={{ color: 'var(--ink)' }}>
                    {selectedLead.company || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                    Budget
                  </dt>
                  <dd className="tabular mt-0.5 font-medium" style={{ color: 'var(--ink)' }}>
                    {selectedLead.budget}
                  </dd>
                </div>
                <div>
                  <dt className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                    Created
                  </dt>
                  <dd className="font-mono-data mt-0.5 text-[0.75rem]" style={{ color: 'var(--ink)' }}>
                    {formatIstTimestamp(selectedLead.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                    Last updated
                  </dt>
                  <dd className="font-mono-data mt-0.5 text-[0.75rem]" style={{ color: 'var(--ink)' }}>
                    {formatIstTimestamp(selectedLead.updatedAt)} ({selectedLead.submissionCount}×)
                  </dd>
                </div>
              </dl>

              <div>
                <h3 className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                  Message
                </h3>
                <p
                  className="mt-1.5 whitespace-pre-wrap rounded-2xl p-4 leading-[1.55]"
                  style={{ backgroundColor: 'var(--surface-control)', color: 'var(--ink)' }}
                >
                  {selectedLead.message}
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleStatusChange(selectedLead.id, modalStatus, noteDraft.trim() || undefined);
                }}
                className="space-y-3 rounded-2xl border p-4"
                style={{ borderColor: 'var(--hairline)' }}
              >
                <h3 className="text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                  Update status
                </h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[150px_1fr_auto]">
                  <select
                    aria-label="New status"
                    value={modalStatus}
                    onChange={(e) => setModalStatus(e.target.value as LeadStatus)}
                    className="ld-control ld-control-subtle"
                    style={{ minHeight: '40px', borderRadius: '10px' }}
                  >
                    {LEAD_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    maxLength={300}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    placeholder="Optional note…"
                    className="ld-control ld-control-subtle"
                    style={{ minHeight: '40px', borderRadius: '10px' }}
                  />
                  <button
                    type="submit"
                    disabled={updatingId === selectedLead.id}
                    className="ld-btn-primary"
                    style={{ minHeight: '40px', padding: '0.4rem 1rem', fontSize: '0.8125rem' }}
                  >
                    Save
                  </button>
                </div>
              </form>

              <div>
                <h3 className="mb-3 text-[0.75rem] font-medium" style={{ color: 'var(--ink-muted)' }}>
                  Status history ({selectedLead.statusHistory.length})
                </h3>
                <ol className="relative space-y-4 pl-5" style={{ borderInlineStart: '1px solid var(--hairline)' }}>
                  {[...selectedLead.statusHistory].reverse().map((entry, idx) => (
                    <li key={`${entry.changedAt}-${idx}`} className="relative">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full"
                        style={{ backgroundColor: `var(--dot-${entry.status})` }}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className={`status-pill status-${entry.status}`}>
                          {STATUS_LABELS[entry.status]}
                        </span>
                        <time className="font-mono-data text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
                          {formatIstTimestamp(entry.changedAt)}
                        </time>
                      </div>
                      {entry.note && (
                        <p className="mt-1 text-[0.8125rem]" style={{ color: 'var(--ink-muted)' }}>
                          {entry.note}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        )}
      </dialog>

      {/* Webhook deliveries log sheet */}
      <dialog ref={opsDialogRef} className="ld-dialog" aria-labelledby="ops-dialog-title">
        <div className="flex flex-col">
          <div
            className="flex items-start justify-between gap-4 border-b px-7 py-5"
            style={{ borderColor: 'var(--hairline)' }}
          >
            <div>
              <h2
                id="ops-dialog-title"
                className="font-display text-[1.25rem] font-semibold tracking-[-0.025em]"
                style={{ color: 'var(--ink)' }}
              >
                Webhook Deliveries
              </h2>
              <p className="mt-0.5 text-[0.8125rem]" style={{ color: 'var(--ink-muted)' }}>
                Sent when a lead is marked Qualified (up to 3 attempts with backoff).
              </p>
            </div>
            <button
              type="button"
              aria-label="Close webhook log"
              onClick={() => opsDialogRef.current?.close()}
              className="rounded-full p-1.5 transition-colors"
              style={{ backgroundColor: 'var(--surface-control)', color: 'var(--ink-muted)' }}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="max-h-[65vh] divide-y overflow-y-auto px-7 py-2 text-[0.875rem]" style={{ borderColor: 'var(--hairline)' }}>
            {!ops || ops.recentWebhooks.length === 0 ? (
              <p className="py-8 text-center" style={{ color: 'var(--ink-muted)' }}>
                No webhook deliveries logged yet.
              </p>
            ) : (
              ops.recentWebhooks.map((item) => (
                <div
                  key={item.id}
                  className="space-y-1.5 py-4"
                  style={{ borderColor: 'var(--hairline)' }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--ink)' }}>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor:
                            item.status === 'delivered'
                              ? 'var(--dot-qualified)'
                              : item.status === 'failed'
                                ? 'var(--dot-lost)'
                                : 'var(--ink-tertiary)',
                        }}
                        aria-hidden="true"
                      />
                      {item.leadName}
                      <span className="font-normal capitalize" style={{ color: 'var(--ink-muted)' }}>
                        {item.status}
                      </span>
                    </div>
                    <time className="font-mono-data text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
                      {formatIstTimestamp(item.createdAt)}
                    </time>
                  </div>
                  <div className="font-mono-data text-[0.75rem]" style={{ color: 'var(--ink-muted)' }}>
                    {item.target} · {item.attempts} attempt{item.attempts === 1 ? '' : 's'}
                    {item.lastHttpStatus ? ` · HTTP ${item.lastHttpStatus}` : ''} · {item.durationMs}ms
                  </div>
                  {item.lastError && (
                    <p className="text-[0.75rem] font-medium" style={{ color: 'var(--danger)' }}>
                      {item.lastError}
                    </p>
                  )}
                  {item.status !== 'delivered' && (
                    <div className="pt-1">
                      <button
                        type="button"
                        className="ld-btn-secondary"
                        disabled={retryingLeadId === item.leadId}
                        onClick={() => void handleRetryWebhook(item.leadId)}
                        style={{ minHeight: '32px', padding: '0.25rem 0.75rem', fontSize: '0.78rem' }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        {retryingLeadId === item.leadId ? 'Retrying…' : 'Retry'}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
