// Registers what kick_sms_dispatch() needs, in Vault rather than in the cron
// job definition — cron.job is readable and a service role key is a master key
// to the whole project. Safe to re-run.
import { loadEnv, runSql, requireAccessToken } from './_env.mjs';

const env = loadEnv();
const token = requireAccessToken(env);
const ref = env.SUPABASE_PROJECT_REF;

// The key is not in .env (nothing else here needs it), so it is read from the
// Management API with the access token that is.
const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/api-keys`, {
  headers: { Authorization: `Bearer ${token}` },
});
if (!res.ok) {
  console.error(`could not read API keys: ${res.status} ${await res.text()}`);
  process.exit(1);
}
const keys = await res.json();
const svc = keys.find((k) => k.name === 'service_role' || k.type === 'secret');
if (!svc?.api_key) {
  console.error('no service_role key returned:', JSON.stringify(keys.map(k => k.name)));
  process.exit(1);
}

const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/functions/v1/sms-dispatch`;
const q = (s) => String(s).replace(/'/g, "''");

await runSql(env, `
  delete from vault.secrets where name in ('sms_dispatch_key','sms_dispatch_url');
  select vault.create_secret('${q(svc.api_key)}', 'sms_dispatch_key');
  select vault.create_secret('${q(url)}', 'sms_dispatch_url');`);

console.log('vault registered:', JSON.stringify(await runSql(env,
  `select name, length(decrypted_secret) as len from vault.decrypted_secrets
    where name like 'sms_dispatch%' order by name`)));
console.log('cron jobs:', JSON.stringify(await runSql(env,
  `select jobname, schedule, active from cron.job where jobname like 'tv_sms%'`)));
