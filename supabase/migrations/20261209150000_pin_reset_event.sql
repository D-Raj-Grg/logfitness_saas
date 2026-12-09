-- Forgot PIN: the SMS that carries a new app PIN is its own notification event,
-- so it can be hidden from staff until it is final and then scrubbed. Its own
-- migration: an enum value cannot be used in the transaction that adds it.
alter type public.notification_event add value if not exists 'pin_reset';
