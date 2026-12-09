-- Invite to the app: three invite formats, each its own editable template.
-- Own migration: enum values cannot be used in the transaction that adds them.
alter type public.notification_event add value if not exists 'app_invite';
alter type public.notification_event add value if not exists 'app_invite_ios';
alter type public.notification_event add value if not exists 'app_invite_android';
