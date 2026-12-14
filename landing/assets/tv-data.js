/* =========================================================================
   TENANT VISION — data layer
   =========================================================================
   Every query and every derived figure the app pages need.

   THE DERIVED FIGURES ARE A PORT, NOT AN INVENTION.
   expectedRent / totalPaid / balanceDue / isOverdue / nextDueDate /
   paymentStatusBadge are the equivalents of the getters on
   lib/src/models/tenant.dart, and occupancy mirrors house.dart. The design
   system requires the same number to appear on every page; the same number
   also has to appear in the Android app. If you change the maths here, change
   it in tenant.dart (and in expected_rent() in migration 0011) too.

   The rules, in one place:
     * RENT IS WHAT RENT PAYMENTS PAY. Only completed payments whose
       payment_type is 'rent' count towards the balance and the paid-through
       date. A deposit is held, not earned; utility, penalty and "other"
       payments settle something else. They are totalled on their own
       (depositPaid, otherPaid) and never move the rent clock — a 300,000
       deposit used to make a tenant look a month ahead.
     * RENT ACCRUES WHILE THE TENANCY LASTS. An active tenancy accrues to
       today. One that has ended stops the day before lease_end_date, the
       move-out date vacate_tenant stamps (0007): leaving on the day the paid
       time runs out owes nothing more, and the balance on exit stays put.
     * RENT HANDED OVER AT MOVE-IN (rent_settled_through, 0018 — the Android
       app records it) is settled rent without a payment row.

   Rows come back exactly as the database stores them (snake_case). Derived
   values are attached as camelCase properties, so it is always obvious which
   is which.
   ========================================================================= */
(function () {
  'use strict';

  var db = window.TVDB;

  /* ---------------------------------------------------------------------
     Dates.

     A bare 'YYYY-MM-DD' is a calendar date (start_date, lease_end_date) and
     is read as local midnight by hand: new Date('2026-03-01') is parsed as UTC
     midnight, which lands on the previous day in any timezone west of
     Greenwich and would shift every due date by one.

     A timestamp ('2026-10-31T22:30:00+00:00' — what timestamptz columns such
     as payment_date come back as) is an instant, and is read as one. Cutting
     it down to its first ten characters gave the UTC calendar date, so a
     payment taken at 01:30 in Dar es Salaam (22:30 UTC the evening before)
     showed, sorted and counted as the previous day — and as last month on the
     1st. The offset is applied by hand rather than left to new Date(), which
     Safari refuses for the space-separated form Postgres can also produce.
     --------------------------------------------------------------------- */
  var STAMP = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*(Z|z|[+-]\d{2}(?::?\d{2})?)?)?$/;

  function parseDate(value) {
    if (value == null || value === '') return null;
    if (value instanceof Date) return value;
    if (typeof value === 'number') {
      var fromNumber = new Date(value);
      return isNaN(fromNumber.getTime()) ? null : fromNumber;
    }
    var text = String(value).trim();
    var m = text.match(STAMP);
    if (m) {
      var y = Number(m[1]);
      var mo = Number(m[2]) - 1;
      var d = Number(m[3]);
      if (m[4] == null) return new Date(y, mo, d);
      var h = Number(m[4]);
      var mi = Number(m[5]);
      var s = Number(m[6] || 0);
      var ms = m[7] ? Math.round(Number('0.' + m[7]) * 1000) : 0;
      /* A time with no zone is a wall-clock time here. */
      if (!m[8]) return new Date(y, mo, d, h, mi, s, ms);
      var utc = Date.UTC(y, mo, d, h, mi, s, ms);
      if (m[8] !== 'Z' && m[8] !== 'z') {
        var sign = m[8].charAt(0) === '-' ? -1 : 1;
        var digits = m[8].slice(1).replace(':', '');
        var minutes = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2) || 0);
        utc -= sign * minutes * 60000;
      }
      return new Date(utc);
    }
    /* Anything else that starts with a date keeps the old reading. */
    var prefix = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (prefix) return new Date(Number(prefix[1]), Number(prefix[2]) - 1, Number(prefix[3]));
    var loose = new Date(text);
    return isNaN(loose.getTime()) ? null : loose;
  }

  function toDateInput(d) {
    if (!d) return '';
    var dt = parseDate(d);
    if (!dt) return '';
    return (
      dt.getFullYear() +
      '-' + String(dt.getMonth() + 1).padStart(2, '0') +
      '-' + String(dt.getDate()).padStart(2, '0')
    );
  }

  function daysBetween(a, b) {
    return Math.floor((b - a) / 86400000);
  }

  function daysInMonth(year, month) {
    /* Day 0 of the next month is the last day of this one. */
    return new Date(year, month + 1, 0).getDate();
  }

  /** Money is held to the cent, so float noise never shows as a shilling. */
  function roundCents(n) {
    return Math.round(n * 100) / 100;
  }

  /* ---------------------------------------------------------------------
     Derived figures — see the header note before editing.
     --------------------------------------------------------------------- */

  /**
   * The day of the month rent falls due. It is not a setting: it is the day the
   * landlord handed over the room. rent_due_day is derived from start_date by
   * the database (migration 0011), and falling back to the start date here
   * keeps an un-migrated row consistent instead of silently billing on the 1st.
   */
  function dueDayOf(tenant) {
    if (tenant.rent_due_day) return Number(tenant.rent_due_day);
    var start = parseDate(tenant.start_date);
    return start ? start.getDate() : 1;
  }

  /**
   * A tenancy that began on the 31st has no due day in February. Rent is then
   * due on the last day of that month — so every comparison and every date we
   * build goes through this, never the raw day.
   */
  function effectiveDueDay(dueDay, year, month) {
    return Math.min(Math.max(Number(dueDay) || 1, 1), daysInMonth(year, month));
  }

  /**
   * How many of the tenancy's due dates fall on or before `on`: one in the
   * starting month, then one in every month after it, on the clamped due day.
   */
  function dueDatesBy(tenant, start, on) {
    var months =
      (on.getFullYear() - start.getFullYear()) * 12 +
      (on.getMonth() - start.getMonth());
    if (on.getDate() >= effectiveDueDay(dueDayOf(tenant), on.getFullYear(), on.getMonth())) {
      months += 1;
    }
    return Math.max(0, months);
  }

  /**
   * The last day rent accrues on. An active tenancy accrues to today. One that
   * has ended stops the day BEFORE lease_end_date: the day a tenant hands the
   * keys back does not open another month, so someone who leaves on the date
   * their paid time runs out leaves owing nothing more. Without this a vacated
   * tenant's "balance on exit" grew by a month's rent every month, forever.
   * An ended tenancy with no move-out date on record is treated as running.
   */
  function accrualEnd(tenant) {
    var now = new Date();
    if (tenant.status === 'active') return now;
    var left = parseDate(tenant.lease_end_date);
    if (!left) return now;
    var lastDay = new Date(left.getFullYear(), left.getMonth(), left.getDate() - 1);
    return lastDay < now ? lastDay : now;
  }

  /** Tenant.expectedRent — rent billed from the start date to the accrual end. */
  function expectedRent(tenant, asOf) {
    var start = parseDate(tenant.start_date);
    if (!start) return 0;
    var on = asOf instanceof Date || typeof asOf === 'string' ? parseDate(asOf) : accrualEnd(tenant);
    if (!on || on < start) return 0;
    return Number(tenant.monthly_rent || 0) * dueDatesBy(tenant, start, on);
  }

  function kindOf(payment) {
    return payment.payment_type || 'rent';
  }

  function sumCompleted(tenant, test) {
    return roundCents((tenant.payments || []).reduce(function (sum, p) {
      return p && p.status === 'completed' && test(kindOf(p)) ? sum + Number(p.amount || 0) : sum;
    }, 0));
  }

  /** Tenant.totalPaid — completed RENT payments only. */
  function totalPaid(tenant) {
    return sumCompleted(tenant, function (kind) { return kind === 'rent'; });
  }

  /** Deposits received. Held for the tenant; never rent. */
  function depositPaid(tenant) {
    return sumCompleted(tenant, function (kind) { return kind === 'deposit'; });
  }

  /** Utility, penalty and "other" payments — money in that is not rent. */
  function otherPaid(tenant) {
    return sumCompleted(tenant, function (kind) { return kind !== 'rent' && kind !== 'deposit'; });
  }

  /**
   * Whole months of rent handed over at move-in, before the app knew about the
   * tenancy. "Settled through" is the day before a due date, so the months it
   * covers are the due dates up to the day after it, less the one that day
   * opens. (Counted from the due dates rather than from calendar days, so a
   * tenancy starting on the 14th or the 31st is credited one month for one.)
   */
  function settledMonths(tenant) {
    var through = parseDate(tenant.rent_settled_through);
    var start = parseDate(tenant.start_date);
    if (!through || !start) return 0;
    var dayAfter = new Date(through.getFullYear(), through.getMonth(), through.getDate() + 1);
    if (dayAfter < start) return 0;
    return Math.max(0, dueDatesBy(tenant, start, dayAfter) - 1);
  }

  /** Tenant.settledCredit — rent treated as already paid at move-in. */
  function settledCredit(tenant) {
    return roundCents(Number(tenant.monthly_rent || 0) * settledMonths(tenant));
  }

  /**
   * Tenant.monthsPaidCount — the only place money becomes time. What the tenant
   * has paid in rent (plus anything settled at move-in), divided by the agreed
   * monthly rent, is how many months of tenancy they have bought. A part-month
   * remainder buys nothing; it stays in the balance until it reaches a full
   * month's rent.
   */
  function monthsPaidCount(tenant) {
    var rent = Number(tenant.monthly_rent || 0);
    if (!(rent > 0)) return 0;
    /* The epsilon stops 99,999.99 / 33,333.33 flooring to 2. */
    return Math.floor(roundCents(totalPaid(tenant) + settledCredit(tenant)) / rent + 1e-9);
  }

  /** Tenant.balanceDue — never negative; paying ahead is not a debt. */
  function balanceDue(tenant) {
    return Math.max(0, roundCents(expectedRent(tenant) - totalPaid(tenant) - settledCredit(tenant)));
  }

  /**
   * Tenant.nextDueDate — also the paid-through date, because they are the same
   * moment seen from either side: the rent is settled up to it, and the next
   * month's rent falls due on it. It moves forward one month for every month's
   * rent recorded, and replaces the fixed lease-end date the form used to ask
   * for. Never stored; always recomputed.
   */
  function nextDueDate(tenant) {
    var start = parseDate(tenant.start_date);
    if (!start) return null;
    var year = start.getFullYear();
    var month = start.getMonth() + monthsPaidCount(tenant);
    /* Normalise first: month may be >= 12, and the due day must be clamped
       against the month it actually lands in, not the month it started in. */
    var landing = new Date(year, month, 1);
    return new Date(
      landing.getFullYear(),
      landing.getMonth(),
      effectiveDueDay(dueDayOf(tenant), landing.getFullYear(), landing.getMonth())
    );
  }

  /**
   * Tenant.paymentStatusBadge — the balance is checked FIRST, as tenant.dart
   * does. It used to say "Payment Pending" for anyone with no payment rows
   * before it ever looked at what they owed, so a tenant months in arrears
   * read "pending" while the colour beside it said danger.
   */
  function paymentStatusBadge(tenant) {
    if (tenant.status === 'vacated') return 'Vacated';
    if (tenant.status === 'evicted') return 'Evicted';
    var due = balanceDue(tenant);
    if (due > 0) {
      var rent = Number(tenant.monthly_rent || 0);
      var months = rent > 0 ? Math.ceil(due / rent) : 1;
      return 'Overdue (' + (months > 1 ? months + ' mos' : '1 mo') + ')';
    }
    /* Rent settled at move-in is paid, even though no payment row exists. */
    if (totalPaid(tenant) === 0 && !tenant.rent_settled_through) return 'Payment Pending';
    return 'Up to date';
  }

  /** How late the outstanding balance is, in days. Drives the Overdue page. */
  function daysLate(tenant) {
    var due = nextDueDate(tenant);
    if (!due || balanceDue(tenant) <= 0) return 0;
    return Math.max(0, daysBetween(due, accrualEnd(tenant)));
  }

  /** Attach every derived value once, so pages never recompute inconsistently. */
  function decorateTenant(tenant) {
    tenant.totalPaid = totalPaid(tenant);
    /* The same figure under the name that says what it is. */
    tenant.rentPaid = tenant.totalPaid;
    tenant.depositPaid = depositPaid(tenant);
    tenant.otherPaid = otherPaid(tenant);
    tenant.settledCredit = settledCredit(tenant);
    tenant.accruesUntil = accrualEnd(tenant);
    tenant.expectedRent = expectedRent(tenant);
    tenant.balanceDue = balanceDue(tenant);
    tenant.isOverdue = tenant.balanceDue > 0 && tenant.status === 'active';
    tenant.nextDueDate = nextDueDate(tenant);
    /* Same date, named for what the landlord is actually reading off it. */
    tenant.paidThrough = tenant.nextDueDate;
    tenant.monthsPaid = monthsPaidCount(tenant);
    tenant.rentDueDay = dueDayOf(tenant);
    tenant.badge = paymentStatusBadge(tenant);
    tenant.daysLate = daysLate(tenant);
    tenant.fullName = ((tenant.first_name || '') + ' ' + (tenant.last_name || '')).trim();
    tenant.initials =
      ((tenant.first_name || ' ')[0] + (tenant.last_name || ' ')[0]).toUpperCase().trim();
    return tenant;
  }

  /* ---------------------------------------------------------------------
     Errors.

     Server code written for launch raises '<CODE>: <plain sentence>' —
     "PLAN_LIMIT: Your Free plan allows 1 property. Contact us to upgrade." —
     so a client can branch on the code and show the sentence. errorInfo()
     finds that pair wherever it arrived (the message, the details, or a JSON
     body an edge function sent back) and otherwise turns the raw Postgres /
     PostgREST failures a landlord can actually hit into a sentence.

     normalizeError() applies it in place: err.message becomes the sentence,
     err.tvCode the code (null when there is none) and err.tvRawMessage keeps
     what the server said. Every TVData call sends its failures through it, so
     the existing toasts and inline errors show clean text without each page
     having to know about codes.

     Besides the server's own codes (PLAN_LIMIT, HAS_HISTORY, INVALID,
     SMS_QUOTA, SMS_PLAN, SMS_NUMBER, SMS_OFF, PAYMENTS_OFF, TOO_MANY), these
     are reported for raw failures:
       DUPLICATE (23505)   INVALID (23514, 23502, 22P02)   PERMISSION (42501)
       IN_USE (23503)      NOT_FOUND (PGRST116)            SESSION (expired sign-in)
       NETWORK (offline)   TIMEOUT (57014)
     A raw failure that already carries a sentence of ours (an RPC's own
     RAISE) keeps that sentence and only gains the code.
     --------------------------------------------------------------------- */
  var CODED = /^([A-Z_]{3,}):\s*([\s\S]*)$/;
  var CODE_ONLY = /^[A-Z_]{3,}$/;
  /* Words that look like a code in front of a colon but are not one. */
  var NOT_A_CODE = {
    ERROR: true, WARNING: true, NOTICE: true, FATAL: true, PANIC: true,
    DETAIL: true, HINT: true, CONTEXT: true, LOG: true, INFO: true, DEBUG: true,
    HTTP: true, HTTPS: true,
  };
  var GENERIC = 'Something went wrong. Please try again.';

  var MSG = {
    NETWORK: 'Could not reach the server. Check your internet connection.',
    RELAY: 'The server could not be reached just now. Please try again in a moment.',
    SESSION: 'Your session has expired. Sign in again to continue.',
    PERMISSION: 'You do not have access to that. Try signing in again.',
    NOT_FOUND: 'That record no longer exists, or it is not yours.',
    IN_USE: 'This is still linked to other records, so it cannot be removed.',
    REQUIRED: 'Fill in every required field, then try again.',
    BAD_VALUE: 'One of the values entered is not valid. Check the form and try again.',
    TIMEOUT: 'The server took too long to answer. Please try again.',
  };

  function isCode(value) {
    return typeof value === 'string' && CODE_ONLY.test(value) && !NOT_A_CODE[value];
  }

  function parseJsonObject(text) {
    if (typeof text !== 'string') return null;
    var t = text.trim();
    if (t.charAt(0) !== '{') return null;
    try {
      var parsed = JSON.parse(t);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  /** Every piece of text an error carries that could hold the sentence. */
  function textsOf(err) {
    var out = [];
    var depth = 0;
    function add(value) {
      if (value == null || depth > 4) return;
      depth++;
      if (typeof value === 'string') {
        if (value.trim()) out.push(value.trim());
        var body = parseJsonObject(value);
        if (body) add(body);
      } else if (typeof value === 'object') {
        add(value.error && typeof value.error === 'object' ? value.error.message : value.error);
        add(value.message);
        add(value.details);
        add(value.msg);
        add(value.error_description);
      }
      depth--;
    }
    add(typeof err === 'object' ? err : String(err));
    return out;
  }

  function firstPlain(texts) {
    for (var i = 0; i < texts.length; i++) {
      if (!parseJsonObject(texts[i])) return texts[i];
    }
    return '';
  }

  function duplicateSentence(raw) {
    if (/room_number|rooms_house_number/i.test(raw)) {
      return 'A room with that number already exists in this property.';
    }
    if (/one_active_per_room/i.test(raw)) return 'That room already has a tenant. Vacate them first.';
    if (/receipt/i.test(raw)) return 'That receipt number was just taken. Please try again.';
    if (/utility_type_id|utility_bills/i.test(raw)) {
      return 'There is already a bill for that utility and month. Edit that one instead.';
    }
    if (/utility_types/i.test(raw)) return 'This property already has a utility with that name.';
    return 'That already exists, so it was not saved twice.';
  }

  function checkSentence(raw) {
    if (/rent_due_day/i.test(raw)) return 'The rent due day must be between 1 and 31.';
    if (/monthly_rent|_rent_/i.test(raw)) return 'An active tenancy needs a monthly rent above zero.';
    if (/payments/i.test(raw) && /amount/i.test(raw)) return 'Amounts cannot be negative.';
    if (/utility|share|tenant_amounts/i.test(raw)) {
      return 'Each tenant’s share must be above zero, and the shares must add up to the bill total.';
    }
    return 'One of the values entered is not allowed. Check the form and try again.';
  }

  /** Raw failures with no code of ours, as a code and a sentence. */
  function classify(err, text) {
    var sqlstate = err && typeof err === 'object' && err.code != null ? String(err.code) : '';
    var msg = String(text || '');
    var raw = msg + ' ' + (err && typeof err === 'object' && err.details ? String(err.details) : '');

    /* TVPage.friendly() has the clock-specific sentence for this one. */
    if (/issued at future|iat.*future/i.test(msg)) return null;

    if (/Failed to fetch|NetworkError|Load failed|network request failed|Failed to send a request to the Edge Function|ERR_INTERNET_DISCONNECTED/i.test(msg)) {
      return { code: 'NETWORK', message: MSG.NETWORK };
    }
    if (/Relay Error invoking the Edge Function/i.test(msg)) return { code: 'NETWORK', message: MSG.RELAY };
    if (sqlstate === 'PGRST301' || sqlstate === 'PGRST303' ||
        /JWT expired|invalid JWT|Auth session missing|not authenticated|Invalid Refresh Token/i.test(msg)) {
      return { code: 'SESSION', message: MSG.SESSION };
    }
    if (sqlstate === '23505') {
      return { code: 'DUPLICATE', message: /duplicate key value/i.test(msg) ? duplicateSentence(raw) : msg };
    }
    if (sqlstate === '23514') {
      return { code: 'INVALID', message: /violates check constraint/i.test(msg) ? checkSentence(raw) : msg };
    }
    if (sqlstate === '23502') {
      return { code: 'INVALID', message: /null value in column/i.test(msg) ? MSG.REQUIRED : msg };
    }
    if (sqlstate === '22P02' || sqlstate === '22007' || sqlstate === '22008' || sqlstate === '22003') {
      return { code: 'INVALID', message: /invalid input syntax|out of range/i.test(msg) ? MSG.BAD_VALUE : msg };
    }
    if (sqlstate === '23503') {
      return { code: 'IN_USE', message: /foreign key constraint/i.test(msg) ? MSG.IN_USE : msg };
    }
    if (sqlstate === '42501' || /permission denied|row-level security/i.test(msg)) {
      return {
        code: 'PERMISSION',
        message: /permission denied|row-level security/i.test(msg) ? MSG.PERMISSION : msg,
      };
    }
    if (sqlstate === 'PGRST116') return { code: 'NOT_FOUND', message: MSG.NOT_FOUND };
    if (sqlstate === '57014' || /statement timeout/i.test(msg)) return { code: 'TIMEOUT', message: MSG.TIMEOUT };
    return null;
  }

  /**
   * { code, message } for any error: the server's CODE and plain sentence, a
   * code and sentence for a raw database failure, or { code: null, message }.
   */
  function errorInfo(err) {
    if (err == null || err === '') return { code: null, message: '' };
    if (typeof err === 'object' && err.tvNormalized) {
      return { code: err.tvCode || null, message: String(err.message || '') };
    }

    var texts = textsOf(err);
    for (var i = 0; i < texts.length; i++) {
      var m = CODED.exec(texts[i]);
      if (m && !NOT_A_CODE[m[1]]) {
        return { code: m[1], message: m[2].trim() || GENERIC };
      }
    }

    var base = firstPlain(texts);
    var known = classify(err, base);

    /* A code that travelled beside the sentence rather than in front of it:
       a function body's "code", an error some page already cleaned
       (err.code = 'PLAN_LIMIT' — SQLSTATE and PGRST codes always contain
       digits, so they never look like one), or a detail that is nothing but
       a code. */
    var carried = null;
    if (typeof err === 'object') {
      if (isCode(err.tvCode)) carried = err.tvCode;
      else if (isCode(err.code)) carried = err.code;
      else if (isCode(err.details)) carried = err.details;
      else if (isCode(err.hint)) carried = err.hint;
    }
    if (carried) return { code: carried, message: (known && known.message) || base || GENERIC };
    if (known) return known;
    return { code: null, message: base };
  }

  /** errorInfo() written back onto the error, so every existing display shows it. */
  function normalizeError(err) {
    if (err == null) err = new Error(GENERIC);
    if (typeof err === 'object' && err.tvNormalized) return err;
    var info = errorInfo(err);
    var target = typeof err === 'object' ? err : new Error(String(err));
    try {
      if (info.message && info.message !== target.message) {
        if (target.tvRawMessage === undefined) target.tvRawMessage = target.message;
        target.message = info.message;
      }
      target.tvCode = info.code || null;
      target.tvNormalized = true;
      return target;
    } catch (e) {
      /* A frozen error: hand back a copy that can carry the answer. */
      var copy = new Error(info.message || GENERIC);
      copy.tvCode = info.code || null;
      copy.tvNormalized = true;
      copy.cause = err;
      return copy;
    }
  }

  /** A refusal made here in the browser, already in normalised form. */
  function codedError(code, sentence) {
    var e = new Error(sentence);
    e.tvCode = code;
    e.tvRawMessage = code + ': ' + sentence;
    e.tvNormalized = true;
    return e;
  }

  /* ---------------------------------------------------------------------
     Loading
     --------------------------------------------------------------------- */
  var cache = null;
  var inflight = null;
  /* Bumped by every write, so a load that started before it can never put
     its now-stale snapshot into the cache when it lands. */
  var generation = 0;

  function check(res) {
    if (res.error) throw res.error;
    return res.data || [];
  }

  /*
    Every list is read a page at a time. PostgREST hands back at most 1000
    rows per request (Supabase's max-rows), and an unpaged select stopped
    there without a word: the 1001st payment simply did not exist as far as
    balances, receipts and reports were concerned. Pages are requested with
    .range() until one comes back short.

    `build` returns a FRESH ordered query each time — a builder is spent once
    it has run. Every order ends on id, so rows that tie on the sort key
    cannot swap places between two pages; rows seen twice anyway (something
    inserted mid-read shifts the offsets) are dropped by id.
  */
  var PAGE_SIZE = 1000;
  var MAX_PAGES = 500;

  function fetchAll(build, max) {
    var rows = [];
    var seen = {};
    var limit = max == null ? Infinity : Math.max(0, Number(max) || 0);

    function page(from, n) {
      var want = Math.min(PAGE_SIZE, limit - rows.length);
      if (want <= 0) return Promise.resolve(rows);
      return build()
        .range(from, from + want - 1)
        .then(check)
        .then(function (batch) {
          var fresh = 0;
          for (var i = 0; i < batch.length && rows.length < limit; i++) {
            var row = batch[i];
            var id = row && row.id;
            if (id != null) {
              if (Object.prototype.hasOwnProperty.call(seen, id)) continue;
              seen[id] = true;
            }
            rows.push(row);
            fresh++;
          }
          if (batch.length < want || fresh === 0 || n + 1 >= MAX_PAGES) return rows;
          return page(from + batch.length, n + 1);
        });
    }

    /* Started inside a promise, so even a builder that throws comes back as a
       rejection rather than an exception out of the caller. */
    return Promise.resolve().then(function () {
      return page(0, 0);
    });
  }

  /**
   * The room a tenancy was in, read off its own payments. vacate_tenant clears
   * tenants.room_id (0007) so the room can be let again, which left tenant
   * history and reprinted receipts reading "Room —". Every payment recorded
   * while they lived there kept the room, so the latest one that has it says
   * where they last were.
   */
  function lastRoomIdOf(payments) {
    var best = null;
    var bestAt = -Infinity;
    for (var i = 0; i < payments.length; i++) {
      var p = payments[i];
      if (!p || !p.room_id) continue;
      var when = parseDate(p.payment_date);
      var at = when ? when.getTime() : -Infinity;
      if (best === null || at > bestAt) {
        best = p.room_id;
        bestAt = at;
      }
    }
    return best;
  }

  /**
   * One consistent snapshot from the four lists.
   *
   * Archived properties (0018) are history, not portfolio: `houses` and
   * `rooms` hold only what is still let, so no list, count, picker or
   * occupancy figure includes them, and `archivedHouses` holds the rest.
   * houseById / roomById still resolve EVERY house and room, and tenants and
   * payments are never filtered, so past tenancies and their receipts keep
   * their property and room.
   */
  function assemble(allHouses, allRooms, tenants, payments) {
    var houses = [];
    var archivedHouses = [];
    var houseById = {};
    allHouses.forEach(function (h) {
      h.rooms = [];
      h.tenants = [];
      h.isArchived = !!h.archived_at;
      houseById[h.id] = h;
      (h.isArchived ? archivedHouses : houses).push(h);
    });

    var rooms = [];
    var roomById = {};
    allRooms.forEach(function (r) {
      roomById[r.id] = r;
      r.house = houseById[r.house_id] || null;
      r.houseName = r.house ? r.house.name : '—';
      r.isArchived = !!(r.house && r.house.isArchived);
      if (r.house) r.house.rooms.push(r);
      if (!r.isArchived) rooms.push(r);
    });

    var paymentsByTenant = {};
    payments.forEach(function (p) {
      (paymentsByTenant[p.tenant_id] = paymentsByTenant[p.tenant_id] || []).push(p);
    });

    var tenantById = {};
    tenants.forEach(function (t) {
      t.payments = paymentsByTenant[t.id] || [];
      decorateTenant(t);
      tenantById[t.id] = t;
      t.house = houseById[t.house_id] || null;
      t.houseName = t.house ? t.house.name : '—';
      t.room = t.room_id ? roomById[t.room_id] || null : null;
      /* Where they live now — or, once vacated, where they last lived. */
      var lastRoomId = t.room ? null : lastRoomIdOf(t.payments);
      t.lastRoom = t.room || (lastRoomId ? roomById[lastRoomId] || null : null);
      t.roomNumber = t.lastRoom ? t.lastRoom.room_number : '—';
      if (t.house) t.house.tenants.push(t);
      if (t.room && t.status === 'active') t.room.tenant = t;
    });

    payments.forEach(function (p) {
      p.tenant = tenantById[p.tenant_id] || null;
      p.tenantName = p.tenant ? p.tenant.fullName : 'Unknown tenant';
      /* A receipt describes where the money was paid: the payment's own house
         and room, not wherever the tenant is now. */
      p.house = houseById[p.house_id] || (p.tenant && p.tenant.house) || null;
      p.houseName = p.house ? p.house.name : '—';
      p.room = p.room_id ? roomById[p.room_id] || null : null;
      p.roomNumber = p.room ? p.room.room_number : p.tenant ? p.tenant.roomNumber : '—';
    });

    /* House-level roll-ups, from the rooms actually loaded rather than
       from the stored counters — so a page can never disagree with the
       table right underneath it. */
    allHouses.forEach(function (h) {
      h.roomCount = h.rooms.length;
      h.occupiedCount = h.rooms.filter(function (r) {
        return r.status === 'occupied';
      }).length;
      h.vacantCount = h.rooms.filter(function (r) {
        return r.status === 'vacant';
      }).length;
      h.occupancyRate = h.roomCount > 0 ? (h.occupiedCount / h.roomCount) * 100 : 0;
      h.rentValue = h.rooms.reduce(function (s, r) {
        return s + Number(r.rent_amount || 0);
      }, 0);
    });

    return {
      houses: houses,
      archivedHouses: archivedHouses,
      rooms: rooms,
      tenants: tenants,
      payments: payments,
      houseById: houseById,
      roomById: roomById,
      tenantById: tenantById,
      activeTenants: tenants.filter(function (t) {
        return t.status === 'active';
      }),
      overdueTenants: tenants
        .filter(function (t) {
          return t.isOverdue;
        })
        .sort(function (a, b) {
          return b.daysLate - a.daysLate;
        }),
      loadedAt: new Date(),
    };
  }

  function load(force) {
    if (!db) return Promise.reject(normalizeError(new Error(window.TV_DB_ERROR || 'No database client.')));
    if (cache && !force) return Promise.resolve(cache);
    if (inflight && !force) return inflight;

    var mine = ++generation;
    var request = Promise.all([
      fetchAll(function () {
        return db.from('houses').select('*')
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });
      }),
      fetchAll(function () {
        return db.from('rooms').select('*')
          .order('room_number', { ascending: true })
          .order('id', { ascending: true });
      }),
      fetchAll(function () {
        return db.from('tenants').select('*')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false });
      }),
      fetchAll(function () {
        return db.from('payments').select('*')
          .order('payment_date', { ascending: false })
          .order('id', { ascending: false });
      }),
    ]).then(
      function (parts) {
        var snapshot = assemble(parts[0], parts[1], parts[2], parts[3]);
        if (mine === generation) cache = snapshot;
        return snapshot;
      },
      function (err) {
        throw normalizeError(err);
      }
    );

    inflight = request;
    function settle() {
      if (inflight === request) inflight = null;
    }
    request.then(settle, settle);
    return request;
  }

  /** Forget the snapshot; the next load() reads the database again. */
  function markStale() {
    cache = null;
    inflight = null;
    generation++;
  }

  function invalidate() {
    markStale();
    return load(true);
  }

  /* ---------------------------------------------------------------------
     Portfolio-wide summary — the dashboard KPIs.
     --------------------------------------------------------------------- */
  function summary(d) {
    var rooms = d.rooms;
    var occupied = rooms.filter(function (r) {
      return r.status === 'occupied';
    }).length;
    var vacant = rooms.filter(function (r) {
      return r.status === 'vacant';
    }).length;

    var billed = d.activeTenants.reduce(function (s, t) {
      return s + t.expectedRent;
    }, 0);
    /* Rent in, against rent billed — a deposit is not collection. */
    var collected = d.activeTenants.reduce(function (s, t) {
      return s + t.totalPaid + (t.settledCredit || 0);
    }, 0);
    var outstanding = d.overdueTenants.reduce(function (s, t) {
      return s + t.balanceDue;
    }, 0);

    /* This calendar month and nothing after it: a payment dated next month
       is not money collected this month. */
    var now = new Date();
    var monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    var monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    var collectedThisMonth = 0;
    var rentCollectedThisMonth = 0;
    d.payments.forEach(function (p) {
      if (p.status !== 'completed') return;
      var when = parseDate(p.payment_date);
      if (!when || when < monthStart || when >= monthEnd) return;
      var amount = Number(p.amount || 0);
      collectedThisMonth += amount;
      if (kindOf(p) === 'rent') rentCollectedThisMonth += amount;
    });

    var expectedMonthly = d.activeTenants.reduce(function (s, t) {
      return s + Number(t.monthly_rent || 0);
    }, 0);

    return {
      properties: d.houses.length,
      archivedProperties: (d.archivedHouses || []).length,
      rooms: rooms.length,
      occupied: occupied,
      vacant: vacant,
      maintenance: rooms.filter(function (r) {
        return r.status === 'maintenance';
      }).length,
      reserved: rooms.filter(function (r) {
        return r.status === 'reserved';
      }).length,
      occupancyRate: rooms.length ? (occupied / rooms.length) * 100 : 0,
      activeLeases: d.activeTenants.length,
      overdueCount: d.overdueTenants.length,
      outstanding: roundCents(outstanding),
      expectedMonthly: expectedMonthly,
      /* Every completed payment dated this month, whatever it was for. */
      collectedThisMonth: roundCents(collectedThisMonth),
      /* The rent part of it — the figure to set against expectedMonthly. */
      rentCollectedThisMonth: roundCents(rentCollectedThisMonth),
      rentValue: rooms.reduce(function (s, r) {
        return s + Number(r.rent_amount || 0);
      }, 0),
      averageRent: rooms.length
        ? rooms.reduce(function (s, r) {
            return s + Number(r.rent_amount || 0);
          }, 0) / rooms.length
        : 0,
      /* Of everything billed to date, how much has actually arrived. */
      collectionRate: billed > 0 ? (collected / billed) * 100 : 100,
      /* There is no fixed lease end to count down to any more — a tenancy runs
         for as long as it is paid for. What a landlord needs to see coming is
         whose rent runs out next, which is their paid-through date. Tenants
         already past it are overdue, and belong on the Overdue page instead. */
      rentRunningOut: d.activeTenants
        .filter(function (t) {
          if (!t.paidThrough) return false;
          var days = daysBetween(new Date(), t.paidThrough);
          return days >= 0 && days <= 60;
        })
        .sort(function (a, b) {
          return a.paidThrough - b.paidThrough;
        }),
    };
  }

  /* ---------------------------------------------------------------------
     Edge functions.

     On a non-2xx, supabase-js does NOT put the body in res.data — it wraps the
     whole Response in error.context and leaves res.data null. Reading res.data
     there is why refusals showed up as "Edge Function returned a non-2xx status
     code" instead of the sentence the function actually wrote ("PAYMENTS_OFF:
     …", "TOO_MANY: …", "SMS is switched off"). context is a Response and can
     only be read once, so it is cloned first.
     --------------------------------------------------------------------- */
  function parseBody(text) {
    if (text == null) return null;
    var t = String(text).trim();
    if (!t) return null;
    return parseJsonObject(t) || t;
  }

  function functionBodyError(body, fallback, status, transport) {
    var sentence = null;
    var code = null;
    if (body && typeof body === 'object') {
      var raw = body.error;
      if (raw && typeof raw === 'object') {
        code = raw.code;
        raw = raw.message;
      }
      sentence =
        (typeof raw === 'string' && raw.trim()) ||
        (typeof body.message === 'string' && body.message.trim()) ||
        (typeof body.msg === 'string' && body.msg.trim()) ||
        null;
      if (!code) code = body.code;
    } else if (typeof body === 'string' && body.length <= 400 && !/<[a-z!\/]/i.test(body)) {
      sentence = body;
    }

    if (!sentence) {
      if (status === 401) sentence = 'SESSION: ' + MSG.SESSION;
      else if (status === 429) sentence = 'TOO_MANY: Too many attempts. Wait a minute, then try again.';
      else if (transport && transport.message && !/non-2xx/i.test(transport.message)) sentence = transport.message;
      else sentence = fallback;
    }

    var err = new Error(sentence);
    if (isCode(code)) err.tvCode = code;
    if (status != null) err.status = status;
    if (body && typeof body === 'object') err.body = body;
    if (transport) err.cause = transport;
    return err;
  }

  function readFunctionError(transport, fallback) {
    var response = transport && transport.context;
    var status = response && typeof response.status === 'number' ? response.status : null;
    if (response && typeof response.clone === 'function') {
      var copy = null;
      try {
        copy = response.clone();
      } catch (e) {
        copy = null; /* the body was already read */
      }
      if (copy && typeof copy.text === 'function') {
        return copy.text().then(
          function (text) {
            return functionBodyError(parseBody(text), fallback, status, transport);
          },
          function () {
            return functionBodyError(null, fallback, status, transport);
          }
        );
      }
    }
    return Promise.resolve(functionBodyError(null, fallback, status, transport));
  }

  /** Call an edge function; resolve with its body or reject with its own words. */
  function invokeFunction(name, body, fallback) {
    return db.functions.invoke(name, { body: body }).then(function (res) {
      if (!res.error) {
        var data = res.data;
        if (data && typeof data === 'object' && data.error) {
          throw functionBodyError(data, fallback, null, null);
        }
        return data;
      }
      return readFunctionError(res.error, fallback).then(function (err) {
        throw err;
      });
    });
  }

  /** Online payments start only when tv-config.js switches them on. */
  function paymentsEnabled() {
    return !!(window.TV_CONFIG && window.TV_CONFIG.PAYMENTS_ENABLED === true);
  }

  /* ---------------------------------------------------------------------
     Plans.

     effectivePlan() is public.effective_plan() (0023) on the client: a paid
     plan counts only while its subscription_end_date is in the future. Plans
     are granted by hand for a fixed number of months, so the date is the
     whole truth — plan_type alone stays 'pro' until the nightly downgrade.

     planLimits() reads the display copy in TV_PLANS (tv-config.js) for
     pre-checks. The database enforces the real limits (archived properties
     do not count), so this only decides what to say before asking; compare
     it with data.houses.length and data.rooms.length, which already leave
     archived properties out.
     --------------------------------------------------------------------- */
  var PAID_PLANS = { basic: true, pro: true, enterprise: true };
  var SMS_MONTHLY = { free: 30, basic: 150, pro: 600, enterprise: 3000 };
  var FREE_PLAN = { key: 'free', name: 'Free', properties: 1, rooms: 5, sms_monthly: 30 };

  function effectivePlan(profile) {
    if (!profile || typeof profile !== 'object') return 'free';
    var plan = String(profile.plan_type || '').trim().toLowerCase();
    if (!PAID_PLANS[plan]) return 'free';
    var ends = parseDate(profile.subscription_end_date);
    if (!ends || isNaN(ends.getTime())) return 'free';
    return ends.getTime() > new Date().getTime() ? plan : 'free';
  }

  /**
   * { key, name, properties, rooms, sms_monthly, unlimitedProperties,
   *   unlimitedRooms, allowsProperties(current, adding=1),
   *   allowsRooms(current, adding=1), plan } — -1 means unlimited.
   * Takes a plan key, or a profile (read through effectivePlan). An unknown
   * key is the Free plan, as it is in the database.
   */
  function planLimits(planKey) {
    var key = planKey && typeof planKey === 'object'
      ? effectivePlan(planKey)
      : String(planKey || 'free').trim().toLowerCase();
    var plans = Array.isArray(window.TV_PLANS) ? window.TV_PLANS : [];
    function find(k) {
      for (var i = 0; i < plans.length; i++) {
        if (plans[i] && plans[i].key === k) return plans[i];
      }
      return null;
    }
    var plan = find(key) || find('free') || FREE_PLAN;
    function num(value, fallback) {
      var n = Number(value);
      return value == null || value === '' || isNaN(n) ? fallback : n;
    }
    function allows(limit) {
      return function (current, adding) {
        var more = adding == null ? 1 : Number(adding) || 0;
        return limit < 0 || (Number(current) || 0) + more <= limit;
      };
    }
    var planKeyFound = plan.key || 'free';
    var properties = num(plan.properties, FREE_PLAN.properties);
    var rooms = num(plan.rooms, FREE_PLAN.rooms);
    return {
      key: planKeyFound,
      name: plan.name || 'Free',
      properties: properties,
      rooms: rooms,
      sms_monthly: num(
        plan.sms_monthly,
        SMS_MONTHLY[planKeyFound] != null ? SMS_MONTHLY[planKeyFound] : FREE_PLAN.sms_monthly
      ),
      unlimitedProperties: properties < 0,
      unlimitedRooms: rooms < 0,
      allowsProperties: allows(properties),
      allowsRooms: allows(rooms),
      plan: plan,
    };
  }

  /* ---------------------------------------------------------------------
     Writes. Each one marks the snapshot stale so the next render is live —
     on failure too, because a request that failed on the way back may still
     have changed something.
     --------------------------------------------------------------------- */
  function one(res) {
    if (res.error) throw res.error;
    return res.data;
  }

  function after(promise) {
    return Promise.resolve(promise).then(
      function (value) {
        markStale();
        return value;
      },
      function (err) {
        markStale();
        throw normalizeError(err);
      }
    );
  }

  var api = {
    /* ---- properties ----
       A property is provisioned with its rentable spaces in one call, so it can
       never exist with a capacity the landlord declared and no rooms to back it.
       units_per_floor carries one count per floor — see
       architecture/sop_house_room_management.md §3.

       Rooms are provisioned UNPRICED. Rent is a property of the tenancy, not of
       the building: rooms in the same house are not worth the same, and the
       figure that matters is the one agreed with the tenant who takes the room.
       The RPC still accepts p_default_rent / p_default_deposit, both defaulting
       to 0 — nothing here sends them. */
    addHouse: function (h) {
      var units = h.units_per_floor;
      if (!Array.isArray(units) || !units.length) {
        units = [Number(h.total_units || 0)];
      }
      return after(
        db
          .rpc('create_property_with_rooms', {
            p_name: h.name,
            p_location: h.location,
            p_address: h.address,
            p_property_type: h.property_type || 'single',
            p_units_per_floor: units.map(function (n) {
              return Number(n) || 0;
            }),
            p_description: h.description || null,
            p_has_utilities: !!h.has_utilities,
          })
          .then(one)
          .then(function (row) {
            if (!h.image_url || !row || !row.id) return row;
            /* The property exists from this point on. The photo is a second
               write, and its failure used to fail the whole dialog — so the
               landlord retried and got the property twice. Now a photo that
               will not save is a warning on a property that did. */
            return db
              .from('houses')
              .update({ image_url: h.image_url })
              .eq('id', row.id)
              .select()
              .single()
              .then(function (res) {
                if (res.error) throw res.error;
                var saved = res.data || row;
                saved.photoSaved = true;
                return saved;
              })
              .catch(function (err) {
                console.warn(
                  '[Tenant Vision] Property "' + row.name + '" was created, but its photo was not saved.',
                  err
                );
                row.photoSaved = false;
                row.warning =
                  'The property was created, but its photo could not be saved. ' +
                  'Edit the property to add it.';
                return row;
              });
          })
      );
    },
    updateHouse: function (id, patch) {
      return after(db.from('houses').update(patch).eq('id', id).select().single().then(one));
    },
    /* Deleting is refused by the database once a property has tenants or
       payments (HAS_HISTORY) — archive it instead. */
    deleteHouse: function (id) {
      return after(db.from('houses').delete().eq('id', id).then(one));
    },
    /* Archiving keeps the row, its rooms, tenancies and receipts, and takes the
       property off every active list (0018). Refused while anyone still lives
       there. Both return the updated house row. */
    archiveHouse: function (id, reason) {
      var args = { p_house_id: id };
      if (reason) args.p_reason = reason;
      return after(db.rpc('archive_property', args).then(one));
    },
    restoreHouse: function (id) {
      return after(db.rpc('restore_property', { p_house_id: id }).then(one));
    },

    /* ---- rooms ---- */
    addRoom: function (r) {
      return after(
        db
          .from('rooms')
          .insert({
            house_id: r.house_id,
            room_number: r.room_number,
            floor: r.floor || null,
            rent_amount: Number(r.rent_amount || 0),
            deposit_amount: Number(r.deposit_amount || 0),
            description: r.description || null,
            status: r.status || 'vacant',
          })
          .select()
          .single()
          .then(one)
      );
    },
    updateRoom: function (id, patch) {
      return after(db.from('rooms').update(patch).eq('id', id).select().single().then(one));
    },
    deleteRoom: function (id) {
      return after(db.from('rooms').delete().eq('id', id).then(one));
    },

    /* ---- tenants ----
       assign / vacate go through the RPCs in migration 0007 so the tenant row
       and the room status can never disagree.

       No rent_due_day and no lease_end_date: the due day is derived from
       start_date server-side, and a tenancy has no end until the tenant is
       vacated. Sending either would be sending a value the server overrides. */
    assignTenant: function (t) {
      return after(
        db
          .rpc('assign_tenant', {
            p_house_id: t.house_id,
            p_room_id: t.room_id,
            p_first_name: t.first_name,
            p_last_name: t.last_name,
            p_monthly_rent: Number(t.monthly_rent || 0),
            p_start_date: t.start_date,
            p_email: t.email || null,
            p_phone: t.phone || null,
            p_national_id: t.national_id || null,
            p_emergency_contact: t.emergency_contact || null,
          })
          .then(one)
      );
    },
    updateTenant: function (id, patch) {
      return after(db.from('tenants').update(patch).eq('id', id).select().single().then(one));
    },
    vacateTenant: function (id) {
      return after(db.rpc('vacate_tenant', { p_tenant_id: id }).then(one));
    },

    /* ---- payments ----
       record_payment stamps a unique receipt number server-side; generating it
       in the client collided often enough to trip the unique index. */
    recordPayment: function (p) {
      return after(
        db
          .rpc('record_payment', {
            p_tenant_id: p.tenant_id,
            p_amount: Number(p.amount || 0),
            p_payment_method: p.payment_method || 'cash',
            p_payment_type: p.payment_type || 'rent',
            p_reference: p.reference || null,
            p_notes: p.notes || null,
            p_payment_date: p.payment_date || new Date().toISOString(),
          })
          .then(one)
      );
    },
    /* There is deliberately no deletePayment: since 0026 the database refuses
       a signed-in client's DELETE on payments.
       A mistaken payment is voided rather than deleted: status 'cancelled'
       (allowed by payments_status_check, 0001) stops it counting — only
       completed payments do — and its receipt number stays used. Returns the
       updated payment row. */
    voidPayment: function (id) {
      return after(
        db.from('payments').update({ status: 'cancelled' }).eq('id', id).select().single().then(one)
      );
    },

    /* ---- reminders ---- */
    logReminder: function (r) {
      return db
        .from('reminders')
        .insert({
          tenant_id: r.tenant_id,
          house_id: r.house_id || null,
          channel: r.channel || 'sms',
          message: r.message || null,
          amount_due: r.amount_due || null,
        })
        .select()
        .single()
        .then(one);
    },
    getReminders: function () {
      return fetchAll(function () {
        return db.from('reminders').select('*')
          .order('sent_at', { ascending: false })
          .order('id', { ascending: false });
      });
    },

    /* ---- utilities ---- */
    getUtilityTypes: function (houseId) {
      return fetchAll(function () {
        var q = db.from('utility_types').select('*').order('name').order('id');
        if (houseId) q = q.eq('house_id', houseId);
        return q;
      });
    },
    addUtilityType: function (u) {
      return db.from('utility_types').insert(u).select().single().then(one);
    },
    updateUtilityType: function (id, patch) {
      return db.from('utility_types').update(patch).eq('id', id).select().single().then(one);
    },
    deleteUtilityType: function (id) {
      return db.from('utility_types').delete().eq('id', id).then(one);
    },
    getUtilityBills: function (houseId) {
      return fetchAll(function () {
        var q = db.from('utility_bills').select('*')
          .order('month', { ascending: false })
          .order('id', { ascending: false });
        if (houseId) q = q.eq('house_id', houseId);
        return q;
      });
    },
    addUtilityBill: function (b) {
      return db.from('utility_bills').insert(b).select().single().then(one);
    },
    updateUtilityBill: function (id, patch) {
      return db.from('utility_bills').update(patch).eq('id', id).select().single().then(one);
    },
    deleteUtilityBill: function (id) {
      return db.from('utility_bills').delete().eq('id', id).then(one);
    },

    /* ---- expenses ---- */
    getExpenses: function () {
      return fetchAll(function () {
        return db.from('expenses').select('*')
          .order('expense_date', { ascending: false })
          .order('id', { ascending: false });
      });
    },
    addExpense: function (e) {
      return db.from('expenses').insert(e).select().single().then(one);
    },
    deleteExpense: function (id) {
      return db.from('expenses').delete().eq('id', id).then(one);
    },

    /* ---- support ---- */
    addInquiry: function (i) {
      return db.from('support_inquiries').insert(i).select().single().then(one);
    },

    /* ---- billing ----
       The browser holds no gateway credentials and decides no price. It names a
       plan; the checkout edge function reads the amount from public.plans,
       creates the order against the gateway and returns what to do next. The
       plan itself is granted by the gateway's callback, never here. */
    /**
     * Start a subscription payment.
     *
     * Refused here, before any request, unless TV_CONFIG.PAYMENTS_ENABLED is
     * true: at launch plans are granted by hand after an offline payment, and
     * nothing in the browser may start a checkout. The edge functions refuse
     * too (PAYMENTS_OFF); this just says so without a round trip.
     *
     * AzamPay is the gateway. Its MNO flow is a PUSH, not a redirect: we send
     * the phone number and the amount, the handset gets a USSD prompt, and the
     * person approves it there. So there is no redirect_url in the reply and
     * nothing to navigate to — the caller polls getOrder() instead. The reply's
     * `environment` ('sandbox' or 'live') is passed through, null if absent.
     *
     * Pesapal is still deployed and still works; pass {gateway:'pesapal'} to
     * use it.
     */
    startCheckout: function (opts) {
      opts = opts || {};
      if (!paymentsEnabled()) {
        return Promise.reject(codedError(
          'PAYMENTS_OFF',
          'Online payments are not switched on yet. Contact us to upgrade.'
        ));
      }
      var pesapal = (opts.gateway || 'azampay') === 'pesapal';
      var fn = pesapal ? 'pesapal-checkout' : 'azampay-checkout';
      var body = {
        plan_type: opts.plan_type,
        billing_period: opts.billing_period || 'monthly',
      };
      if (pesapal) {
        body.return_url = window.location.origin + '/payment-return.html';
      } else {
        /* The edge function re-validates both of these. Sending them raw and
           letting one place own the rules beats two half-implementations. */
        body.phone = opts.phone;
        body.provider = opts.provider;
      }
      return invokeFunction(fn, body, 'Could not start the payment.').then(function (data) {
        if (data && typeof data === 'object' && !('environment' in data)) data.environment = null;
        return data;
      });
    },

    /** The order a return page is waiting on. Polled until the IPN lands. */
    getOrder: function (merchantReference) {
      return db
        .from('subscription_orders')
        .select('*')
        .eq('merchant_reference', merchantReference)
        .maybeSingle()
        .then(one);
    },

    /* ---- SMS to tenants ------------------------------------------------
       Real messages through the Mmoja Africa gateway, as distinct from
       remindTenant() in tv-actions.js, which opens the landlord's own
       WhatsApp or SMS app. Those cost nothing and need nobody's credentials,
       but they only work while the landlord is holding their phone — which is
       exactly wrong for "tell everyone whose rent falls due today".

       Nothing here holds the gateway password. The browser queues, the
       sms-send edge function sends. -------------------------------------- */

    /** The landlord's switches, or null before they have any. */
    getSmsSettings: function () {
      return db.from('sms_settings').select('*').maybeSingle().then(one);
    },

    saveSmsSettings: function (patch) {
      return db.auth.getUser().then(function (res) {
        var uid = res && res.data && res.data.user && res.data.user.id;
        if (!uid) throw new Error('Sign in again and try once more.');
        var row = Object.assign({ landlord_id: uid }, patch, {
          updated_at: new Date().toISOString(),
        });
        return after(db.from('sms_settings').upsert(row).select().then(one));
      });
    },

    /** The five editable messages, keyed by kind. */
    getSmsTemplates: function () {
      return fetchAll(function () {
        return db.from('sms_templates').select('*').order('kind').order('id');
      });
    },

    saveSmsTemplate: function (kind, patch) {
      return db.auth.getUser().then(function (res) {
        var uid = res && res.data && res.data.user && res.data.user.id;
        if (!uid) throw new Error('Sign in again and try once more.');
        var row = Object.assign(
          { landlord_id: uid, kind: kind },
          patch,
          { updated_at: new Date().toISOString() }
        );
        return after(
          db.from('sms_templates')
            .upsert(row, { onConflict: 'landlord_id,kind' })
            .select()
            .then(one)
        );
      });
    },

    /**
     * Send one now.
     *
     * kind 'announcement' carries its own text; every other kind renders the
     * landlord's own template server-side, where the tenant's details already
     * are. The browser never supplies the phone number — a client that could
     * name the recipient could text anyone in the country on the landlord's
     * credit. A refusal arrives as the function's own sentence (SMS_QUOTA,
     * SMS_NUMBER, SMS_OFF …).
     */
    sendSms: function (opts) {
      opts = opts || {};
      var body = { tenant_id: opts.tenant_id, kind: opts.kind };
      if (opts.message) body.message = opts.message;
      /* A utility_bill text names its bill, so the server words the share from
         that bill rather than guessing the tenant's newest one. vars are only
         hints; sms-send recomputes every figure it can and caps the rest. */
      if (opts.bill_id) body.bill_id = opts.bill_id;
      if (opts.vars) body.vars = opts.vars;
      return invokeFunction('sms-send', body, 'Could not send.');
    },

    /** What was said, to whom, and whether it arrived. Read-only by policy.
        Newest first, `limit` rows (50 unless asked for more). */
    getSmsLog: function (limit) {
      return fetchAll(function () {
        return db.from('sms_messages').select('*')
          .order('queued_at', { ascending: false })
          .order('id', { ascending: false });
      }, limit || 50);
    },

    /* ---- demo data ---- */
    seedDemoData: function () {
      return after(db.rpc('seed_demo_data').then(one));
    },
    resetMyData: function () {
      return after(db.rpc('reset_my_data').then(one));
    },
  };

  /* Every call above reports failure the same way: a rejected promise whose
     error has been through normalizeError(), even when the failure was a
     synchronous throw. */
  function guarded(fn) {
    return function () {
      try {
        var out = fn.apply(this, arguments);
        if (out && typeof out.then === 'function') {
          return out.then(null, function (err) {
            throw normalizeError(err);
          });
        }
        return out;
      } catch (err) {
        return Promise.reject(normalizeError(err));
      }
    };
  }

  Object.keys(api).forEach(function (name) {
    if (typeof api[name] === 'function') api[name] = guarded(api[name]);
  });

  /* ---------------------------------------------------------------------
     Utility bill splitting — ported from utility_service.dart
     --------------------------------------------------------------------- */
  function splitEqually(total, tenantIds) {
    var out = {};
    if (!tenantIds.length) return out;
    var each = Math.round((Number(total) / tenantIds.length) * 100) / 100;
    tenantIds.forEach(function (id) {
      out[id] = each;
    });
    /* Put any rounding remainder on the first tenant so the parts sum exactly
       to the bill — otherwise the split silently loses or invents shillings. */
    var sum = each * tenantIds.length;
    if (sum !== Number(total)) {
      out[tenantIds[0]] = Math.round((out[tenantIds[0]] + (Number(total) - sum)) * 100) / 100;
    }
    return out;
  }

  function billStatus(bill) {
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    var ids = Object.keys(amounts);
    var settled = ids.filter(function (id) {
      return paid[id];
    });
    if (!ids.length) return 'pending';
    if (settled.length === ids.length) return 'settled';
    return settled.length ? 'partial' : 'pending';
  }

  function billOutstanding(bill) {
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    return Object.keys(amounts).reduce(function (s, id) {
      return paid[id] ? s : s + Number(amounts[id] || 0);
    }, 0);
  }

  window.TVData = Object.assign(api, {
    load: load,
    invalidate: invalidate,
    summary: summary,
    peek: function () {
      return cache;
    },

    /* derived, exported so pages and tests can use them directly */
    expectedRent: expectedRent,
    totalPaid: totalPaid,
    rentPaid: totalPaid,
    depositPaid: depositPaid,
    otherPaid: otherPaid,
    settledCredit: settledCredit,
    accrualEnd: accrualEnd,
    balanceDue: balanceDue,
    nextDueDate: nextDueDate,
    /* The same date under the name the UI uses for it. */
    paidThrough: nextDueDate,
    monthsPaidCount: monthsPaidCount,
    dueDayOf: dueDayOf,
    effectiveDueDay: effectiveDueDay,
    paymentStatusBadge: paymentStatusBadge,
    daysLate: daysLate,
    decorateTenant: decorateTenant,

    splitEqually: splitEqually,
    billStatus: billStatus,
    billOutstanding: billOutstanding,

    parseDate: parseDate,
    toDateInput: toDateInput,
    daysBetween: daysBetween,

    /* plans, errors, paging */
    effectivePlan: effectivePlan,
    planLimits: planLimits,
    paymentsEnabled: paymentsEnabled,
    errorInfo: errorInfo,
    normalizeError: normalizeError,
    fetchAll: fetchAll,
  });
})();
