import 'server-only'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'

// ─── Portal role guards ─────────────────────────────────────────────────────
// One place for "who is calling and what are they allowed to do".
//   - requireAdmin()      → for server actions: returns { error } instead of
//                           throwing, so the UI shows a normal message.
//   - requirePortalRole() → for pages and layouts: redirects away.
// ADMIN is accepted from EITHER role system (roles[] or the single `role`
// column) because the live DB still carries both. This is a stopgap until
// the admin backend is restructured; it does not change how roles are
// stored or assigned.
// Not a 'use server' file on purpose: nothing here is callable from the
// browser.

export type PortalRole = 'ADMIN' | 'CHAPTER' | 'VOLUNTEER'

type Service = ReturnType<typeof createServiceClient>

/** Every role a portal user holds (roles[] plus the single role column).
 *  null = no portal profile at all (e.g. a website-only account). */
async function loadPortalRoles(service: Service, userId: string): Promise<string[] | null> {
  // Try roles[] first; fall back to the single role column if roles is
  // not in the live schema (same fallback pattern as the team page).
  let { data: profile, error } = await service
    .from('users')
    .select('role, roles')
    .eq('id', userId)
    .maybeSingle()
  if (error && /roles/.test(error.message)) {
    const fallback = await service.from('users').select('role').eq('id', userId).maybeSingle()
    profile = fallback.data as typeof profile
    error = fallback.error
  }
  if (error || !profile) return null
  const roles = new Set<string>((profile as { roles?: string[] | null }).roles ?? [])
  const single = (profile as { role?: string | null }).role
  if (single) roles.add(single)
  return Array.from(roles)
}

/** Server-action guard: caller must be signed in and hold ADMIN. */
export async function requireAdmin(): Promise<
  | { service: Service; userId: string }
  | { error: string }
> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }
  const service = createServiceClient()
  const roles = await loadPortalRoles(service, user.id)
  if (!roles) return { error: 'Could not load your profile.' }
  if (!roles.includes('ADMIN')) return { error: 'Admin access required.' }
  return { service, userId: user.id }
}

/** The dashboard a portal user normally lands on (mirrors login()). */
function homeFor(roles: string[]): string {
  if (roles.includes('ADMIN')) return '/portal/admin/dashboard'
  if (roles.includes('CHAPTER')) return '/portal/chapter/dashboard'
  return '/portal/volunteer/dashboard'
}

/** Page/layout guard. With no `allowed` list, any portal user passes.
 *  Not signed in → login. No portal profile → login with a message.
 *  Wrong role → their own dashboard. */
export async function requirePortalRole(allowed?: PortalRole[]): Promise<{ userId: string; roles: string[] }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/portal/login')
  const roles = await loadPortalRoles(createServiceClient(), user.id)
  if (!roles) redirect('/portal/login?error=This+account+does+not+have+portal+access.')
  if (allowed && !allowed.some((r) => roles.includes(r))) redirect(homeFor(roles))
  return { userId: user.id, roles }
}
