/* =========================================================================
   TENANT VISION — UI toolkit
   =========================================================================
   Modals, form building, confirm dialogs, row menus, formatting, skeletons and
   empty states. Everything the pages need to stop being static HTML.

   It renders the classes already defined in tv.css (sections 18-21). It does
   not define styles of its own — the design system forbids forking styles into
   a page, and that applies to JS-generated markup too.
   ========================================================================= */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Escaping. Everything user-entered goes through this before it is    */
  /* interpolated into markup — tenant names and notes are free text.    */
  /* ------------------------------------------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ------------------------------------------------------------------ */
  /* Icons (monoline, 24px grid — no emoji, per DESIGN_SYSTEM.md)        */
  /* ------------------------------------------------------------------ */
  var PATHS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
    user: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.8 3.2-6 7-6s7 2.2 7 6"/>',
    userPlus: '<circle cx="9" cy="8" r="3.4"/><path d="M2 20c0-3.8 3.1-6 7-6 1 0 2 .1 2.8.4"/><path d="M18 9v6M15 12h6"/>',
    userMinus: '<circle cx="9" cy="8" r="3.4"/><path d="M2 20c0-3.8 3.1-6 7-6 1 0 2 .1 2.8.4"/><path d="M15 12h6"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M2 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6"/><path d="M17 8.3a3 3 0 0 1 0 5.4M19 20c0-2-.6-3.4-1.7-4.3"/>',
    home: '<path d="M3 10 12 3l9 7"/><path d="M5 10v10h14V10"/>',
    door: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
    wallet: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    receipt: '<path d="M5 3v18l2-1.4L9 21l2-1.4L13 21l2-1.4L17 21l2-1.4V3z"/><path d="M8 8h8M8 12h8"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/>',
    calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
    bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
    download: '<path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M4 20h16"/>',
    printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 15h12v6H6z"/>',
    send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    phone: '<path d="M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2.2 2A17 17 0 0 1 3 5.2 2 2 0 0 1 5 3z"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 7 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 14.2H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 7a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.8 3H10a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.5a2.5 2.5 0 0 1 4.9.5c0 1.7-2.5 2.5-2.5 2.5"/><path d="M12 17h.01"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    alert: '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M12 8v4M12 16h.01"/>',
    droplet: '<path d="M12 3s6 5.7 6 10a6 6 0 0 1-12 0c0-4.3 6-10 6-10z"/>',
    zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 1-5 5L4 17v3h3l5.7-5.7a4 4 0 0 1 5-5z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    spinner: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    list: '<line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    mapPin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  };

  /**
   * An icon carries width and height attributes so that it has a size even
   * where nobody gave it one.
   *
   * Without them an <svg viewBox="0 0 24 24"> has no intrinsic size, and the
   * global img,svg{max-width:100%} rule lets it expand to fill whatever box it
   * lands in. That produced a 300px house on the room cards and a 400px picture
   * glyph beside the photo-picker label — the same bug twice, in two places
   * that simply forgot a CSS rule.
   *
   * 18px is a presentation attribute, so every stylesheet rule still wins
   * (they run 13px to 24px). It only applies where there was no rule at all,
   * which is exactly where things used to blow up.
   */
  function icon(name, cls) {
    return (
      '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" width="18" height="18" ' +
      'fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (PATHS[name] || '') +
      '</svg>'
    );
  }

  /* ------------------------------------------------------------------ */
  /* Formatting                                                          */
  /* ------------------------------------------------------------------ */
  function money(n) {
    var v = Number(n || 0);
    return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function tzs(n) {
    return 'TZS ' + money(n);
  }

  /** "TZS 280,000" with the currency de-emphasised, for stat cards. */
  function tzsMarkup(n) {
    return '<span class="cur">TZS</span>' + money(n);
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function date(d) {
    var dt = window.TVData ? window.TVData.parseDate(d) : new Date(d);
    if (!dt || isNaN(dt.getTime())) return '—';
    return dt.getDate() + ' ' + MONTHS[dt.getMonth()] + ' ' + dt.getFullYear();
  }

  function dateTime(d) {
    var dt = window.TVData ? window.TVData.parseDate(d) : new Date(d);
    if (!dt || isNaN(dt.getTime())) return '—';
    return (
      date(dt) + ', ' +
      String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0')
    );
  }

  function monthLabel(d) {
    var dt = window.TVData ? window.TVData.parseDate(d) : new Date(d);
    if (!dt || isNaN(dt.getTime())) return '—';
    return MONTHS[dt.getMonth()] + ' ' + dt.getFullYear();
  }

  /** Phone in the local 0XXX XXX XXX shape used across the tables. */
  function phone(p) {
    if (!p) return '—';
    var digits = String(p).replace(/\D/g, '').replace(/^255/, '0');
    if (digits.length === 10) {
      return digits.slice(0, 4) + ' ' + digits.slice(4, 7) + ' ' + digits.slice(7);
    }
    return p;
  }

  /** +255... for wa.me links. */
  function intlPhone(p) {
    var digits = String(p || '').replace(/\D/g, '');
    if (digits.startsWith('0')) return '255' + digits.slice(1);
    if (digits.startsWith('255')) return digits;
    return digits;
  }

  var titleOf = {
    vacant: 'Vacant', occupied: 'Occupied', maintenance: 'Maintenance', reserved: 'Reserved',
    active: 'Active', overdue: 'Overdue', grace_period: 'Grace period',
    vacated: 'Vacated', evicted: 'Evicted',
    cash: 'Cash', mpesa: 'M-Pesa', tigopesa: 'Mixx by Yas (Tigo Pesa)', airtelmoney: 'Airtel Money',
    bank_transfer: 'Bank transfer', pesapal: 'Pesapal', stripe: 'Card',
    rent: 'Rent', deposit: 'Deposit', utility: 'Utility', penalty: 'Penalty', other: 'Other',
    completed: 'Completed', pending: 'Pending', initiated: 'Initiated',
    failed: 'Failed', cancelled: 'Cancelled',
  };

  function label(key) {
    return titleOf[key] || (key ? String(key)[0].toUpperCase() + String(key).slice(1) : '—');
  }

  var PILL_TONE = {
    occupied: 'ok', active: 'ok', completed: 'ok', settled: 'ok',
    vacant: 'danger', overdue: 'danger', failed: 'danger', evicted: 'danger',
    maintenance: 'warn', grace_period: 'warn', pending: 'warn', partial: 'warn',
    reserved: 'info', initiated: 'info',
    vacated: 'neutral', cancelled: 'neutral',
  };

  function pill(status, text) {
    return (
      '<span class="pill ' + (PILL_TONE[status] || 'neutral') + '">' +
      esc(text || label(status)) +
      '</span>'
    );
  }

  /* ------------------------------------------------------------------ */
  /* DOM helpers                                                         */
  /* ------------------------------------------------------------------ */
  function el(html) {
    var t = document.createElement('template');
    t.innerHTML = String(html).trim();
    return t.content.firstElementChild;
  }

  function qs(sel, root) {
    return (root || document).querySelector(sel);
  }

  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms == null ? 220 : ms);
    };
  }

  /** Swap a button into a spinner while `task` runs, then restore it. */
  function busy(btn, labelBusy, task) {
    if (!btn) return Promise.resolve().then(task);
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = icon('spinner', 'spin') + '<span>' + esc(labelBusy) + '</span>';
    return Promise.resolve()
      .then(task)
      .finally(function () {
        btn.disabled = false;
        btn.setAttribute('aria-busy', 'false');
        btn.innerHTML = original;
      });
  }

  /* ------------------------------------------------------------------ */
  /* Form fields                                                         */
  /* ------------------------------------------------------------------ */
  /*
    field = {
      name, label, type, value, placeholder, hint, icon,
      required, span:'full', options:[{value,label}], min, max, step, rows,
      disabled, autocomplete
    }
    type: text | email | tel | password | number | money | date | select |
          textarea | switch | static
  */

  var MONEY_HINT = 'Enter the amount in shillings, e.g. 15,000';

  /**
   * A money field's text as shillings: a number, null when it is empty, or NaN
   * when it is not an amount.
   *
   * It used to delete every character that was not a digit, so "15k" saved as
   * 15 shillings and "300k" as 300 — a silent thousand-fold error on a rent or
   * a payment. Now only digits, spaces, thousands commas and one decimal point
   * are accepted ("10,000" and "1 500 000" still work), and a point followed
   * by three digits is refused too: "15.000" is a thousands separator typed the
   * European way, not fifteen shillings.
   */
  function parseMoney(raw) {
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

  /** A number field's value, null when empty, NaN when it is not a number. */
  function parseNumber(raw) {
    if (raw == null) return null;
    var text = String(raw).trim();
    if (text === '') return null;
    var n = Number(text.replace(/[\s,]/g, ''));
    return isFinite(n) ? n : NaN;
  }

  /**
   * The sentence to show for an error. Server code raises "CODE: sentence";
   * the code is for the program, the sentence for the landlord.
   * TVData.errorInfo() does the full job (it also words raw database
   * failures); pages that load without tv-data.js still get the prefix
   * stripped.
   */
  function errorText(err) {
    if (err == null) return '';
    if (window.TVData && typeof window.TVData.errorInfo === 'function') {
      return window.TVData.errorInfo(err).message;
    }
    var msg = typeof err === 'string' ? err : (err.message || '');
    var m = /^([A-Z_]{3,}):\s*([\s\S]+)$/.exec(String(msg).trim());
    return m ? m[2].trim() : msg;
  }

  function fieldMarkup(f) {
    var id = 'f_' + f.name;
    var cls = 'field' + (f.span === 'full' ? ' full' : '');

    if (f.type === 'switch') {
      return (
        '<div class="' + cls + '" data-field="' + esc(f.name) + '">' +
          '<label class="switch">' +
            '<input type="checkbox" id="' + id + '" name="' + esc(f.name) + '"' +
              (f.value ? ' checked' : '') + '>' +
            '<span class="track"></span>' +
            '<span>' + esc(f.label) + '</span>' +
          '</label>' +
          (f.hint ? '<p class="field-hint">' + esc(f.hint) + '</p>' : '') +
        '</div>'
      );
    }

    if (f.type === 'static') {
      return (
        '<div class="' + cls + '" data-field="' + esc(f.name) + '">' +
          '<span class="field-label">' + esc(f.label) + '</span>' +
          '<p style="font-size:13.5px;font-weight:500">' + esc(f.value) + '</p>' +
        '</div>'
      );
    }

    var inner;
    if (f.type === 'select') {
      var choices = f.options || [];
      var wanted = f.value == null ? '' : String(f.value);
      var found = choices.some(function (o) {
        return String(o.value == null ? o : o.value) === wanted;
      });
      /* A value that is not among the options used to leave nothing marked
         selected, so the browser quietly showed — and submitted — the FIRST
         option. That is how a payment was recorded against the wrong tenant
         and a tenant put in the wrong room. Now the select opens on an empty
         "Choose…" that cannot be picked back, so a required field cannot be
         saved until somebody actually chooses. */
      if (!found && wanted !== '') {
        console.warn(
          '[Tenant Vision] select "' + f.name + '" was given "' + wanted +
          '", which is not one of its options; showing "Choose…" instead of the first option.'
        );
      }
      inner =
        '<select id="' + id + '" name="' + esc(f.name) + '"' +
          (f.required ? ' required' : '') + (f.disabled ? ' disabled' : '') + '>' +
        (found ? '' : '<option value="" disabled selected>Choose…</option>') +
        choices
          .map(function (o) {
            var v = o.value == null ? o : o.value;
            var t = o.label == null ? o : o.label;
            return (
              '<option value="' + esc(v) + '"' +
              (found && String(v) === wanted ? ' selected' : '') + '>' + esc(t) + '</option>'
            );
          })
          .join('') +
        '</select>' + icon('chevronDown');
    } else if (f.type === 'textarea') {
      inner =
        '<textarea id="' + id + '" name="' + esc(f.name) + '" rows="' + (f.rows || 3) + '"' +
        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') +
        (f.required ? ' required' : '') + '>' + esc(f.value || '') + '</textarea>';
    } else {
      var inputType = f.type === 'money' ? 'text' : f.type || 'text';
      inner =
        (f.icon ? icon(f.icon) : '') +
        '<input id="' + id + '" name="' + esc(f.name) + '" type="' + inputType + '"' +
        (f.type === 'money' ? ' inputmode="numeric"' : '') +
        (f.type === 'number' ? ' inputmode="numeric"' : '') +
        (f.min != null ? ' min="' + esc(f.min) + '"' : '') +
        (f.max != null ? ' max="' + esc(f.max) + '"' : '') +
        (f.step != null ? ' step="' + esc(f.step) + '"' : '') +
        (f.autocomplete ? ' autocomplete="' + esc(f.autocomplete) + '"' : '') +
        (f.placeholder ? ' placeholder="' + esc(f.placeholder) + '"' : '') +
        (f.value != null ? ' value="' + esc(f.value) + '"' : '') +
        (f.required ? ' required' : '') +
        (f.disabled ? ' disabled' : '') +
        '>' +
        (f.suffix ? '<span class="suffix">' + esc(f.suffix) + '</span>' : '');
    }

    return (
      '<div class="' + cls + '" data-field="' + esc(f.name) + '">' +
        '<label class="field-label" for="' + id + '">' + esc(f.label) +
          (f.required ? '<span class="req" aria-hidden="true">*</span>' : '') +
        '</label>' +
        '<div class="field-input' + (f.type === 'textarea' ? ' is-area' : '') + '">' +
          inner +
        '</div>' +
        (f.hint ? '<p class="field-hint">' + esc(f.hint) + '</p>' : '') +
      '</div>'
    );
  }

  /** Read every field back out of a rendered form. */
  function readForm(form, fields) {
    var out = {};
    fields.forEach(function (f) {
      if (f.type === 'static') return;
      var node = form.querySelector('[name="' + f.name + '"]');
      if (!node) return;
      if (f.type === 'switch') out[f.name] = node.checked;
      /* NaN for text that is not an amount — validate() turns it into the
         "Enter the amount in shillings" message rather than a wrong number. */
      else if (f.type === 'money') out[f.name] = parseMoney(node.value);
      else if (f.type === 'number') out[f.name] = parseNumber(node.value);
      else out[f.name] = String(node.value).trim();
    });
    return out;
  }

  /** Required-field check, reported with the shared inline error component. */
  function validate(form, fields, values) {
    var firstBad = null;
    fields.forEach(function (f) {
      if (f.type === 'static') return;
      var host = form.querySelector('[data-field="' + f.name + '"]');
      var v = values[f.name];
      var problem = null;

      if (f.required && (v == null || v === '' || (f.type === 'select' && !v))) {
        problem = 'This is required.';
      } else if (f.type === 'money' && v != null && v !== '' && !(typeof v === 'number' && v >= 0)) {
        problem = MONEY_HINT;
      } else if (f.type === 'number' && typeof v === 'number' && isNaN(v)) {
        problem = 'Enter a number.';
      } else if (f.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        problem = 'Enter a valid email address.';
      } else if (typeof f.validate === 'function') {
        problem = f.validate(v, values) || null;
      }

      window.TVAlert.field(host, f.label, problem || false);
      if (problem && !firstBad) firstBad = host;
    });

    if (firstBad) {
      var input = firstBad.querySelector('input,select,textarea');
      if (input) input.focus();
      return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Modal                                                               */
  /* ------------------------------------------------------------------ */
  var openCount = 0;
  var modalSeq = 0;

  /*
    modal({
      title, subtitle, fields, body, wide, slim,
      submitLabel, cancelLabel, danger, extraFoot,
      onSubmit(values, api) -> promise; throw to show an error and stay open
      onRender(bodyEl, api)
    }) -> Promise<result|null>
  */
  function modal(opts) {
    opts = opts || {};
    var fields = opts.fields || [];

    return new Promise(function (resolve) {
      /* The submit button lives in .modal-foot, a SIBLING of <form>, not a
         child of it — .modal-foot is a sticky bar outside the scrollable body
         on purpose, so the buttons stay visible while the fields scroll. A
         type="submit" button only submits the form it is nested inside (or
         one it is explicitly linked to), so without that link a real click
         fired nothing at all: no submit event, no save, no error, silence.
         The form="..." attribute is the standard way to submit a form from a
         button outside it — give the form an id unique to this instance (two
         modals can be in the DOM at once, e.g. a confirm() opened from
         inside another dialog's callback) and point the button at it. */
      var formId = 'tvModalForm' + (++modalSeq);

      var scrim = el('<div class="modal-scrim" role="dialog" aria-modal="true"></div>');
      var box = el(
        '<div class="modal' + (opts.wide ? ' is-wide' : '') + (opts.slim ? ' is-slim' : '') + '">' +
          '<div class="modal-head">' +
            '<div>' +
              '<h2>' + esc(opts.title || '') + '</h2>' +
              (opts.subtitle ? '<p>' + esc(opts.subtitle) + '</p>' : '') +
            '</div>' +
            '<button class="modal-close" type="button" aria-label="Close">' + icon('x') + '</button>' +
          '</div>' +
          '<form class="modal-body" novalidate id="' + formId + '">' +
            '<div class="modal-slot"></div>' +
            (fields.length ? '<div class="form-grid">' + fields.map(fieldMarkup).join('') + '</div>' : '') +
            (opts.body || '') +
          '</form>' +
          '<div class="modal-foot">' +
            (opts.extraFoot || '') +
            '<button class="btn btn-secondary" type="button" data-cancel>' +
              esc(opts.cancelLabel || 'Cancel') + '</button>' +
            (opts.submitLabel === false ? '' :
              '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" type="submit" ' +
              'form="' + formId + '" data-submit>' +
              esc(opts.submitLabel || 'Save') + '</button>') +
          '</div>' +
        '</div>'
      );

      scrim.appendChild(box);
      document.body.appendChild(scrim);

      var form = qs('form', box);
      var slot = qs('.modal-slot', box);
      var submitBtn = qs('[data-submit]', box);
      var previouslyFocused = document.activeElement;

      openCount++;
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(function () { scrim.classList.add('show'); });

      var api = {
        close: close,
        slot: slot,
        form: form,
        body: form,
        submitBtn: submitBtn,
        values: function () { return readForm(form, fields); },
        error: function (err) {
          slot.innerHTML = '';
          window.TVAlert.error(slot, {
            label: opts.errorLabel || 'Could not save',
            /* The sentence, never "PLAN_LIMIT: …". */
            message: errorText(err) || undefined,
            error: err,
            onDismiss: false,
          });
        },
        clearError: function () { slot.innerHTML = ''; },
      };

      function close(result) {
        scrim.classList.remove('show');
        openCount = Math.max(0, openCount - 1);
        if (openCount === 0) document.body.style.overflow = '';
        document.removeEventListener('keydown', onKey, true);
        setTimeout(function () {
          scrim.remove();
          if (previouslyFocused && previouslyFocused.focus) previouslyFocused.focus();
        }, 180);
        resolve(result === undefined ? null : result);
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close(null);
          return;
        }
        /* Focus trap — Tab must not escape an open dialog. */
        if (e.key === 'Tab') {
          var focusable = box.querySelectorAll(
            'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]'
          );
          if (!focusable.length) return;
          var first = focusable[0];
          var last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }

      document.addEventListener('keydown', onKey, true);
      qs('.modal-close', box).addEventListener('click', function () { close(null); });
      qs('[data-cancel]', box).addEventListener('click', function () { close(null); });
      scrim.addEventListener('mousedown', function (e) {
        if (e.target === scrim) close(null);
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        api.clearError();
        var values = readForm(form, fields);
        if (!validate(form, fields, values)) return;
        if (!opts.onSubmit) return close(values);

        busy(submitBtn, opts.busyLabel || 'Saving…', function () {
          /* Called inside then() so a synchronous throw in onSubmit is shown in
             the modal like a rejected promise, instead of escaping as an
             unhandled rejection that leaves the dialog silently stuck. */
          return Promise.resolve().then(function () {
            return opts.onSubmit(values, api);
          }).then(
            function (result) {
              if (result !== false) close(result === undefined ? values : result);
            },
            function (err) {
              api.error(err);
            }
          );
        });
      });

      /* Say what is wrong with an amount as soon as the landlord leaves the
         field, not only when they press Save. */
      fields.forEach(function (f) {
        if (f.type !== 'money') return;
        var input = form.querySelector('[name="' + f.name + '"]');
        var host = form.querySelector('[data-field="' + f.name + '"]');
        if (!input || !host) return;
        input.addEventListener('change', function () {
          var v = parseMoney(input.value);
          window.TVAlert.field(host, f.label, typeof v === 'number' && isNaN(v) ? MONEY_HINT : false);
        });
      });

      if (opts.onRender) opts.onRender(form, api);

      /* Focus the first real input, not the close button. */
      var firstInput = form.querySelector('input:not([type=checkbox]),select,textarea');
      if (firstInput) setTimeout(function () { firstInput.focus(); }, 60);
    });
  }

  /** Yes/no dialog. Resolves true only when confirmed. */
  function confirm(opts) {
    opts = opts || {};
    return modal({
      slim: true,
      title: opts.title || 'Are you sure?',
      body: '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
            esc(opts.message || '') + '</p>',
      submitLabel: opts.confirmLabel || 'Confirm',
      cancelLabel: opts.cancelLabel || 'Cancel',
      danger: opts.danger !== false,
      busyLabel: opts.busyLabel || 'Working…',
      errorLabel: opts.errorLabel || 'Could not complete',
      onSubmit: function () {
        return opts.onConfirm ? Promise.resolve(opts.onConfirm()).then(function () { return true; }) : true;
      },
    }).then(function (r) {
      return r !== null;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Row menu                                                            */
  /* ------------------------------------------------------------------ */
  var openMenu = null;

  function closeMenu() {
    if (openMenu) {
      openMenu.remove();
      openMenu = null;
      document.removeEventListener('mousedown', onOutside, true);
      document.removeEventListener('keydown', onMenuKey, true);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    }
  }
  function onOutside(e) {
    if (openMenu && !openMenu.contains(e.target)) closeMenu();
  }
  function onMenuKey(e) {
    if (e.key === 'Escape') closeMenu();
  }

  /** items: [{label, icon, danger, onClick}] or 'divider' */
  function menu(anchor, items) {
    closeMenu();
    var box = el('<div class="menu" role="menu"></div>');

    items.forEach(function (it) {
      if (it === 'divider') {
        box.appendChild(el('<hr>'));
        return;
      }
      var btn = el(
        '<button type="button" role="menuitem"' + (it.danger ? ' class="danger"' : '') + '>' +
        (it.icon ? icon(it.icon) : '') + '<span>' + esc(it.label) + '</span></button>'
      );
      btn.addEventListener('click', function () {
        closeMenu();
        if (it.onClick) it.onClick();
      });
      box.appendChild(btn);
    });

    document.body.appendChild(box);

    /* Position under the anchor, flipping when it would leave the viewport. */
    var r = anchor.getBoundingClientRect();
    var w = box.offsetWidth;
    var h = box.offsetHeight;
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    var top = r.bottom + 6;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    box.style.left = left + 'px';
    box.style.top = top + 'px';

    openMenu = box;
    setTimeout(function () {
      document.addEventListener('mousedown', onOutside, true);
      document.addEventListener('keydown', onMenuKey, true);
      window.addEventListener('scroll', closeMenu, true);
      window.addEventListener('resize', closeMenu);
    }, 0);

    var first = box.querySelector('button');
    if (first) first.focus();
    return box;
  }

  /* ------------------------------------------------------------------ */
  /* Loading + empty states                                              */
  /* ------------------------------------------------------------------ */
  function skeletonRows(tbody, columns, rows) {
    if (!tbody) return;
    var widths = ['w-80', 'w-60', 'w-40', 'w-60', 'w-40', 'w-80', 'w-60', 'w-20'];
    var html = '';
    for (var r = 0; r < (rows || 5); r++) {
      html += '<tr>';
      for (var c = 0; c < columns; c++) {
        html += '<td><span class="sk ' + widths[c % widths.length] + '"></span></td>';
      }
      html += '</tr>';
    }
    tbody.innerHTML = html;
  }

  /** Replaces a table body with a single full-width empty state. */
  function emptyRow(tbody, columns, opts) {
    if (!tbody) return;
    var tr = el('<tr><td colspan="' + columns + '" style="padding:0"></td></tr>');
    tbody.innerHTML = '';
    tbody.appendChild(tr);
    empty(tr.firstElementChild, opts);
  }

  function empty(host, opts) {
    if (!host) return;
    opts = opts || {};
    var node = el(
      '<div class="empty">' +
        '<div class="ico">' + icon(opts.icon || 'home') + '</div>' +
        '<h3>' + esc(opts.title || 'Nothing here yet') + '</h3>' +
        '<p>' + esc(opts.text || '') + '</p>' +
        (opts.actionLabel
          ? '<button class="btn btn-primary" type="button" data-act>' +
            icon('plus') + esc(opts.actionLabel) + '</button>'
          : '') +
        (opts.secondaryLabel
          ? ' <button class="btn btn-secondary" type="button" data-act2>' +
            esc(opts.secondaryLabel) + '</button>'
          : '') +
      '</div>'
    );
    host.innerHTML = '';
    host.appendChild(node);
    var a = node.querySelector('[data-act]');
    if (a && opts.onAction) a.addEventListener('click', opts.onAction);
    var b = node.querySelector('[data-act2]');
    if (b && opts.onSecondary) b.addEventListener('click', opts.onSecondary);
  }

  /** First frame of a stack that belongs to our own code, as "file:line". */
  function sourceOf(err) {
    var stack = (err && err.stack) || '';
    var lines = stack.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/\/assets\/(?:pages\/)?([\w.-]+\.js)[^:]*:(\d+):(\d+)/);
      if (m) return m[1] + ':' + m[2];
    }
    return '';
  }

  /** Whole-page failure, using the shared inline error component. */
  function pageError(host, err, onRetry) {
    if (!host) return;

    /* Emptying the host destroys every element the page's render() is about to
       write into — #pageSub, #stats, #tiles and the rest. Retry would then load
       the data perfectly well and die on the first getElementById, which is why
       a failed page could never recover from its own Retry button: the error
       display had eaten the page it was offering to redraw.
       Keep the skeleton from BEFORE the first failure and put it back on the
       way out. Guarded, so a second failure does not overwrite the stash with
       the error markup itself. */
    if (host.__tvSkeleton == null) host.__tvSkeleton = host.innerHTML;

    host.innerHTML = '';
    var wrap = el('<div style="padding:var(--s8) var(--s5)"></div>');
    host.appendChild(wrap);

    window.TVAlert.error(wrap, {
      label: 'Could not load',
      message: errorText(err) || undefined,
      error: err,
      onRetry: onRetry
        ? function () {
            host.innerHTML = host.__tvSkeleton;
            host.__tvSkeleton = null;
            return onRetry();
          }
        : onRetry,
      onDismiss: false,
    });

    /* Always log the whole thing — the banner has to stay short, but the
       console should carry everything needed to fix it. */
    if (err && err.stack) console.error('[Tenant Vision] page render failed\n', err);

    var where = sourceOf(err);
    if (where) {
      var text = wrap.querySelector('.err-text');
      if (text) {
        text.insertAdjacentHTML(
          'beforeend',
          '<div style="margin-top:6px;font-size:11.5px;color:var(--text-3);' +
            'font-family:\'IBM Plex Mono\',ui-monospace,monospace">' + esc(where) + '</div>'
        );
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Search / sort helpers                                               */
  /* ------------------------------------------------------------------ */
  function matches(row, query, keys) {
    if (!query) return true;
    var q = query.toLowerCase();
    return keys.some(function (k) {
      var v = typeof k === 'function' ? k(row) : row[k];
      return String(v == null ? '' : v).toLowerCase().indexOf(q) !== -1;
    });
  }

  function sortBy(rows, key, dir) {
    var sign = dir === 'desc' ? -1 : 1;
    return rows.slice().sort(function (a, b) {
      var av = typeof key === 'function' ? key(a) : a[key];
      var bv = typeof key === 'function' ? key(b) : b[key];
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * sign;
      return String(av).localeCompare(String(bv)) * sign;
    });
  }

  /* ------------------------------------------------------------------ */
  /* CSV export                                                          */
  /* ------------------------------------------------------------------ */
  function csv(filename, headers, rows) {
    function cell(v) {
      var s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    var body = [headers.map(cell).join(',')]
      .concat(rows.map(function (r) { return r.map(cell).join(','); }))
      .join('\r\n');

    /* BOM so Excel opens UTF-8 correctly — tenant names carry accents. */
    var blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /** Confirmation toast. Thin alias so pages never reach past TVUI. */
  function tvOk(message, label) {
    return window.TVAlert.success(message, label);
  }

  window.TVUI = {
    esc: esc, el: el, qs: qs, icon: icon, debounce: debounce, busy: busy, tvOk: tvOk,
    money: money, tzs: tzs, tzsMarkup: tzsMarkup,
    date: date, dateTime: dateTime, monthLabel: monthLabel,
    phone: phone, intlPhone: intlPhone, label: label, pill: pill,
    fieldMarkup: fieldMarkup, readForm: readForm, validate: validate,
    parseMoney: parseMoney, parseNumber: parseNumber, MONEY_HINT: MONEY_HINT,
    errorText: errorText,
    modal: modal, confirm: confirm, menu: menu, closeMenu: closeMenu,
    skeletonRows: skeletonRows, empty: empty, emptyRow: emptyRow, pageError: pageError,
    matches: matches, sortBy: sortBy, csv: csv,
    MONTHS: MONTHS,
  };
})();
