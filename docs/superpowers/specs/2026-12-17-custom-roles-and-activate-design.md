# Custom roles without a base role, and direct staff activation

Approved in conversation, 2026-12-17.

## Why

- The owner has people who are trainer and front desk at once. A role built on one base role
  could not carry the other's permissions.
- No invitation email has ever gone out (the gym has no email gateway), so people had to be told
  to sign up by hand.

## Roles

- A custom role is any mix of permissions. There is no base role to pick.
- The database works out an **access level** from the ticks: the lowest of trainer < front desk <
  manager that may carry all of them. It is stored in `staff_roles.base_role` and drives
  `staff.role`, RLS, the JWT and the branch rule, as before. It moves when the ticks change.
- Built-in roles keep their level, so their ticks stay inside it. Front desk may now also carry
  "My sessions (trainer view)" (off by default).
- Whoever holds that key can be picked as a trainer and complete / mark their own sessions.
- **Ladder:** people edit only roles below their own. Owner: manager, front desk, trainer and
  custom roles. Manager (has `roles.manage` by default now): front desk and trainer level only, and
  only adding permissions they hold themselves. The Owner role is fixed.
- Owner-only keys stay owner-only: deleting members, branches, gym profile, fees, notification
  settings, managing the gym phone.

## Staff

- "Add staff" opens a side panel over the list. "Activate now" (ticked by default) sets a password; unticked, they are invited.
- Invited people sort to the top, are labelled Invited, and offer Activate and Copy invite.
- An email that already has a login still gets a reset email, never someone else's password.

## Approaches

1. **Derived access level (picked).** Small database change, RLS untouched. Cost: a key that is
   unticked is refused by the console and the guarded RPCs, but some direct table access still
   follows the level (listed in TASKS.md).
2. Every RLS policy and RPC on `has_permission`. Cleanest, but about 100 rules on a live gym.
3. Several roles per person. Same RLS problem, and a second idea to explain.
