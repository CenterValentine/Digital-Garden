'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'

const inputClass =
  'block w-full rounded-md border-0 px-3 py-2 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 ring-1 ring-inset ring-gray-300 dark:ring-white/15 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-inset focus:ring-indigo-600 sm:text-sm sm:leading-6'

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
    <div className="flex min-h-dvh items-center justify-center bg-gray-50 dark:bg-[#1a2530] px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8">
        <h2 className="mt-6 text-center text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
          Choose a new password
        </h2>

        {phase === 'checking' && <p className="text-center text-sm text-gray-600 dark:text-gray-400">Checking your link…</p>}

        {phase === 'invalid' && (
          <div className="space-y-4 text-center">
            <p className="text-sm text-gray-700 dark:text-gray-300">This reset link has expired or was already used.</p>
            <Link href="/forgot-password" className="font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500">
              Request a new link
            </Link>
          </div>
        )}

        {phase === 'done' && (
          <div className="space-y-4 text-center">
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Your password is changed and every other session was signed out.
            </p>
            <Link href="/sign-in" className="font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500">
              Sign in
            </Link>
          </div>
        )}

        {phase === 'form' && (
          <form className="space-y-6" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="rounded-md border border-red-400 dark:border-red-500/50 bg-red-50 dark:bg-red-500/15 p-4 text-sm font-medium text-red-900 dark:text-red-200">
                {error}
              </div>
            )}
            <div className="space-y-4">
              <div>
                <label htmlFor="password" className="sr-only">New password</label>
                <input id="password" type="password" autoComplete="new-password" required minLength={8}
                  value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="New password (8+ characters)" />
              </div>
              <div>
                <label htmlFor="passwordConfirm" className="sr-only">Confirm new password</label>
                <input id="passwordConfirm" type="password" autoComplete="new-password" required minLength={8}
                  value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)} className={inputClass} placeholder="Confirm new password" />
              </div>
            </div>
            <button type="submit" disabled={isLoading}
              className="flex w-full justify-center rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
              {isLoading ? 'Saving…' : 'Change password'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
