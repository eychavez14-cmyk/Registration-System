-- Fingerprint (SHA-256) of the receipt file, worked out by the server when a receipt is saved,
-- so the dashboard can flag the same file used on two registrations. Readable by staff like the other columns.
alter table public.registrations add column if not exists receipt_hash text;
