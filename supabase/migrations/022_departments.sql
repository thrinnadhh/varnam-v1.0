-- 022_departments.sql
-- Owner-managed Departments & Unified Department Staff Roster (App-Login + Operational/Roster Staff)
-- Note: `branch_id` is stored as nullable uuid (matching shop_members/invoices; no separate branches table).

create table if not exists shop_departments (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  branch_id uuid null,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text null,
  color_token text not null default 'indigo' check (color_token in ('indigo', 'gold', 'emerald', 'coral', 'sand')),
  is_active boolean not null default true,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_shop_departments_unique_name
  on shop_departments (shop_id, lower(btrim(name)));

create index if not exists idx_shop_departments_shop_branch
  on shop_departments (shop_id, branch_id);

-- Link app-login staff (shop_members) to departments
alter table shop_members
  add column if not exists department_id uuid null references shop_departments(id) on delete set null;

create index if not exists idx_shop_members_shop_department
  on shop_members (shop_id, department_id);

-- Operational / non-login staff (Cleaning Staff, Tailors, Helpers, Security, etc.)
create table if not exists department_staff (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references shops(id) on delete cascade,
  branch_id uuid null,
  department_id uuid not null references shop_departments(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 1 and 100),
  phone text null,
  role_title text not null check (char_length(btrim(role_title)) between 1 and 80),
  shift_note text null,
  compensation_note text null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  joined_on date null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_department_staff_shop_dept_status
  on department_staff (shop_id, department_id, status);

create index if not exists idx_department_staff_shop_branch
  on department_staff (shop_id, branch_id);

-- Row-Level Security (strict shop_id tenant isolation)
alter table shop_departments enable row level security;
alter table department_staff enable row level security;

drop policy if exists "shop_departments_select_owner_admin" on shop_departments;
create policy "shop_departments_select_owner_admin"
  on shop_departments for select
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = shop_departments.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role in ('owner', 'admin')
    )
  );

drop policy if exists "shop_departments_write_owner" on shop_departments;
create policy "shop_departments_write_owner"
  on shop_departments for all
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = shop_departments.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role = 'owner'
    )
  )
  with check (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = shop_departments.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role = 'owner'
    )
  );

drop policy if exists "department_staff_select_owner_admin" on department_staff;
create policy "department_staff_select_owner_admin"
  on department_staff for select
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = department_staff.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role in ('owner', 'admin')
    )
  );

drop policy if exists "department_staff_write_owner" on department_staff;
create policy "department_staff_write_owner"
  on department_staff for all
  using (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = department_staff.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role = 'owner'
    )
  )
  with check (
    exists (
      select 1 from shop_members sm
      where sm.shop_id = department_staff.shop_id
        and sm.user_id = auth.uid()
        and sm.is_active = true
        and sm.role = 'owner'
    )
  );
