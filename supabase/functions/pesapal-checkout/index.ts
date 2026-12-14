// =========================================================================
// pesapal-checkout — start a subscription payment.
//
// Both clients call this: the web app (landing/) and the Flutter Android app.
// It exists because Pesapal needs a consumer key and secret, and neither a
// browser bundle nor an APK can hold a secret — anyone can open the network tab
// or unzip the package. The secret lives here, in the function's environment.
//
// AT LAUNCH ONLINE PAYMENT IS OFF: every paid plan has is_purchasable = false
// (migration 0023), so this answers `PAYMENTS_OFF: …` before calling Pesapal.
//
// TWO THINGS THIS DELIBERATELY DOES NOT TRUST THE CALLER FOR:
//
//   * who they are — the user id comes from the JWT the caller already has from
//     signing in, never from the request body. The version of this that lived
//     in landing-next took `user_id` from JSON, which meant one landlord could
//     buy a plan for another (or, as shipped, for a hardcoded zero UUID).
//
//   * what it costs — the amount is read from public.plans. The old route took
//     `amount` from the body and passed it to Pesapal, so Enterprise could have
//     been bought for one shilling.
//
// AND ONE IT NO LONGER TRUSTS: where the person goes afterwards. A
// `return_url` from the caller is honoured only on the site's own origin.
//
// The reply is a redirect_url. The caller sends the person there; Pesapal takes
// the money and notifies pesapal-ipn, which is what actually grants the plan.
// Refusals use the shared '<CODE>: <sentence>' form; Pesapal's and the
// database's own error text stays in the function log.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * CORS, with the allowed headers echoed back rather than listed.
 *
 * A fixed list is a maintenance trap: supabase-js sends whatever set of
 * x-client-info / apikey / x-supabase-api-version headers its current version
 * happens to use, and a browser fails the whole preflight if even one requested
 * header is missing from the reply. The failure surfaces in the client as
 * "Failed to send a request to the Edge Function" with no mention of CORS,
 * which is a long way from the cause. Echoing the request's own list cannot
 * fall behind an SDK upgrade.
 */
function cors(req: Request) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
      req.headers.get('Access-Control-Request-Headers') ??
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), 'Content-Type': 'application/json' },
  });
}

/** A refusal a person reads, in the shared '<CODE>: <sentence>' form. */
function refuse(req: Request, status: number, code: string, message: string) {
  return json(req, { error: `${code}: ${message}`, code, message }, status);
}

/** What a person is told when the fault is ours or the gateway's. */
const UNAVAILABLE = "Online payment isn't available right now. Contact us to upgrade.";

/**
 * PESAPAL_ENV, read strictly: "live" or "sandbox", unset means sandbox, and
 * anything else ('Live', 'production', a typo) refuses to run instead of
 * quietly meaning sandbox.
 */
function readEnv(name: string): { env: 'live' | 'sandbox'; error: string | null } {
  const raw = (Deno.env.get(name) ?? '').trim();
  if (raw === '' || raw === 'sandbox') return { env: 'sandbox', error: null };
  if (raw === 'live') return { env: 'live', error: null };
  return { env: 'sandbox', error: `${name} must be "live" or "sandbox"; refusing to guess.` };
}

const { env: ENV, error: ENV_ERROR } = readEnv('PESAPAL_ENV');
const BASE = ENV === 'live'
  ? 'https://pay.pesapal.com/v3'
  : 'https://cybqa.pesapal.com/pesapalv3';

/** How long any one Pesapal call may take before we stop waiting for it. */
const GATEWAY_TIMEOUT_MS = 15_000;

/** A Pesapal call. Its errors are for the function log, never the caller. */
async function pesapal(path: string, init: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });
  const text = await res.text();
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error(`Pesapal returned non-JSON (${res.status}): ${text.slice(0, 200)}`); }
  // Pesapal answers 200 with an error object rather than an error status, so
  // the body has to be checked even on success.
  if (!res.ok || data?.error) {
    const msg = data?.error?.message ?? data?.message ?? text.slice(0, 200);
    throw new Error(`Pesapal ${path}: ${msg}`);
  }
  return data;
}

async function getToken() {
  const data = await pesapal('/api/Auth/RequestToken', {
    method: 'POST',
    body: JSON.stringify({
      consumer_key: Deno.env.get('PESAPAL_CONSUMER_KEY'),
      consumer_secret: Deno.env.get('PESAPAL_CONSUMER_SECRET'),
    }),
  });
  if (!data.token) throw new Error('Pesapal did not return a token.');
  return data.token as string;
}

/**
 * The registered IPN id, cached in public.gateway_ipn.
 *
 * Registering is a one-off per URL: doing it on every checkout, as the old
 * route did, creates a new registration for every transaction.
 */
async function getIpnId(admin: any, token: string, ipnUrl: string) {
  // An ipn_id belongs to a merchant account, so the cache has to be keyed by
  // which credentials registered it. Without this, switching the sandbox
  // credentials from one country's demo merchant to another's would silently
  // reuse the first account's id. A hash prefix is enough to tell accounts
  // apart, and keeps credential material out of the table.
  const keyRef = await consumerKeyRef();

  const { data: cached } = await admin
    .from('gateway_ipn')
    .select('ipn_id')
    .eq('provider', 'pesapal').eq('environment', ENV).eq('url', ipnUrl)
    .eq('consumer_key_ref', keyRef)
    .maybeSingle();
  if (cached?.ipn_id) return cached.ipn_id as string;

  const reg = await pesapal('/api/URLSetup/RegisterIPN', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ url: ipnUrl, ipn_notification_type: 'POST' }),
  });
  if (!reg.ipn_id) throw new Error('Pesapal did not return an ipn_id.');

  await admin.from('gateway_ipn').upsert({
    provider: 'pesapal', environment: ENV, url: ipnUrl,
    consumer_key_ref: keyRef, ipn_id: reg.ipn_id,
  });
  return reg.ipn_id as string;
}

/** A short, stable fingerprint of the consumer key. Never the key itself. */
async function consumerKeyRef() {
  const key = Deno.env.get('PESAPAL_CONSUMER_KEY') ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function parseUrl(s: string, base?: string): URL | null {
  if (!s) return null;
  try { return new URL(s, base); } catch { return null; }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);

/**
 * Where the PERSON is sent after paying.
 *
 * It used to be whatever the request said, falling back to localhost. That was
 * an open redirect — a link could walk someone through a genuine Pesapal
 * payment and then on to any site at all — and on live a dead end.
 *
 * Now a requested URL is honoured only if it is a path, or a full URL on the
 * site's own origin (SITE_URL, else the origin of PESAPAL_RETURN_URL).
 * Anything else gets the configured page. The origin comparison is the real
 * check: `//evil.example` and `/\evil.example` resolve to another origin and
 * fail it. Live never sends anyone to localhost or over plain http.
 */
function resolveReturnUrl(requested: unknown): { url: string | null; problem?: string } {
  const siteRaw = (Deno.env.get('SITE_URL') ?? '').trim();
  const site = parseUrl(siteRaw);
  const configured = parseUrl((Deno.env.get('PESAPAL_RETURN_URL') ?? '').trim());
  const originOf = (u: URL | null) => (u && /^https?:$/.test(u.protocol) ? u.origin : null);
  const origin = originOf(site) ?? originOf(configured);

  let chosen: URL | null = null;
  const asked = typeof requested === 'string' ? requested.trim() : '';
  if (asked && origin) {
    const candidate = asked.startsWith('/') ? parseUrl(asked, origin) : parseUrl(asked);
    if (candidate && candidate.origin === origin) chosen = candidate;
  }
  if (!chosen) {
    chosen = configured ??
      (site ? parseUrl(`${siteRaw.replace(/\/+$/, '')}/payment-return.html`) : null);
  }

  if (!chosen || !/^https?:$/.test(chosen.protocol)) {
    return { url: null, problem: 'no usable return URL: set SITE_URL or PESAPAL_RETURN_URL' };
  }
  if (ENV === 'live') {
    const host = chosen.hostname.toLowerCase();
    if (chosen.protocol !== 'https:' || LOCAL_HOSTS.has(host) || host.endsWith('.localhost')) {
      return {
        url: null,
        problem: `refusing return URL ${chosen.origin} on live: set SITE_URL to the deployed https site`,
      };
    }
  }
  return { url: chosen.toString() };
}

/**
 * Close an order that can never complete, so 'pending' keeps meaning "waiting
 * for a person" and an orphan does not count against the landlord's rate
 * limit. Never throws.
 */
async function markFailed(admin: any, merchantReference: string, note: string) {
  try {
    const { error } = await admin
      .from('subscription_orders')
      .update({ status: 'failed', gateway_note: note })
      .eq('merchant_reference', merchantReference)
      .is('confirmed_at', null);
    if (error) console.error('could not close order', merchantReference, error);
  } catch (err) {
    console.error('could not close order', merchantReference, err);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(req) });
  if (req.method !== 'POST') return refuse(req, 405, 'INVALID', 'Use POST.');

  let admin: any = null;
  let merchantReference = '';
  // True while a pending row exists that a failure below would orphan.
  let orderOpen = false;

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // --- who is asking -----------------------------------------------------
    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      return json(req, { error: 'Sign in before starting a payment.' }, 401);
    }
    const caller = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await caller.auth.getUser();
    const user = userData?.user;
    if (userErr || !user) return json(req, { error: 'Your session has expired. Sign in again.' }, 401);

    // --- what they are buying ---------------------------------------------
    const parsed = await req.json().catch(() => null);
    const body: Record<string, unknown> = parsed && typeof parsed === 'object' ? parsed : {};
    const planKey = String(body.plan_type ?? '').trim().toLowerCase();
    const period = String(body.billing_period ?? 'monthly').trim().toLowerCase();
    if (!['monthly', 'yearly'].includes(period)) {
      return refuse(req, 400, 'INVALID', 'Billing period must be monthly or yearly.');
    }

    admin = createClient(supabaseUrl, serviceKey);

    const { data: plan, error: planErr } = await admin
      .from('plans')
      .select('key, name, price_monthly, price_yearly, is_purchasable')
      .eq('key', planKey)
      .maybeSingle();
    if (planErr) {
      console.error('plan lookup failed', planErr);
      return refuse(req, 500, 'PAYMENTS_OFF', UNAVAILABLE);
    }
    if (!plan) return refuse(req, 400, 'INVALID', 'Choose a plan to buy: Basic, Pro or Enterprise.');
    if (plan.key === 'free') {
      return refuse(req, 400, 'INVALID', 'The Free plan is not something you buy.');
    }
    if (!plan.is_purchasable) {
      return refuse(req, 403, 'PAYMENTS_OFF', "Online payment isn't available yet. Contact us to upgrade.");
    }

    // THE PRICE, from the database. Never from the request.
    const amount = Number(period === 'yearly' ? plan.price_yearly : plan.price_monthly);
    if (!(amount > 0)) {
      console.error(`plan ${plan.key} is purchasable but has no ${period} price`);
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }

    // --- can this deployment take a payment at all ------------------------
    if (ENV_ERROR) {
      console.error('pesapal-checkout:', ENV_ERROR);
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }
    if (!Deno.env.get('PESAPAL_CONSUMER_KEY') || !Deno.env.get('PESAPAL_CONSUMER_SECRET')) {
      console.error('pesapal-checkout: PESAPAL_CONSUMER_KEY or PESAPAL_CONSUMER_SECRET is not set');
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }
    const ret = resolveReturnUrl(body.return_url);
    if (!ret.url) {
      console.error('pesapal-checkout:', ret.problem);
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }

    // --- record the order BEFORE calling Pesapal --------------------------
    // So a payment can never arrive for an order this system has no memory
    // of, and so the per-landlord limit applies before any gateway call.
    merchantReference = `TV-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    const { error: openErr } = await admin.rpc('open_subscription_order', {
      p_user_id: user.id,
      p_plan_type: planKey,
      p_billing_period: period,
      p_amount: amount,
      p_merchant_reference: merchantReference,
      p_provider: 'pesapal',
      p_environment: ENV,
      p_payer_msisdn: null,
    });
    if (openErr) {
      const limited = /^TOO_MANY: ([\s\S]+)$/.exec(String(openErr.message ?? ''));
      if (limited) return refuse(req, 429, 'TOO_MANY', limited[1]);
      console.error('order insert failed', openErr);
      return refuse(req, 500, 'PAYMENTS_OFF', "We couldn't record the order. Nothing was charged. Try again in a few minutes.");
    }
    orderOpen = true;

    const { data: profile } = await admin
      .from('profiles').select('full_name, email').eq('id', user.id).maybeSingle();
    const parts = String(profile?.full_name ?? '').trim().split(/\s+/);

    // --- start the order with Pesapal --------------------------------------
    let order: any;
    try {
      const token = await getToken();
      const ipnUrl = `${supabaseUrl}/functions/v1/pesapal-ipn`;
      const ipnId = await getIpnId(admin, token, ipnUrl);

      order = await pesapal('/api/Transactions/SubmitOrderRequest', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          id: merchantReference,
          currency: 'TZS',
          amount,
          description: `Tenant Vision ${plan.name} plan, billed ${period}`,
          callback_url: ret.url,
          notification_id: ipnId,
          billing_address: {
            email_address: user.email ?? profile?.email ?? undefined,
            first_name: parts[0] || 'Landlord',
            last_name: parts.slice(1).join(' ') || '-',
          },
        }),
      });
    } catch (err) {
      console.error('pesapal order failed', { merchantReference, err: String(err) });
      await markFailed(admin, merchantReference, 'Pesapal did not accept the payment.');
      orderOpen = false;
      return refuse(req, 502, 'PAYMENTS_OFF', "We couldn't reach the payment service. Nothing was charged. Try again in a few minutes.");
    }

    const trackingId = typeof order?.order_tracking_id === 'string' ? order.order_tracking_id.trim() : '';
    const redirectUrl = typeof order?.redirect_url === 'string' ? order.redirect_url.trim() : '';
    if (!trackingId || !/^https:\/\//.test(redirectUrl)) {
      console.error('pesapal returned no tracking id or payment page', {
        merchantReference, order: JSON.stringify(order ?? null).slice(0, 300),
      });
      await markFailed(admin, merchantReference, 'Pesapal did not accept the payment.');
      orderOpen = false;
      return refuse(req, 502, 'PAYMENTS_OFF', "We couldn't reach the payment service. Nothing was charged. Try again in a few minutes.");
    }

    // Tie the order to Pesapal's tracking id BEFORE handing out the payment
    // page: pesapal-ipn finds an order by both values, so an order without it
    // could be paid and never confirmed.
    const { error: linkErr } = await admin
      .from('subscription_orders')
      .update({ pesapal_tracking_id: trackingId, gateway_txn_id: trackingId })
      .eq('merchant_reference', merchantReference)
      .is('confirmed_at', null);
    if (linkErr) {
      console.error('could not store the tracking id', { merchantReference, linkErr });
      await markFailed(admin, merchantReference, 'The payment could not be started.');
      orderOpen = false;
      return refuse(req, 500, 'PAYMENTS_OFF', "We couldn't record the order. Nothing was charged. Try again in a few minutes.");
    }
    orderOpen = false;

    // `environment` tells the client whether to show a test-mode banner.
    return json(req, {
      redirect_url: redirectUrl,
      merchant_reference: merchantReference,
      order_tracking_id: trackingId,
      amount,
      currency: 'TZS',
      environment: ENV,
    });
  } catch (err) {
    console.error('pesapal-checkout', err);
    if (orderOpen && admin) await markFailed(admin, merchantReference, 'The payment could not be started.');
    return refuse(req, 500, 'PAYMENTS_OFF', UNAVAILABLE);
  }
});
