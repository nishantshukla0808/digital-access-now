import 'server-only'

import crypto from 'crypto'
import { createServiceClient } from '@/lib/supabase/service'

// ─── One-time code rules (signup verification + password reset) ─────────────
//   1. Only the NEWEST code works: issuing a new code retires older unused
//      ones, so resending never multiplies the valid codes.
//   2. Each code allows MAX_ATTEMPTS guesses, then it is burned and the
//      person must request a new one.
//   3. At most MAX_SENDS codes per email and type in SEND_WINDOW_MINUTES,
//      so the forms can't be used to flood someone's inbox.
// Rule 2 needs the failed_attempts column (supabase/add-otp-attempts.sql).
// Until that SQL is run, codes still work, just without the attempt limit.
// Not a 'use server' file: nothing here is callable from the browser.

type Service = ReturnType<typeof createServiceClient>
export type OtpType = 'signup' | 'password_reset'

export const OTP_TTL_MINUTES = 10
const MAX_ATTEMPTS = 5
const MAX_SENDS = 5
const SEND_WINDOW_MINUTES = 15

export const TOO_MANY_SENDS_MESSAGE =
  'Too many codes requested. Please wait 15 minutes and try again.'
export const TOO_MANY_ATTEMPTS_MESSAGE =
  'Too many wrong attempts. Please request a new code.'

function generateOTP(): string {
  return Math.floor(100000 + crypto.randomInt(900000)).toString()
}

/** Create a new code for this user. Returns the code, or a rate-limit
 *  error. Retires older unused codes of the same type. */
export async function issueOtp(
  service: Service,
  input: { userId: string; email: string; type: OtpType },
): Promise<{ otp: string } | { error: string }> {
  const since = new Date(Date.now() - SEND_WINDOW_MINUTES * 60 * 1000).toISOString()
  const { count } = await service
    .from('email_verifications')
    .select('id', { count: 'exact', head: true })
    .eq('email', input.email)
    .eq('type', input.type)
    .gt('created_at', since)
  if ((count ?? 0) >= MAX_SENDS) return { error: TOO_MANY_SENDS_MESSAGE }

  // Retire older unused codes (rule 1).
  await service
    .from('email_verifications')
    .update({ used_at: new Date().toISOString() })
    .eq('user_id', input.userId)
    .eq('type', input.type)
    .is('used_at', null)

  const otp = generateOTP()
  const { error } = await service.from('email_verifications').insert({
    user_id: input.userId,
    email: input.email,
    otp,
    type: input.type,
    expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000).toISOString(),
  })
  if (error) console.error('OTP insert error:', error)
  return { otp }
}

function sameCode(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

/** Check a code. On success the code is marked used.
 *  'invalid'   → wrong, expired, or no live code
 *  'too_many'  → attempt limit reached; a new code is needed */
export async function consumeOtp(
  service: Service,
  input: { userId: string; type: OtpType; otp: string },
): Promise<{ ok: true } | { ok: false; reason: 'invalid' | 'too_many' }> {
  const otp = (input.otp ?? '').trim()
  const now = new Date().toISOString()

  // The newest live code only (rule 1).
  let { data: row, error } = await service
    .from('email_verifications')
    .select('id, otp, failed_attempts')
    .eq('user_id', input.userId)
    .eq('type', input.type)
    .is('used_at', null)
    .gt('expires_at', now)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  let attemptsTracked = true
  if (error && /failed_attempts/.test(error.message)) {
    // SQL not run yet: no attempt limit, but still newest-code-only.
    attemptsTracked = false
    const fallback = await service
      .from('email_verifications')
      .select('id, otp')
      .eq('user_id', input.userId)
      .eq('type', input.type)
      .is('used_at', null)
      .gt('expires_at', now)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    row = fallback.data as typeof row
    error = fallback.error
  }
  if (error || !row) return { ok: false, reason: 'invalid' }

  if (attemptsTracked) {
    const used = (row as { failed_attempts?: number }).failed_attempts ?? 0
    if (used >= MAX_ATTEMPTS) {
      await service.from('email_verifications').update({ used_at: now }).eq('id', row.id)
      return { ok: false, reason: 'too_many' }
    }
    // Count this attempt BEFORE comparing, and only if nobody else counted
    // one in between (compare-and-set). Parallel guesses therefore can't
    // all slip through on the same count.
    const { data: claimed } = await service
      .from('email_verifications')
      .update({ failed_attempts: used + 1 })
      .eq('id', row.id)
      .eq('failed_attempts', used)
      .is('used_at', null)
      .select('id')
    if (!claimed || claimed.length === 0) return { ok: false, reason: 'invalid' }

    if (!sameCode(row.otp as string, otp)) {
      if (used + 1 >= MAX_ATTEMPTS) {
        await service.from('email_verifications').update({ used_at: now }).eq('id', row.id)
        return { ok: false, reason: 'too_many' }
      }
      return { ok: false, reason: 'invalid' }
    }
  } else if (!sameCode(row.otp as string, otp)) {
    return { ok: false, reason: 'invalid' }
  }

  // Mark used — only if still unused, so one code can't be used twice.
  const { data: marked } = await service
    .from('email_verifications')
    .update({ used_at: now })
    .eq('id', row.id)
    .is('used_at', null)
    .select('id')
  if (!marked || marked.length === 0) return { ok: false, reason: 'invalid' }
  return { ok: true }
}
