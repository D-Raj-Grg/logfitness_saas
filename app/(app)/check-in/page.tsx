import { Suspense } from 'react'
import Link from 'next/link'

import { PendingContent, PendingNavScope } from '@/components/app/pending-nav'
import { AttendanceLogTable } from '@/components/attendance/attendance-log-table'
import { BranchPicker } from '@/components/attendance/branch-picker'
import { CheckInConsole } from '@/components/attendance/check-in-console'
import { InGymNow } from '@/components/attendance/in-gym-now'
import { Card, CardContent } from '@/components/ui/card'
import { requirePermission } from '@/lib/auth'
import { attendanceDaySummary, inGymNow, listAttendance } from '@/lib/db/attendance'
import { getTrackCheckOut } from '@/lib/db/orgs'
import { memberPhotoUrls } from '@/lib/db/photos'
import { getMyPermissions } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>

function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 py-4">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {label}
        </span>
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </CardContent>
    </Card>
  )
}

export default async function CheckInPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  // Every role may watch the desk -- the nav shows it to trainers too -- but
  // only the desk roles may write, and the RPC refuses the rest anyway.
  const [staff, params] = await Promise.all([requirePermission('checkin.view'), searchParams])
  // Independent of each other: the permission set is already cached by the
  // guard above, and the org setting is one row.
  const [perms, scope, trackCheckOut] = await Promise.all([
    getMyPermissions(),
    resolveBranchScope(params, staff),
    // Off unless the owner turned it on in Settings. Without check-outs the
    // "In the gym now" roster only ever grows, so it is not even queried.
    getTrackCheckOut(staff.orgId),
  ])

  const canCheckIn = perms.includes('checkin.use')
  const canOpenMember = perms.includes('members.view')

  const branchIds = scope.branchIds

  // The branch to write attendance against (and to filter the log/label by).
  // Deliberately not `scope.selectedId`: a caller who covers exactly one
  // branch -- a single-branch desk or manager -- must always write to that
  // branch, even though the switcher never renders for them and `selectedId`
  // stays null. Null is reserved for the aggregate `CheckInConsole` actually
  // documents: a caller who covers *more than one* branch and has not picked
  // one, where the member's own home branch decides. Getting this wrong sent
  // a single-branch desk's checked-in members through the home-branch path,
  // which the server action then rejected as "You do not work at that branch"
  // whenever the member's home branch differed from the desk's own.
  const branchId = scope.options.length === 1 ? scope.options[0].id : scope.selectedId

  const [inGym, summary, log] = await Promise.all([
    trackCheckOut ? inGymNow(branchIds) : Promise.resolve([]),
    attendanceDaySummary({ branchIds }),
    listAttendance({ branchId: branchId ?? undefined, page: 1, pageSize: 25 }),
  ])

  // One signing round trip for the whole roster, not one per row.
  const photoUrls = await memberPhotoUrls(inGym.map((row) => row.photo_path))

  const checkIns = summary.reduce((total, row) => total + row.check_ins, 0)
  const distinctMembers = summary.reduce((total, row) => total + row.distinct_members, 0)
  // `scope.label` is already the branch's own name whenever `branchId` above
  // is concrete (an explicit pick, or the caller's only branch); only the
  // genuine multi-branch aggregate should read as "every branch."
  const branchName = branchId ? scope.label : null

  // The branch picker navigates in this scope's transition, so the numbers and
  // the log dim on the click; the console itself stays live.
  return (
    <PendingNavScope>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold">Check-in</h1>
            <p className="text-sm text-muted-foreground">
              {branchName
                ? `The front desk at ${branchName}.`
                : 'The front desk, across every branch.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {/* Settings is owner-only in the nav, so this is how a manager finds
                the card readers for their own door. */}
            {perms.includes('settings.devices') ? (
              <Link
                href="/settings/devices"
                className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Devices
              </Link>
            ) : null}
            {scope.canSwitch ? (
              <Suspense>
                <BranchPicker
                  branchId={branchId ?? null}
                  branches={scope.options}
                  allowAllBranches={scope.canSwitch}
                />
              </Suspense>
            ) : null}
          </div>
        </div>

        <PendingContent>
          <div className={`grid gap-3 ${trackCheckOut ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            <StatTile label="Check-ins today" value={String(checkIns)} />
            <StatTile
              label="Distinct members"
              value={String(distinctMembers)}
              hint={summary.length > 1 ? 'Summed across branches' : undefined}
            />
            {trackCheckOut ? (
              <StatTile
                label="In the gym now"
                value={String(inGym.length)}
                hint="Not yet checked out"
              />
            ) : null}
          </div>
        </PendingContent>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className={trackCheckOut ? 'lg:col-span-2' : 'lg:col-span-3'}>
            {canCheckIn ? (
              <CheckInConsole
                branchId={branchId ?? null}
                branchName={branchName}
                initialTerm={typeof params.q === 'string' ? params.q : undefined}
                canOpenMember={canOpenMember}
              />
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
                <p className="text-sm font-medium">View only</p>
                <p className="text-sm text-muted-foreground">
                  Check-ins are recorded by the front desk.
                </p>
              </div>
            )}
          </div>

          {trackCheckOut ? (
            <div className="flex flex-col gap-3 lg:col-span-1">
              <h2 className="text-sm font-medium">In the gym now</h2>
              <PendingContent>
                <InGymNow
                  rows={inGym}
                  photoUrls={photoUrls}
                  canCheckOut={canCheckIn}
                  canOpenMember={canOpenMember}
                />
              </PendingContent>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">Latest check-ins</h2>
              <p className="text-sm text-muted-foreground">
                The 25 most recent arrivals{branchName ? ` at ${branchName}` : ''}.
              </p>
            </div>
            <Link
              href={`/check-in/history${branchId ? `?branch=${branchId}` : ''}`}
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              See who came on another day →
            </Link>
          </div>
          <PendingContent>
            <AttendanceLogTable
              rows={log.rows}
              showBranch={!branchId}
              showOut={trackCheckOut}
              canOpenMember={canOpenMember}
            />
          </PendingContent>
        </div>
      </div>
    </PendingNavScope>
  )
}
