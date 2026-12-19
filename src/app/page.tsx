import Link from 'next/link';
import { BrandMark } from '@/components/BrandMark';
import { LeadForm } from '@/components/LeadForm';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ submitted?: string }>;
}) {
  const { submitted } = await searchParams;

  return (
    <div className="min-h-screen" style={{ backgroundColor: 'var(--bg)' }}>
      <header className="apple-nav sticky top-0 z-10">
        <div className="mx-auto flex h-[54px] max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="ld-link rounded-md no-underline">
            <BrandMark />
          </Link>
          <Link href="/admin" className="ld-btn-ghost" style={{ color: 'var(--ink)' }}>
            Admin Sign In
          </Link>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-12 px-5 pt-12 pb-20 sm:px-8 lg:grid-cols-[1fr_minmax(0,560px)] lg:gap-20 lg:pt-20">
        <section className="space-y-10 lg:pt-8">
          <div className="space-y-5">
            <p
              className="text-sm font-medium tracking-[-0.01em]"
              style={{ color: 'var(--accent)' }}
            >
              Project Enquiries
            </p>
            <h1
              className="font-display text-[2.75rem] font-semibold tracking-[-0.04em] sm:text-[3.5rem]"
              style={{ color: 'var(--ink)', lineHeight: 1.05 }}
            >
              Tell us what you’re building.
            </h1>
            <p
              className="max-w-md text-[1.0625rem] leading-[1.55] tracking-[-0.01em]"
              style={{ color: 'var(--ink-muted)' }}
            >
              Share your scope and budget range. An engineer reads every submission directly and replies within one business day.
            </p>
          </div>

          <dl className="max-w-md divide-y" style={{ borderColor: 'var(--hairline)' }}>
            {[
              {
                term: 'One business day',
                desc: 'Direct replies Monday through Saturday, IST.',
              },
              {
                term: 'Clear ₹ tiers',
                desc: 'Proposals tailored honestly to your budget range.',
              },
              {
                term: 'No duplicate clutter',
                desc: 'Resubmitting within 24 hours updates your existing request.',
              },
            ].map(({ term, desc }) => (
              <div
                key={term}
                className="py-4 first:pt-0"
                style={{ borderColor: 'var(--hairline)' }}
              >
                <dt
                  className="text-[0.9375rem] font-semibold tracking-[-0.01em]"
                  style={{ color: 'var(--ink)' }}
                >
                  {term}
                </dt>
                <dd className="mt-0.5 text-[0.875rem]" style={{ color: 'var(--ink-muted)' }}>
                  {desc}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-label="Project enquiry form">
          <LeadForm initialSubmitted={submitted} />
        </section>
      </main>
    </div>
  );
}
