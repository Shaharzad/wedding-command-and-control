/* Keeps the Supabase project awake.

   A free Supabase project pauses after seven days with no API requests, and a
   paused project can only be restarted from the dashboard. The family would
   open the planner one morning to a dead database and no way to fix it.

   Pausing is not triggered by silence for seven days; it is triggered by too
   little database activity across the week, and Supabase's guidance is "a few
   user requests to the database each day". So this runs every four hours and
   makes a couple of queries each time — about a dozen a day, which is cheap
   for everyone and unambiguous.

   The requests are authenticated with the anon key and return no rows, because
   row level security sees to that. They still execute against the database,
   which is what counts. */

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ping(env));
  },

  /* Visiting the worker's URL runs the same check by hand, so you can tell
     whether it is working without waiting for a Thursday. */
  async fetch(request, env) {
    const result = await ping(env);
    return new Response(JSON.stringify(result, null, 2), {
      status: result.ok ? 200 : 502,
      headers: { 'content-type': 'application/json' }
    });
  }
};

async function ping(env) {
  const url = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = env.SUPABASE_ANON_KEY || '';
  if (!url || !key) {
    return { ok: false, error: 'SUPABASE_URL and SUPABASE_ANON_KEY are not set' };
  }

  const at = new Date().toISOString();
  const headers = { apikey: key, authorization: 'Bearer ' + key, accept: 'application/json' };

  /* Two different tables, so the activity is a little less uniform than a
     single repeated probe, and one slow table cannot mask the other. */
  const probes = ['weddings', 'records'];
  const seen = [];

  for (const table of probes) {
    try {
      const res = await fetch(url + '/rest/v1/' + table + '?select=id&limit=1', { headers: headers });
      seen.push({ table: table, status: res.status });
    } catch (err) {
      console.error('supabase keep-alive could not reach ' + table + ' at ' + at +
        ': ' + err.message);
      return { ok: false, error: String(err.message || err), at: at, seen: seen };
    }
  }

  /* 200 and 401 both mean the project answered. A 5xx — notably Cloudflare's
     530 when the hostname has stopped resolving — means it is paused or gone. */
  const awake = seen.every(function (s) { return s.status < 500; });
  if (!awake) {
    console.error('supabase keep-alive: project unreachable at ' + at + ' ' +
      JSON.stringify(seen));
  }
  return { ok: awake, status: seen[0].status, checked: seen, at: at };
}
