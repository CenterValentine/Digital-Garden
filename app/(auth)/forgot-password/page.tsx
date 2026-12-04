'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'

const inputClass =
  'block w-full rounded-md border-0 px-3 py-2 bg-white dark:bg-black/30 text-gray-900 dark:text-gray-100 ring-1 ring-inset ring-gray-300 dark:ring-white/15 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:ring-2 focus:ring-inset focus:ring-indigo-600 sm:text-sm sm:leading-6'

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
    <div className="flex min-h-dvh items-center justify-center bg-gray-50 dark:bg-[#1a2530] px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8">
        <div>
          <h2 className="mt-6 text-center text-3xl font-bold tracking-tight text-gray-900 dark:text-gray-100">
            Reset your password
          </h2>
          <p className="mt-2 text-center text-sm text-gray-600 dark:text-gray-400">
            Enter your account&apos;s email and we&apos;ll send you a link.
          </p>
        </div>

        {message ? (
          <div role="status" className="rounded-md border border-emerald-400 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-500/15 p-4 text-sm text-emerald-900 dark:text-emerald-200">
            {message} Check your spam folder if it doesn&apos;t arrive in a few minutes.
          </div>
        ) : (
          <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="rounded-md border border-red-400 dark:border-red-500/50 bg-red-50 dark:bg-red-500/15 p-4 text-sm font-medium text-red-900 dark:text-red-200">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="email" className="sr-only">Email address</label>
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
              className="flex w-full justify-center rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              {isLoading ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        )}

        <p className="text-center text-sm">
          <Link href="/sign-in" className="font-medium text-indigo-600 dark:text-indigo-400 hover:text-indigo-500">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  )
}
