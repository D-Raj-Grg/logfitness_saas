import Link from 'next/link'
import { Suspense } from 'react'

import { TableSkeleton } from '@/components/app/skeletons'
import { BarList } from '@/components/reports/bar-list'
import { CsvLink } from '@/components/reports/csv-link'
import { PeriodPicker } from '@/components/reports/period-picker'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { requirePermission } from '@/lib/auth'
import { trainerUtilization } from '@/lib/db/trainer-utilization'
import { formatDate } from '@/lib/format'
import { getMyPermissions, hasPermission } from '@/lib/permissions'
import { resolvePeriod } from '@/lib/reports/period'
import { resolveBranchScope } from '@/lib/scope'

export default async function TrainerUtilizationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const staff = await requirePermission('reports.view')
  const params = await searchParams
  const scope = await resolveBranchScope(params, staff)
  const period = resolvePeriod(params)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Trainer utilization</h1>
          <p className="text-sm text-muted-foreground print:hidden">
            Class fill, attendance and personal-training hours for {scope.label} between{' '}
            {formatDate(period.from)} and {formatDate(period.to)}.
          </p>
        </div>
        <Suspense fallback={null}>
          <CsvLink report="trainers" />
        </Suspense>
      </div>

      <Suspense>
        <PeriodPicker period={period} />
      </Suspense>

      <Suspense
        key={`${period.from}:${period.to}:${scope.label}`}
        fallback={<TableSkeleton rows={6} columns={9} />}
      >
        <Body branchIds={scope.branchIds} from={period.from} to={period.to} label={scope.label} />
      </Suspense>
    </div>
  )
}

async function Body({
  branchIds,
  from,
  to,
  label,
}: {
  branchIds: string[] | null
  from: string
  to: string
  label: string
}) {
  const rows = await trainerUtilization({ branchIds, from, to })

  if (rows.length === 0) return <NothingYet label={label} />

  return (
    <>
      <TrainerBars rows={rows} />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Trainer</TableHead>
            <TableHead>Branch</TableHead>
            <TableHead className="text-right">Classes</TableHead>
            <TableHead className="text-right">Class hours</TableHead>
            <TableHead className="text-right">Fill</TableHead>
            <TableHead className="text-right">Attended</TableHead>
            <TableHead className="text-right">No-shows</TableHead>
            <TableHead className="text-right">PT done</TableHead>
            <TableHead className="text-right">PT hours</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={`${row.trainer_id}-${row.branch_id}`}>
              <TableCell>{row.trainer_name}</TableCell>
              <TableCell>{row.branch_name}</TableCell>
              <TableCell className="text-right tabular-nums">{row.classes_held}</TableCell>
              <TableCell className="text-right tabular-nums">{row.class_hours}</TableCell>
              <TableCell className="text-right tabular-nums">
                {row.seats_filled}/{row.seats_available} ({row.fill_pct}%)
              </TableCell>
              <TableCell className="text-right tabular-nums">{row.attended}</TableCell>
              <TableCell className="text-right tabular-nums">{row.no_shows}</TableCell>
              <TableCell className="text-right tabular-nums">{row.pt_completed}</TableCell>
              <TableCell className="text-right tabular-nums">{row.pt_hours}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

type Row = Awaited<ReturnType<typeof trainerUtilization>>[number]

/** The table is per trainer and branch; the bars compare people. */
function TrainerBars({ rows }: { rows: Row[] }) {
  const trainers = new Map<
    string,
    { name: string; classHours: number; ptHours: number; filled: number; seats: number }
  >()
  for (const row of rows) {
    const trainer = trainers.get(row.trainer_id) ?? {
      name: row.trainer_name,
      classHours: 0,
      ptHours: 0,
      filled: 0,
      seats: 0,
    }
    trainer.classHours += Number(row.class_hours)
    trainer.ptHours += Number(row.pt_hours)
    trainer.filled += row.seats_filled
    trainer.seats += row.seats_available
    trainers.set(row.trainer_id, trainer)
  }

  const round = (value: number) => Math.round(value * 10) / 10
  const people = [...trainers.values()]

  const hours = people
    .map((trainer) => ({
      label: trainer.name,
      value: trainer.classHours + trainer.ptHours,
      display: `${round(trainer.classHours + trainer.ptHours)} h`,
      hint: `${round(trainer.classHours)} class · ${round(trainer.ptHours)} PT`,
    }))
    .sort((a, b) => b.value - a.value)

  const fill = people
    .filter((trainer) => trainer.seats > 0)
    .map((trainer) => ({
      label: trainer.name,
      value: (100 * trainer.filled) / trainer.seats,
      display: `${Math.round((100 * trainer.filled) / trainer.seats)}%`,
      hint: `${trainer.filled} of ${trainer.seats} seats`,
    }))
    .sort((a, b) => b.value - a.value)

  return (
    <div className="grid items-start gap-6 md:grid-cols-2 print:grid-cols-2">
      <section className="flex break-inside-avoid flex-col gap-2">
        <h2 className="text-base font-semibold">Hours by trainer</h2>
        <BarList items={hours} />
      </section>
      {fill.length > 0 ? (
        <section className="flex break-inside-avoid flex-col gap-2">
          <h2 className="text-base font-semibold">How full their classes are</h2>
          <BarList items={fill} />
        </section>
      ) : null}
    </div>
  )
}

/** An empty report is usually one nobody has fed yet, so say what feeds it. */
async function NothingYet({ label }: { label: string }) {
  const permissions = await getMyPermissions()
  const link = 'font-medium text-foreground underline underline-offset-4'

  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
      <p className="font-medium text-foreground">
        No classes or personal-training sessions for {label} in this period.
      </p>
      <p className="max-w-prose">
        This report fills in from classes that have a trainer assigned and from personal-training
        sessions. PT hours count once a session is marked completed. If you already run these,
        try a longer period.
      </p>
      <p className="flex flex-wrap justify-center gap-4 print:hidden">
        {hasPermission(permissions, 'classes.view') ? (
          <Link href="/classes" className={link}>
            Set up classes
          </Link>
        ) : null}
        {hasPermission(permissions, 'pt.view') ? (
          <Link href="/pt" className={link}>
            PT sessions
          </Link>
        ) : null}
      </p>
    </div>
  )
}
