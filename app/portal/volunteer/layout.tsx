import { requirePortalRole } from '@/lib/auth/guards'

// Volunteer area: any portal member (volunteers, chapter leads, admins).
// Website-only accounts have no portal profile and are sent to login.
export default async function VolunteerLayout({ children }: { children: React.ReactNode }) {
  await requirePortalRole()
  return children
}
