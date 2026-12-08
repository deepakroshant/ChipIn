// Vercel cron (vercel.json, daily): one tiny read so the free Supabase project never pauses for inactivity.
// Uses the same public env vars as the app build. Goes live with the Vercel deploy.
export async function GET() {
  const r = await fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/groups?select=id&limit=1`,
    { headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY ?? '' } }).catch(() => null)
  return new Response(r?.ok ? 'ok' : `supabase ${r?.status ?? 'unreachable'}`, { status: r?.ok ? 200 : 502 })
}
