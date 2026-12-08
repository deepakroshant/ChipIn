-- 031: lock-screen alerts no longer wait for someone's app to be open (027 follow-up).
-- Every new notice pokes the push function from the database (pg_net), so repeating copies made by
-- the nightly job and changes made in the iOS app reach phones too. The function's address and key
-- live in Vault (secrets 'project_url' and 'push_hook_key'), set once outside the repo.
-- Also users.push_mute: the kinds of alerts someone turned off ('expenses', 'payments', 'comments', 'groups').

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

create or replace function public.poke_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare url text; key text;
begin
  -- Once per transaction is enough: pg_net sends after commit, and the function sends every unsent notice.
  if current_setting('chipin.poked', true) = 'on' or to_regnamespace('net') is null then return null; end if;
  perform set_config('chipin.poked', 'on', true);
  select decrypted_secret into url from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into key from vault.decrypted_secrets where name = 'push_hook_key';
  if url is null or key is null then return null; end if;
  perform net.http_post(url := url || '/functions/v1/push', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', key));
  return null;
exception when others then
  return null; -- alerts must never stop an expense or a payment from saving
end $$;

drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert on public.notifications
  for each statement execute function public.poke_push();

alter table public.users add column if not exists push_mute text[] not null default '{}';
