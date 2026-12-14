// =========================================================================
// azampay-checkout — start a subscription payment through AzamPay.
//
// Both clients call this: the web app (landing/) and the Flutter Android app.
// It exists for the same reason pesapal-checkout does — AzamPay needs a client
// secret, and neither a browser bundle nor an APK can hold a secret.
//
// AT LAUNCH ONLINE PAYMENT IS OFF. Every paid plan has is_purchasable = false
// (migration 0023), so this answers `PAYMENTS_OFF: …` before it touches
// AzamPay, and paid plans are granted by hand after an offline payment. The
// rest of this file is what runs once a plan is made purchasable again.
//
// HOW THIS DIFFERS FROM THE PESAPAL FLOW
//
// Pesapal is a redirect: we hand back a URL, the person leaves, pays on a
// hosted page, and returns. AzamPay's MNO flow is a PUSH: we send the phone
// number and the amount, AzamPay makes the handset ring with a USSD prompt,
// and the person approves it there. Nobody leaves the app.
//
// So this function returns no redirect_url. It returns a merchant_reference
// and the caller polls subscription_orders until the callback lands.
//
// THE TRAP, STATED PLAINLY:
//
//   AzamPay answers this call with {"success": true, "transactionId": "..."}
//   and the message "Your request has been received and is being processed."
//
//   That is NOT a payment. It means the push was accepted. The person has not
//   typed their PIN yet and may never do so. Nothing in this file may treat
//   that response as money received — the order is written as 'pending' and
//   only azampay-callback is allowed to complete it.
//
// TWO THINGS THIS DELIBERATELY DOES NOT TRUST THE CALLER FOR:
//
//   * who they are — the user id comes from the JWT the caller already holds
//     from signing in, never from the request body.
//
//   * what it costs — the amount is read from public.plans. If the amount came
//     from the body, Enterprise could be bought for one shilling.
//
// AND ONE THING IT LIMITS: making phones ring. A push lands on whatever number
// the caller types, so without a limit any signed-in account could make a
// stranger's handset ring all day. open_subscription_order (migration 0025)
// allows three pending orders per landlord and three pushes per phone number
// in any 30 minutes, and answers `TOO_MANY: …` (429) past that.
//
// Refusals use the shared '<CODE>: <sentence>' form. Gateway and database
// errors are logged here and never repeated to the caller.
// =========================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * CORS, with the allowed headers echoed back rather than listed.
 *
 * Same reasoning as pesapal-checkout: supabase-js sends whatever set of
 * x-client-info / apikey / x-supabase-api-version headers its current version
 * uses, and a browser fails the whole preflight if one requested header is
 * missing from the reply. The failure surfaces as "Failed to send a request to
 * the Edge Function" with no mention of CORS, which is a long way from the
 * cause. Echoing the request's own list cannot fall behind an SDK upgrade.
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

/**
 * A refusal a person reads, in the shared '<CODE>: <sentence>' form.
 *
 * `error` carries the whole string, which is what both clients already read.
 * `code` and `message` are the same thing split, for a client that would
 * rather not parse it.
 */
function refuse(req: Request, status: number, code: string, message: string) {
  return json(req, { error: `${code}: ${message}`, code, message }, status);
}

/** What a person is told when the fault is ours or the gateway's. */
const UNAVAILABLE = "Online payment isn't available right now. Contact us to upgrade.";

/**
 * AZAMPAY_ENV, read strictly.
 *
 * It used to be "anything other than exactly 'live' means sandbox", so a typo
 * such as 'Live' or 'production' quietly sent a live launch to the sandbox.
 * Now only the two real values are accepted and anything else refuses to run.
 * Unset means sandbox: the safe default, because a sandbox order can never
 * grant a plan (confirm_subscription_order, migration 0025).
 */
function readEnv(name: string): { env: 'live' | 'sandbox'; error: string | null } {
  const raw = (Deno.env.get(name) ?? '').trim();
  if (raw === '' || raw === 'sandbox') return { env: 'sandbox', error: null };
  if (raw === 'live') return { env: 'live', error: null };
  return { env: 'sandbox', error: `${name} must be "live" or "sandbox"; refusing to guess.` };
}

const { env: ENV, error: ENV_ERROR } = readEnv('AZAMPAY_ENV');
const SANDBOX = ENV !== 'live';

const AUTH_BASE = SANDBOX
  ? 'https://authenticator-sandbox.azampay.co.tz'
  : 'https://authenticator.azampay.co.tz';
const API_BASE = SANDBOX
  ? 'https://sandbox.azampay.co.tz'
  : 'https://checkout.azampay.co.tz';

/** How long any one AzamPay call may take before we stop waiting for it. */
const GATEWAY_TIMEOUT_MS = 15_000;

/** The networks AzamPay accepts for an MNO push, spelled the way it wants. */
const PROVIDERS = ['Airtel', 'Tigo', 'Halopesa', 'Azampesa', 'Mpesa'] as const;
type Provider = (typeof PROVIDERS)[number];

/**
 * A Tanzanian mobile number in the local 07XXXXXXXX form AzamPay expects.
 *
 * People type these every way imaginable: +255 7.., 255 7.., 07.., 7.., with
 * spaces and dashes. Rejecting the ones that are merely formatted differently
 * would be a support burden for no safety gain, so the shapes that are
 * unambiguous are normalised and everything else is refused.
 */
function normaliseMsisdn(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  let local: string;
  if (/^0\d{9}$/.test(digits)) local = digits;                 // 0748100100
  else if (/^255\d{9}$/.test(digits)) local = '0' + digits.slice(3); // 255748100100
  else if (/^\d{9}$/.test(digits)) local = '0' + digits;       // 748100100
  else return null;
  // Tanzanian mobile prefixes are 06x and 07x. Landlines cannot receive a push.
  return /^0[67]\d{8}$/.test(local) ? local : null;
}

/**
 * An AzamPay bearer token.
 *
 * Tokens last about three hours. Fetching one per checkout is wasteful but
 * harmless, and it avoids caching a credential in a table where it would
 * outlive its usefulness and become something else to protect. If checkout
 * volume ever makes this matter, cache it in gateway_ipn alongside the Pesapal
 * IPN id — not in module scope, which does not survive cold starts anyway.
 *
 * The error it throws is for the function log only; the caller never sees it.
 */
async function getToken(): Promise<string> {
  const res = await fetch(`${AUTH_BASE}/AppRegistration/GenerateToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      appName: Deno.env.get('AZAMPAY_APP_NAME'),
      clientId: Deno.env.get('AZAMPAY_CLIENT_ID'),
      clientSecret: Deno.env.get('AZAMPAY_CLIENT_SECRET'),
    }),
    signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
  });

  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* reported below */ }

  // The token endpoint answers 200 with success:false for bad credentials, so
  // the status alone does not tell you whether it worked.
  if (!res.ok || !data || data.success === false || !data?.data?.accessToken) {
    throw new Error(
      `AzamPay auth failed (HTTP ${res.status}): ${String(data?.message ?? text).slice(0, 160)}`,
    );
  }
  return data.data.accessToken as string;
}

/**
 * Close an order that can never complete.
 *
 * A pending row should mean "waiting for a person", not "failed silently" —
 * and a pending row also counts against the landlord's rate limit, so an
 * orphan left behind by a token failure would lock them out for half an hour
 * for something that was never their fault. Never throws.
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
    if (userErr || !user) {
      return json(req, { error: 'Your session has expired. Sign in again.' }, 401);
    }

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

    // The launch switch. Checked before anything else about the payment, so a
    // landlord is told at once rather than after typing a phone number.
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
      console.error('azampay-checkout:', ENV_ERROR);
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }
    if (
      !Deno.env.get('AZAMPAY_APP_NAME') ||
      !Deno.env.get('AZAMPAY_CLIENT_ID') ||
      !Deno.env.get('AZAMPAY_CLIENT_SECRET')
    ) {
      console.error('azampay-checkout: AZAMPAY_APP_NAME, AZAMPAY_CLIENT_ID or AZAMPAY_CLIENT_SECRET is not set');
      return refuse(req, 503, 'PAYMENTS_OFF', UNAVAILABLE);
    }

    // --- how they are paying ----------------------------------------------
    const provider = String(body.provider ?? '').trim() as Provider;
    if (!PROVIDERS.includes(provider)) {
      return refuse(req, 400, 'INVALID', `Choose a mobile network: ${PROVIDERS.join(', ')}.`);
    }

    const msisdn = normaliseMsisdn(body.phone ?? body.account_number ?? '');
    if (!msisdn) {
      return refuse(req, 400, 'INVALID', 'Enter a valid Tanzanian mobile number, for example 0748 100 100.');
    }

    // --- record the order BEFORE pushing ----------------------------------
    // Written first, as pending, so a callback can never arrive for an order
    // this system has no memory of. AzamPay echoes merchant_reference back as
    // `utilityref`, which is how the callback finds this row again. The same
    // call enforces the rate limit, atomically.
    merchantReference = `TV-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

    const { error: openErr } = await admin.rpc('open_subscription_order', {
      p_user_id: user.id,
      p_plan_type: planKey,
      p_billing_period: period,
      p_amount: amount,
      p_merchant_reference: merchantReference,
      p_provider: 'azampay',
      p_environment: ENV,
      p_payer_msisdn: msisdn,
    });
    if (openErr) {
      // The limit's own sentence is ours, written for a person — pass it on.
      const limited = /^TOO_MANY: ([\s\S]+)$/.exec(String(openErr.message ?? ''));
      if (limited) return refuse(req, 429, 'TOO_MANY', limited[1]);
      console.error('order insert failed', openErr);
      return refuse(req, 500, 'PAYMENTS_OFF', "We couldn't record the order. Nothing was charged. Try again in a few minutes.");
    }
    orderOpen = true;

    // --- push to the handset ----------------------------------------------
    let checkout: any = null;
    try {
      const token = await getToken();

      const checkoutRes = await fetch(`${API_BASE}/azampay/mno/checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          // Not required by the sandbox — a bearer token alone is accepted — but
          // the portal issues this key and live may enforce it. Sending it costs
          // nothing and removes one thing that can differ between environments.
          'X-API-Key': Deno.env.get('AZAMPAY_API_KEY') ?? '',
        },
        body: JSON.stringify({
          accountNumber: msisdn,
          amount: String(amount),
          currency: 'TZS',
          externalId: merchantReference,
          provider,
        }),
        signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
      });

      const checkoutText = await checkoutRes.text();
      try { checkout = JSON.parse(checkoutText); } catch { checkout = null; }

      if (!checkoutRes.ok || checkout?.success !== true) {
        // The push never started, so this order can never complete.
        console.error('azampay push refused', {
          merchantReference, status: checkoutRes.status, body: checkoutText.slice(0, 300),
        });
        await markFailed(admin, merchantReference, 'AzamPay did not accept the payment request.');
        orderOpen = false;
        return refuse(
          req, 502, 'PAYMENTS_OFF',
          "We couldn't send the payment request to your phone. Nothing was charged. Try again in a few minutes.",
        );
      }
    } catch (err) {
      // A token failure, a timeout, a dropped connection: before this, any of
      // these left the order 'pending' forever. Close it.
      console.error('azampay push failed', { merchantReference, err: String(err) });
      await markFailed(admin, merchantReference, 'The payment request could not be sent.');
      orderOpen = false;
      return refuse(req, 502, 'PAYMENTS_OFF', "We couldn't reach the payment service. Try again in a few minutes.");
    }
    // From here the order is legitimately pending: a person has a prompt.
    orderOpen = false;

    // Store the gateway's reference so the callback — and any later manual
    // inquiry — can be tied back to this order. Not fatal if it fails: the
    // callback finds the order by merchant_reference.
    const txnId = checkout.transactionId != null
      ? String(checkout.transactionId).trim().slice(0, 200) || null
      : null;
    if (txnId) {
      const { error: txnErr } = await admin
        .from('subscription_orders')
        .update({ gateway_txn_id: txnId })
        .eq('merchant_reference', merchantReference)
        .is('confirmed_at', null);
      if (txnErr) console.error('could not store transactionId', { merchantReference, txnErr });
    }

    // Deliberately no `paid: true` anywhere in this reply. The push has been
    // accepted; the money has not moved. The caller polls for that.
    // `environment` tells the client whether to show a test-mode banner.
    return json(req, {
      merchant_reference: merchantReference,
      transaction_id: txnId,
      amount,
      currency: 'TZS',
      provider,
      msisdn,
      environment: ENV,
      status: 'pending',
      message: 'Check your phone and enter your PIN to approve the payment.',
    });
  } catch (err) {
    console.error('azampay-checkout', err);
    if (orderOpen && admin) await markFailed(admin, merchantReference, 'The payment could not be started.');
    return refuse(req, 500, 'PAYMENTS_OFF', UNAVAILABLE);
  }
});
