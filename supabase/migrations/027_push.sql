-- 027: lock-screen alerts (Web Push). Each browser that turns alerts on stores its subscription here;
-- the push function (supabase/functions/push) sends every new notice (025) to the recipient's subscriptions
-- and stamps pushed_at so it goes out once.

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  user_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
-- See and remove your own; adding goes through save_push_subscription.
drop policy if exists push_subscriptions_select on public.push_subscriptions;
drop policy if exists push_subscriptions_delete on public.push_subscriptions;
create policy push_subscriptions_select on public.push_subscriptions for select using (user_id = auth.uid());
create policy push_subscriptions_delete on public.push_subscriptions for delete using (user_id = auth.uid());

alter table public.notifications add column if not exists pushed_at timestamptz;

-- One phone, one person: saving an endpoint takes it over from whoever had it (shared phone, new sign-in).
-- Only the browsers' push services, so the push function never posts anywhere else.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  if p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/' then
    raise exception 'unknown push service';
  end if;
  insert into push_subscriptions (endpoint, p256dh, auth, user_id) values (p_endpoint, p_p256dh, p_auth, auth.uid())
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id, created_at = now();
end $$;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
