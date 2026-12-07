-- The visit_requests migration set Hetauda's opens_at/closes_at to 05:00/21:15
-- so bookings could use the closing time. member_door_check_in also reads those
-- columns, so the door QR began refusing scans outside 05:00-21:15. Put the
-- branch back to "no hours" (door open to valid QR at any time, as before);
-- public_visit_days / public_visit_request fall back to 21:15 when closes_at is null.
update public.branches
   set opens_at = null, closes_at = null
 where id = '99040a59-a6bb-4fcb-aa1c-274b9c2e3072'
   and org_id = '597b0fd6-263a-43c9-8c80-2c64e1b18591'
   and opens_at = '05:00' and closes_at = '21:15';
