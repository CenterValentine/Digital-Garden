'use client'

import { useState, type FormEvent, type MouseEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { SignInInput, ApiResponse, SessionData } from '@/lib/infrastructure/auth/types'
import { navigateAfterAuth } from '../navigate-after-auth'
import { DesktopBrowserSignIn } from '@/components/auth/DesktopBrowserSignIn'
import { AuthFrame } from '@/components/platform/AuthFrame'

function safeRedirectPath(value: string | null): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/content'
  return value
}

function getRedirectPathFromLocation(): string {
  if (typeof window === 'undefined') return '/content'
  return safeRedirectPath(new URLSearchParams(window.location.search).get('redirect'))
}

export default function SignInPage() {
  const router = useRouter()
  const [formData, setFormData] = useState<SignInInput>({
    email: '',
    password: '',
  })
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    try {
      const response = await fetch('/api/auth/sign-in', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(formData),
      })

      const data: ApiResponse<SessionData> = await response.json()

      if (!data.success) {
        setError((data as { success: false; error: { message: string } }).error.message)
        setIsLoading(false)
        return
      }

      navigateAfterAuth(getRedirectPathFromLocation(), router)
    } catch {
      setError('An unexpected error occurred')
      setIsLoading(false)
    }
  }

  const handleGoogleSignIn = () => {
    const redirectTo = getRedirectPathFromLocation()
    window.location.href = `/api/auth/google?redirect=${encodeURIComponent(redirectTo)}`
  }

  const handleCreateAccount = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    const redirectTo = getRedirectPathFromLocation()
    router.push(`/sign-up?redirect=${encodeURIComponent(redirectTo)}`)
  }

  return (
    <AuthFrame>
      <div className="th-auth-intro">
        <div className="th-eyebrow">Sign in</div>
        <h1 className="th-auth-title">
          Sign in to <span className="th-italic">your account.</span>
        </h1>
        <p className="th-auth-sub">
          Or{' '}
          <Link href="/sign-up" onClick={handleCreateAccount}>
            create a new account
          </Link>
        </p>
      </div>
      <div className="th-auth-desktop">
        <DesktopBrowserSignIn />
      </div>
      <div className="th-auth-card">
        <div className="th-auth-bar">
          <span>Your garden</span>
          <span className="th-auth-bar-dot" aria-hidden="true" />
        </div>
        <form className="th-auth-form" onSubmit={handleSubmit}>
          {error && (
            <div role="alert" aria-live="polite" className="th-auth-error">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <span>{error}</span>
            </div>
          )}
          <div className="th-field">
            <label htmlFor="email" className="th-field-label">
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
              placeholder="you@example.com"
            />
          </div>
          <div className="th-field">
            <div className="th-auth-label-row">
              <label htmlFor="password" className="th-field-label">
                Password
              </label>
              <Link href="/forgot-password" className="th-auth-small-link">
                Forgot your password?
              </Link>
            </div>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={formData.password}
              onChange={(e) =>
                setFormData({ ...formData, password: e.target.value })
              }
              className="th-input"
              placeholder="Password"
            />
          </div>

          <button type="submit" disabled={isLoading} className="th-btn th-auth-submit">
            {isLoading ? 'Signing in...' : 'Sign in'}
          </button>

          <div className="th-auth-or">Or continue with</div>

          <button type="button" onClick={handleGoogleSignIn} className="th-auth-google">
            <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24">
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
            Sign in with Google
          </button>
        </form>
      </div>
    </AuthFrame>
  )
}
