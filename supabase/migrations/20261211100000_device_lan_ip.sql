-- The reader's address on the gym WiFi, so the console can link to its
-- settings page. The reader sends it with each card sync (x-device-ip).
alter table public.devices add column lan_ip text;

-- Private IPv4 only: this becomes a link staff click, so a reader (or anyone
-- holding its key) must not be able to point it at a site on the internet.
alter table public.devices add constraint devices_lan_ip_private check (
  lan_ip is null or lan_ip ~ '^(10(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}|192\.168(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2}|172\.(1[6-9]|2\d|3[01])(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2})$'
);

create or replace function public.device_report_ip(p_key_hash text, p_ip text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.devices d
     set lan_ip = p_ip
   where d.key_hash = p_key_hash
     and d.status = 'active'::public.device_status
     and d.lan_ip is distinct from p_ip;
$$;

revoke execute on function public.device_report_ip(text, text) from public, anon, authenticated;
grant execute on function public.device_report_ip(text, text) to service_role;
