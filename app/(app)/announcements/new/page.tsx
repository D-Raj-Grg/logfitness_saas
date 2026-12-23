import { AnnouncementComposer } from '@/components/announcements/announcement-composer'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { smsModemRemainingToday } from '@/lib/db/sms-modem'
import { announcementPrefillSchema } from '@/lib/validation/announcements'

export default async function NewAnnouncementPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [staff, raw] = await Promise.all([
    requirePermission('announcements.send'),
    searchParams,
  ])

  const [branches, simLeftToday] = await Promise.all([
    listBranches(),
    // A hint for the composer, never a reason to fail the page: before the SIM
    // migration lands, or on any read error, it is simply left out.
    smsModemRemainingToday().catch(() => null),
  ])

  const prefill = announcementPrefillSchema.parse(raw)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">New announcement</h1>
        <p className="text-sm text-muted-foreground">
          One SMS to everybody you pick. Sent now, or held until a date you set.
        </p>
      </div>

      <AnnouncementComposer
        branches={branches.map((branch) => ({ id: branch.id, name: branch.name }))}
        gymName={staff.orgName}
        simLeftToday={simLeftToday}
        prefill={{
          who: prefill.who,
          audienceUnclear: prefill.audienceUnclear,
          templateId: prefill.templateId,
          // A branch the link named and this person cannot see is left for
          // them to pick. It must not turn into every branch.
          branchId:
            prefill.branch === undefined
              ? 'all'
              : (branches.find((branch) => branch.id === prefill.branch)?.id ?? ''),
        }}
      />
    </div>
  )
}
