-- SIM SMS gateway, part 1 of 4: the enum value (docs/sms-modem.md).
--
-- Alone in its own migration because Postgres refuses to use a value added to
-- an enum by the same transaction that added it. A row a door board's SIM800L
-- claimed carries provider = 'device_sim'.

alter type public.notification_provider add value if not exists 'device_sim';
