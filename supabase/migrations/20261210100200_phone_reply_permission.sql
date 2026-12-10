-- phone.reply: replying / sending from the gym phone was open to owner and
-- manager (the READ_ROLES guard), but phone.view alone could not express a
-- read-only phone role. Split it out so a role can read without sending.
insert into public.permissions (key, grp, label, sort, allowed_roles)
values ('phone.reply', 'Messaging', 'Reply and send SMS from the gym phone', 625, '{owner,manager}')
on conflict do nothing;

update public.permissions set label = 'Manage the gym phone (forwarding, opt-outs, modem)' where key = 'phone.send';

insert into public.staff_role_permissions (role_id, permission_key)
select r.id, 'phone.reply' from public.staff_roles r
where r.is_system and r.base_role in ('owner', 'manager')
on conflict do nothing;
