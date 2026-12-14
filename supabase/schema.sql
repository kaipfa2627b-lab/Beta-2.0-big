-- LernOS Supabase Schema (PostgreSQL + Row Level Security + Realtime)
-- Im Supabase SQL Editor einmalig ausführen.

-- 1. User Profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_owner_all" on public.profiles;
create policy "profiles_owner_all" on public.profiles
  for all
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 2. Weekly Schedule Entries (User-owned)
create table if not exists public.schedule_entries (
  id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  day int not null check (day >= 0 and day <= 4),
  start_time text not null,
  end_time text not null,
  subject text not null,
  ce text not null default '',
  room text not null default '',
  teacher text not null default '',
  color text not null default '#0284C7',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table public.schedule_entries enable row level security;

drop policy if exists "schedule_entries_owner_all" on public.schedule_entries;
create policy "schedule_entries_owner_all" on public.schedule_entries
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 3. Scanned Worksheet Documents (User-owned)
create table if not exists public.scanned_docs (
  id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  subject text not null default 'Allgemein',
  content text not null default '',
  google_doc_id text,
  google_doc_url text,
  source_device text not null default 'smartphone',
  sync_status text not null default 'synced',
  created_at bigint not null,
  updated_at bigint not null,
  primary key (owner_id, id)
);

alter table public.scanned_docs enable row level security;

drop policy if exists "scanned_docs_owner_all" on public.scanned_docs;
create policy "scanned_docs_owner_all" on public.scanned_docs
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 4. Mein Ordner Mappen & Notes (User-owned)
create table if not exists public.mappen (
  id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  ce text not null,
  subject text not null default '',
  teacher text not null default '',
  color text not null default '#0284C7',
  created_at bigint not null,
  updated_at bigint not null,
  primary key (owner_id, id)
);

alter table public.mappen enable row level security;

drop policy if exists "mappen_owner_all" on public.mappen;
create policy "mappen_owner_all" on public.mappen
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create table if not exists public.mappe_notes (
  id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  mappe_id text not null,
  title text not null,
  content text not null default '',
  attachment_type text,
  notebook_name text,
  page_number int,
  attachment_name text,
  created_at bigint not null,
  primary key (owner_id, mappe_id, id),
  foreign key (owner_id, mappe_id) references public.mappen(owner_id, id) on delete cascade
);

alter table public.mappe_notes enable row level security;

drop policy if exists "mappe_notes_owner_all" on public.mappe_notes;
create policy "mappe_notes_owner_all" on public.mappe_notes
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 5. Homework Tasks (User-owned)
create table if not exists public.homeworks (
  id text not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  subject text not null default 'Allgemein',
  ce text,
  due_date text not null,
  due_time text,
  notes text,
  priority text not null default 'normal',
  completed boolean not null default false,
  color text,
  created_at bigint not null,
  updated_at bigint not null,
  primary key (owner_id, id)
);

alter table public.homeworks enable row level security;

drop policy if exists "homeworks_owner_all" on public.homeworks;
create policy "homeworks_owner_all" on public.homeworks
  for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- 6. Channel Live-Sync (funktioniert direkt auf Handy-APK & Tablet über Sync-Code)
create table if not exists public.live_channel_docs (
  channel text not null,
  id text not null,
  title text not null,
  subject text not null default 'Allgemein',
  content text not null default '',
  image_data_url text,
  google_doc_id text,
  google_doc_url text,
  source_device text not null default 'smartphone',
  sync_status text not null default 'synced',
  updated_at bigint not null,
  primary key (channel, id)
);

alter table public.live_channel_docs enable row level security;

drop policy if exists "live_channel_docs_channel_rw" on public.live_channel_docs;
create policy "live_channel_docs_channel_rw" on public.live_channel_docs
  for all
  using (length(channel) >= 3)
  with check (length(channel) >= 3);

create table if not exists public.live_channel_timetables (
  channel text primary key,
  entries jsonb not null default '[]'::jsonb,
  source_device text not null default 'tablet',
  updated_at bigint not null
);

alter table public.live_channel_timetables enable row level security;

drop policy if exists "live_channel_timetables_channel_rw" on public.live_channel_timetables;
create policy "live_channel_timetables_channel_rw" on public.live_channel_timetables
  for all
  using (length(channel) >= 3)
  with check (length(channel) >= 3);

create table if not exists public.live_channel_pairs (
  channel text not null,
  request_id text not null,
  from_device text not null,
  target_device text not null,
  device_label text not null,
  status text not null default 'pending',
  responder_device text,
  created_at bigint not null,
  updated_at bigint not null,
  primary key (channel, request_id)
);

alter table public.live_channel_pairs enable row level security;

drop policy if exists "live_channel_pairs_channel_rw" on public.live_channel_pairs;
create policy "live_channel_pairs_channel_rw" on public.live_channel_pairs
  for all
  using (length(channel) >= 3)
  with check (length(channel) >= 3);

-- Realtime aktivieren
do $$
begin
  alter publication supabase_realtime add table public.schedule_entries;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.scanned_docs;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.mappen;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.mappe_notes;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.homeworks;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.live_channel_docs;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.live_channel_timetables;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.live_channel_pairs;
exception when duplicate_object then null;
end $$;
