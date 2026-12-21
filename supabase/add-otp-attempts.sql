-- ============================================================
-- ONE-TIME CODE ATTEMPT LIMIT
-- Run once in the Supabase SQL Editor. Safe to run more than once.
-- Adds a counter so each verification / password-reset code allows
-- only a few guesses (see lib/auth/otp.ts). The app works before
-- this is run, just without the attempt limit.
-- ============================================================

alter table public.email_verifications
  add column if not exists failed_attempts integer not null default 0;

-- Speeds up the "how many codes were sent to this email recently" check.
create index if not exists idx_email_verifications_email_created
  on public.email_verifications (email, type, created_at);
