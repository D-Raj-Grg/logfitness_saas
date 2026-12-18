-- A seventh discount reason: "Asked for a discount".
--
-- The most common discount at the desk is not a festival or a student card --
-- it is the member who simply asks, and the desk agrees. Until now that landed
-- under 'other' with a note typed by hand ("asked", "negotiated", "bargain"),
-- which is exactly the drift the enum exists to stop. Its own value lets the
-- discount report total it and the invoice print it the same way every time.
--
-- Placed before 'other' so the pickers (which follow the enum's order in the
-- console's DISCOUNT_REASON_LABELS and the Flutter DiscountReason enum) keep
-- 'other' last. No note is required -- only 'other' carries one.
--
-- On its own in this migration: a value added by ALTER TYPE ... ADD VALUE
-- cannot be used in the transaction that adds it.

alter type public.discount_reason add value if not exists 'requested' before 'other';
