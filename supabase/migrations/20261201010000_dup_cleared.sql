-- Registrations staff marked "not a duplicate" of each other (ids, kept on both sides). Written only by the server.
alter table public.registrations add column if not exists dup_cleared text[] not null default '{}';
