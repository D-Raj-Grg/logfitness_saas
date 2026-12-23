import { notFound } from 'next/navigation'

import { BreadcrumbLabel } from '@/components/app/breadcrumb-label'
import { MemberForm } from '@/components/members/member-form'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { getMember } from '@/lib/db/members'
import { memberPhotoUrl } from '@/lib/db/photos'

export default async function EditMemberPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const staff = await requirePermission('members.edit')
  const { id } = await params

  const [member, allBranches] = await Promise.all([getMember(id), listBranches()])

  if (!member) notFound()

  const photoUrl = await memberPhotoUrl(member.photo_path)

  // The member's current branch stays selectable even if the editor cannot
  // register into it, so an unrelated edit does not force a branch move.
  const branches =
    staff.role === 'owner'
      ? allBranches
      : allBranches.filter(
          (branch) =>
            staff.branchIds.includes(branch.id) || branch.id === member.home_branch_id
        )

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <BreadcrumbLabel segment={id} label={member.full_name} />
      <div>
        <h1 className="text-2xl font-semibold">Edit {member.full_name}</h1>
        <p className="font-mono text-sm text-muted-foreground">{member.member_code}</p>
      </div>

      <MemberForm member={member} branches={branches} photoUrl={photoUrl} />
    </div>
  )
}
