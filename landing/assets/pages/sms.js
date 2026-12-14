/* SMS to tenants — whether, when, how many, and in whose words.

   The counterpart of lib/src/screens/sms_settings_screen.dart: the same
   messages, switches and placeholders, because a landlord who edits the
   overdue wording on their phone should find it edited here.

   What a landlord may send is decided in the database (migration 0024), not
   here: Tanzanian mobile numbers only, never a sample tenant, a monthly quota
   and a 24-hour cap per plan, and on the Free plan the standard wording only.
   This page shows those rules and what they did — usage against the quota,
   and every message that was NOT sent, with the reason.

   Distinct from remindTenant() in tv-actions.js, which can also open the
   landlord's own WhatsApp or SMS app. Nothing here holds the gateway
   password: the database queues, the sms-dispatch edge function sends. */
(function () {
  'use strict';

  var U = window.TVUI;
  var CFG = window.TV_CONFIG || {};

  /* The events the app can text about. Fixed, because the app has to know
     which to fire when; on a paid plan the WORDING is the landlord's. */
  var KINDS = [
    { id: 'rent_due', name: 'Rent due today', icon: 'calendar', auto: true,
      blurb: 'On the morning rent falls due, to tenants who have not already paid.' },
    { id: 'rent_overdue', name: 'Rent overdue', icon: 'alert', auto: true,
      blurb: 'Repeated while a tenant is behind, on the cadence you choose.' },
    { id: 'payment_received', name: 'Payment received', icon: 'receipt', auto: true,
      blurb: 'When you record a payment dated in the last 3 days: the receipt, as a text.' },
    { id: 'welcome', name: 'Welcome', icon: 'users', auto: true,
      blurb: 'Once, when a new tenant moves in. Not for tenancies that began weeks ago.' },
    { id: 'utility_bill', name: 'Utility bill', icon: 'droplet', auto: false,
      blurb: "A tenant's share of a utility bill, sent when you choose to from Utilities." },
    { id: 'announcement', name: 'Announcement', icon: 'chat', auto: false, own: true,
      blurb: 'What you write yourself, to one tenant, up to 2 SMS. Never sent automatically.' },
  ];

  var KIND_NAME = {};
  KINDS.forEach(function (k) { KIND_NAME[k.id] = k.name; });

  /* Listed in the editor because a landlord typing a message needs to know
     what is available while they are typing. */
  var PLACEHOLDERS = [
    ['{tenant}', 'First name'],
    ['{full_name}', 'Full name'],
    ['{house}', 'Property name'],
    ['{property}', 'Property name'],
    ['{room}', 'Room, e.g. "room A1"'],
    ['{rent}', 'Monthly rent'],
    ['{amount}', 'Amount owed, paid or billed'],
    ['{balance}', 'Rent balance'],
    ['{days}', 'Days overdue'],
    ['{due_day}', 'Day rent falls due'],
    ['{due_date}', 'Next due date'],
    ['{utility}', 'Utility (bills)'],
    ['{month}', 'Bill month (bills)'],
  ];

  /* The standard wording — public.default_sms_body() in 0024, word for word.
     On the Free plan this is what every tenant receives. */
  var DEFAULTS = {
    rent_due:
      'Hello {tenant}, rent of TZS {rent} for {room} at {house} is due today. ' +
      'Please pay when you can. Thank you.',
    rent_overdue:
      'Hello {tenant}, rent of TZS {amount} for {room} at {house} is still ' +
      'outstanding ({days} days). Please pay when you can. Thank you.',
    payment_received:
      'Hello {tenant}, we have received TZS {amount} for {room} at {house}. ' +
      'Thank you. Balance: TZS {balance}.',
    welcome:
      'Hello {tenant}, welcome to {house}. Your room is {room} and rent is ' +
      'TZS {rent} per month, due on day {due_day} of each month.',
    utility_bill:
      'Hello {tenant}, your {utility} share for {month} is TZS {amount}. - {property}',
    announcement: 'Hello {tenant}, {message}',
  };

  /* Statuses that count against the quota: handed to the gateway, or about
     to be. 'skipped' (never queued) and 'failed' (never accepted) do not. */
  var COUNTED = ['queued', 'sending', 'sent', 'delivered', 'undelivered'];

  /* Only if public.plans has no SMS columns yet (0024 not applied). */
  var FALLBACK_LIMITS = {
    free: [30, 15], basic: [150, 50], pro: [600, 200], enterprise: [3000, 1000],
  };

  /** A template the database would cut: 3 SMS is the most it sends. */
  var MAX_TEMPLATE_SMS = 3;

  var UPGRADE_TEXT = 'Hello, I would like to upgrade my Tenant Vision plan ' +
    'to send more SMS to my tenants.';

  /* ------------------------------------------------------------------ */
  /* What a message costs. Identical to sms_shape() in 0024 and           */
  /* smsShape() in sms-dispatch: GSM-7 holds 160 (153 a part once split), */
  /* Unicode 70 (67), and one emoji or curly letter makes it Unicode.     */
  /* ------------------------------------------------------------------ */
  var GSM7 =
    '@£$¥èéùìòÇ\nØø\rÅå' +
    'Δ_ΦΓΛΩΠΨΣΘΞÆæßÉ' +
    ' !"#¤%&\'()*+,-./0123456789:;<=>?' +
    '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§' +
    '¿abcdefghijklmnopqrstuvwxyzäöñüà';
  var GSM7_EXT = '\f^{}\\[~]|€';

  /* sms_gsm_clean(): the server swaps phone punctuation for plain characters
     before measuring, so the counter does too. */
  var CLEAN_FROM = '‘’‚‛′“”„″' +
    '–—−‐‑   \t•';
  var CLEAN_TO = "'''''" + '""""' + '-----' + '    ' + '-';

  function gsmClean(text) {
    var s = String(text || '');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var k = CLEAN_FROM.indexOf(s.charAt(i));
      out += k === -1 ? s.charAt(i) : CLEAN_TO.charAt(k);
    }
    return out.replace(/…/g, '...').replace(/[​‌﻿]/g, '');
  }

  function codePoints(s) {
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
        var d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          out.push(s.substr(i, 2));
          i++;
          continue;
        }
      }
      out.push(s.charAt(i));
    }
    return out;
  }

  function shape(text) {
    var chars = codePoints(gsmClean(text));
    var gsm = chars.every(function (c) {
      return GSM7.indexOf(c) !== -1 || GSM7_EXT.indexOf(c) !== -1;
    });
    var cap = gsm ? 153 : 67;
    var units = 0;
    var used = 0;
    var segments = chars.length ? 1 : 0;
    chars.forEach(function (c) {
      var w = gsm ? (GSM7_EXT.indexOf(c) !== -1 ? 2 : 1) : (c.length > 1 ? 2 : 1);
      units += w;
      if (used + w > cap) {
        segments++;
        used = 0;
      }
      used += w;
    });
    if (units <= (gsm ? 160 : 70)) segments = Math.min(segments, 1);
    return { encoding: gsm ? 'gsm' : 'unicode', units: units, segments: segments };
  }

  /* ------------------------------------------------------------------ */
  /* state                                                                */
  /* ------------------------------------------------------------------ */
  var portfolio = null;
  var settings = null;
  var templates = {};
  var planKey = 'free';
  var limits = { name: 'Free', monthly: 30, daily: 15 };
  var usage = { month: null, day: null };
  var logRows = [];

  function isFree() { return planKey === 'free'; }

  function effectivePlan(profile) {
    if (window.TVData && typeof TVData.effectivePlan === 'function') {
      var got = TVData.effectivePlan(profile);
      return (got && typeof got === 'object' ? got.key : got) || 'free';
    }
    var p = profile || {};
    var paid = { basic: 1, pro: 1, enterprise: 1 }[p.plan_type];
    var end = p.subscription_end_date ? new Date(p.subscription_end_date) : null;
    return paid && end && end.getTime() > Date.now() ? p.plan_type : 'free';
  }

  function planName(key) {
    var list = window.TV_PLANS || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i].name;
    return key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Free';
  }

  function errorText(err) {
    if (window.TVData && typeof TVData.errorInfo === 'function') {
      return TVData.errorInfo(err).message || 'Something went wrong.';
    }
    var friendly = window.TVPage ? TVPage.friendly(err) : err;
    return String((friendly && friendly.message) || friendly || '').replace(/^[A-Z_]+:\s*/, '');
  }

  function one(row) { return Array.isArray(row) ? row[0] || null : row; }

  /* "This month" is Dar es Salaam's month (UTC+3, no daylight saving), the
     same one the database counts the quota in. */
  function monthStartIso() {
    var eat = new Date(Date.now() + 3 * 3600000);
    return new Date(Date.UTC(eat.getUTCFullYear(), eat.getUTCMonth(), 1) - 3 * 3600000).toISOString();
  }

  function countSince(iso) {
    return window.TVDB.from('sms_messages')
      .select('id', { count: 'exact', head: true })
      .in('status', COUNTED)
      .gte('queued_at', iso)
      .then(function (res) {
        if (res.error) throw res.error;
        return res.count || 0;
      });
  }

  function loadLimits(key) {
    return window.TVDB.from('plans').select('*').eq('key', key).maybeSingle()
      .then(function (res) {
        var row = res && !res.error ? res.data : null;
        var fb = FALLBACK_LIMITS[key] || FALLBACK_LIMITS.free;
        return {
          name: (row && row.name) || planName(key),
          monthly: row && row.sms_monthly_quota != null ? Number(row.sms_monthly_quota) : fb[0],
          daily: row && row.sms_daily_cap != null ? Number(row.sms_daily_cap) : fb[1],
        };
      }, function () {
        var fb = FALLBACK_LIMITS[key] || FALLBACK_LIMITS.free;
        return { name: planName(key), monthly: fb[0], daily: fb[1] };
      });
  }

  function upgradeLinks(lead) {
    var wa = CFG.SUPPORT_WHATSAPP
      ? 'https://wa.me/' + String(CFG.SUPPORT_WHATSAPP).replace(/\D/g, '') +
        '?text=' + encodeURIComponent(UPGRADE_TEXT)
      : '';
    var mail = CFG.SUPPORT_EMAIL
      ? 'mailto:' + CFG.SUPPORT_EMAIL + '?subject=' +
        encodeURIComponent('Upgrade my Tenant Vision plan') + '&body=' + encodeURIComponent(UPGRADE_TEXT)
      : '';
    if (!wa && !mail) return '';
    return (
      '<div style="display:flex;gap:var(--s3);align-items:center;flex-wrap:wrap;margin-top:var(--s3)">' +
        (lead ? '<span class="field-hint" style="margin:0">' + U.esc(lead) + '</span>' : '') +
        (wa
          ? '<a class="btn btn-primary btn-sm" href="' + U.esc(wa) + '" target="_blank" rel="noopener">' +
              U.icon('chat') + 'Contact us to upgrade</a>'
          : '<a class="btn btn-primary btn-sm" href="' + U.esc(mail) + '">' +
              U.icon('mail') + 'Contact us to upgrade</a>') +
        (wa && mail
          ? '<a class="link" href="' + U.esc(mail) + '">or email ' + U.esc(CFG.SUPPORT_EMAIL) + '</a>'
          : '') +
      '</div>'
    );
  }

  function includedText() {
    if (limits.monthly < 0) return 'Included in your plan: unlimited SMS.';
    if (limits.monthly === 0) return 'Your plan does not include SMS.';
    return 'Included in your plan: ' + U.money(limits.monthly) + ' SMS a month.';
  }

  /* ------------------------------------------------------------------ */
  /* plan and usage                                                       */
  /* ------------------------------------------------------------------ */
  function renderUsage() {
    document.getElementById('planPill').innerHTML =
      '<span class="pill brand plain">' + U.esc(limits.name) + ' plan</span>';

    var monthly = limits.monthly;
    var daily = limits.daily;
    var known = usage.month != null;
    var pct = !known || monthly <= 0 ? 0 : Math.min(100, Math.round((usage.month / monthly) * 100));
    var tone = pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : '';

    var lines = [];
    if (monthly >= 0) {
      lines.push('Used <b>' + (known ? U.money(usage.month) : '—') + '</b> of ' +
        U.money(monthly) + ' SMS this month');
    } else {
      lines.push('Used <b>' + (known ? U.money(usage.month) : '—') + '</b> SMS this month');
    }
    if (daily > 0) {
      lines.push((usage.day != null ? U.money(usage.day) : '—') + ' of ' + U.money(daily) +
        ' in the last 24 hours');
    }

    document.getElementById('usageBlock').innerHTML =
      '<p style="font-size:13.5px;margin:0 0 var(--s3)"><b>' + U.esc(includedText()) + '</b>' +
        (daily > 0 ? ' At most ' + U.money(daily) + ' in any 24 hours.' : '') + '</p>' +
      (monthly > 0
        ? '<div class="prog" style="margin-bottom:var(--s2)"><div class="track"><i class="' + tone +
            '" style="width:' + pct + '%"></i></div><span class="pct">' + pct + '%</span></div>'
        : '') +
      '<p class="field-hint" style="margin:0">' + lines.join(' · ') + '. The month resets on the ' +
        '1st, Dar es Salaam time. Messages that were not sent do not count.</p>' +
      (isFree()
        ? '<p class="field-hint" style="margin:var(--s3) 0 0">The Free plan sends the standard ' +
            'wording shown below. Writing your own messages and announcements comes with a paid plan.</p>' +
          upgradeLinks('')
        : pct >= 80 ? upgradeLinks('Running low?') : '');
  }

  /* ------------------------------------------------------------------ */
  /* sending switches                                                     */
  /* ------------------------------------------------------------------ */
  function renderSettings() {
    var s = settings || { enabled: false, send_hour: 9, overdue_every_days: 7 };

    var hours = '';
    for (var h = 6; h <= 20; h++) {
      hours += '<option value="' + h + '"' + (Number(s.send_hour) === h ? ' selected' : '') +
        '>' + (h < 10 ? '0' + h : h) + ':00</option>';
    }

    var cadences = [[0, 'Never'], [3, 'Every 3 days'], [7, 'Weekly'],
                    [14, 'Every 2 weeks'], [30, 'Monthly']];
    var cadenceOpts = cadences.map(function (c) {
      return '<option value="' + c[0] + '"' +
        (Number(s.overdue_every_days) === c[0] ? ' selected' : '') +
        '>' + c[1] + '</option>';
    }).join('');

    document.getElementById('settingsBlock').innerHTML =
      '<div class="field">' +
        '<label class="switch">' +
          '<input type="checkbox" id="smsEnabled"' + (s.enabled ? ' checked' : '') + '>' +
          '<span class="track"></span>' +
          '<span>Send SMS to tenants</span>' +
        '</label>' +
        '<p class="field-hint">' +
          (s.enabled
            ? 'Messages go out from <b>TENANCY</b>. ' + U.esc(includedText())
            : 'Nothing is sent while this is off.') +
        '</p>' +
      '</div>' +
      '<div class="form-grid" id="smsWhen"' + (s.enabled ? '' : ' hidden') + '>' +
        '<div class="field">' +
          '<label class="field-label" for="smsHour">Send at</label>' +
          '<div class="field-input"><select id="smsHour">' + hours + '</select>' +
            U.icon('chevronDown') + '</div>' +
          '<p class="field-hint">Rent reminders go out at this hour, Dar es Salaam time.</p>' +
        '</div>' +
        '<div class="field">' +
          '<label class="field-label" for="smsCadence">Chase overdue</label>' +
          '<div class="field-input"><select id="smsCadence">' + cadenceOpts + '</select>' +
            U.icon('chevronDown') + '</div>' +
          '<p class="field-hint">How often to repeat while a tenant is behind.</p>' +
        '</div>' +
      '</div>';

    document.getElementById('smsEnabled').addEventListener('change', function (e) {
      save({ enabled: e.target.checked },
        e.target.checked ? 'SMS switched on.' : 'SMS switched off.');
    });
    document.getElementById('smsHour').addEventListener('change', function (e) {
      save({ send_hour: Number(e.target.value) }, 'Sending hour updated.');
    });
    document.getElementById('smsCadence').addEventListener('change', function (e) {
      save({ overdue_every_days: Number(e.target.value) }, 'Cadence updated.');
    });
  }

  function save(patch, message) {
    return TVData.saveSmsSettings(patch)
      .then(function (row) {
        settings = one(row) || Object.assign({}, settings, patch);
        renderSettings();
        renderTemplates();
        renderSub();
        U.tvOk(message || 'Saved.');
      })
      .catch(function (err) {
        TVAlert.toast({ label: 'Could not save', message: errorText(err), onDismiss: false });
        renderSettings();
      });
  }

  /* ------------------------------------------------------------------ */
  /* the messages                                                         */
  /* ------------------------------------------------------------------ */
  function renderTemplates() {
    var on = !!(settings && settings.enabled);
    var free = isFree();
    var host = document.getElementById('templateList');

    document.getElementById('templatesHint').textContent = free
      ? 'The Free plan sends this standard wording. Placeholders are filled in for each tenant.'
      : 'Tap Edit to change the wording. Placeholders are filled in for each tenant.';

    host.innerHTML = KINDS.map(function (k) {
      var stored = templates[k.id];
      var body = free || !stored || !stored.body ? DEFAULTS[k.id] : stored.body;
      var enabled = stored ? stored.enabled !== false : true;
      var p = shape(body).segments;
      /* Inline: .list-row .body span would otherwise stretch a pill across
         the whole row. */
      var pillStyle = ' style="display:inline-flex;vertical-align:middle;margin:0 0 0 6px"';
      var tag = '';
      if (k.own && free) tag = '<span class="pill neutral plain"' + pillStyle + '>Paid plans</span>';
      else if (free) tag = '<span class="pill neutral plain"' + pillStyle + '>Standard wording</span>';
      else if (p > 1) tag = '<span class="pill warn plain"' + pillStyle + '>' + p + ' SMS</span>';

      var tail = '';
      if (k.auto) {
        tail +=
          '<label class="switch is-bare" title="Send automatically">' +
            '<input type="checkbox" data-toggle="' + k.id + '"' +
              (enabled ? ' checked' : '') + (on ? '' : ' disabled') +
              ' aria-label="Send ' + U.esc(k.name.toLowerCase()) + ' automatically">' +
            '<span class="track"></span>' +
          '</label>';
      }
      if (!free && !k.own) {
        tail += '<button class="btn btn-secondary btn-sm" type="button" data-edit="' + k.id +
          '">Edit</button>';
      }

      return (
        '<div class="list-row"' + (on ? '' : ' style="opacity:.55"') + '>' +
          '<span class="lead">' + U.icon(k.icon) + '</span>' +
          '<span class="body">' +
            '<b>' + U.esc(k.name) + tag + '</b>' +
            '<span>' + U.esc(k.blurb) + '</span>' +
            (k.own
              ? '<span>' + (free
                  ? 'Announcements come with a paid plan.'
                  : "Write one from a tenant's page; it goes exactly as you type it.") + '</span>'
              : '<span class="sms-body">' + U.esc(body) + '</span>') +
          '</span>' +
          (tail ? '<span class="tail" style="display:flex;gap:var(--s2);align-items:center">' +
            tail + '</span>' : '') +
        '</div>'
      );
    }).join('');

    host.querySelectorAll('[data-edit]').forEach(function (btn) {
      btn.addEventListener('click', function () { edit(btn.dataset.edit); });
    });
    host.querySelectorAll('[data-toggle]').forEach(function (box) {
      box.addEventListener('change', function () {
        var kind = box.dataset.toggle;
        TVData.saveSmsTemplate(kind, { enabled: box.checked })
          .then(function (row) {
            if (one(row)) templates[kind] = one(row);
            U.tvOk(box.checked ? 'Switched on.' : 'Switched off.');
          })
          .catch(function (err) {
            /* Put the switch back rather than show a state the server never
               accepted. */
            box.checked = !box.checked;
            TVAlert.toast({ label: 'Could not change that', message: errorText(err), onDismiss: false });
          });
      });
    });
  }

  function countLine(text) {
    var s = shape(text);
    var n = s.units;
    var parts = s.segments;
    var unicode = s.encoding === 'unicode';
    return (
      U.esc(n + (unicode ? ' Unicode characters' : ' characters')) + ' · ' +
      (parts <= 1 ? '1 SMS' : '<b style="color:var(--warn)">' + parts + ' SMS</b>') +
      (unicode
        ? ' · <span>emoji or special letters make each SMS hold 70 instead of 160</span>'
        : '') +
      (parts > MAX_TEMPLATE_SMS ? ' · <b style="color:var(--danger)">too long to save</b>' : '')
    );
  }

  function edit(kind) {
    if (isFree()) return;
    var meta = KINDS.filter(function (k) { return k.id === kind; })[0];
    var current = templates[kind] || { body: DEFAULTS[kind], enabled: true };

    U.modal({
      title: meta.name,
      subtitle: meta.blurb,
      submitLabel: 'Save message',
      busyLabel: 'Saving…',
      errorLabel: 'Could not save that',
      body:
        '<div class="field">' +
          '<label class="field-label" for="smsBody">What the tenant receives</label>' +
          '<div class="field-input is-area">' +
            '<textarea id="smsBody" rows="4">' + U.esc(current.body || DEFAULTS[kind]) + '</textarea>' +
          '</div>' +
          '<p class="field-hint" id="smsCount"></p>' +
          '<p class="field-hint">Each placeholder becomes the real value when it is sent ' +
            '(names up to 40 characters), so the sent message can be longer than this.</p>' +
        '</div>' +
        '<p class="field-label" style="margin-top:var(--s4)">Tap to insert</p>' +
        '<div class="sms-chips">' +
          PLACEHOLDERS.map(function (ph) {
            return '<button class="btn btn-secondary btn-sm" type="button" ' +
              'data-ph="' + ph[0] + '" title="' + U.esc(ph[1]) + '">' +
              U.esc(ph[0]) + '</button>';
          }).join('') +
        '</div>' +
        '<button class="btn btn-secondary btn-sm" type="button" id="smsReset" ' +
          'style="margin-top:var(--s4)">Reset to the standard wording</button>',

      onRender: function (form) {
        var area = form.querySelector('#smsBody');
        var count = form.querySelector('#smsCount');

        function refresh() { count.innerHTML = countLine(area.value); }
        area.addEventListener('input', refresh);
        refresh();

        form.querySelectorAll('[data-ph]').forEach(function (chip) {
          chip.addEventListener('click', function () {
            var at = area.selectionStart == null ? area.value.length : area.selectionStart;
            var ph = chip.dataset.ph;
            area.value = area.value.slice(0, at) + ph + area.value.slice(at);
            area.focus();
            area.selectionStart = area.selectionEnd = at + ph.length;
            refresh();
          });
        });

        form.querySelector('#smsReset').addEventListener('click', function () {
          area.value = DEFAULTS[kind];
          refresh();
        });
      },

      onSubmit: function (values, api) {
        var body = (api.form.querySelector('#smsBody').value || '').trim();
        if (!body) throw new Error('The message cannot be empty.');
        if (shape(body).segments > MAX_TEMPLATE_SMS) {
          throw new Error('Keep it to ' + MAX_TEMPLATE_SMS + ' SMS: 459 characters, or 201 if it ' +
            'has emoji or special letters.');
        }

        return TVData.saveSmsTemplate(kind, { body: body }).then(function (row) {
          templates[kind] = one(row) || { kind: kind, body: body, enabled: current.enabled };
          renderTemplates();
          U.tvOk('Message saved.');
          return true;
        });
      },
    });
  }

  /* ------------------------------------------------------------------ */
  /* what went out, and what did not                                      */
  /* ------------------------------------------------------------------ */
  var TONE = {
    delivered: 'ok', sent: 'info', queued: 'neutral', sending: 'neutral',
    failed: 'danger', undelivered: 'danger', skipped: 'warn',
  };
  var SAYS = {
    delivered: 'Delivered', sent: 'Sent', queued: 'Queued', sending: 'Sending',
    failed: 'Failed', undelivered: 'Not delivered', skipped: 'Not sent',
  };

  function renderLog() {
    var host = document.getElementById('logList');
    if (!logRows.length) {
      U.empty(host, {
        icon: 'chat',
        title: 'Nothing sent yet',
        text: 'Messages appear here as they go out, with whether they arrived ' +
          'and why any were not sent.',
      });
      return;
    }

    var byId = (portfolio && portfolio.tenantById) || {};
    host.innerHTML = logRows.map(function (m) {
      var tenant = m.tenant_id ? byId[m.tenant_id] : null;
      var who = tenant && tenant.fullName ? tenant.fullName : (m.phone ? U.phone(m.phone) : 'Tenant');
      var meta = [];
      if (tenant && m.phone) meta.push(U.phone(m.phone));
      meta.push(KIND_NAME[m.kind] || m.kind);
      meta.push(U.dateTime(m.queued_at));
      if (Number(m.segments) > 1) meta.push(m.segments + ' SMS');

      var note = '';
      if (m.error) {
        var colour = m.status === 'skipped' ? 'var(--warn)'
          : (m.status === 'failed' || m.status === 'undelivered') ? 'var(--danger)'
          : 'var(--text-3)';
        note = '<span style="color:' + colour + '">' + U.esc(m.error) + '</span>';
      }

      return (
        '<div class="list-row">' +
          '<span class="lead">' + U.icon(m.status === 'skipped' ? 'alert' : 'chat') + '</span>' +
          '<span class="body">' +
            '<b>' + U.esc(who) + '</b>' +
            '<span>' + U.esc(meta.join(' · ')) + '</span>' +
            (m.body ? '<span class="sms-body">' + U.esc(m.body) + '</span>' : '') +
            note +
          '</span>' +
          '<span class="tail">' +
            '<span class="pill ' + (TONE[m.status] || 'neutral') + ' plain">' +
              U.esc(SAYS[m.status] || m.status) +
            '</span>' +
          '</span>' +
        '</div>'
      );
    }).join('');
  }

  function renderSub() {
    document.getElementById('pageSub').textContent =
      settings && settings.enabled
        ? 'Sending from TENANCY. ' + includedText()
        : 'Switched off: nothing is being sent.';
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                 */
  /* ------------------------------------------------------------------ */
  function render(data) {
    portfolio = data || null;

    return Promise.all([
      TVAuth.getProfile(true).catch(function () { return null; }),
      TVData.getSmsSettings(),
      TVData.getSmsTemplates(),
      TVData.getSmsLog(30),
    ]).then(function (got) {
      planKey = effectivePlan(got[0]);
      settings = one(got[1]);
      templates = {};
      (got[2] || []).forEach(function (t) { templates[t.kind] = t; });
      logRows = got[3] || [];

      return Promise.all([
        loadLimits(planKey),
        countSince(monthStartIso()).catch(function () { return null; }),
        countSince(new Date(Date.now() - 24 * 3600000).toISOString()).catch(function () { return null; }),
      ]);
    }).then(function (more) {
      limits = more[0];
      usage = { month: more[1], day: more[2] };

      TVPage.section('usage', renderUsage);
      TVPage.section('settings', renderSettings);
      TVPage.section('templates', renderTemplates);
      TVPage.section('log', renderLog);
      TVPage.section('sub', renderSub);
    }).catch(function (err) {
      U.pageError(document.querySelector('.page'), new Error(errorText(err)), function () {
        return TVPage.reload();
      });
    });
  }

  /* Exposed for tests: the same arithmetic as the database and the gateway. */
  window.TVSms = { shape: shape, gsmClean: gsmClean };

  TVPage.boot({ render: render });
})();
