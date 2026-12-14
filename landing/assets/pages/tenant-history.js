/* Tenant history — ported from tenant_history_screen.dart.
   The legacy version kept a separate PastTenant model. Here a vacated tenant is
   the same row with status 'vacated', so their payment history is never split
   across two places. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');

  var sort = { key: 'start_date', dir: 'desc' };
  var filter = 'past';
  var query = '';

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

  /** How long the tenancy ran, in whole months. */
  function monthsOccupied(t) {
    var start = TVData.parseDate(t.start_date);
    if (!start) return 0;
    var end = t.status === 'active' ? new Date() : TVData.parseDate(t.lease_end_date) || new Date();
    var months =
      (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    return Math.max(0, months);
  }

  function past(data) {
    return data.tenants.filter(function (t) {
      return t.status === 'vacated' || t.status === 'evicted';
    });
  }

  function visible(data) {
    var rows = data.tenants.filter(function (t) {
      if (filter === 'past' && t.status !== 'vacated' && t.status !== 'evicted') return false;
      if (filter === 'current' && t.status !== 'active') return false;
      if (filter === 'owing' && !(t.balanceDue > 0)) return false;
      return U.matches(t, query, ['fullName', 'phone', 'email', 'houseName', 'roomNumber']);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    var gone = past(data);
    var lifetime = data.payments.reduce(function (s, p) {
      return p.status === 'completed' ? s + Number(p.amount || 0) : s;
    }, 0);
    var writtenOff = gone.reduce(function (s, t) { return s + t.balanceDue; }, 0);
    var avgStay = gone.length
      ? Math.round(gone.reduce(function (s, t) { return s + monthsOccupied(t); }, 0) / gone.length)
      : 0;

    document.getElementById('pageSub').textContent = data.tenants.length
      ? data.tenants.length + (data.tenants.length === 1 ? ' tenant' : ' tenants') +
        ' on record, ' + gone.length + ' of whom have moved out.'
      : 'No tenants on record yet.';

    document.getElementById('stats').innerHTML = [
      stat('users', 'Tenants on record', data.tenants.length,
        data.activeTenants.length + ' currently renting'),
      stat('userMinus', 'Moved out', gone.length,
        gone.length ? 'Their history is kept in full' : 'Nobody has moved out yet'),
      stat('calendar', 'Average stay', avgStay + '<span class="cur"> mo</span>',
        gone.length ? 'Across tenants who have left' : '—'),
      stat('wallet', 'Collected all time', U.tzsMarkup(lifetime),
        writtenOff ? U.tzs(writtenOff) + ' left unpaid on exit' : 'Nothing left unpaid',
        writtenOff ? 'is-warn' : 'is-ok'),
    ].join('');

    var rows = visible(data);
    document.getElementById('countHint').textContent =
      rows.length + ' of ' + data.tenants.length + ' shown';

    if (!data.tenants.length) {
      U.emptyRow(rowsEl, 9, {
        icon: 'users',
        title: 'No tenants on record',
        text: 'Once you add tenants, their full history stays here even after they move out.',
        actionLabel: 'Add tenant',
        onAction: function () {
          TVActions.assignTenant(data).then(function (r) { if (r) TVPage.reload(); });
        },
      });
      return;
    }

    if (!rows.length) {
      U.emptyRow(rowsEl, 9, {
        icon: 'search',
        title: filter === 'past' ? 'Nobody has moved out yet' : 'Nothing matches',
        text: filter === 'past'
          ? 'When you vacate a tenant they appear here, with everything they paid.'
          : 'No tenant matches the current search or filter.',
        actionLabel: 'Show everyone',
        onAction: function () {
          filter = 'all'; query = '';
          document.getElementById('filterLabel').textContent = 'Everyone';
          render(TVPage.data);
        },
      });
      return;
    }

    rowsEl.innerHTML = rows.map(rowMarkup).join('');

    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = data.tenantById[btn.dataset.menu];
        if (!t) return;
        var items = [
          { label: 'Payment history', icon: 'receipt', onClick: function () { showLedger(t); } },
          { label: 'Export their receipts', icon: 'download', onClick: function () { exportOne(t); } },
        ];
        /* Arrears are still collected after someone leaves; the payment is
           recorded against exactly this tenant. */
        if (t.balanceDue > 0) {
          items.unshift({ label: 'Record a payment', icon: 'wallet', onClick: function () {
            TVActions.recordPayment(data, { tenantId: t.id }).then(function (r) {
              if (r) TVPage.reload();
            });
          } });
        }
        U.menu(btn, items);
      });
    });
  }

  function rowMarkup(t) {
    var leftOwing = (t.status === 'vacated' || t.status === 'evicted') && t.balanceDue > 0;
    return (
      '<tr>' +
        '<td><span class="person"><span class="pa">' + U.esc(t.initials || '?') + '</span>' +
          '<span class="pn"><b>' + U.esc(t.fullName) + '</b>' +
          '<span>' + U.esc(U.phone(t.phone)) + '</span></span></span></td>' +
        '<td>' + U.esc(t.houseName) + '</td>' +
        '<td>' + U.esc(t.roomNumber) + '</td>' +
        '<td>' + U.date(t.start_date) + '</td>' +
        '<td>' + (t.status === 'active'
          ? '<span class="pill ok">Still renting</span>'
          : U.date(t.lease_end_date)) + '</td>' +
        '<td class="num">' + monthsOccupied(t) + '</td>' +
        '<td class="num">' + U.money(t.totalPaid) + '</td>' +
        '<td class="num"' + (leftOwing ? ' style="color:var(--danger)"' : '') + '>' +
          (t.balanceDue > 0 ? U.money(t.balanceDue) : '—') + '</td>' +
        '<td class="row-actions">' +
          '<button type="button" data-menu="' + t.id + '" ' +
            'aria-label="History for ' + U.esc(t.fullName) + '">' + U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function showLedger(t) {
    var payments = (t.payments || []).slice().sort(function (a, b) {
      return TVData.parseDate(b.payment_date) - TVData.parseDate(a.payment_date);
    });

    function row(k, v) {
      return '<div class="dl-row"><dt>' + U.esc(k) + '</dt><dd>' + U.esc(v) + '</dd></div>';
    }

    U.modal({
      wide: true,
      title: t.fullName,
      subtitle: t.houseName + ' · ' + t.roomNumber,
      submitLabel: false,
      cancelLabel: 'Close',
      body:
        '<dl class="dl" style="margin-bottom:var(--s5)">' +
          row('Moved in', U.date(t.start_date)) +
          row('Moved out', t.status === 'active' ? 'Still renting' : U.date(t.lease_end_date)) +
          row('Months occupied', String(monthsOccupied(t))) +
          row('Monthly rent', U.tzs(t.monthly_rent)) +
          row('Rent paid', U.tzs(t.totalPaid)) +
          (Number(t.depositPaid) > 0 ? row('Deposit paid', U.tzs(t.depositPaid)) : '') +
          (Number(t.otherPaid) > 0 ? row('Utilities, penalties and other', U.tzs(t.otherPaid)) : '') +
          row(t.status === 'active' ? 'Rent owing' : 'Rent owing on exit',
            t.balanceDue > 0 ? U.tzs(t.balanceDue) : 'Nothing owing') +
        '</dl>' +
        (payments.length
          ? '<div class="table-wrap compact"><table class="tv" style="min-width:0">' +
              '<thead><tr><th>Receipt</th><th>Date</th><th>For</th><th>Method</th>' +
              '<th>Amount</th></tr></thead>' +
              '<tbody>' + payments.map(function (p) {
                var isVoid = p.status === 'cancelled';
                return '<tr><td class="id">' + U.esc(p.receipt_number || '—') + '</td>' +
                  '<td>' + U.date(p.payment_date) + '</td>' +
                  '<td>' + U.esc(U.label(p.payment_type || 'rent')) +
                    (isVoid ? ' ' + U.pill('cancelled', 'Void') : '') + '</td>' +
                  '<td>' + U.esc(U.label(p.payment_method)) + '</td>' +
                  '<td class="num"' +
                    (isVoid ? ' style="text-decoration:line-through;color:var(--text-3)"' : '') +
                    '>' + U.money(p.amount) + '</td></tr>';
              }).join('') + '</tbody></table></div>'
          : '<p class="field-hint">No payments were recorded for this tenant.</p>'),
    });
  }

  function exportOne(t) {
    if (!(t.payments || []).length) {
      TVAlert.toast({
        label: 'Nothing to export',
        message: 'No payments were recorded for ' + t.fullName + '.',
        onDismiss: false,
      });
      return;
    }
    U.csv(
      'receipts-' + t.fullName.replace(/\s+/g, '-').toLowerCase() + '.csv',
      ['Receipt', 'Date', 'For', 'Method', 'Amount (TZS)', 'Status', 'Reference', 'Notes'],
      t.payments.map(function (p) {
        return [
          p.receipt_number, TVData.toDateInput(p.payment_date),
          U.label(p.payment_type || 'rent'), U.label(p.payment_method), p.amount,
          p.status === 'cancelled' ? 'Void' : U.label(p.status || 'completed'),
          p.reference || '', p.notes || '',
        ];
      })
    );
  }

  /* ---- controls ---- */
  document.getElementById('filterBtn').addEventListener('click', function () {
    U.menu(this, [
      { label: 'Moved out', icon: 'userMinus', onClick: function () { setFilter('past', 'Moved out'); } },
      { label: 'Still renting', icon: 'users', onClick: function () { setFilter('current', 'Still renting'); } },
      { label: 'Left owing', icon: 'clock', onClick: function () { setFilter('owing', 'Left owing'); } },
      'divider',
      { label: 'Everyone', icon: 'filter', onClick: function () { setFilter('all', 'Everyone'); } },
    ]);
  });

  function setFilter(value, label) {
    filter = value;
    document.getElementById('filterLabel').textContent = label;
    render(TVPage.data);
  }

  document.querySelectorAll('.th-sort').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.dataset.sort;
      sort = { key: key, dir: sort.key === key && sort.dir === 'asc' ? 'desc' : 'asc' };
      document.querySelectorAll('.th-sort').forEach(function (o) { o.removeAttribute('data-dir'); });
      th.setAttribute('data-dir', sort.dir);
      render(TVPage.data);
    });
  });

  document.getElementById('exportBtn').addEventListener('click', function () {
    var data = TVPage.data;
    if (!data || !data.tenants.length) {
      TVAlert.toast({ label: 'Nothing to export', message: 'No tenants on record.', onDismiss: false });
      return;
    }
    U.csv(
      'tenant-vision-tenant-history-' + TVData.toDateInput(new Date()) + '.csv',
      ['Tenant', 'Phone', 'Email', 'Property', 'Room', 'Moved in', 'Moved out',
       'Months', 'Monthly rent (TZS)', 'Rent paid (TZS)', 'Rent balance (TZS)', 'Status'],
      visible(data).map(function (t) {
        return [
          t.fullName, t.phone || '', t.email || '', t.houseName, t.roomNumber,
          TVData.toDateInput(t.start_date),
          t.status === 'active' ? '' : TVData.toDateInput(t.lease_end_date),
          monthsOccupied(t), t.monthly_rent, t.totalPaid, t.balanceDue, U.label(t.status),
        ];
      })
    );
  });

  TVPage.boot({
    render: render,
    onSearch: function (q, data) {
      query = q;
      if (q) filter = 'all';
      render(data);
    },
  });
})();
