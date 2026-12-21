import { requirePortalRole } from '@/lib/auth/guards'

// Chapter area: chapter leads and admins.
export default async function ChapterLayout({ children }: { children: React.ReactNode }) {
  await requirePortalRole(['CHAPTER', 'ADMIN'])
  return children
}
