'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { AuthFrame } from '@/components/platform/AuthFrame'

const inputClass = 'th-input'

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const res = await fetch('/api/auth/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const body = (await res.json()) as { success: boolean; data?: { message: string }; error?: { message: string } }
      if (body.success && body.data) setMessage(body.data.message)
      else setError(body.error?.message ?? 'Something went wrong.')
    } catch {
      setError('An unexpected error occurred')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <AuthFrame>
    <div className="th-auth-stack">
      <div className="th-auth-stack">
        <div>
          <h2 className="th-auth-title">
            Reset your password
          </h2>
          <p className="th-auth-muted th-auth-center">
            Enter your account&apos;s email and we&apos;ll send you a link.
          </p>
        </div>

        {message ? (
          <div role="status" className="th-auth-note">
            {message} Check your spam folder if it doesn&apos;t arrive in a few minutes.
          </div>
        ) : (
          <form className="th-auth-group" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="th-auth-error">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="email" className="th-sr-only">Email address</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
                placeholder="Email address"
              />
            </div>
            <button
              type="submit"
              disabled={isLoading}
              className="th-btn th-auth-submit"
            >
              {isLoading ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        )}

        <p className="th-auth-muted th-auth-center">
          <Link href="/sign-in" className="th-auth-link">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
    </AuthFrame>
  )
}
