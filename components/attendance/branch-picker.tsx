'use client'

import { useOptimistic } from 'react'

import { usePendingNav } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const ALL = 'all'

type Branch = { id: string; name: string }

/**
 * The desk is a single-branch screen, so the branch lives in the URL rather
 * than in component state: a shift handover is then just a link, and the page
 * stays a Server Component.
 */
export function BranchPicker({
  branchId,
  branches,
  allowAllBranches,
}: {
  branchId: string | null
  branches: Branch[]
  allowAllBranches: boolean
}) {
  const { pending, setParams } = usePendingNav()
  const [shownId, setShownId] = useOptimistic(branchId)

  function choose(value: string) {
    const next = value === ALL ? null : value
    setParams(
      { branch: next },
      { drop: ['page'], replace: true, scroll: true, optimistic: () => setShownId(next) }
    )
  }

  const branchName = shownId
    ? (branches.find((branch) => branch.id === shownId)?.name ?? 'Branch')
    : 'All branches'

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="check-in-branch">
        Branch
        {pending ? <Spinner label="Loading" className="size-3.5" /> : null}
      </Label>
      <Select
        value={shownId ?? ALL}
        onValueChange={(value) => choose(String(value))}
      >
        <SelectTrigger id="check-in-branch" className="w-56">
          <SelectValue>{branchName}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {allowAllBranches ? <SelectItem value={ALL}>All branches</SelectItem> : null}
          {branches.map((branch) => (
            <SelectItem key={branch.id} value={branch.id}>
              {branch.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
