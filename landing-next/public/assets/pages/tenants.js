/* Tenants page — every lease, with balances computed from payment history. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');

  var sort = { key: 'fullName', dir: 'asc' };
  var filter = 'active';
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

  function visible(data) {
    var rows = data.tenants.filter(function (t) {
      if (filter === 'active' && t.status !== 'active') return false;
      if (filter === 'overdue' && !t.isOverdue) return false;
      if (filter === 'vacated' && t.status !== 'vacated') return false;
      return U.matches(t, query, [
        'fullName', 'phone', 'email', 'houseName', 'roomNumber', 'national_id',
      ]);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    var s = TVData.summary(data);
    var active = data.activeTenants;
    var avgRent = active.length
      ? active.reduce(function (sum, t) { return sum + Number(t.monthly_rent || 0); }, 0) / active.length
      : 0;

    document.getElementById('pageSub').textContent = active.length
      ? active.length + (active.length === 1 ? ' active lease' : ' active leases') +
        ' across ' + data.houses.length +
        (data.houses.length === 1 ? ' property' : ' properties') +
        '. Balances update as payments are recorded.'
      : 'No tenants yet. Assign someone to a vacant room to begin.';

    document.getElementById('stats').innerHTML = [
      stat('users', 'Active leases', active.length,
        (active.length - s.overdueCount) + ' paid up · ' + s.overdueCount + ' in arrears',
        'is-ok'),
      stat('clock', 'Overdue', s.overdueCount,
        s.outstanding ? U.tzs(s.outstanding) + ' outstanding' : 'Nothing outstanding',
        s.overdueCount ? 'is-danger' : ''),
      /* rentRunningOut arrives sorted by paid-through date, soonest first. */
      stat('calendar', 'Rent running out in 60 days', s.rentRunningOut.length,
        s.rentRunningOut.length
          ? 'Earliest ' + U.date(s.rentRunningOut[0].paidThrough)
          : 'All paid up beyond 60 days',
        s.rentRunningOut.length ? 'is-warn' : ''),
      stat('wallet', 'Average rent', U.tzsMarkup(Math.round(avgRent)), 'Per active lease'),
    ].join('');

    var all = visible(data);
    var pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    if (page >= pages) page = pages - 1;
    var slice = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

    document.getElementById('countHint').textContent =
      all.length + ' of ' + data.tenants.length + ' shown';

    if (!data.tenants.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'users',
        title: 'No tenants yet',
        text: 'Assign someone to a vacant room. Their rent is charged from the start date you set.',
        actionLabel: 'Add tenant',
        onAction: add,
      });
      document.getElementById('foot').hidden = true;
      return;
    }

    if (!slice.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'search',
        title: 'Nothing matches',
        text: 'No tenant matches the current search or filter.',
        actionLabel: 'Show all tenants',
        onAction: function () {
          filter = 'all'; query = ''; page = 0;
          document.getElementById('filterLabel').textContent = 'All tenants';
          render(TVPage.data);
        },
      });
      document.getElementById('foot').hidden = true;
      return;
    }

    rowsEl.innerHTML = slice.map(rowMarkup).join('');
    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openMenu(btn, data.tenantById[btn.dataset.menu], data);
      });
    });

    renderPager(all.length, pages);
    highlightFromUrl();
  }

  function rowMarkup(t) {
    var tone = t.status === 'vacated' ? 'neutral' : t.isOverdue ? 'danger' : 'ok';
    return (
      '<tr data-row="' + t.id + '">' +
        '<td><span class="person"><span class="pa">' + U.esc(t.initials || '?') + '</span>' +
          '<span class="pn"><b>' + U.esc(t.fullName) + '</b>' +
          '<span>Since ' + U.date(t.start_date) + '</span></span></span></td>' +
        '<td>' + U.esc(t.houseName) + ' &middot; ' + U.esc(t.roomNumber) + '</td>' +
        '<td class="num">' + U.esc(U.phone(t.phone)) + '</td>' +
        '<td class="num">' + U.money(t.monthly_rent) + '</td>' +
        '<td class="num"' + (t.balanceDue > 0 ? ' style="color:var(--danger)"' : '') + '>' +
          U.money(t.balanceDue) + '</td>' +
        /* Paid through, with the months that bought it. What the tenant has
           paid, divided by the rent, is the only thing that moves this date —
           so the two belong in the same cell. */
        '<td>' + (t.status === 'vacated'
          ? '&mdash;'
          : U.date(t.paidThrough) +
            '<span class="s">' + t.monthsPaid +
            (t.monthsPaid === 1 ? ' month paid' : ' months paid') + '</span>') + '</td>' +
        '<td><span class="pill ' + tone + '">' + U.esc(t.badge) + '</span></td>' +
        '<td class="row-actions">' +
          '<button type="button" data-menu="' + t.id + '" ' +
            'aria-label="Manage ' + U.esc(t.fullName) + '">' + U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, tenant, data) {
    var items = [
      { label: 'Record payment', icon: 'receipt', onClick: function () {
          TVActions.recordPayment(data, { tenantId: tenant.id }).then(reloadIf);
        } },
      { label: 'Payment history', icon: 'clock', onClick: function () {
          showHistory(tenant);
        } },
      { label: 'Download tenant info', icon: 'download', onClick: function () {
          downloadInfo(tenant);
        } },
    ];

    if (tenant.isOverdue) {
      items.push({ label: 'Send a reminder', icon: 'bell', onClick: function () {
        TVActions.remindTenant(tenant).then(reloadIf);
      } });
    }

    items.push('divider');
    items.push({ label: 'Edit tenant', icon: 'edit', onClick: function () {
      TVActions.editTenant(tenant).then(reloadIf);
    } });

    if (tenant.status === 'active') {
      items.push({ label: 'Vacate tenant', icon: 'userMinus', danger: true, onClick: function () {
        TVActions.vacateTenant(tenant).then(reloadIf);
      } });
    }

    U.menu(btn, items);
  }

  /** Full ledger for one tenant: what was expected, what arrived, what is left. */
  function showHistory(tenant) {
    var payments = (tenant.payments || []).slice().sort(function (a, b) {
      return TVData.parseDate(b.payment_date) - TVData.parseDate(a.payment_date);
    });

    var body =
      '<dl class="dl" style="margin-bottom:var(--s5)">' +
        row('Room', tenant.houseName + ' · ' + tenant.roomNumber) +
        row('Monthly rent', U.tzs(tenant.monthly_rent)) +
        row('Tenancy started', U.date(tenant.start_date)) +
        row('Billed to date', U.tzs(tenant.expectedRent)) +
        row('Received', U.tzs(tenant.totalPaid)) +
        row('Balance due', U.tzs(tenant.balanceDue)) +
      '</dl>' +
      (payments.length
        ? '<div class="table-wrap compact"><table class="tv" style="min-width:0">' +
            '<thead><tr><th>Receipt</th><th>Date</th><th>Method</th><th>Amount</th></tr></thead>' +
            '<tbody>' +
            payments.map(function (p) {
              return (
                '<tr><td class="id">' + U.esc(p.receipt_number || '—') + '</td>' +
                '<td>' + U.date(p.payment_date) + '</td>' +
                '<td>' + U.esc(U.label(p.payment_method)) + '</td>' +
                '<td class="num">' + U.money(p.amount) + '</td></tr>'
              );
            }).join('') +
            '</tbody></table></div>'
        : '<p class="field-hint">No payments recorded yet.</p>');

    function row(k, v) {
      return '<div class="dl-row"><dt>' + U.esc(k) + '</dt><dd>' + U.esc(v) + '</dd></div>';
    }

    return U.modal({
      wide: true,
      title: tenant.fullName,
      subtitle: 'Payment history',
      body: body,
      submitLabel: false,
      cancelLabel: 'Close',
    });
  }

  function renderPager(total, pages) {
    var foot = document.getElementById('foot');
    foot.hidden = total <= PER_PAGE;
    if (foot.hidden) return;
    var from = page * PER_PAGE + 1;
    var to = Math.min(total, (page + 1) * PER_PAGE);
    document.getElementById('pagerLabel').textContent =
      from + ' to ' + to + ' of ' + total + ' tenants';
    document.getElementById('prevBtn').disabled = page === 0;
    document.getElementById('nextBtn').disabled = page >= pages - 1;
  }

  /** Arriving from another page with ?tenant=… — scroll to and flash that row. */
  function highlightFromUrl() {
    var id = new URLSearchParams(location.search).get('tenant');
    if (!id) return;
    var tr = rowsEl.querySelector('[data-row="' + id + '"]');
    if (!tr) return;
    tr.scrollIntoView({ block: 'center', behavior: 'smooth' });
    tr.style.background = 'var(--green-50)';
    setTimeout(function () { tr.style.background = ''; }, 2200);
  }

  function reloadIf(result) {
    if (result) TVPage.reload();
  }

  function add() {
    TVActions.assignTenant(TVPage.data).then(reloadIf);
  }

  /** Everything on file for one tenant, as a CSV their landlord can keep or
      hand to an agent. The legacy app had this as a PDF from the room card. */
  function downloadInfo(t) {
    var rows = [
      ['Field', 'Value'],
      ['Name', t.fullName],
      ['Phone', t.phone || ''],
      ['Email', t.email || ''],
      ['National ID', t.national_id || ''],
      ['Emergency contact', t.emergency_contact || ''],
      ['Property', t.houseName],
      ['Room', t.roomNumber],
      ['Monthly rent (TZS)', t.monthly_rent],
      ['Tenancy start', TVData.toDateInput(t.start_date)],
      ['Rent due day', t.rentDueDay + ' of every month'],
      ['Status', U.label(t.status)],
      ['Billed to date (TZS)', t.expectedRent],
      ['Total paid (TZS)', t.totalPaid],
      ['Months paid', t.monthsPaid],
      ['Balance due (TZS)', t.balanceDue],
      ['Rent paid through', TVData.toDateInput(t.paidThrough)],
      ['Next due', TVData.toDateInput(t.nextDueDate)],
      ['Moved out', t.status === 'active' ? '' : TVData.toDateInput(t.lease_end_date)],
      [], ['Receipt', 'Date', 'Method', 'Amount (TZS)'],
    ];

    (t.payments || []).forEach(function (p) {
      rows.push([
        p.receipt_number || '',
        TVData.toDateInput(p.payment_date),
        U.label(p.payment_method),
        p.amount,
      ]);
    });

    var header = rows.shift();
    U.csv(
      'tenant-' + t.fullName.replace(/\s+/g, '-').toLowerCase() + '.csv',
      header,
      rows
    );
    U.tvOk('Downloaded the file for ' + t.fullName + '.', 'Saved');
  }

  /* ---- controls ---- */
  document.getElementById('addBtn').addEventListener('click', add);

  document.getElementById('remindBtn').addEventListener('click', function () {
    var data = TVPage.data;
    if (!data) return;
    if (!data.overdueTenants.length) {
      TVAlert.toast({
        variant: 'ok', label: 'Nothing to send',
        message: 'No tenant is in arrears right now.', onDismiss: false,
      });
      return;
    }
    window.location.href = 'overdue.html';
  });

  document.getElementById('prevBtn').addEventListener('click', function () {
    page = Math.max(0, page - 1);
    render(TVPage.data);
  });
  document.getElementById('nextBtn').addEventListener('click', function () {
    page += 1;
    render(TVPage.data);
  });

  document.getElementById('filterBtn').addEventListener('click', function () {
    U.menu(this, [
      { label: 'Active leases', icon: 'users', onClick: function () { setFilter('active', 'Active leases'); } },
      { label: 'In arrears', icon: 'clock', onClick: function () { setFilter('overdue', 'In arrears'); } },
      { label: 'Vacated', icon: 'userMinus', onClick: function () { setFilter('vacated', 'Vacated'); } },
      'divider',
      { label: 'All tenants', icon: 'filter', onClick: function () { setFilter('all', 'All tenants'); } },
    ]);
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

  /* Default the filter chip label to match the default filter. */
  document.getElementById('filterLabel').textContent = 'Active leases';

  TVPage.boot({
    render: render,
    onSearch: function (q, data) {
      query = q;
      page = 0;
      /* Searching should look across everyone, not just the active filter. */
      if (q) filter = 'all';
      render(data);
    },
  });
})();
