import Link from 'next/link';
import { redirect } from 'next/navigation';
import { hasValidAdminSessionServer } from '@/lib/auth';
import { BrandMark } from '@/components/BrandMark';
import { LoginForm } from '@/components/LoginForm';

export const dynamic = 'force-dynamic';

export default async function AdminLoginPage() {
  const isSignedIn = await hasValidAdminSessionServer();
  if (isSignedIn) {
    redirect('/admin');
  }

  return (
    <div className="flex min-h-screen flex-col" style={{ backgroundColor: 'var(--bg)' }}>
      <header className="apple-nav sticky top-0 z-10">
        <div className="mx-auto flex h-[54px] max-w-6xl items-center justify-between px-5 sm:px-8">
          <Link href="/" className="ld-link rounded-md no-underline">
            <BrandMark />
          </Link>
          <Link href="/" className="ld-btn-ghost">
            Enquiry Form
          </Link>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 py-16">
        <div className="w-full max-w-[400px] space-y-6">
          <div className="apple-sheet p-8 sm:p-9">
            <div className="mb-7 space-y-2 text-center">
              <h1
                id="login-heading"
                className="font-display text-[1.625rem] font-semibold tracking-[-0.03em]"
                style={{ color: 'var(--ink)' }}
              >
                Sign in to LeadDesk
              </h1>
              <p className="text-[0.875rem]" style={{ color: 'var(--ink-muted)' }}>
                Manage enquiries, status history, exports, and alerts.
              </p>
            </div>

            <LoginForm />
          </div>

          <p className="text-center text-[0.8125rem]" style={{ color: 'var(--ink-muted)' }}>
            Protected by signed HttpOnly session cookies.
          </p>
        </div>
      </main>
    </div>
  );
}
