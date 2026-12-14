/* Utilities — utility types and split bills.

   Ported from house_utilities_screen.dart + split_bill_dialog.dart +
   add_utility_type_dialog.dart in the legacy app. The real feature lives in
   utility_types + utility_bills (migration 0003).

   A bill is stored exactly as it always was — tenant id → share and tenant
   id → paid flag, two jsonb maps — but the shares now follow the utility
   type's billing mode. lib/src/screens/utilities_screen.dart follows the same
   rules, so a bill raised on either side splits the same way:

     equalSplit       total ÷ tenants, rounded down; the shillings left over go
                      one each to the first tenants in room order
     fixedPerTenant   every tenant on the bill owes the same amount (the type's
                      default_amount); the total is that amount × tenants
     customPerTenant  the landlord types each share; the total is their sum
     optInOnly        nobody is ticked to start with; the total is split
                      equally between the tenants the landlord ticks

   In every mode a tenant can be unticked, every share is a whole number of
   shillings above zero, and the shares add up exactly to the total — the
   database refuses anything else (migration 0023). */
(function () {
  'use strict';

  var U = window.TVUI;

  /* =================================================================== */
  /* 1. Split rules — pure functions: no DOM, no network. Exported as     */
  /*    window.TVUtilitySplit so they can be checked on their own.        */
  /* =================================================================== */

  /* total_amount is numeric(14,2): twelve whole digits. */
  var MAX_AMOUNT = 999999999999;

  var BILLING_MODES = [
    { value: 'equalSplit', label: 'Split equally between tenants' },
    { value: 'fixedPerTenant', label: 'Fixed amount per tenant' },
    { value: 'customPerTenant', label: 'I set each tenant’s share' },
    { value: 'optInOnly', label: 'Only tenants who opt in' },
  ];

  function knownMode(mode) {
    return BILLING_MODES.some(function (m) { return m.value === mode; }) ? mode : 'equalSplit';
  }

  /** 1234567 -> "1,234,567". Done by hand so it reads the same everywhere. */
  function fmtAmount(n) {
    if (n == null || n === '' || typeof n !== 'number' || !isFinite(n)) return '';
    var abs = Math.abs(n);
    var whole = Math.floor(abs);
    var out = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (abs !== whole) out += '.' + (String(abs).split('.')[1] || '');
    return (n < 0 ? '-' : '') + out;
  }

  function tzsText(n) {
    return 'TZS ' + fmtAmount(n);
  }

  var MONEY_HINT = (U && U.MONEY_HINT) || 'Enter the amount in shillings, e.g. 15,000';

  /**
   * What the landlord typed, as shillings — through the shared money parser
   * (TVUI.parseMoney) so every amount box in the app accepts the same text.
   * The fallback below behaves identically, for a page or test without it.
   *   ''                          -> null  (nothing entered)
   *   '100,000' '1 500 000'       -> 100000, 1500000
   *   '5000.00' / '33333.5'       -> 5000 / 33333.5 (not whole: refused later)
   *   '15k' 'TZS 500' '-5' '15.000' -> NaN (refused, never stripped to digits)
   */
  function parseShillings(raw) {
    if (U && typeof U.parseMoney === 'function') return U.parseMoney(raw);
    if (raw == null) return null;
    if (typeof raw === 'number') return isFinite(raw) ? raw : NaN;
    var text = String(raw).trim();
    if (text === '') return null;
    if (/[^\d\s,.]/.test(text)) return NaN;
    var compact = text.replace(/[\s,]/g, '');
    var m = compact.match(/^(\d*)(?:\.(\d{0,2}))?$/);
    if (!m || !(m[1] || m[2])) return NaN;
    return Number(compact);
  }

  /** Why an amount cannot be saved, or null when it can. */
  function amountProblem(v) {
    if (v == null || v === '') return 'Enter an amount.';
    if (typeof v !== 'number' || isNaN(v)) return MONEY_HINT + '.';
    if (v <= 0) return 'Must be more than zero.';
    if (Math.floor(v) !== v) return 'Whole shillings only.';
    if (v > MAX_AMOUNT) return 'That amount is too large.';
    return null;
  }

  /**
   * total ÷ n rounded down; the remainder goes +1 TZS to the first k ids.
   * `ids` must already be in room order — that order decides who gets the
   * spare shillings, so both apps have to sort the same way.
   */
  function equalSplit(total, ids) {
    var out = {};
    var n = ids.length;
    if (!n) return out;
    var t = Math.floor(Number(total));
    if (!(t >= 0)) t = 0;
    var base = Math.floor(t / n);
    var spare = t - base * n;
    ids.forEach(function (id, i) {
      out[id] = base + (i < spare ? 1 : 0);
    });
    return out;
  }

  /**
   * Work out a bill from what the landlord entered, and say whether it can be
   * saved.
   *
   *   mode   a billing mode
   *   ids    the ticked tenants, in room order
   *   input  { total, perTenant, shares: {id: amount} } — parsed amounts;
   *          total is read for equalSplit / optInOnly, perTenant for
   *          fixedPerTenant, shares for everything except fixedPerTenant
   *
   * Returns { ok, amounts, total, sum, diff, shareErrors, fieldErrors, error }.
   * `amounts` and `total` are what gets stored.
   */
  function buildSplit(mode, ids, input) {
    input = input || {};
    mode = knownMode(mode);
    var out = {
      ok: false, mode: mode, amounts: {}, total: 0, sum: 0, diff: 0,
      shareErrors: {}, fieldErrors: {}, error: null,
    };

    if (mode === 'fixedPerTenant') {
      var each = input.perTenant;
      var eachProblem = amountProblem(each);
      if (eachProblem) out.fieldErrors.perTenant = eachProblem;
      ids.forEach(function (id) { out.amounts[id] = eachProblem ? 0 : each; });
      out.sum = out.total = eachProblem ? 0 : each * ids.length;
    } else {
      var shares = input.shares || {};
      ids.forEach(function (id) {
        var v = shares[id];
        var problem = amountProblem(v);
        if (problem) out.shareErrors[id] = problem;
        out.amounts[id] = typeof v === 'number' && isFinite(v) ? v : 0;
        out.sum += out.amounts[id];
      });
      if (mode === 'customPerTenant') {
        out.total = out.sum;
      } else {
        var totalProblem = amountProblem(input.total);
        if (totalProblem) out.fieldErrors.total = totalProblem;
        out.total = totalProblem ? 0 : input.total;
      }
    }
    out.diff = out.sum - out.total;

    var badShares = Object.keys(out.shareErrors).length;
    if (!ids.length) {
      out.error = 'Tick at least one tenant to put on this bill.';
    } else if (out.fieldErrors.total) {
      out.error = 'Bill total: ' + out.fieldErrors.total;
    } else if (out.fieldErrors.perTenant) {
      out.error = 'Amount per tenant: ' + out.fieldErrors.perTenant;
    } else if (badShares) {
      out.error = (badShares === 1 ? 'One share needs' : badShares + ' shares need') +
        ' fixing: every share must be a whole number of shillings above zero.';
    } else if (out.total > MAX_AMOUNT) {
      out.error = 'That total is too large.';
    } else if (out.diff !== 0) {
      out.error = 'The shares add up to ' + tzsText(out.sum) + ', ' +
        tzsText(Math.abs(out.diff)) + (out.diff < 0 ? ' short of' : ' over') +
        ' the ' + tzsText(out.total) + ' total.';
    }
    out.ok = !out.error;
    return out;
  }

  /** "A2" before "A10"; digit runs compare as numbers, letters ignore case. */
  function naturalCompare(a, b) {
    var xa = String(a).toLowerCase().match(/\d+|\D+/g) || [];
    var xb = String(b).toLowerCase().match(/\d+|\D+/g) || [];
    for (var i = 0; i < Math.min(xa.length, xb.length); i++) {
      var pa = xa[i];
      var pb = xb[i];
      if (pa === pb) continue;
      if (/^\d/.test(pa) && /^\d/.test(pb)) {
        var d = Number(pa) - Number(pb);
        if (d) return d < 0 ? -1 : 1;
        return pa.length < pb.length ? -1 : 1;   /* "01" before "1" */
      }
      return pa < pb ? -1 : 1;
    }
    return xa.length - xb.length;
  }

  /** Room order: by room number, tenants with no room last, then name, then id. */
  function compareByRoom(a, b) {
    var ra = a.room || '';
    var rb = b.room || '';
    if (ra && !rb) return -1;
    if (!ra && rb) return 1;
    var c = ra === rb ? 0 : naturalCompare(ra, rb);
    if (c) return c;
    var na = String(a.name || '').toLowerCase();
    var nb = String(b.name || '').toLowerCase();
    if (na !== nb) return na < nb ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  function roomOf(t) {
    var r = t && t.roomNumber;
    return r == null || r === '—' || r === '-' ? '' : String(r).trim();
  }

  /* 'YYYY-MM-DD' parsed by hand into a LOCAL date: new Date('2026-11-01') is
     UTC midnight, which is the previous day anywhere west of Greenwich. */
  function ymd(value) {
    if (!value) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    var m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** The stored month: always the 1st, from local date parts (never toISOString). */
  function monthValue(year, monthIndex) {
    var d = new Date(year, monthIndex, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-01';
  }

  /** 'YYYY-MM' — how two bills are compared, whatever day a legacy row holds. */
  function monthKey(value) {
    var d = ymd(value);
    return d ? d.getFullYear() + '-' + pad2(d.getMonth() + 1) : '';
  }

  /* 'overdue' and 'grace_period' are legacy statuses for people who still
     live there; only vacated and evicted tenants have moved out. */
  function isCurrentTenant(t) {
    return t.status !== 'vacated' && t.status !== 'evicted';
  }

  /** Did this tenancy overlap the bill month? Moved-out tenants count too. */
  function livedThere(t, month) {
    var d = ymd(month);
    if (!d) return false;
    var first = new Date(d.getFullYear(), d.getMonth(), 1);
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    var start = ymd(t.start_date);
    if (!start || start > last) return false;
    if (isCurrentTenant(t)) return true;
    var end = ymd(t.lease_end_date);
    return !!end && end >= first;
  }

  /** Everyone who lived in the house during the month, in room order. */
  function tenantsForMonth(tenants, houseId, month) {
    return (tenants || [])
      .filter(function (t) { return t.house_id === houseId && livedThere(t, month); })
      .map(function (t) { return { t: t, id: t.id, room: roomOf(t), name: t.fullName || '' }; })
      .sort(compareByRoom)
      .map(function (x) { return x.t; });
  }

  window.TVUtilitySplit = {
    MAX_AMOUNT: MAX_AMOUNT,
    parseShillings: parseShillings,
    amountProblem: amountProblem,
    equalSplit: equalSplit,
    buildSplit: buildSplit,
    naturalCompare: naturalCompare,
    compareByRoom: compareByRoom,
    monthValue: monthValue,
    monthKey: monthKey,
    livedThere: livedThere,
    tenantsForMonth: tenantsForMonth,
    fmtAmount: fmtAmount,
  };

  /* =================================================================== */
  /* 2. Page state                                                        */
  /* =================================================================== */
  var types = [];
  var bills = [];
  var status = 'loading';          /* 'loading' | 'ready' | 'error' */
  var loadError = null;
  var loadSeq = 0;
  var houseFilter = new URLSearchParams(location.search).get('house') || '';
  var tab = 'bills';
  var query = '';

  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  var SMS_KIND = 'utility_bill';
  /* Refusals that apply to every tenant still to go, so sending stops there. */
  var SMS_STOP = { SMS_OFF: 1, SMS_QUOTA: 1, SMS_PLAN: 1, TOO_MANY: 1 };

  /* Under each bill: what the landlord does in this mode. */
  var MODE_HINTS = {
    equalSplit:
      'Enter the bill total. It is split equally between the ticked tenants, and any ' +
      'shillings left over go one each to the first rooms. You can still adjust a share.',
    fixedPerTenant:
      'Each ticked tenant owes the same amount. The total is worked out for you.',
    customPerTenant:
      'Type what each ticked tenant owes. The total is the sum of the shares.',
    optInOnly:
      'Tick the tenants who use this, then enter the total. It is split equally between them.',
  };

  /* Under "How it splits" on the utility type form. */
  var TYPE_HINTS = {
    equalSplit: 'Each month you enter the bill total; it is split equally between the tenants on it.',
    fixedPerTenant: 'Every tenant on a bill owes the same set amount, entered below.',
    customPerTenant: 'On each bill you type every tenant’s share; the total is the sum.',
    optInOnly: 'On each bill you tick who uses it; the total is split equally between them.',
  };

  function modeLabel(value) {
    var found = BILLING_MODES.find(function (m) { return m.value === value; });
    return found ? found.label : String(value || '');
  }

  /* =================================================================== */
  /* 3. Data — straight to Supabase (window.TVDB)                         */
  /* =================================================================== */
  function db() {
    if (!window.TVDB) throw new Error(window.TV_DB_ERROR || 'No database connection.');
    return window.TVDB;
  }

  /* PostgREST hands back 1,000 rows per request at most; keep asking until
     the count is reached so a long history is never silently cut short. */
  var PAGE = 1000;
  function loadAll(table, orderCol, ascending) {
    var rows = [];
    function next(from, expected) {
      return db().from(table)
        .select('*', from === 0 ? { count: 'exact' } : undefined)
        .order(orderCol, { ascending: ascending })
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)
        .then(function (res) {
          if (res.error) throw res.error;
          var got = res.data || [];
          var total = from === 0 && typeof res.count === 'number' ? res.count : expected;
          rows = rows.concat(got);
          if (!got.length) return rows;
          if (typeof total === 'number' ? rows.length < total : got.length === PAGE) {
            return next(from + got.length, total);
          }
          return rows;
        });
    }
    return Promise.resolve().then(function () { return next(0, null); });
  }

  function fetchBill(id) {
    return db().from('utility_bills').select('*').eq('id', id).maybeSingle()
      .then(function (res) {
        if (res.error) throw res.error;
        return res.data || null;
      });
  }

  function isMissingRpc(err) {
    return !!err && (err.code === 'PGRST202' ||
      /could not find the function/i.test(err.message || ''));
  }
  function isUniqueViolation(err) {
    return !!err && (err.code === '23505' || /duplicate key value/i.test(err.message || ''));
  }

  /**
   * Flip ONE tenant's paid flag. set_utility_share_paid (migration 0023) does
   * it atomically on the server, so two people marking shares at once can
   * never undo each other.
   *
   * Until that migration is applied the RPC does not exist (PGRST202), and the
   * old whole-map update is the only way. Even then it re-reads the bill
   * first and only writes if nobody changed it in between.
   */
  function setSharePaid(billId, tenantId, paid) {
    return Promise.resolve()
      .then(function () {
        return db().rpc('set_utility_share_paid', {
          p_bill_id: billId, p_tenant_id: tenantId, p_paid: !!paid,
        });
      })
      .then(function (res) {
        if (!res.error) {
          var row = Array.isArray(res.data) ? res.data[0] : res.data;
          return row && row.id ? row : fetchBill(billId);
        }
        if (isMissingRpc(res.error)) return setSharePaidByUpdate(billId, tenantId, paid, 0);
        throw res.error;
      });
  }

  function setSharePaidByUpdate(billId, tenantId, paid, attempt) {
    return fetchBill(billId).then(function (row) {
      if (!row) throw new Error('This bill has been deleted.');
      if (!Object.prototype.hasOwnProperty.call(row.tenant_amounts || {}, tenantId)) {
        throw new Error('That tenant is no longer on this bill.');
      }
      var map = Object.assign({}, row.tenant_paid_status || {});
      map[tenantId] = !!paid;
      return sameVersion(
        db().from('utility_bills').update({ tenant_paid_status: map }).eq('id', billId),
        row
      )
        .select()
        .then(function (res) {
          if (res.error) throw res.error;
          if (res.data && res.data.length) return res.data[0];
          if (attempt < 2) return setSharePaidByUpdate(billId, tenantId, paid, attempt + 1);
          throw new Error('This bill was changed somewhere else at the same moment. Try again.');
        });
    });
  }

  /** Is there already a bill for this utility and month? Asks the server,
      because the phone app may have raised one since this page loaded. */
  function findDuplicate(type, month) {
    var key = monthKey(month);
    var local = bills.filter(function (b) {
      return b.utility_type_id === type.id && monthKey(b.month) === key;
    })[0] || null;
    var d = ymd(month);
    return Promise.resolve()
      .then(function () {
        return db().from('utility_bills').select('*')
          .eq('utility_type_id', type.id)
          .gte('month', month)
          .lt('month', monthValue(d.getFullYear(), d.getMonth() + 1))
          .order('created_at', { ascending: true })
          .limit(1);
      })
      .then(function (res) {
        if (res.error) throw res.error;
        var found = (res.data && res.data[0]) || null;
        if (found) upsertBill(found);
        return found;
      })
      .catch(function () { return local; });
  }

  /* =================================================================== */
  /* 4. Errors                                                            */
  /* =================================================================== */

  /** {code, message} with any 'CODE: ' prefix taken off the sentence. */
  function errorInfo(err) {
    var info = null;
    if (window.TVData && typeof TVData.errorInfo === 'function') {
      try { info = TVData.errorInfo(err); } catch (e) { info = null; }
    }
    if (!info || !info.message) {
      var friendly = window.TVPage ? TVPage.friendly(err) : err;
      var msg = (friendly && friendly.message) || (typeof err === 'string' ? err : '') ||
        'Something went wrong. Try again.';
      var m = /^([A-Z][A-Z_]+):\s*([\s\S]+)$/.exec(msg);
      info = m ? { code: m[1], message: m[2] } : { code: (err && err.code) || '', message: msg };
    }
    return info;
  }

  /** An Error a dialog can show as it is. TVData.errorInfo words everything
      else (INVALID: from the 0023 checks, 23514, network, session…). */
  function asError(err, duplicateMessage) {
    if (duplicateMessage && isUniqueViolation(err)) return new Error(duplicateMessage);
    if (err && err.code === '23503') {
      /* On an insert this means the utility type or property went away. */
      return new Error('Something this refers to was deleted meanwhile. Refresh the page and try again.');
    }
    return new Error(errorInfo(err).message);
  }

  function toastError(label, err) {
    TVAlert.toast({ label: label, message: errorInfo(err).message, onDismiss: false });
  }

  /* TVUI.modal calls onSubmit inside its busy() task, so a synchronous throw
     escapes as an unhandled rejection and the dialog shows nothing. Every
     onSubmit here goes through this, turning a throw into a rejection the
     dialog does display. */
  function guarded(fn) {
    return function (values, api) {
      return Promise.resolve().then(function () { return fn(values, api); });
    };
  }

  /* .eq('updated_at', …) makes an update land only on the copy just read —
     if someone changed the row in between, nothing is written and the
     caller re-reads and tries again. */
  function sameVersion(q, row) {
    return row && row.updated_at ? q.eq('updated_at', row.updated_at) : q;
  }

  /* =================================================================== */
  /* 5. Lookups                                                           */
  /* =================================================================== */
  function data() {
    return TVPage.data;
  }

  function typeById(id) {
    return types.find(function (t) { return t.id === id; }) || null;
  }

  function billById(id) {
    return bills.find(function (b) { return b.id === id; }) || null;
  }

  /** Put a fresh row from the server into the list, in place. */
  function upsertBill(row) {
    if (!row || !row.id) return;
    var i = bills.findIndex(function (b) { return b.id === row.id; });
    if (i === -1) bills.push(row);
    else bills[i] = row;
  }

  /* TVData.load() leaves archived houses out of `houses`; their bills and
     utility types are still history worth showing. */
  function houseOf(id, d) {
    d = d || data();
    if (!d || !id) return null;
    if (d.houseById && d.houseById[id]) return d.houseById[id];
    return (d.archivedHouses || []).find(function (h) { return h.id === id; }) || null;
  }

  /** Properties a new bill or utility type can go on. */
  function liveHouses(d) {
    return ((d || data()).houses || []).filter(function (h) { return !h.archived_at; });
  }

  /** Archived properties, whichever way the data layer hands them over. */
  function archivedHouseList(d) {
    d = d || data();
    var list = (d.archivedHouses || []).slice();
    (d.houses || []).forEach(function (h) {
      if (h.archived_at && !list.some(function (x) { return x.id === h.id; })) list.push(h);
    });
    return list;
  }

  function isLiveHouse(id, d) {
    return liveHouses(d).some(function (h) { return h.id === id; });
  }

  function houseName(id, d) {
    var h = houseOf(id, d);
    if (!h) return 'Unknown property';
    return h.name + (isLiveHouse(id, d) ? '' : ' (archived)');
  }

  function paidIds(bill) {
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    return Object.keys(amounts).filter(function (id) { return paid[id] === true; });
  }

  function shareSum(bill) {
    var amounts = bill.tenant_amounts || {};
    return Object.keys(amounts).reduce(function (s, id) { return s + Number(amounts[id] || 0); }, 0);
  }

  /** What is wrong with a bill saved before the checks existed, or null. */
  function billProblem(bill) {
    var amounts = bill.tenant_amounts || {};
    var ids = Object.keys(amounts);
    if (!ids.length) return 'Nobody is on this bill — edit it to add tenants.';
    if (ids.some(function (id) { return !(Number(amounts[id]) > 0); }) ||
        Math.abs(shareSum(bill) - Number(bill.total_amount || 0)) > 0.004) {
      return 'The shares on this bill don’t add up to its total — edit it to fix them.';
    }
    return null;
  }

  /* JSON keys are free text: never let one reach Object.prototype. */
  function tenantOf(id, d) {
    var map = (d || data()).tenantById || {};
    return Object.prototype.hasOwnProperty.call(map, id) ? map[id] : null;
  }

  function statusText(bill) {
    var s = TVData.billStatus(bill);
    return s === 'settled' ? 'Settled' : s === 'partial' ? 'Part paid' : 'Unpaid';
  }

  function longMonth(value) {
    var d = ymd(value);
    return d ? MONTH_NAMES[d.getMonth()] + ' ' + d.getFullYear() : '';
  }

  /** "moved in 3 Nov 2026 · moved out 20 Nov 2026" — whatever applies. */
  function tenancyNote(t, month) {
    var notes = [];
    var first = ymd(month);
    first = first ? new Date(first.getFullYear(), first.getMonth(), 1) : null;
    var start = ymd(t.start_date);
    if (start && first && start >= first) notes.push('moved in ' + U.date(start));
    if (!isCurrentTenant(t)) {
      var end = ymd(t.lease_end_date);
      notes.push(end ? 'moved out ' + U.date(end) : 'moved out');
    }
    return notes.join(' · ');
  }

  /** One display row per tenant: who, which room, what the tenancy did. */
  function personRow(id, t, month) {
    return {
      id: id,
      tenant: t || null,
      name: t ? t.fullName || 'Unnamed tenant' : 'Former tenant',
      room: t ? roomOf(t) : '',
      movedOut: t ? !isCurrentTenant(t) : true,
      note: t ? tenancyNote(t, month) : 'no longer on file',
    };
  }

  /* A share whose tenant is no longer on file cannot be saved again: the
     database only accepts shares for tenants of the bill's property (0023). */
  var GONE_NOTE = 'no longer on file, so this share can’t stay on the bill';

  /** A bill's tenants with their share and flag, in room order. */
  function billEntries(bill, d) {
    d = d || data();
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    return Object.keys(amounts)
      .map(function (id) {
        var row = personRow(id, tenantOf(id, d), bill.month);
        row.amount = Number(amounts[id] || 0);
        row.paid = paid[id] === true;
        return row;
      })
      .sort(compareByRoom);
  }

  function roomText(room) {
    return room ? 'Room ' + room : 'No room on file';
  }

  /* An inline style beats `.list-row .tail span{display:block}`, which would
     otherwise stretch a pill into a bar. */
  function inlinePill(tone, text) {
    return '<span class="pill ' + tone + '" style="display:inline-flex">' + U.esc(text) + '</span>';
  }

  function iconFor(name) {
    return /electric|umeme|luku|tanesco|power/i.test(name || '') ? 'zap' : 'droplet';
  }

  /* =================================================================== */
  /* 6. Rendering                                                         */
  /* =================================================================== */
  function stat(iconName, label, value, meta, cls) {
    return (
      '<div class="stat ' + (cls || '') + '">' +
        '<div class="head"><span class="ico">' + U.icon(iconName) + '</span>' +
        '<span class="label">' + U.esc(label) + '</span></div>' +
        '<p class="value">' + value + '</p>' +
        '<p class="meta">' + U.esc(meta) + '</p>' +
      '</div>'
    );
  }

  function skeletonStat() {
    return (
      '<div class="stat"><div class="head"><span class="sk w-40"></span></div>' +
      '<p class="value"><span class="sk w-60" style="height:22px"></span></p>' +
      '<p class="meta"><span class="sk w-80"></span></p></div>'
    );
  }

  function skeletonList(rows) {
    var html = '';
    for (var i = 0; i < rows; i++) {
      html +=
        '<div class="list-row"><span class="lead"></span>' +
        '<span class="body"><span class="sk w-40"></span>' +
        '<span class="sk w-60" style="margin-top:8px"></span></span>' +
        '<span class="tail" style="width:90px"><span class="sk w-80"></span></span></div>';
    }
    return html;
  }

  function scopedBills() {
    return houseFilter ? bills.filter(function (b) { return b.house_id === houseFilter; }) : bills;
  }

  function scopedTypes() {
    return houseFilter ? types.filter(function (t) { return t.house_id === houseFilter; }) : types;
  }

  function billMatches(b, d) {
    if (!query) return true;
    var names = Object.keys(b.tenant_amounts || {}).map(function (id) {
      var t = tenantOf(id, d);
      return t ? t.fullName : '';
    }).join(' ');
    return U.matches(b, query, [
      'utility_type_name', 'notes',
      function () { return houseName(b.house_id, d); },
      function () { return U.monthLabel(b.month) + ' ' + longMonth(b.month); },
      function () { return statusText(b); },
      function () { return names; },
    ]);
  }

  function typeMatches(t, d) {
    if (!query) return true;
    return U.matches(t, query, [
      'name',
      function () { return houseName(t.house_id, d); },
      function () { return modeLabel(t.billing_type); },
    ]);
  }

  function visibleBills(d) {
    return scopedBills().filter(function (b) { return billMatches(b, d); });
  }

  function visibleTypes(d) {
    return scopedTypes().filter(function (t) { return typeMatches(t, d); });
  }

  function render() {
    var d = data();
    if (!d) return;

    renderScope(d);

    if (status !== 'ready') {
      renderNotReady();
      return;
    }

    var scoped = scopedBills();
    var outstanding = scoped.reduce(function (s, b) { return s + TVData.billOutstanding(b); }, 0);
    var billed = scoped.reduce(function (s, b) { return s + Number(b.total_amount || 0); }, 0);
    var settled = scoped.filter(function (b) { return TVData.billStatus(b) === 'settled'; });
    var scopedTypeList = scopedTypes();
    var activeTypes = scopedTypeList.filter(function (t) { return t.is_active; });

    document.getElementById('pageSub').textContent = bills.length
      ? (houseFilter ? houseName(houseFilter, d) + ': ' : '') +
        scoped.length + (scoped.length === 1 ? ' bill' : ' bills') + ', ' +
        U.tzs(outstanding) + ' still to collect from tenants.'
      : 'Split a shared water or electricity bill between the tenants in a house.';

    document.getElementById('stats').removeAttribute('aria-busy');
    document.getElementById('stats').innerHTML = [
      stat('droplet', 'Bills raised', scoped.length, settled.length + ' fully settled'),
      stat('wallet', 'Total billed', U.tzsMarkup(billed),
        houseFilter ? 'For this property' : 'Across all utility bills'),
      stat('clock', 'Outstanding', U.tzsMarkup(outstanding),
        outstanding ? 'Still to collect from tenants' : 'Everything collected',
        outstanding ? 'is-danger' : 'is-ok'),
      stat('zap', 'Utility types', scopedTypeList.length,
        scopedTypeList.length
          ? activeTypes.length + ' in use' + (houseFilter ? ' for this property' : ' across your properties')
          : houseFilter ? 'None for this property yet' : 'None defined yet'),
    ].join('');

    renderBills(d);
    renderTypes(d);
  }

  /** The property filter sits above both tabs, so it is never a hidden filter. */
  function renderScope(d) {
    var house = houseFilter ? houseOf(houseFilter, d) : null;
    if (houseFilter && !house) houseFilter = '';
    document.getElementById('houseFilterLabel').textContent =
      houseFilter ? houseName(houseFilter, d) : 'All properties';
    document.getElementById('scopeHint').textContent = houseFilter
      ? 'Bills, utility types and the totals below are for this property only.'
      : 'Showing bills and utility types for every property.';
    var clear = document.getElementById('clearHouseBtn');
    clear.hidden = !houseFilter;
  }

  function renderNotReady() {
    var statsEl = document.getElementById('stats');
    var listEl = document.getElementById('billList');
    var typeBody = document.getElementById('typeRows');

    if (status === 'loading') {
      document.getElementById('pageSub').textContent = 'Loading your utility bills…';
      statsEl.setAttribute('aria-busy', 'true');
      statsEl.innerHTML = skeletonStat() + skeletonStat() + skeletonStat() + skeletonStat();
      listEl.setAttribute('aria-busy', 'true');
      listEl.innerHTML = skeletonList(3);
      U.skeletonRows(typeBody, 6, 3);
      document.getElementById('billHint').textContent = '';
      document.getElementById('typeHint').textContent = '';
      return;
    }

    /* status === 'error' — say so where the content would be, with Retry. */
    document.getElementById('pageSub').textContent = 'Your utility bills could not be loaded.';
    statsEl.removeAttribute('aria-busy');
    statsEl.innerHTML = [
      stat('droplet', 'Bills raised', '—', 'Not loaded'),
      stat('wallet', 'Total billed', '—', 'Not loaded'),
      stat('clock', 'Outstanding', '—', 'Not loaded'),
      stat('zap', 'Utility types', '—', 'Not loaded'),
    ].join('');
    listEl.removeAttribute('aria-busy');
    listEl.innerHTML = '';
    var wrap = U.el('<div style="padding:var(--s6) var(--s5)"></div>');
    listEl.appendChild(wrap);
    TVAlert.error(wrap, {
      label: 'Could not load your bills',
      message: errorInfo(loadError).message,
      onRetry: function () { return refresh(); },
      onDismiss: false,
    });

    typeBody.innerHTML = '';
    var tr = U.el('<tr><td colspan="6" style="padding:var(--s6) var(--s5)"></td></tr>');
    typeBody.appendChild(tr);
    TVAlert.error(tr.firstElementChild, {
      label: 'Could not load your utility types',
      message: errorInfo(loadError).message,
      onRetry: function () { return refresh(); },
      onDismiss: false,
    });
    document.getElementById('billHint').textContent = '';
    document.getElementById('typeHint').textContent = '';
  }

  /* ---- bills ---- */
  function renderBills(d) {
    var host = document.getElementById('billList');
    host.removeAttribute('aria-busy');
    var scoped = scopedBills();
    var visible = visibleBills(d);

    document.getElementById('billHint').textContent = !scoped.length ? ''
      : visible.length === scoped.length
        ? scoped.length + (scoped.length === 1 ? ' bill' : ' bills')
        : visible.length + ' of ' + scoped.length + ' shown';

    if (!visible.length) {
      var billable = billableTypes(d).length > 0;
      if (scoped.length && query) {
        U.empty(host, {
          icon: 'search',
          title: 'Nothing matches',
          text: 'No bill matches “' + query + '”.',
          actionLabel: 'Clear search',
          onAction: clearSearch,
        });
      } else {
        U.empty(host, {
          icon: 'droplet',
          title: bills.length ? 'No bills for this property' : 'No utility bills yet',
          text: billable
            ? 'Raise a bill and Tenant Vision splits it between the tenants in that house.'
            : 'First add a utility type — water or electricity — then raise a bill against it.',
          actionLabel: billable ? 'New bill' : 'Add utility type',
          onAction: billable ? addBill : addType,
          secondaryLabel: houseFilter && bills.length ? 'Show all properties' : '',
          onSecondary: function () { setHouseFilter(''); },
        });
      }
      return;
    }

    host.innerHTML = visible.map(function (b) {
      var s = TVData.billStatus(b);
      var ids = Object.keys(b.tenant_amounts || {});
      var paidCount = paidIds(b).length;
      var fix = billProblem(b);

      return (
        '<div class="list-row" style="align-items:flex-start;flex-wrap:wrap">' +
          '<span class="lead">' + U.icon(iconFor(b.utility_type_name)) + '</span>' +
          '<span class="body">' +
            '<b>' + U.esc(b.utility_type_name) + ' &middot; ' + U.esc(U.monthLabel(b.month)) + '</b>' +
            '<span>' + U.esc(houseName(b.house_id, d)) + ' &middot; ' +
              paidCount + ' of ' + ids.length + (ids.length === 1 ? ' tenant' : ' tenants') + ' paid' +
              (b.notes ? ' &middot; ' + U.esc(b.notes) : '') + '</span>' +
            (fix ? '<span style="color:var(--warn)">' + U.esc(fix) + '</span>' : '') +
          '</span>' +
          '<span class="tail">' +
            '<b>' + U.money(b.total_amount) + '</b>' +
            '<span>' + inlinePill(s === 'settled' ? 'ok' : 'warn', statusText(b)) + '</span>' +
          '</span>' +
          '<span style="flex-basis:100%;display:flex;flex-wrap:wrap;gap:var(--s2);margin-top:var(--s3);padding-left:46px">' +
            '<button class="btn btn-secondary btn-sm" type="button" data-open="' + U.esc(b.id) + '">' +
              'Who owes what</button>' +
            '<button class="btn btn-ghost btn-sm" type="button" data-edit-bill="' + U.esc(b.id) + '">' +
              U.icon('edit') + 'Edit</button>' +
            '<button class="btn btn-ghost btn-sm" type="button" data-bill-menu="' + U.esc(b.id) + '" ' +
              'aria-label="More for ' + U.esc(b.utility_type_name + ' ' + U.monthLabel(b.month)) + '" ' +
              'aria-haspopup="menu">' + U.icon('more') + '</button>' +
          '</span>' +
        '</div>'
      );
    }).join('');
  }

  /* ---- types ---- */
  function renderTypes(d) {
    var body = document.getElementById('typeRows');
    var scoped = scopedTypes();
    var visible = visibleTypes(d);

    document.getElementById('typeHint').textContent = !scoped.length
      ? 'What you can bill for, per property'
      : visible.length === scoped.length
        ? scoped.length + (scoped.length === 1 ? ' utility type' : ' utility types')
        : visible.length + ' of ' + scoped.length + ' shown';

    if (!visible.length) {
      if (scoped.length && query) {
        U.emptyRow(body, 6, {
          icon: 'search',
          title: 'Nothing matches',
          text: 'No utility type matches “' + query + '”.',
          actionLabel: 'Clear search',
          onAction: clearSearch,
        });
      } else {
        U.emptyRow(body, 6, {
          icon: 'zap',
          title: houseFilter && types.length ? 'No utility types for this property' : 'No utility types yet',
          text: 'Define what you bill for — water, electricity, rubbish collection — and how it splits.',
          actionLabel: 'Add utility type',
          onAction: addType,
          secondaryLabel: houseFilter && types.length ? 'Show all properties' : '',
          onSecondary: function () { setHouseFilter(''); },
        });
      }
      return;
    }

    body.innerHTML = visible.map(function (t) {
      var perTenant = (t.billing_type === 'fixedPerTenant' || t.billing_type === 'customPerTenant') &&
        Number(t.default_amount) > 0;
      return (
        '<tr>' +
          '<td class="strong">' + U.esc(t.name) + '</td>' +
          '<td>' + U.esc(houseName(t.house_id, d)) + '</td>' +
          '<td>' + U.esc(modeLabel(t.billing_type)) + '</td>' +
          '<td class="num">' + (perTenant ? U.money(t.default_amount) : '—') + '</td>' +
          '<td>' + (t.is_active
            ? '<span class="pill ok">Active</span>'
            : '<span class="pill neutral">Inactive</span>') + '</td>' +
          '<td class="row-actions">' +
            '<button type="button" data-type-menu="' + U.esc(t.id) + '" aria-haspopup="menu" aria-label="Manage ' +
              U.esc(t.name) + '">' + U.icon('more') + '</button>' +
          '</td>' +
        '</tr>'
      );
    }).join('');
  }

  /* =================================================================== */
  /* 7. Loading                                                           */
  /* =================================================================== */
  function refresh() {
    var seq = ++loadSeq;
    if (status !== 'ready') {
      status = 'loading';
      render();
    }
    return Promise.all([
      loadAll('utility_types', 'name', true),
      loadAll('utility_bills', 'month', false),
    ])
      .then(function (parts) {
        if (seq !== loadSeq) return;
        types = parts[0];
        bills = parts[1];
        status = 'ready';
        loadError = null;
        render();
      })
      .catch(function (err) {
        if (seq !== loadSeq) return;
        console.error('[Tenant Vision] utilities failed to load', err);
        if (status === 'ready') {
          /* Keep what is on screen; it was right a moment ago. */
          toastError('Could not refresh', err);
        } else {
          status = 'error';
          loadError = err;
          render();
        }
      });
  }

  function ready() {
    return status === 'ready' && !!data();
  }

  function notReady() {
    TVAlert.toast({
      variant: 'info',
      label: status === 'error' ? 'Not loaded' : 'Still loading',
      message: status === 'error'
        ? 'Your bills did not load. Press Retry first.'
        : 'Your bills are still loading. Try again in a moment.',
      onDismiss: false,
    });
  }

  function setHouseFilter(id) {
    houseFilter = id || '';
    try {
      history.replaceState(null, '',
        location.pathname + (houseFilter ? '?house=' + encodeURIComponent(houseFilter) : ''));
    } catch (e) { /* file:// or a sandbox — the filter still works */ }
    render();
  }

  function clearSearch() {
    var box = document.getElementById('tvSearch');
    if (box) box.value = '';
    /* Through the same event the shell uses, so TVPage forgets the query too. */
    document.dispatchEvent(new CustomEvent('tv:search', { detail: { query: '' } }));
    query = '';
    render();
  }

  /* =================================================================== */
  /* 8. "Who owes what" — one tenant's flag at a time                     */
  /* =================================================================== */
  function showBill(billId) {
    var start = billById(billId);
    if (!start) return;
    var d = data();

    U.modal({
      wide: true,
      title: start.utility_type_name + ' — ' + U.monthLabel(start.month),
      subtitle: houseName(start.house_id, d),
      submitLabel: false,
      cancelLabel: 'Close',
      errorLabel: 'Could not change that',
      extraFoot:
        '<button class="btn btn-secondary" type="button" data-bm-sms>' + U.icon('send') +
          'Text tenants their share</button>' +
        '<button class="btn btn-secondary" type="button" data-bm-edit>' + U.icon('edit') +
          'Edit bill</button>' +
        '<span class="spacer"></span>',
      body:
        '<div id="bmSummary" style="margin-bottom:var(--s4)"></div>' +
        '<div class="list" id="bmRows" style="border:1px solid var(--border);border-radius:var(--r-md);overflow:hidden"></div>',
      onRender: function (form, api) {
        var modal = form.closest('.modal');
        var entries = [];

        function draw() {
          var bill = billById(billId) || start;
          entries = billEntries(bill, d);
          var total = Number(bill.total_amount || 0);
          var owed = TVData.billOutstanding(bill);

          var summary = form.querySelector('#bmSummary');
          summary.innerHTML =
            '<p style="font-size:13.5px;color:var(--text-2)">' +
              U.esc(U.tzs(total) + ' split between ' + entries.length +
                (entries.length === 1 ? ' tenant' : ' tenants') + '. ') +
              '<b style="color:var(--text)">' + U.esc(U.tzs(total - owed)) + '</b> collected, ' +
              '<b style="color:' + (owed ? 'var(--danger)' : 'var(--ok)') + '">' + U.esc(U.tzs(owed)) +
              '</b> still to collect.</p>';
          var problem = billProblem(bill);
          if (problem) {
            TVAlert.error(summary, {
              variant: 'warn',
              label: 'Check this bill',
              message: problem,
              onDismiss: false,
            });
          }

          form.querySelector('#bmRows').innerHTML = entries.length
            ? entries.map(function (e, i) {
                return (
                  '<div class="list-row" style="flex-wrap:wrap;gap:var(--s2) var(--s3);padding:var(--s3) var(--s4)">' +
                    '<span class="body" style="flex:1 1 170px">' +
                      '<b>' + U.esc(e.name) +
                        (e.movedOut && e.tenant
                          ? ' <span style="display:inline;font-size:12px;color:var(--text-3);font-weight:400">(moved out)</span>'
                          : '') + '</b>' +
                      '<span>' + U.esc(roomText(e.room) + (e.note ? ' · ' + e.note : '')) + '</span>' +
                    '</span>' +
                    '<span class="tail">' +
                      '<b>' + U.money(e.amount) + '</b>' +
                      '<span>' + inlinePill(e.paid ? 'ok' : 'warn', e.paid ? 'Paid' : 'Unpaid') + '</span>' +
                    '</span>' +
                    '<button class="btn btn-secondary btn-sm" type="button" data-pay="' + i + '" ' +
                      'style="margin-left:auto;min-width:112px">' +
                      (e.paid ? 'Mark unpaid' : 'Mark paid') + '</button>' +
                  '</div>'
                );
              }).join('')
            : '<p class="field-hint" style="padding:var(--s4)">Nobody is on this bill. Use “Edit bill” to add tenants.</p>';

          modal.querySelector('[data-bm-sms]').disabled = !entries.some(function (e) { return !e.paid; });
        }

        form.addEventListener('click', function (ev) {
          var btn = ev.target.closest('[data-pay]');
          if (!btn || btn.disabled) return;
          var entry = entries[Number(btn.dataset.pay)];
          if (!entry) return;
          api.clearError();
          form.querySelectorAll('[data-pay]').forEach(function (b) { b.disabled = true; });
          btn.textContent = 'Saving…';
          setSharePaid(billId, entry.id, !entry.paid)
            .then(function (row) {
              if (row) upsertBill(row);
              draw();
            })
            .catch(function (err) {
              draw();
              api.error(asError(err));
            });
        });

        modal.querySelector('[data-bm-edit]').addEventListener('click', function () { api.close('edit'); });
        modal.querySelector('[data-bm-sms]').addEventListener('click', function () { api.close('sms'); });
        draw();
      },
    }).then(function (next) {
      render();
      if (next === 'edit') editBill(billId);
      else if (next === 'sms') textShares(billId);
    });
  }

  function openBillMenu(btn, billId) {
    U.menu(btn, [
      { label: 'Text tenants their share', icon: 'send', onClick: function () { textShares(billId); } },
      'divider',
      { label: 'Delete bill', icon: 'trash', danger: true, onClick: function () { deleteBill(billId); } },
    ]);
  }

  function deleteBill(billId) {
    var b = billById(billId);
    if (!b) return;
    var paid = paidIds(b);
    var paidTotal = paid.reduce(function (s, id) {
      return s + Number((b.tenant_amounts || {})[id] || 0);
    }, 0);

    U.confirm({
      title: 'Delete this bill?',
      message:
        b.utility_type_name + ' for ' + U.monthLabel(b.month) + ', ' + U.tzs(b.total_amount) + '. ' +
        (paid.length
          ? (paid.length === 1 ? 'One tenant has' : paid.length + ' tenants have') +
            ' already paid ' + U.tzs(paidTotal) + ' towards it, and that record is deleted too. '
          : '') +
        'This cannot be undone.',
      confirmLabel: 'Delete bill',
      busyLabel: 'Deleting…',
      onConfirm: function () {
        return TVData.deleteUtilityBill(b.id).catch(function (err) { throw asError(err); });
      },
    }).then(function (done) {
      if (!done) return;
      U.tvOk('Bill deleted.');
      refresh();
    });
  }

  /* =================================================================== */
  /* 9. Raising a bill: what and when, then who and how much              */
  /* =================================================================== */
  function billableTypes(d) {
    return types
      .filter(function (t) { return t.is_active && isLiveHouse(t.house_id, d); })
      .sort(function (a, b) {
        var ha = houseName(a.house_id, d);
        var hb = houseName(b.house_id, d);
        if (ha !== hb) return ha < hb ? -1 : 1;
        return String(a.name).toLowerCase() < String(b.name).toLowerCase() ? -1 : 1;
      });
  }

  function yearOptions(d) {
    var now = new Date().getFullYear();
    var min = now - 2;
    (d.tenants || []).forEach(function (t) {
      var s = ymd(t.start_date);
      if (s && s.getFullYear() < min) min = s.getFullYear();
    });
    min = Math.max(min, now - 15);
    var out = [];
    for (var y = now + 1; y >= min; y--) out.push({ value: String(y), label: String(y) });
    return out;
  }

  function addBill() {
    if (!ready()) return notReady();
    var d = data();
    var usable = billableTypes(d);

    if (!usable.length) {
      TVAlert.toast({
        label: types.length ? 'No utility in use' : 'No utility types',
        message: types.length
          ? 'Make a utility type active (on a property you still have) before raising a bill.'
          : 'Add a utility type before raising a bill.',
        onDismiss: false,
      });
      if (!types.length) addType();
      return;
    }

    var now = new Date();
    var preferred = (houseFilter
      ? usable.filter(function (t) { return t.house_id === houseFilter; })[0]
      : null) || usable[0];

    U.modal({
      title: 'New utility bill',
      subtitle: 'Choose the utility and the month it covers.',
      submitLabel: 'Continue',
      busyLabel: 'Checking…',
      errorLabel: 'Cannot raise this bill',
      fields: [
        { name: 'utility_type_id', label: 'Utility', type: 'select', required: true, span: 'full',
          value: preferred.id,
          options: usable.map(function (t) {
            return { value: t.id, label: t.name + ' — ' + houseName(t.house_id, d) };
          }) },
        { name: 'bill_month', label: 'Month', type: 'select', required: true,
          value: String(now.getMonth()),
          options: MONTH_NAMES.map(function (m, i) { return { value: String(i), label: m }; }) },
        { name: 'bill_year', label: 'Year', type: 'select', required: true,
          value: String(now.getFullYear()), options: yearOptions(d) },
      ],
      onRender: function (form) {
        var host = form.querySelector('[data-field="utility_type_id"]');
        var select = form.querySelector('[name="utility_type_id"]');
        var hint = U.el('<p class="field-hint"></p>');
        host.appendChild(hint);
        function describe() {
          var t = typeById(select.value);
          hint.textContent = t ? modeLabel(t.billing_type) + '. ' + TYPE_HINTS[knownMode(t.billing_type)] : '';
        }
        select.addEventListener('change', describe);
        describe();
      },
      onSubmit: guarded(function (v) {
        var type = typeById(v.utility_type_id);
        if (!type) throw new Error('Choose a utility.');
        var month = monthValue(Number(v.bill_year), Number(v.bill_month));
        return findDuplicate(type, month).then(function (dup) {
          if (dup) return { type: type, month: month, duplicate: dup };
          var tenants = tenantsForMonth(d.tenants, type.house_id, month);
          if (!tenants.length) {
            throw new Error(
              'Nobody lived at ' + houseName(type.house_id, d) + ' during ' + longMonth(month) +
              ', so there is nobody to bill. Check the month, or add the tenants first.'
            );
          }
          return { type: type, month: month, tenants: tenants };
        });
      }),
    }).then(function (step) {
      if (!step) return;
      if (step.duplicate) {
        U.confirm({
          title: 'This bill already exists',
          message: 'There’s already a ' + step.type.name + ' bill for ' + U.monthLabel(step.month) +
            '. Edit it instead?',
          confirmLabel: 'Edit that bill',
          danger: false,
        }).then(function (yes) {
          if (yes) editBill(step.duplicate.id);
        });
        return;
      }
      openCreateEditor(step);
    });
  }

  function openCreateEditor(step) {
    var type = step.type;
    var mode = knownMode(type.billing_type);
    var people = step.tenants.map(function (t) { return personRow(t.id, t, step.month); });
    var included = {};
    if (mode !== 'optInOnly') people.forEach(function (p) { included[p.id] = true; });

    var usual = Number(type.default_amount) > 0 ? Math.round(Number(type.default_amount)) : null;
    var shares = {};
    if (mode === 'customPerTenant' && usual) people.forEach(function (p) { shares[p.id] = usual; });

    openEditor({
      kind: 'create',
      type: type,
      mode: mode,
      houseId: type.house_id,
      month: step.month,
      utilityName: type.name,
      people: people,
      included: included,
      shares: shares,
      total: null,
      perTenant: mode === 'fixedPerTenant' ? usual : null,
      notes: '',
    });
  }

  function editBill(billId) {
    if (!ready()) return notReady();
    var bill = billById(billId);
    if (!bill) {
      TVAlert.toast({ label: 'Not found', message: 'That bill is no longer here.', onDismiss: false });
      return;
    }
    var d = data();
    var type = typeById(bill.utility_type_id);
    var amounts = bill.tenant_amounts || {};
    var ids = Object.keys(amounts);
    var shares = {};
    ids.forEach(function (id) { shares[id] = Number(amounts[id]); });

    /* The type decides the mode. A deleted type leaves nothing to go on, and
       a "fixed" bill whose shares already differ cannot be shown as one
       amount — both are edited share by share instead. */
    var mode = type ? knownMode(type.billing_type) : 'customPerTenant';
    var perTenant = null;
    if (mode === 'fixedPerTenant') {
      var first = ids.length ? shares[ids[0]] : null;
      var same = ids.every(function (id) { return shares[id] === first; });
      if (same && first > 0) perTenant = first;
      else mode = 'customPerTenant';
    }

    var people = tenantsForMonth(d.tenants, bill.house_id, bill.month)
      .map(function (t) { return personRow(t.id, t, bill.month); });
    var seen = {};
    people.forEach(function (p) { seen[p.id] = true; });
    ids.forEach(function (id) {
      if (seen[id]) return;
      var row = personRow(id, tenantOf(id, d), bill.month);
      if (!row.tenant) row.note = GONE_NOTE;
      people.push(row);
    });
    people.sort(compareByRoom);

    /* Everyone already on the bill starts ticked — except a share whose
       tenant has gone, which starts unticked and stays that way. */
    var included = {};
    ids.forEach(function (id) { if (tenantOf(id, d)) included[id] = true; });

    openEditor({
      kind: 'edit',
      bill: bill,
      type: type,
      mode: mode,
      houseId: bill.house_id,
      month: bill.month,
      utilityName: bill.utility_type_name,
      people: people,
      included: included,
      shares: shares,
      total: Number(bill.total_amount || 0),
      perTenant: perTenant,
      notes: bill.notes || '',
    });
  }

  /** Paid shares an edit would remove or change. */
  function paidRisks(latest, amounts) {
    var was = latest.tenant_amounts || {};
    var paid = latest.tenant_paid_status || {};
    var out = [];
    Object.keys(was).forEach(function (id) {
      if (paid[id] !== true) return;
      var from = Number(was[id] || 0);
      if (!Object.prototype.hasOwnProperty.call(amounts, id)) {
        out.push({ id: id, kind: 'removed', from: from });
      } else if (Number(amounts[id]) !== from) {
        out.push({ id: id, kind: 'changed', from: from, to: Number(amounts[id]) });
      }
    });
    return out;
  }

  function riskSignature(risks) {
    return risks.map(function (r) { return r.id + ':' + r.kind + ':' + (r.to || 0); }).sort().join('|');
  }

  /**
   * The split editor — raises a bill, or edits one.
   *
   *   ctx.kind      'create' | 'edit'
   *   ctx.mode      the billing mode to follow
   *   ctx.people    [{id, tenant, name, room, note, movedOut}] in room order
   *   ctx.included  {id: true} ticked to start with
   *   ctx.shares / ctx.total / ctx.perTenant / ctx.notes   starting values
   *   ctx.type, ctx.bill (edit), ctx.houseId, ctx.month, ctx.utilityName
   */
  function openEditor(ctx) {
    var d = data();
    var mode = ctx.mode;
    var people = ctx.people;
    var included = Object.assign({}, ctx.included);
    var parked = {};          /* custom shares kept while a tenant is unticked */
    var touched = {};
    /* An existing bill's shares are already "entered": if one is wrong (a
       legacy 33,333.33, a 0), say so at once rather than just greying Save. */
    var showAllErrors = ctx.kind === 'edit';
    var state = { confirmed: null };
    var usesTotal = mode === 'equalSplit' || mode === 'optInOnly';
    var monthText = U.monthLabel(ctx.month);
    var paidNow = ctx.bill ? paidIds(ctx.bill) : [];
    var refs = {};

    function moneyField(id, label, hint) {
      return (
        '<div class="field" data-be="' + id + '">' +
          '<label class="field-label" for="' + id + '">' + U.esc(label) +
            '<span class="req" aria-hidden="true">*</span></label>' +
          '<div class="field-input">' +
            '<input id="' + id + '" type="text" inputmode="numeric" autocomplete="off">' +
            '<span class="suffix">TZS</span>' +
          '</div>' +
          '<p class="field-hint">' + U.esc(hint) + '</p>' +
        '</div>'
      );
    }

    var rowsHtml = people.map(function (p, i) {
      return (
        '<div class="list-row" data-row="' + i + '" ' +
          'style="flex-wrap:wrap;gap:var(--s2) var(--s3);padding:var(--s3) var(--s4)">' +
          '<label style="display:flex;align-items:center;gap:var(--s3);flex:1 1 200px;min-width:0;cursor:pointer">' +
            '<input type="checkbox" data-inc="' + i + '" ' +
              'style="width:18px;height:18px;flex:none;accent-color:var(--green-700)"' +
              (p.tenant ? '' : ' disabled') + '>' +
            '<span class="body">' +
              '<b>' + U.esc(p.name) +
                (p.movedOut && p.tenant
                  ? ' <span style="display:inline;font-size:12px;color:var(--text-3);font-weight:400">(moved out)</span>'
                  : '') + '</b>' +
              '<span>' + U.esc(roomText(p.room) + (p.note ? ' · ' + p.note : '')) + '</span>' +
            '</span>' +
          '</label>' +
          '<div class="field-input" style="flex:0 0 156px;height:36px">' +
            '<input type="text" inputmode="numeric" autocomplete="off" data-share="' + i + '" ' +
              'aria-label="' + U.esc('Share for ' + p.name) + '"' +
              (mode === 'fixedPerTenant' ? ' readonly tabindex="-1"' : '') + '>' +
            '<span class="suffix">TZS</span>' +
          '</div>' +
          '<span data-share-err="' + i + '" style="flex-basis:100%;font-size:11.5px;color:var(--danger)" hidden></span>' +
        '</div>'
      );
    }).join('');

    var paidNames = paidNow.map(function (id) {
      var t = tenantOf(id, d);
      return t ? t.fullName : 'a former tenant';
    });

    var body =
      '<p class="field-hint" style="margin:0 0 var(--s4)">' + U.esc(MODE_HINTS[mode]) +
        (ctx.kind === 'edit' && !ctx.type ? ' (This utility type was deleted, so each share is set by hand.)' : '') +
      '</p>' +
      '<div id="bePaidNote"></div>' +
      (usesTotal || mode === 'fixedPerTenant'
        ? '<div class="form-grid">' +
            (usesTotal
              ? moneyField('beTotal', 'Total bill', 'The amount on the ' + ctx.utilityName + ' bill for ' + monthText + '.')
              : moneyField('beEach', 'Amount per tenant', 'Each ticked tenant owes this.')) +
          '</div>'
        : '') +
      '<div style="display:flex;align-items:center;gap:var(--s2) var(--s3);flex-wrap:wrap;margin:var(--s2) 0">' +
        '<span class="field-label" style="margin:0">Tenants on this bill</span>' +
        '<span class="field-hint" id="beCount" style="margin:0"></span>' +
        '<span style="margin-left:auto;display:flex;gap:var(--s1)">' +
          '<button type="button" class="btn btn-ghost btn-sm" id="beAll">Tick all</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="beNone">Untick all</button>' +
        '</span>' +
      '</div>' +
      '<div class="list" style="border:1px solid var(--border);border-radius:var(--r-md);overflow:hidden">' +
        (rowsHtml || '<p class="field-hint" style="padding:var(--s4)">Nobody lived here that month.</p>') +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:var(--s2) var(--s3);flex-wrap:wrap;margin-top:var(--s3)">' +
        '<p id="beSum" role="status" aria-live="polite" style="flex:1 1 240px;margin:0;font-size:12.5px;font-weight:500"></p>' +
        (usesTotal
          ? '<button type="button" class="btn btn-secondary btn-sm" id="beResplit">Split equally again</button>'
          : '') +
      '</div>' +
      '<div class="field" style="margin-top:var(--s4)">' +
        '<label class="field-label" for="beNotes">Notes</label>' +
        '<div class="field-input">' +
          '<input id="beNotes" type="text" maxlength="300" autocomplete="off" placeholder="e.g. DAWASA meter reading 4512">' +
        '</div>' +
      '</div>';

    function shareInput(i) {
      return refs.form.querySelector('[data-share="' + i + '"]');
    }

    function includedIds() {
      return people.filter(function (p) { return included[p.id]; }).map(function (p) { return p.id; });
    }

    function setShare(i, value) {
      shareInput(i).value = typeof value === 'number' && isFinite(value) ? fmtAmount(value) : '';
    }

    /** Equal split of the typed total over the ticked tenants. */
    function resplit() {
      if (!usesTotal) return;
      var total = parseShillings(refs.total.value);
      if (amountProblem(total)) return;   /* mid-typing; leave the shares be */
      var split = equalSplit(total, includedIds());
      people.forEach(function (p, i) {
        if (included[p.id]) setShare(i, split[p.id]);
      });
    }

    function syncRows() {
      var each = mode === 'fixedPerTenant' ? parseShillings(refs.each.value) : null;
      people.forEach(function (p, i) {
        var on = !!included[p.id];
        var input = shareInput(i);
        refs.form.querySelector('[data-inc="' + i + '"]').checked = on;
        input.disabled = !on;
        refs.form.querySelector('[data-row="' + i + '"]').style.opacity = on ? '' : '.62';
        if (!on) {
          if (mode === 'customPerTenant' && input.value) parked[p.id] = input.value;
          input.value = '';
        } else if (mode === 'fixedPerTenant') {
          input.value = amountProblem(each) ? '' : fmtAmount(each);
        } else if (mode === 'customPerTenant' && !input.value && parked[p.id] != null) {
          input.value = parked[p.id];
        }
      });
    }

    function collect() {
      var ids = [];
      var shares = {};
      people.forEach(function (p, i) {
        if (!included[p.id]) return;
        ids.push(p.id);
        shares[p.id] = parseShillings(shareInput(i).value);
      });
      return buildSplit(mode, ids, {
        total: refs.total ? parseShillings(refs.total.value) : null,
        perTenant: refs.each ? parseShillings(refs.each.value) : null,
        shares: shares,
      });
    }

    /** Live "TZS X short / over" line, row errors, and whether Save is allowed. */
    function recount() {
      var res = collect();
      var ids = Object.keys(res.amounts);
      var n = ids.length;
      var bad = Object.keys(res.shareErrors).length;
      var sum = refs.form.querySelector('#beSum');
      var text;

      if (!n) {
        text = mode === 'optInOnly'
          ? 'Tick the tenants who use ' + ctx.utilityName + ' this month.'
          : 'Tick at least one tenant.';
      } else if (mode === 'fixedPerTenant') {
        text = res.fieldErrors.perTenant
          ? 'Enter the amount each tenant owes.'
          : 'Total ' + tzsText(res.total) + ': ' + n + (n === 1 ? ' tenant' : ' tenants') +
            ' × ' + tzsText(res.amounts[ids[0]]) + '.';
      } else if (mode === 'customPerTenant') {
        text = 'Total ' + tzsText(res.total) + ' across ' + n + (n === 1 ? ' tenant.' : ' tenants.') +
          (bad ? ' ' + (bad === 1 ? 'One share' : bad + ' shares') + ' still to fill in or fix.' : '');
      } else if (res.fieldErrors.total) {
        text = 'Enter the bill total to split it between ' + n + (n === 1 ? ' tenant.' : ' tenants.');
      } else {
        text = 'Shares add up to ' + tzsText(res.sum) + ' of ' + tzsText(res.total) +
          (res.diff === 0
            ? ' — balanced.'
            : ' — ' + tzsText(Math.abs(res.diff)) + (res.diff < 0 ? ' short.' : ' over.')) +
          (bad ? ' ' + (bad === 1 ? 'One share needs' : bad + ' shares need') + ' fixing.' : '');
      }
      sum.textContent = text;
      sum.style.color = res.ok
        ? 'var(--ok)'
        : usesTotal && n && !res.fieldErrors.total && res.diff !== 0 ? 'var(--danger)' : 'var(--warn)';

      refs.form.querySelector('#beCount').textContent =
        n + ' of ' + people.length + ' ticked';

      /* Per-row and field problems, once the landlord has left the box (or
         pressed Save) — not while they are still typing it. */
      people.forEach(function (p, i) {
        var err = refs.form.querySelector('[data-share-err="' + i + '"]');
        var input = shareInput(i);
        var problem = included[p.id] && (touched['s' + i] || showAllErrors) ? res.shareErrors[p.id] : null;
        if (problem === 'Must be more than zero.') problem += ' Untick the tenant to leave them off.';
        err.hidden = !problem;
        err.textContent = problem || '';
        input.parentNode.classList.toggle('has-error', !!problem);
      });
      if (refs.total) {
        TVAlert.field(refs.form.querySelector('[data-be="beTotal"]'), 'Total bill',
          (touched.total || showAllErrors) && res.fieldErrors.total ? res.fieldErrors.total : false);
      }
      if (refs.each) {
        TVAlert.field(refs.form.querySelector('[data-be="beEach"]'), 'Amount per tenant',
          (touched.each || showAllErrors) && res.fieldErrors.perTenant ? res.fieldErrors.perTenant : false);
      }

      /* Save is blocked until the split is right. tv.css has no disabled
         button look, so the dimming is set here; the title says why. */
      var save = refs.api.submitBtn;
      if (save && save.getAttribute('aria-busy') !== 'true') {
        save.disabled = !res.ok;
        save.title = res.ok ? '' : res.error || '';
        save.style.opacity = res.ok ? '' : '.5';
        save.style.cursor = res.ok ? '' : 'not-allowed';
      }
      return res;
    }

    function reformat(input) {
      var v = parseShillings(input.value);
      if (typeof v === 'number' && !amountProblem(v)) input.value = fmtAmount(v);
    }

    function create(res, notes) {
      var paid = {};
      Object.keys(res.amounts).forEach(function (id) { paid[id] = false; });
      return TVData.addUtilityBill({
        house_id: ctx.houseId,
        utility_type_id: ctx.type.id,
        utility_type_name: ctx.type.name,
        month: ctx.month,
        total_amount: res.total,
        tenant_amounts: res.amounts,
        tenant_paid_status: paid,
        notes: notes || null,
      }).then(function (row) {
        upsertBill(row);
        U.tvOk(ctx.type.name + ' bill raised for ' + monthText + '.');
        return true;
      }, function (err) {
        if (isUniqueViolation(err)) refresh();
        throw asError(err,
          'There’s already a ' + ctx.type.name + ' bill for ' + monthText +
          '. Close this and edit that bill instead.');
      });
    }

    /** Save an edit over the LATEST copy of the bill: paid flags come from
        the server, not from when this dialog opened. */
    function write(latest, res, notes, signature, attempt) {
      var paidMap = {};
      Object.keys(res.amounts).forEach(function (id) {
        paidMap[id] = (latest.tenant_paid_status || {})[id] === true;
      });
      return sameVersion(
        db().from('utility_bills')
          .update({
            total_amount: res.total,
            tenant_amounts: res.amounts,
            tenant_paid_status: paidMap,
            notes: notes || null,
          })
          .eq('id', latest.id),
        latest
      )
        .select()
        .then(function (r) {
          if (r.error) throw r.error;
          if (r.data && r.data.length) return r.data[0];
          /* Changed in between — usually a share marked paid on the phone. */
          if (attempt >= 2) {
            throw new Error('This bill keeps changing somewhere else. Close it, wait a moment and try again.');
          }
          return fetchBill(latest.id).then(function (fresh) {
            if (!fresh) throw new Error('This bill has been deleted, so there is nothing to save.');
            if (riskSignature(paidRisks(fresh, res.amounts)) !== signature) {
              state.confirmed = null;
              throw new Error('A share was marked paid while you were editing. Press Save again to review it.');
            }
            return write(fresh, res, notes, signature, attempt + 1);
          });
        });
    }

    function saveEdit(res, notes, api) {
      return fetchBill(ctx.bill.id).then(function (latest) {
        if (!latest) throw new Error('This bill has been deleted, so there is nothing to save.');
        var risks = paidRisks(latest, res.amounts);
        var signature = riskSignature(risks);
        if (risks.length && state.confirmed !== signature) {
          state.confirmed = signature;
          TVAlert.error(api.slot, {
            variant: 'warn',
            label: 'Already paid',
            message: risks.map(function (r) {
              var t = tenantOf(r.id, d);
              var who = t ? t.fullName : 'A former tenant';
              return r.kind === 'removed'
                ? who + ' has paid ' + U.tzs(r.from) + ' and comes off this bill, so that payment no longer shows here.'
                : who + ' has paid; their share changes from ' + U.tzs(r.from) + ' to ' + U.tzs(r.to) +
                  ' but stays marked paid.';
            }).join(' ') + ' Press Save again to go ahead.',
            onDismiss: false,
          });
          api.slot.scrollIntoView({ block: 'nearest' });
          return false;
        }
        return write(latest, res, notes, signature, 0).then(function (row) {
          upsertBill(row);
          U.tvOk(ctx.utilityName + ' bill for ' + monthText + ' updated.');
          return true;
        });
      }).catch(function (err) {
        throw asError(err);
      });
    }

    U.modal({
      wide: true,
      title: (ctx.kind === 'create' ? 'New ' : 'Edit ') + ctx.utilityName + ' bill — ' + monthText,
      subtitle: houseName(ctx.houseId, d) + ' · ' + modeLabel(mode),
      submitLabel: ctx.kind === 'create' ? 'Raise bill' : 'Save changes',
      busyLabel: 'Saving…',
      body: body,
      onRender: function (form, api) {
        refs.form = form;
        refs.api = api;
        refs.total = form.querySelector('#beTotal');
        refs.each = form.querySelector('#beEach');

        if (ctx.kind === 'edit' && paidNow.length) {
          TVAlert.error(form.querySelector('#bePaidNote'), {
            variant: 'info',
            label: paidNow.length === 1 ? 'One tenant has paid' : paidNow.length + ' tenants have paid',
            message: paidNames.join(', ') + '. They stay marked paid if you keep them on this bill.',
            onDismiss: false,
          });
        }

        if (refs.total && ctx.total != null) refs.total.value = fmtAmount(ctx.total);
        if (refs.each && ctx.perTenant != null) refs.each.value = fmtAmount(ctx.perTenant);
        form.querySelector('#beNotes').value = ctx.notes || '';
        people.forEach(function (p, i) {
          if (included[p.id] && ctx.shares[p.id] != null) setShare(i, ctx.shares[p.id]);
          else if (mode === 'customPerTenant' && ctx.shares[p.id] != null) parked[p.id] = fmtAmount(ctx.shares[p.id]);
        });
        syncRows();
        recount();

        form.addEventListener('change', function (e) {
          var box = e.target.closest('[data-inc]');
          if (!box) return;
          included[people[Number(box.dataset.inc)].id] = box.checked;
          syncRows();
          resplit();
          recount();
        });

        form.addEventListener('input', function (e) {
          if (e.target === refs.total) resplit();
          if (e.target === refs.each) syncRows();
          if (e.target === refs.total || e.target === refs.each || e.target.hasAttribute('data-share')) {
            recount();
          }
        });

        form.addEventListener('focusout', function (e) {
          var t = e.target;
          if (t === refs.total) touched.total = true;
          else if (t === refs.each) touched.each = true;
          else if (t.hasAttribute && t.hasAttribute('data-share')) touched['s' + t.dataset.share] = true;
          else return;
          reformat(t);
          recount();
        });

        function tickAll(on) {
          people.forEach(function (p) { if (p.tenant) included[p.id] = on; });
          syncRows();
          resplit();
          recount();
        }
        form.querySelector('#beAll').addEventListener('click', function () { tickAll(true); });
        form.querySelector('#beNone').addEventListener('click', function () { tickAll(false); });
        var again = form.querySelector('#beResplit');
        if (again) {
          again.addEventListener('click', function () {
            if (amountProblem(parseShillings(refs.total.value))) {
              touched.total = true;
              recount();
              refs.total.focus();
              return;
            }
            resplit();
            recount();
          });
        }
      },
      onSubmit: guarded(function (values, api) {
        showAllErrors = true;
        var res = recount();
        if (!res.ok) throw new Error(res.error);
        var notes = refs.form.querySelector('#beNotes').value.trim();
        return ctx.kind === 'create' ? create(res, notes) : saveEdit(res, notes, api);
      }),
    }).then(function (saved) {
      if (saved) refresh();
      else render();
    });
  }

  /* =================================================================== */
  /* 10. Text tenants their share                                         */
  /* =================================================================== */
  function textShares(billId) {
    if (!ready()) return notReady();
    var bill = billById(billId);
    if (!bill) return;
    var d = data();
    var unpaid = billEntries(bill, d).filter(function (e) { return !e.paid; });

    if (!unpaid.length) {
      TVAlert.toast({
        variant: 'ok', label: 'Nothing to send',
        message: 'Everyone on this bill has paid.', onDismiss: false,
      });
      return;
    }

    var recipients = [];
    var skipped = [];
    unpaid.forEach(function (e) {
      if (!e.tenant) skipped.push(e.name + ' (no longer on file)');
      else if (!e.tenant.phone) skipped.push(e.name + ' (no phone number)');
      else recipients.push(e);
    });

    if (!recipients.length) {
      TVAlert.toast({
        label: 'No one to text',
        message: 'None of the tenants who still owe has a phone number on file.',
        onDismiss: false,
      });
      return;
    }

    var property = houseOf(bill.house_id, d);
    var n = recipients.length;
    var finished = false;
    var cancelled = false;

    var body =
      '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        'Each tenant who still owes gets a text from <b>TENANCY</b> with their share of this bill. ' +
        (n === 1 ? 'This is 1 message' : 'This is ' + n + ' messages') +
        ', and each one counts towards your SMS allowance.' +
      '</p>' +
      '<div class="list" style="border:1px solid var(--border);border-radius:var(--r-md);overflow:hidden">' +
        recipients.map(function (r, i) {
          return (
            '<div class="list-row" style="flex-wrap:wrap;gap:var(--s2) var(--s3);padding:var(--s3) var(--s4)">' +
              '<span class="body" style="flex:1 1 170px">' +
                '<b>' + U.esc(r.name) + '</b>' +
                '<span>' + U.esc(U.phone(r.tenant.phone) + ' · ' + roomText(r.room)) + '</span>' +
              '</span>' +
              '<span class="tail"><b>' + U.money(r.amount) + '</b>' +
                '<span data-sms-state="' + i + '">' + inlinePill('neutral', 'Waiting') + '</span>' +
              '</span>' +
              '<span data-sms-note="' + i + '" style="flex-basis:100%;font-size:12px;color:var(--danger)" hidden></span>' +
            '</div>'
          );
        }).join('') +
      '</div>' +
      (skipped.length
        ? '<p class="field-hint" style="margin-top:var(--s3)">Not texted: ' + U.esc(skipped.join(', ')) + '.</p>'
        : '') +
      '<p id="smsSummary" role="status" aria-live="polite" style="margin-top:var(--s3);font-size:13px;font-weight:500"></p>';

    U.modal({
      wide: true,
      title: 'Text tenants their share',
      subtitle: bill.utility_type_name + ' · ' + U.monthLabel(bill.month) + ' · ' + houseName(bill.house_id, d),
      submitLabel: n === 1 ? 'Send 1 message' : 'Send ' + n + ' messages',
      busyLabel: 'Sending…',
      errorLabel: 'Could not send',
      body: body,
      onSubmit: guarded(function (values, api) {
        if (finished) return true;
        var modal = api.form.closest('.modal');
        var sent = 0;
        var stoppedBy = null;

        function show(i, tone, text, note) {
          api.form.querySelector('[data-sms-state="' + i + '"]').innerHTML = inlinePill(tone, text);
          var noteEl = api.form.querySelector('[data-sms-note="' + i + '"]');
          noteEl.hidden = !note;
          noteEl.textContent = note || '';
        }

        return recipients.reduce(function (chain, r, i) {
          return chain.then(function () {
            if (stoppedBy || cancelled) {
              show(i, 'neutral', 'Not sent', stoppedBy ? 'Stopped: ' + stoppedBy : 'Stopped.');
              return null;
            }
            show(i, 'info', 'Sending…');
            /* sms-send (0024) works the figures out itself from bill_id and
               never trusts them from the browser; vars are the agreed shape
               and are what an older function would render. */
            return TVData.sendSms({
              tenant_id: r.id,
              kind: SMS_KIND,
              bill_id: bill.id,
              vars: {
                tenant: r.tenant.first_name || r.name,
                utility: bill.utility_type_name,
                month: U.monthLabel(bill.month),
                amount: fmtAmount(Math.round(r.amount)),
                property: property ? property.name : '',
              },
            }).then(function () {
              sent++;
              show(i, 'ok', 'Sent');
            }, function (err) {
              var info = errorInfo(err);
              show(i, 'danger', 'Not sent', info.message);
              if (SMS_STOP[info.code] ||
                  /switched off|unknown message kind|sign in again/i.test(info.message)) {
                stoppedBy = info.message;
              }
            });
          });
        }, Promise.resolve()).then(function () {
          finished = true;
          var notSent = n - sent;
          api.form.querySelector('#smsSummary').textContent =
            sent + (sent === 1 ? ' message' : ' messages') + ' sent' +
            (notSent ? ', ' + notSent + ' not sent.' : '.') +
            (stoppedBy ? ' Sending stopped: ' + stoppedBy : '');
          api.form.querySelector('#smsSummary').style.color = notSent ? 'var(--danger)' : 'var(--ok)';
          api.submitBtn.hidden = true;
          var cancel = modal.querySelector('[data-cancel]');
          if (cancel) cancel.textContent = 'Close';
          if (cancelled) {
            /* Closed part-way: the results list has gone, so say what happened. */
            TVAlert.toast({
              variant: 'info',
              label: 'Sending stopped',
              message: sent + ' of ' + n + (n === 1 ? ' message' : ' messages') + ' sent before you closed it.',
              onDismiss: false,
            });
          } else if (sent && !notSent) {
            U.tvOk('Texted ' + sent + (sent === 1 ? ' tenant' : ' tenants') + ' their share.', 'Sent');
          }
          return false;   /* stay open so the results can be read */
        });
      }),
    }).then(function () {
      cancelled = true;
    });
  }

  /* =================================================================== */
  /* 11. Utility types                                                    */
  /* =================================================================== */
  function openTypeMenu(btn, typeId) {
    var t = typeById(typeId);
    if (!t) return;
    U.menu(btn, [
      { label: 'Edit', icon: 'edit', onClick: function () { editType(t); } },
      { label: t.is_active ? 'Make inactive' : 'Make active', icon: 'refresh',
        onClick: function () {
          TVData.updateUtilityType(t.id, { is_active: !t.is_active })
            .then(function () {
              U.tvOk(t.name + (t.is_active ? ' is no longer offered on new bills.' : ' is offered on new bills again.'));
              refresh();
            })
            .catch(function (err) { toastError('Could not save', err); });
        } },
      'divider',
      { label: 'Delete', icon: 'trash', danger: true, onClick: function () {
          var count = bills.filter(function (b) { return b.utility_type_id === t.id; }).length;
          U.confirm({
            title: 'Delete ' + t.name + '?',
            message: count
              ? 'Its ' + count + (count === 1 ? ' bill stays' : ' bills stay') +
                ' on record, but you won’t be able to raise new ones for it. ' +
                'To stop using it for a while, make it inactive instead.'
              : 'You can add it again later.',
            confirmLabel: 'Delete',
            busyLabel: 'Deleting…',
            onConfirm: function () {
              return TVData.deleteUtilityType(t.id).catch(function (err) { throw asError(err); });
            },
          }).then(function (done) {
            if (!done) return;
            U.tvOk(t.name + ' deleted.');
            refresh();
          });
        } },
    ]);
  }

  /** The per-tenant amount only means something for fixed and custom types. */
  function amountApplies(mode) {
    return mode === 'fixedPerTenant' || mode === 'customPerTenant';
  }

  function typeModal(existing) {
    var d = data();
    var mode = existing ? knownMode(existing.billing_type) : 'equalSplit';
    /* A type with bills stays with its property: the bills were raised there. */
    var locked = !!existing && bills.some(function (b) { return b.utility_type_id === existing.id; });
    var formRef = null;

    function rawAmount() {
      var node = formRef && formRef.querySelector('[name="default_amount"]');
      return node ? node.value : '';
    }

    var fields = [
      { name: 'name', label: 'Utility name', required: true, span: 'full',
        value: existing ? existing.name : '', placeholder: 'e.g. Water, Electricity, Rubbish',
        validate: function (v) { return v && v.length > 60 ? 'Keep it under 60 characters.' : null; } },
    ];
    if (locked) {
      fields.push({ name: 'house_static', label: 'Property', type: 'static', span: 'full',
        value: houseName(existing.house_id, d) + ' — it has bills, so it stays with this property.' });
    } else {
      fields.push({ name: 'house_id', label: 'Property', type: 'select', required: true, span: 'full',
        value: existing ? existing.house_id
          : houseFilter && isLiveHouse(houseFilter, d) ? houseFilter : (liveHouses(d)[0] || {}).id,
        options: liveHouses(d).map(function (h) { return { value: h.id, label: h.name }; }) });
    }
    fields.push(
      { name: 'billing_type', label: 'How it splits', type: 'select', span: 'full',
        value: mode, options: BILLING_MODES, hint: TYPE_HINTS[mode] },
      { name: 'default_amount', label: 'Amount per tenant', type: 'money', suffix: 'TZS',
        value: existing && amountApplies(mode) && Number(existing.default_amount) > 0
          ? String(Math.round(Number(existing.default_amount))) : '',
        hint: 'Each tenant on a bill owes this. You can change it on any bill.',
        validate: function (v, values) {
          var m = values.billing_type;
          var raw = rawAmount();
          if (m === 'fixedPerTenant') {
            var p = amountProblem(parseShillings(raw));
            return p === 'Enter an amount.' ? 'Enter what each tenant owes.' : p;
          }
          if (m === 'customPerTenant' && String(raw).trim()) return amountProblem(parseShillings(raw));
          return null;
        } },
      { name: 'is_active', label: 'Show in new bills', type: 'switch',
        value: existing ? existing.is_active : true }
    );

    return U.modal({
      title: existing ? 'Edit utility type' : 'Add a utility type',
      subtitle: existing ? existing.name : 'What you bill for, and how the cost is shared.',
      submitLabel: existing ? 'Save changes' : 'Add utility type',
      fields: fields,
      onRender: function (form) {
        formRef = form;
        var select = form.querySelector('[name="billing_type"]');
        var modeHint = form.querySelector('[data-field="billing_type"] .field-hint');
        var amountField = form.querySelector('[data-field="default_amount"]');
        var label = amountField.querySelector('.field-label');
        var hint = amountField.querySelector('.field-hint');
        function sync() {
          var m = select.value;
          modeHint.textContent = TYPE_HINTS[m] || '';
          amountField.hidden = !amountApplies(m);
          if (!amountApplies(m)) {
            amountField.querySelector('input').value = '';
            TVAlert.field(amountField, '', false);
          }
          label.innerHTML = m === 'fixedPerTenant'
            ? 'Amount per tenant<span class="req" aria-hidden="true">*</span>'
            : 'Usual amount per tenant';
          hint.textContent = m === 'fixedPerTenant'
            ? 'Each tenant on a bill owes this. You can change it on any bill.'
            : 'Optional. Pre-fills each tenant’s share on new bills.';
        }
        select.addEventListener('change', sync);
        sync();
      },
      onSubmit: guarded(function (v) {
        var m = knownMode(v.billing_type);
        var amount = amountApplies(m) ? parseShillings(rawAmount()) : null;
        var row = {
          name: v.name,
          billing_type: m,
          default_amount: typeof amount === 'number' && !amountProblem(amount) ? amount : null,
          is_active: !!v.is_active,
        };
        if (!locked) row.house_id = v.house_id;
        var save = existing
          ? TVData.updateUtilityType(existing.id, row)
          : TVData.addUtilityType(row);
        return save.then(function () {
          U.tvOk(existing ? 'Utility type updated.' : v.name + ' added.');
        }, function (err) {
          throw asError(err);
        });
      }),
    }).then(function (saved) {
      if (saved) refresh();
    });
  }

  function addType() {
    var d = data();
    if (!d) return notReady();
    if (!liveHouses(d).length) {
      TVAlert.toast({
        label: 'Add a property first',
        message: 'Utility types belong to a property.',
        onDismiss: false,
      });
      return;
    }
    typeModal(null);
  }

  function editType(t) {
    if (!data()) return notReady();
    typeModal(t);
  }

  /* =================================================================== */
  /* 12. Export                                                           */
  /* =================================================================== */

  /* A cell that starts with = + - @ is run as a formula by Excel. */
  function csvText(value) {
    var s = String(value == null ? '' : value);
    return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  }

  function exportBills() {
    if (!ready()) return notReady();
    var d = data();
    var rows = visibleBills(d);
    if (!rows.length) {
      TVAlert.toast({
        label: 'Nothing to export',
        message: bills.length ? 'No bill matches the current filter.' : 'Raise a bill first.',
        onDismiss: false,
      });
      return;
    }
    U.csv(
      'tenant-vision-utility-bills-' + TVData.toDateInput(new Date()) + '.csv',
      ['Utility', 'Property', 'Month', 'Total (TZS)', 'Collected (TZS)', 'Outstanding (TZS)',
        'Tenants', 'Tenants paid', 'Status', 'Shares', 'Notes'],
      rows.map(function (b) {
        var entries = billEntries(b, d);
        var owed = TVData.billOutstanding(b);
        return [
          csvText(b.utility_type_name),
          csvText(houseName(b.house_id, d)),
          monthKey(b.month),
          Number(b.total_amount || 0),
          Number(b.total_amount || 0) - owed,
          owed,
          entries.length,
          entries.filter(function (e) { return e.paid; }).length,
          statusText(b),
          csvText(entries.map(function (e) {
            return e.name + (e.room ? ' (' + e.room + ')' : '') + ': ' + e.amount +
              (e.paid ? ' paid' : ' unpaid');
          }).join('; ')),
          csvText(b.notes || ''),
        ];
      })
    );
    U.tvOk('Exported ' + rows.length + (rows.length === 1 ? ' bill.' : ' bills.'), 'Saved');
  }

  /* =================================================================== */
  /* 13. Controls                                                         */
  /* =================================================================== */
  document.getElementById('addTypeBtn').addEventListener('click', addType);
  document.getElementById('addBillBtn').addEventListener('click', addBill);
  document.getElementById('exportBtn').addEventListener('click', exportBills);
  document.getElementById('clearHouseBtn').addEventListener('click', function () { setHouseFilter(''); });

  document.getElementById('billList').addEventListener('click', function (e) {
    var open = e.target.closest('[data-open]');
    if (open) return showBill(open.dataset.open);
    var edit = e.target.closest('[data-edit-bill]');
    if (edit) return editBill(edit.dataset.editBill);
    var more = e.target.closest('[data-bill-menu]');
    if (more) return openBillMenu(more, more.dataset.billMenu);
  });

  document.getElementById('typeRows').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-type-menu]');
    if (btn) openTypeMenu(btn, btn.dataset.typeMenu);
  });

  document.getElementById('tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    this.querySelectorAll('[data-tab]').forEach(function (b) {
      b.classList.toggle('on', b === btn);
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    });
    document.getElementById('billsPanel').hidden = tab !== 'bills';
    document.getElementById('typesPanel').hidden = tab !== 'types';
  });

  document.getElementById('houseFilterBtn').addEventListener('click', function () {
    var d = data();
    if (!d) return;
    var items = [{ label: 'All properties', icon: 'home', onClick: function () { setHouseFilter(''); } }];
    liveHouses(d).forEach(function (h) {
      items.push({ label: h.name, icon: 'home', onClick: function () { setHouseFilter(h.id); } });
    });
    /* Archived properties only appear when they still have bills or types. */
    var archived = archivedHouseList(d).filter(function (h) {
      return bills.some(function (b) { return b.house_id === h.id; }) ||
        types.some(function (t) { return t.house_id === h.id; });
    });
    if (archived.length) {
      items.push('divider');
      archived.forEach(function (h) {
        items.push({ label: h.name + ' (archived)', icon: 'home', onClick: function () { setHouseFilter(h.id); } });
      });
    }
    U.menu(this, items);
  });

  var started = false;

  TVPage.boot({
    render: function () {
      render();
      if (!started) {
        started = true;
        refresh();
      }
    },
    onSearch: function (q) {
      query = q || '';
      render();
    },
  });
})();
