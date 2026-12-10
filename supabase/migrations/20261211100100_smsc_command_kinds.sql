-- SMS centre number commands for the modem (own migration: a new enum value
-- cannot be used in the transaction that adds it).
alter type public.device_command_kind add value if not exists 'check_smsc';
alter type public.device_command_kind add value if not exists 'set_smsc';
