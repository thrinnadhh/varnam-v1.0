-- 023_unlimited_staff.sql
-- Remove the hard staff-seat cap so boutiques can add unlimited employees / staff members.
-- (Active dress and photo quotas remain unchanged.)

drop trigger if exists trg_enforce_staff_quota on public.shop_members;

create or replace function public.enforce_staff_quota_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Unlimited staff members enabled.
  return new;
end;
$$;
