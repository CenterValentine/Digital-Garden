'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { AuthFrame } from '@/components/platform/AuthFrame'

const inputClass = 'th-input'

type Phase = 'checking' | 'invalid' | 'form' | 'done'

function readToken(): string {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('token') ?? ''
}

export default function ResetPasswordPage() {
  const [token, setToken] = useState('')
  const [phase, setPhase] = useState<Phase>('checking')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  useEffect(() => {
    const value = readToken()
    setToken(value)
    if (!value) {
      setPhase('invalid')
      return
    }
    fetch(`/api/auth/password-reset/confirm?token=${encodeURIComponent(value)}`)
      .then((r) => r.json())
      .then((body: { data?: { valid?: boolean } }) => setPhase(body.data?.valid ? 'form' : 'invalid'))
      .catch(() => setPhase('invalid'))
  }, [])

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const res = await fetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password, passwordConfirm }),
      })
      const body = (await res.json()) as { success: boolean; error?: { code?: string; message: string } }
      if (body.success) setPhase('done')
      else if (body.error?.code === 'INVALID_TOKEN') setPhase('invalid')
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
        <h2 className="th-auth-title">
          Choose a new password
        </h2>

        {phase === 'checking' && <p className="th-auth-muted th-auth-center">Checking your link…</p>}

        {phase === 'invalid' && (
          <div className="th-auth-group th-auth-center">
            <p className="th-auth-muted">This reset link has expired or was already used.</p>
            <Link href="/forgot-password" className="th-auth-link">
              Request a new link
            </Link>
          </div>
        )}

        {phase === 'done' && (
          <div className="th-auth-group th-auth-center">
            <p className="th-auth-muted">
              Your password is changed and every other session was signed out.
            </p>
            <Link href="/sign-in" className="th-auth-link">
              Sign in
            </Link>
          </div>
        )}

        {phase === 'form' && (
          <form className="th-auth-group" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="th-auth-error">
                {error}
              </div>
            )}
            <div className="th-auth-group">
              <div>
                <label htmlFor="password" className="th-sr-only">New password</label>
                <input id="password" type="password" autoComplete="new-password" required minLength={8}
                  value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="New password (8+ characters)" />
              </div>
              <div>
                <label htmlFor="passwordConfirm" className="th-sr-only">Confirm new password</label>
                <input id="passwordConfirm" type="password" autoComplete="new-password" required minLength={8}
                  value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} className={inputClass} placeholder="Confirm new password" />
              </div>
            </div>
            <button type="submit" disabled={isLoading}
              className="th-btn th-auth-submit">
              {isLoading ? 'Saving…' : 'Change password'}
            </button>
          </form>
        )}
      </div>
    </div>
    </AuthFrame>
  )
}
