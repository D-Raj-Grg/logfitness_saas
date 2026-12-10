'use client'

import { SearchBox, useSearchScope } from '@/components/app/url-search'
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_ROUTES,
  NOTIFICATION_STATUSES,
} from '@/lib/notifications/labels'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

/** 'all' is every select's default, so it stays out of the URL. */
const param = (value: unknown) => (value === 'all' ? null : String(value))

export {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_STATUSES,
} from '@/lib/notifications/labels'

/**
 * Filters live in the URL like every other list here: a delivery log is
 * something you bookmark, or paste into a message asking why a member was not
 * reminded.
 */
export function NotificationFilters({
  status,
  event,
  channel,
  via,
  q,
}: {
  status: keyof typeof NOTIFICATION_STATUSES
  event: keyof typeof NOTIFICATION_EVENTS
  channel: keyof typeof NOTIFICATION_CHANNELS
  via: keyof typeof NOTIFICATION_ROUTES
  q: string
}) {
  const { navigate } = useSearchScope()

  return (
    <div className="flex flex-wrap items-end gap-4">
      <SearchBox id="notification-q" q={q} placeholder="Number, address or wording" />

      <div className="flex flex-col gap-2">
        <Label htmlFor="notification-status">Show</Label>
        <Select value={status} onValueChange={(value) => navigate({ status: param(value) })}>
          <SelectTrigger id="notification-status" className="w-56">
            <SelectValue>{NOTIFICATION_STATUSES[status]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(NOTIFICATION_STATUSES).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="notification-event">Reason</Label>
        <Select value={event} onValueChange={(value) => navigate({ event: param(value) })}>
          <SelectTrigger id="notification-event" className="w-52">
            <SelectValue>{NOTIFICATION_EVENTS[event]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(NOTIFICATION_EVENTS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="notification-channel">Channel</Label>
        <Select value={channel} onValueChange={(value) => navigate({ channel: param(value) })}>
          <SelectTrigger id="notification-channel" className="w-44">
            <SelectValue>{NOTIFICATION_CHANNELS[channel]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(NOTIFICATION_CHANNELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="notification-via">Via</Label>
        <Select value={via} onValueChange={(value) => navigate({ via: param(value) })}>
          <SelectTrigger id="notification-via" className="w-44">
            <SelectValue>{NOTIFICATION_ROUTES[via]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {Object.entries(NOTIFICATION_ROUTES).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
