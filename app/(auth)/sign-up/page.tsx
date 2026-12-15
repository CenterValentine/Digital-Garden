'use client'

import { useEffect, useState, type FormEvent, type MouseEvent } from 'react'
import Link from 'next/link'
import { AuthFrame } from '@/components/platform/AuthFrame'
import { useRouter } from 'next/navigation'
import type {
  SignUpInput,
  ApiResponse,
  SessionData,
} from '@/lib/infrastructure/auth/types'
import { navigateAfterAuth } from '../navigate-after-auth'
import { forgetAccountBrowserState } from '@/state/account-browser-state'

function safeRedirectPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/content'
  return value
}

function getRedirectPathFromLocation(): string {
  if (typeof window === 'undefined') return '/content'
  return safeRedirectPath(new URLSearchParams(window.location.search).get('redirect'))
}

export default function SignUpPage() {
  const router = useRouter()
  const [formData, setFormData] = useState<SignUpInput>({
    email: '',
    password: '',
    passwordConfirm: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  // Set once the account exists and a confirmation email went out: the page
  // turns into "check your inbox" instead of dropping straight into the app.
  const [checkInboxFor, setCheckInboxFor] = useState<string | null>(null)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    // Client-side validation
    if (formData.password !== formData.passwordConfirm) {
      setError('Passwords do not match')
      setIsLoading(false)
      return
    }

    if (formData.password.length < 8) {
      setError('Password must be at least 8 characters long')
      setIsLoading(false)
      return
    }

    try {
      const response = await fetch('/api/auth/sign-up', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData),
      })

      const data: ApiResponse<SessionData & { verificationEmail?: 'sent' | 'unavailable' }> =
        await response.json()

      if (!data.success) {
        setError((data as { success: false; error: { message: string } }).error.message)
        setIsLoading(false)
        return
      }

      // A brand-new account starts with an empty workspace, not whatever the
      // last account in this browser had open.
      forgetAccountBrowserState()
      if (data.data.verificationEmail === 'sent') {
        setCheckInboxFor(formData.email)
        setIsLoading(false)
        return
      }
      navigateAfterAuth(getRedirectPathFromLocation(), router)
    } catch {
      setError('An unexpected error occurred')
      setIsLoading(false)
    }
  }

  const handleGoogleSignUp = () => {
    const redirectTo = getRedirectPathFromLocation()
    window.location.href = `/api/auth/google?redirect=${encodeURIComponent(redirectTo)}`
  }

  const handleExistingAccount = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    const redirectTo = getRedirectPathFromLocation()
    router.push(`/sign-in?redirect=${encodeURIComponent(redirectTo)}`)
  }

  if (checkInboxFor) {
    return (
      <CheckYourInbox
        email={checkInboxFor}
        onContinue={() => navigateAfterAuth(getRedirectPathFromLocation(), router)}
      />
    )
  }

  return (
    <AuthFrame>
    <div className="th-auth-stack">
      <div className="th-auth-stack">
        <div>
          <h2 className="th-auth-title">
            Create your account
          </h2>
          <p className="th-auth-muted th-auth-center">
            Or{' '}
            <Link
              href="/sign-in"
              onClick={handleExistingAccount}
              className="th-auth-link"
            >
              sign in to your existing account
            </Link>
          </p>
        </div>
        <form className="th-auth-group" onSubmit={handleSubmit}>
          {error && (
            <div className="th-auth-error">
              <div className="th-auth-error-text">{error}</div>
            </div>
          )}
          <div className="th-auth-group">
            <div>
              <label htmlFor="email" className="th-sr-only">
                Email address
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={formData.email}
                onChange={(e) =>
                  setFormData({ ...formData, email: e.target.value })
                }
                className="th-input"
                placeholder="Email address"
              />
            </div>
            <div>
              <label htmlFor="password" className="th-sr-only">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                value={formData.password}
                onChange={(e) =>
                  setFormData({ ...formData, password: e.target.value })
                }
                className="th-input"
                placeholder="Password (min. 8 characters)"
              />
            </div>
            <div>
              <label htmlFor="passwordConfirm" className="th-sr-only">
                Confirm Password
              </label>
              <input
                id="passwordConfirm"
                name="passwordConfirm"
                type="password"
                autoComplete="new-password"
                required
                value={formData.passwordConfirm}
                onChange={(e) =>
                  setFormData({ ...formData, passwordConfirm: e.target.value })
                }
                className="th-input"
                placeholder="Confirm password"
              />
            </div>
          </div>

          <div>
            <button
              type="submit"
              disabled={isLoading}
              className="th-btn th-auth-submit"
            >
              {isLoading ? 'Creating account...' : 'Sign up'}
            </button>
          </div>

          <div className="th-auth-or">Or continue with</div>

          <div>
            <button
              type="button"
              onClick={handleGoogleSignUp}
              className="th-auth-google"
            >
              <svg className="th-auth-gicon" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              Sign up with Google
            </button>
          </div>
        </form>
      </div>
    </div>
    </AuthFrame>
  )
}

/**
 * Step two of sign-up: the account exists and is signed in; ask the person to
 * confirm their address. Continuing without confirming is allowed (the app
 * works; it just sends them no email) — the in-app "Confirm your email" card
 * picks up from there. Returning to this tab after clicking the link moves on
 * automatically.
 */
function CheckYourInbox({ email, onContinue }: { email: string; onContinue: () => void }) {
  const [resendState, setResendState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [resendMessage, setResendMessage] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState(false)

  useEffect(() => {
    let stopped = false
    const check = async () => {
      if (stopped || document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/account/email', { credentials: 'include' })
        const body = (await res.json()) as { success?: boolean; data?: { verified?: boolean } }
        if (!stopped && body.success && body.data?.verified) {
          setConfirmed(true)
          window.setTimeout(onContinue, 1200)
        }
      } catch {
        // Offline or signed out: the buttons still work.
      }
    }
    // The link opens in a new tab; coming back to this one is the cue to look.
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      stopped = true
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [onContinue])

  const resend = async () => {
    setResendState('sending')
    try {
      const res = await fetch('/api/auth/verify-email/send', { method: 'POST', credentials: 'include' })
      const body = (await res.json()) as { success?: boolean; data?: { reason?: string }; error?: { message?: string } }
      if (body.success) {
        setResendState('sent')
        setResendMessage('Sent again. It can take a minute; check spam too.')
      } else {
        setResendState('error')
        setResendMessage(body.error?.message ?? body.data?.reason ?? 'Could not send the email.')
      }
    } catch {
      setResendState('error')
      setResendMessage('Could not reach the server.')
    }
  }

  return (
    <AuthFrame>
    <div className="th-auth-stack">
      <div className="th-auth-stack">
        <h2 className="th-auth-title">
          {confirmed ? 'Email confirmed' : 'Check your inbox'}
        </h2>
        {confirmed ? (
          <p className="th-auth-muted">Thanks! Taking you to your garden…</p>
        ) : (
          <>
            <p className="th-auth-muted">
              We sent a confirmation link to{' '}
              <span className="th-auth-strong">{email}</span>. Open it to finish
              setting up your account. The link works for 48 hours.
            </p>
            <div className="th-auth-group">
              <button
                type="button"
                onClick={onContinue}
                className="th-btn th-auth-submit"
              >
                Continue to Digital Garden
              </button>
              <button
                type="button"
                onClick={resend}
                disabled={resendState === 'sending' || resendState === 'sent'}
                className="th-auth-google"
              >
                {resendState === 'sending' ? 'Sending…' : 'Resend the email'}
              </button>
              {resendMessage && (
                <p className="th-auth-muted" role="status">
                  {resendMessage}
                </p>
              )}
            </div>
            <p className="th-auth-muted">
              Until you confirm, Digital Garden won&apos;t send you email. Wrong address? Change it any time in
              Settings → Account.
            </p>
          </>
        )}
      </div>
    </div>
    </AuthFrame>
  )
}
