import { requirePortalRole } from '@/lib/auth/guards'

// Admin area: ADMIN only. Each admin page also checks on its own (see the
// note in those pages); this layout covers anything added later.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePortalRole(['ADMIN'])
  return children
}
