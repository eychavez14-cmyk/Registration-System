-- Moderators only reach the events listed in event_ids; admins reach every event.
alter table public.admins add column if not exists event_ids uuid[] not null default '{}';

-- Existing moderators keep the access they had (every current event) until an admin narrows it on the Users page.
update public.admins set event_ids = (select coalesce(array_agg(id), '{}') from public.events)
  where role = 'moderator' and event_ids = '{}';

create or replace function public.can_see_event(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and (role = 'admin' or eid = any(event_ids)))
$$;

-- Events: anyone reads published events (the public form); staff also see drafts of events they can open.
drop policy if exists "public reads published events" on public.events;
create policy "public reads published events" on public.events
  for select using (is_published or public.can_see_event(id));

-- Registrations: staff read and update only their events (only admins delete, unchanged).
drop policy if exists "staff read registrations" on public.registrations;
drop policy if exists "staff update registrations" on public.registrations;
create policy "staff read registrations" on public.registrations
  for select using (public.can_see_event(event_id));
create policy "staff update registrations" on public.registrations
  for update using (public.can_see_event(event_id)) with check (public.can_see_event(event_id));

-- Receipts are stored as "<event id>/<file>": staff see only their events' receipts.
drop policy if exists "staff read receipts" on storage.objects;
create policy "staff read receipts" on storage.objects
  for select using (
    bucket_id = 'receipts'
    and exists (select 1 from public.events e where e.id::text = (storage.foldername(name))[1] and public.can_see_event(e.id))
  );
