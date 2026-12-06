-- SIM phone: call-forwarding commands for the modem (own migration: a new enum
-- value cannot be used in the transaction that adds it).
alter type public.device_command_kind add value if not exists 'set_call_forward';
alter type public.device_command_kind add value if not exists 'clear_call_forward';
alter type public.device_command_kind add value if not exists 'check_call_forward';
