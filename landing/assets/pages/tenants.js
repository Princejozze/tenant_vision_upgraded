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

  /* Unpaid utility shares per tenant. They live on the bills, not on the
     tenant, so they arrive in one fetch after the table is drawn and the
     table is drawn again with them. Keyed to the snapshot they came from, so
     a reload fetches them again and nothing else does. */
  var utilityOwed = {};
  var utilityFor = null;

  /* Whether this landlord is on Free, for the menu's wording. Read once from
     the (cached) profile; the dialog itself checks again. */
  var freePlan = false;
  if (window.TVAuth && TVAuth.getProfile) {
    TVAuth.getProfile()
      .then(function (p) { freePlan = !!p && TVActions.planStatus(p).key === 'free'; })
      .catch(function () { /* menu keeps the neutral wording */ });
  }

  function loadUtilityOwing(data) {
    if (utilityFor === data || !TVData.getUtilityBills) return;
    utilityFor = data;
    TVData.getUtilityBills()
      .then(function (bills) {
        if (utilityFor !== data) return;
        utilityOwed = TVActions.utilityOwing(bills);
        if (TVPage.data === data) render(data);
      })
      .catch(function () { /* the indicator is a nicety; the page stands without it */ });
  }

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
      if (filter === 'vacated' && t.status === 'active') return false;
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
    loadUtilityOwing(data);
  }

  /** "+ 12,000 utilities" under the rent balance, when shares are unpaid. */
  function utilityLine(t) {
    var owed = utilityOwed[t.id];
    if (!owed || !(owed.total > 0)) return '';
    return (
      '<span style="display:block;font-size:11px;color:var(--warn)" ' +
        'title="' + U.esc(owed.count + ' unpaid utility ' +
          (owed.count === 1 ? 'share' : 'shares')) + '">' +
        '+ ' + U.money(owed.total) + ' utilities</span>'
    );
  }

  function rowMarkup(t) {
    var tone = t.status !== 'active' ? 'neutral' : t.isOverdue ? 'danger' : 'ok';
    return (
      '<tr data-row="' + U.esc(t.id) + '">' +
        '<td><span class="person"><span class="pa">' + U.esc(t.initials || '?') + '</span>' +
          '<span class="pn"><b>' + U.esc(t.fullName) + '</b>' +
          '<span>Since ' + U.date(t.start_date) + '</span></span></span></td>' +
        '<td>' + U.esc(t.houseName) + ' &middot; ' + U.esc(t.roomNumber) + '</td>' +
        '<td class="num">' + U.esc(U.phone(t.phone)) + '</td>' +
        '<td class="num">' + U.money(t.monthly_rent) + '</td>' +
        '<td class="num"' + (t.balanceDue > 0 ? ' style="color:var(--danger)"' : '') + '>' +
          U.money(t.balanceDue) + utilityLine(t) + '</td>' +
        /* Paid through, with the months that bought it. What the tenant has
           paid, divided by the rent, is the only thing that moves this date —
           so the two belong in the same cell. */
        '<td>' + (t.status !== 'active'
          ? '&mdash;'
          : U.date(t.paidThrough) +
            '<span class="s">' + t.monthsPaid +
            (t.monthsPaid === 1 ? ' month paid' : ' months paid') + '</span>') + '</td>' +
        '<td><span class="pill ' + tone + '">' + U.esc(t.badge) + '</span></td>' +
        '<td class="row-actions">' +
          '<button type="button" data-menu="' + U.esc(t.id) + '" ' +
            'aria-label="Manage ' + U.esc(t.fullName) + '">' + U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, tenant, data) {
    if (!tenant) return;
    var items = [
      /* Offered for a tenant who has moved out too: record_payment accepts
         them, and arrears are still collected after someone leaves. The
         dialog keeps this exact tenant selected. */
      { label: tenant.status === 'active' ? 'Record payment' : 'Record a payment (moved out)',
        icon: 'receipt', onClick: function () {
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

    /* Not gated on being overdue: a gate code or a burst pipe is worth
       sending to a tenant who is perfectly up to date. Writing your own SMS
       is Basic and above, so on Free there is no message box behind this —
       messageTenant() shows what the plan includes and the way up. */
    items.push({ label: freePlan ? 'Own messages (Basic and above)' : 'Send a message',
      icon: 'chat', onClick: function () {
        TVActions.messageTenant(tenant);
      } });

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

  /** Completed payments of one kind — a voided receipt counts for nothing. */
  function paidOfType(tenant, type) {
    return (tenant.payments || []).reduce(function (sum, p) {
      return p.status === 'completed' && (p.payment_type || 'rent') === type
        ? sum + Number(p.amount || 0)
        : sum;
    }, 0);
  }

  /** Full ledger for one tenant: what was expected, what arrived, what is left. */
  function showHistory(tenant) {
    var payments = (tenant.payments || []).slice().sort(function (a, b) {
      return TVData.parseDate(b.payment_date) - TVData.parseDate(a.payment_date);
    });
    var rentPaid = TVActions.rentPaidBy(tenant);
    var deposit = paidOfType(tenant, 'deposit');
    var other = paidOfType(tenant, 'utility') + paidOfType(tenant, 'penalty') +
      paidOfType(tenant, 'other');
    var owed = utilityOwed[tenant.id];

    var body =
      '<dl class="dl" style="margin-bottom:var(--s5)">' +
        row('Room', tenant.houseName + ' · ' + tenant.roomNumber) +
        row('Monthly rent', U.tzs(tenant.monthly_rent)) +
        row('Tenancy started', U.date(tenant.start_date)) +
        (tenant.status !== 'active' && tenant.lease_end_date
          ? row('Moved out', U.date(tenant.lease_end_date)) : '') +
        row('Rent billed to date', U.tzs(tenant.expectedRent)) +
        row('Rent received', U.tzs(rentPaid)) +
        (Number(tenant.settledCredit) > 0
          ? row('Rent settled at move-in', U.tzs(tenant.settledCredit)) : '') +
        row('Rent balance due', U.tzs(tenant.balanceDue)) +
        (deposit ? row('Deposit received', U.tzs(deposit)) : '') +
        (other ? row('Utilities, penalties and other', U.tzs(other)) : '') +
        (owed && owed.total > 0
          ? row('Unpaid utility shares', U.tzs(owed.total) + ' (' + owed.count +
              (owed.count === 1 ? ' bill)' : ' bills)'))
          : '') +
      '</dl>' +
      (payments.length
        ? '<div class="table-wrap compact"><table class="tv" style="min-width:0">' +
            '<thead><tr><th>Receipt</th><th>Date</th><th>For</th><th>Method</th>' +
            '<th>Amount</th></tr></thead>' +
            '<tbody>' +
            payments.map(function (p) {
              var isVoid = p.status === 'cancelled';
              return (
                '<tr><td class="id">' + U.esc(p.receipt_number || '—') + '</td>' +
                '<td>' + U.date(p.payment_date) + '</td>' +
                '<td>' + U.esc(U.label(p.payment_type || 'rent')) +
                  (isVoid ? ' ' + U.pill('cancelled', 'Void') : '') + '</td>' +
                '<td>' + U.esc(U.label(p.payment_method)) + '</td>' +
                '<td class="num"' + (isVoid ? ' style="text-decoration:line-through;color:var(--text-3)"' : '') +
                  '>' + U.money(p.amount) + '</td></tr>'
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
    /* It comes from the address bar, so it is matched, never spliced into a
       selector. */
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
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
      ['Rent billed to date (TZS)', t.expectedRent],
      ['Rent paid (TZS)', TVActions.rentPaidBy(t)],
      ['Deposit paid (TZS)', paidOfType(t, 'deposit')],
      ['Months paid', t.monthsPaid],
      ['Rent balance due (TZS)', t.balanceDue],
      ['Unpaid utility shares (TZS)', (utilityOwed[t.id] && utilityOwed[t.id].total) || 0],
      ['Rent paid through', TVData.toDateInput(t.paidThrough)],
      ['Next due', TVData.toDateInput(t.nextDueDate)],
      ['Moved out', t.status === 'active' ? '' : TVData.toDateInput(t.lease_end_date)],
      [], ['Receipt', 'Date', 'For', 'Method', 'Amount (TZS)', 'Status'],
    ];

    (t.payments || []).forEach(function (p) {
      rows.push([
        p.receipt_number || '',
        TVData.toDateInput(p.payment_date),
        U.label(p.payment_type || 'rent'),
        U.label(p.payment_method),
        p.amount,
        p.status === 'cancelled' ? 'Void' : U.label(p.status || 'completed'),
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
