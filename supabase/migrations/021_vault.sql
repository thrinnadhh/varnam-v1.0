-- 021_vault.sql
-- Owner & Admin private document Vault (folders + files backed by private Cloudflare R2 objects)

create table if not exists vault_folders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  parent_id uuid null references vault_folders(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  owner_only boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_vault_folders_unique_name
  on vault_folders (
    shop_id,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(name))
  );

create index if not exists idx_vault_folders_shop_parent
  on vault_folders (shop_id, parent_id);

create table if not exists vault_files (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  folder_id uuid null references vault_folders(id) on delete cascade,
  original_name text not null check (char_length(btrim(original_name)) between 1 and 255),
  storage_key text not null unique,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  notes text null,
  uploaded_by uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_vault_files_shop_folder_created
  on vault_files (shop_id, folder_id, created_at desc);

alter table vault_folders enable row level security;
alter table vault_files enable row level security;

drop policy if exists "vault_folders_select_owner_admin" on vault_folders;
create policy "vault_folders_select_owner_admin"
  on vault_folders for select
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_folders.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and (
          sm.role = 'owner'
          or (sm.role = 'admin' and vault_folders.owner_only = false)
        )
    )
  );

drop policy if exists "vault_folders_write_owner_admin" on vault_folders;
create policy "vault_folders_write_owner_admin"
  on vault_folders for all
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_folders.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and (
          sm.role = 'owner'
          or (sm.role = 'admin' and vault_folders.owner_only = false)
        )
    )
  )
  with check (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_folders.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and (
          sm.role = 'owner'
          or (sm.role = 'admin' and vault_folders.owner_only = false)
        )
    )
  );

drop policy if exists "vault_files_select_owner_admin" on vault_files;
create policy "vault_files_select_owner_admin"
  on vault_files for select
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_files.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role in ('owner', 'admin')
        and (
          sm.role = 'owner'
          or vault_files.folder_id is null
          or exists (
            select 1 from vault_folders vf
            where vf.id = vault_files.folder_id
              and vf.shop_id = vault_files.shop_id
              and vf.owner_only = false
          )
        )
    )
  );

drop policy if exists "vault_files_write_owner_admin" on vault_files;
create policy "vault_files_write_owner_admin"
  on vault_files for all
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_files.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role in ('owner', 'admin')
        and (
          sm.role = 'owner'
          or vault_files.folder_id is null
          or exists (
            select 1 from vault_folders vf
            where vf.id = vault_files.folder_id
              and vf.shop_id = vault_files.shop_id
              and vf.owner_only = false
          )
        )
    )
  )
  with check (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = vault_files.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role in ('owner', 'admin')
        and (
          sm.role = 'owner'
          or vault_files.folder_id is null
          or exists (
            select 1 from vault_folders vf
            where vf.id = vault_files.folder_id
              and vf.shop_id = vault_files.shop_id
              and vf.owner_only = false
          )
        )
    )
  );
