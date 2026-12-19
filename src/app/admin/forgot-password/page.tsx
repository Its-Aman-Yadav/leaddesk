import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAdminSessionServer } from '@/lib/auth';
import { BrandMark } from '@/components/BrandMark';
import { ForgotPasswordForm } from '@/components/ForgotPasswordForm';

export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  const session = await getAdminSessionServer();
  if (session) {
    redirect('/admin');
  }

  return (
    <div className="flex min-h-screen flex-col" style={{ backgroundColor: 'var(--bg)' }}>
      <header className="apple-nav sticky top-0 z-10">
        <div className="mx-auto flex h-[54px] max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="ld-link rounded-md no-underline">
            <BrandMark />
          </Link>
          <Link href="/admin/login" className="ld-btn-ghost">
            Sign In
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 py-16">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="apple-sheet p-8 sm:p-9">
            <div className="mb-7 space-y-2 text-center">
              <h1
                id="forgot-heading"
                className="font-display text-[1.625rem] font-semibold tracking-[-0.03em]"
                style={{ color: 'var(--ink)' }}
              >
                Reset password
              </h1>
              <p className="text-[0.875rem]" style={{ color: 'var(--ink-muted)' }}>
                Enter your admin email and we’ll send a reset link.
              </p>
            </div>

            <ForgotPasswordForm />
          </div>
        </div>
      </main>
    </div>
  );
}
