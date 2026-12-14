/* Payments page — the receipt ledger. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');

  var sort = { key: 'payment_date', dir: 'desc' };
  var filter = 'all';
  var query = '';
  var page = 0;
  var PER_PAGE = 25;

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

  function inThisMonth(p) {
    var now = new Date();
    var d = TVData.parseDate(p.payment_date);
    return d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  function isVoid(p) {
    return p.status === 'cancelled';
  }

  function visible(data) {
    var rows = data.payments.filter(function (p) {
      if (filter === 'month' && !inThisMonth(p)) return false;
      if (filter === 'void' && !isVoid(p)) return false;
      if (filter !== 'all' && filter !== 'month' && filter !== 'void' &&
          p.payment_method !== filter) return false;
      return U.matches(p, query, [
        'receipt_number', 'tenantName', 'houseName', 'roomNumber', 'reference', 'notes',
      ]);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    var all = data.payments;
    /* A voided receipt keeps its number and its row, and counts for nothing. */
    var counted = all.filter(function (p) { return p.status === 'completed'; });
    var voided = all.filter(isVoid).length;
    var thisMonth = counted.filter(inThisMonth);
    var monthTotal = thisMonth.reduce(function (sum, p) { return sum + Number(p.amount || 0); }, 0);
    var total = counted.reduce(function (sum, p) { return sum + Number(p.amount || 0); }, 0);
    var rate = TVActions.rentCollection(data).rate;

    /* Which method is used most — useful for a landlord deciding what to push. */
    var byMethod = {};
    counted.forEach(function (p) {
      byMethod[p.payment_method] = (byMethod[p.payment_method] || 0) + 1;
    });
    var topMethod = Object.keys(byMethod).sort(function (a, b) {
      return byMethod[b] - byMethod[a];
    })[0];

    document.getElementById('pageSub').textContent = all.length
      ? counted.length + (counted.length === 1 ? ' payment' : ' payments') + ' recorded, ' +
        U.tzs(total) + ' in total' +
        (voided ? ' (' + voided + ' voided ' + (voided === 1 ? 'receipt' : 'receipts') + ' not counted)' : '') +
        '. Open a row for its receipt.'
      : 'No payments recorded yet.';

    document.getElementById('stats').innerHTML = [
      stat('wallet', 'Collected this month', U.tzsMarkup(monthTotal),
        thisMonth.length + (thisMonth.length === 1 ? ' payment' : ' payments') + ' this month',
        'is-ok'),
      stat('receipt', 'Receipts issued', all.length,
        all.length
          ? 'Latest ' + U.date(all[0].payment_date) + (voided ? ' · ' + voided + ' void' : '')
          : 'None yet'),
      stat('chart', 'Rent collection rate', Math.round(rate) + '<span class="cur">%</span>',
        'Of rent billed to current tenants',
        rate >= 90 ? 'is-ok' : rate >= 70 ? 'is-warn' : 'is-danger'),
      stat('phone', 'Most used method', topMethod ? U.label(topMethod) : '—',
        topMethod ? byMethod[topMethod] + ' of ' + counted.length + ' payments' : 'No payments yet'),
    ].join('');

    var rows = visible(data);
    var pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    if (page >= pages) page = pages - 1;
    var slice = rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

    document.getElementById('countHint').textContent =
      rows.length === all.length ? '' : rows.length + ' of ' + all.length + ' shown';

    if (!all.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'receipt',
        title: 'No payments yet',
        text: 'Record the first payment and Tenant Vision issues a numbered receipt you can print or send.',
        actionLabel: 'Record payment',
        onAction: add,
      });
      document.getElementById('foot').hidden = true;
      return;
    }

    if (!slice.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'search',
        title: 'Nothing matches',
        text: 'No payment matches the current search or filter.',
        actionLabel: 'Clear filter',
        onAction: function () {
          filter = 'all'; query = ''; page = 0;
          document.getElementById('filterLabel').textContent = 'Filter';
          render(TVPage.data);
        },
      });
      document.getElementById('foot').hidden = true;
      return;
    }

    rowsEl.innerHTML = slice.map(rowMarkup).join('');

    rowsEl.querySelectorAll('[data-receipt]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('.row-actions')) return;
        var p = data.payments.find(function (x) { return x.id === tr.dataset.receipt; });
        if (p) TVActions.showReceipt(p);
      });
    });

    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var p = data.payments.find(function (x) { return x.id === btn.dataset.menu; });
        openMenu(btn, p, data);
      });
    });

    renderPager(rows.length, pages);
  }

  function rowMarkup(p) {
    var voidRow = isVoid(p);
    return (
      '<tr data-receipt="' + U.esc(p.id) + '" style="cursor:pointer' +
        (voidRow ? ';color:var(--text-3)' : '') + '">' +
        '<td class="id">' + U.esc(p.receipt_number || '—') + '</td>' +
        '<td class="strong">' + U.esc(p.tenantName) + '</td>' +
        '<td>' + U.esc(p.houseName) + '</td>' +
        '<td>' + U.esc(p.roomNumber) + '</td>' +
        '<td><span class="pill neutral plain">' + U.esc(U.label(p.payment_method)) + '</span>' +
          (p.payment_type && p.payment_type !== 'rent'
            ? ' <span class="pill info plain">' + U.esc(U.label(p.payment_type)) + '</span>'
            : '') +
        '</td>' +
        '<td>' + U.date(p.payment_date) + '</td>' +
        '<td class="num"' + (voidRow ? ' style="text-decoration:line-through;color:var(--text-3)"' : '') + '>' +
          U.money(p.amount) + '</td>' +
        '<td class="row-actions" style="white-space:nowrap">' +
          (voidRow ? U.pill('cancelled', 'Void') + ' ' : '') +
          '<button type="button" data-menu="' + U.esc(p.id) + '" ' +
            'aria-label="Manage receipt ' + U.esc(p.receipt_number || '') + '">' +
            U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, payment, data) {
    if (!payment) return;
    var items = [
      { label: 'View receipt', icon: 'receipt', onClick: function () {
          TVActions.showReceipt(payment);
        } },
      { label: 'Print receipt', icon: 'printer', onClick: function () {
          TVActions.showReceipt(payment).then(function () {});
          setTimeout(function () { window.print(); }, 400);
        } },
      { label: 'View tenant', icon: 'user', onClick: function () {
          window.location.href = 'tenants.html?tenant=' + payment.tenant_id;
        } },
    ];
    /* Voided, never deleted: the receipt number stays used and the row stays
       visible, so the sequence of receipts never has a hole in it. */
    if (!isVoid(payment)) {
      items.push('divider');
      items.push({ label: 'Void payment', icon: 'x', danger: true, onClick: function () {
        TVActions.voidPayment(payment).then(reloadIf);
      } });
    }
    U.menu(btn, items);
  }

  function renderPager(total, pages) {
    var foot = document.getElementById('foot');
    foot.hidden = total <= PER_PAGE;
    if (foot.hidden) return;
    var from = page * PER_PAGE + 1;
    var to = Math.min(total, (page + 1) * PER_PAGE);
    document.getElementById('pagerLabel').textContent =
      from + ' to ' + to + ' of ' + total + ' payments';
    document.getElementById('prevBtn').disabled = page === 0;
    document.getElementById('nextBtn').disabled = page >= pages - 1;
  }

  function reloadIf(result) {
    if (result) TVPage.reload();
  }

  function add() {
    TVActions.recordPayment(TVPage.data).then(reloadIf);
  }

  /* ---- controls ---- */
  document.getElementById('addBtn').addEventListener('click', add);

  document.getElementById('prevBtn').addEventListener('click', function () {
    page = Math.max(0, page - 1);
    render(TVPage.data);
  });
  document.getElementById('nextBtn').addEventListener('click', function () {
    page += 1;
    render(TVPage.data);
  });

  document.getElementById('filterBtn').addEventListener('click', function () {
    var items = [
      { label: 'All payments', icon: 'receipt', onClick: function () { setFilter('all', 'Filter'); } },
      { label: 'This month', icon: 'calendar', onClick: function () { setFilter('month', 'This month'); } },
      { label: 'Voided', icon: 'x', onClick: function () { setFilter('void', 'Voided'); } },
      'divider',
    ];
    TVActions.METHODS.forEach(function (m) {
      items.push({ label: m.label, icon: 'wallet', onClick: function () { setFilter(m.value, m.label); } });
    });
    U.menu(this, items);
  });

  function setFilter(value, label) {
    filter = value;
    page = 0;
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
    if (!data || !data.payments.length) {
      TVAlert.toast({
        label: 'Nothing to export',
        message: 'Record a payment first.',
        onDismiss: false,
      });
      return;
    }
    U.csv(
      'tenant-vision-payments-' + TVData.toDateInput(new Date()) + '.csv',
      ['Receipt', 'Tenant', 'Property', 'Room', 'Method', 'Type', 'Date', 'Amount (TZS)',
       'Status', 'Reference', 'Notes'],
      visible(data).map(function (p) {
        return [
          p.receipt_number, p.tenantName, p.houseName, p.roomNumber,
          U.label(p.payment_method), U.label(p.payment_type),
          TVData.toDateInput(p.payment_date), p.amount,
          isVoid(p) ? 'Void' : U.label(p.status || 'completed'),
          p.reference || '', p.notes || '',
        ];
      })
    );
  });

  TVPage.boot({
    render: render,
    onSearch: function (q, data) {
      query = q;
      page = 0;
      render(data);
    },
  });
})();
