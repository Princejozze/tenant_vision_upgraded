/* Dashboard — the portfolio at a glance, entirely from live data. */
(function () {
  'use strict';

  var U = window.TVUI;

  function greetingFor(hour) {
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  }

  function render(data) {
    var s = TVData.summary(data);

    TVAuth.getProfile().then(function (p) {
      var first = ((p && p.full_name) || '').split(/\s+/)[0];
      document.getElementById('greeting').textContent =
        greetingFor(new Date().getHours()) + (first ? ', ' + first + '.' : '.');
    });

    document.getElementById('pageSub').textContent = s.properties
      ? s.properties + (s.properties === 1 ? ' property' : ' properties') +
        ' · ' + s.activeLeases + (s.activeLeases === 1 ? ' active lease' : ' active leases') +
        ' · ' + U.tzs(s.rentCollectedThisMonth != null ? s.rentCollectedThisMonth : s.collectedThisMonth) +
        ' rent collected this month'
      : 'No properties yet. Add your first one to get started.';

    renderBanner(data, s);
    renderStats(s);
    renderTiles(data);
    renderPerformance(data);
    renderReceipts(data);
    renderCollect(data);
    renderVacant(data);
    renderLeases(data, s);
  }

  /* ---- the overdue banner, using the shared inline .err component ---- */
  function renderBanner(data, s) {
    var host = document.getElementById('banner');
    host.innerHTML = '';
    if (!s.overdueCount) return;

    var worst = data.overdueTenants[0];
    var share = s.expectedMonthly > 0
      ? Math.round((s.outstanding / s.expectedMonthly) * 100)
      : 0;

    var wrap = U.el('<div style="margin-bottom:var(--s6)"></div>');
    host.appendChild(wrap);
    TVAlert.error(wrap, {
      variant: 'warn',
      label: 'Outstanding',
      message:
        U.tzs(s.outstanding) + ' across ' + s.overdueCount +
        (s.overdueCount === 1 ? ' tenant' : ' tenants') +
        (share ? ', or ' + share + '% of a month’s rent' : '') + '. ' +
        worst.fullName + ' has been late ' + worst.daysLate +
        (worst.daysLate === 1 ? ' day' : ' days') + '.',
      onDismiss: false,
    });
    wrap.querySelector('.err-text').insertAdjacentHTML(
      'beforeend',
      '<div class="err-actions">' +
        '<a class="err-link" href="overdue.html">Review overdue</a>' +
      '</div>'
    );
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

  function renderStats(s) {
    /* Rent against rent: a deposit taken this month is not rent collected. */
    var rentIn = s.rentCollectedThisMonth != null ? s.rentCollectedThisMonth : s.collectedThisMonth;
    var otherIn = Math.max(0, Number(s.collectedThisMonth || 0) - Number(rentIn || 0));
    document.getElementById('stats').innerHTML = [
      stat('wallet', 'Rent collected this month', U.tzsMarkup(rentIn),
        'Of ' + U.tzs(s.expectedMonthly) + ' billed monthly' +
        (otherIn ? ' · ' + U.tzs(otherIn) + ' other' : '')),
      stat('check', 'Occupancy', Math.round(s.occupancyRate) + '<span class="cur">%</span>',
        s.occupied + ' of ' + s.rooms + ' rooms let',
        s.occupancyRate >= 80 ? 'is-ok' : s.occupancyRate >= 50 ? '' : 'is-warn'),
      stat('users', 'Active leases', s.activeLeases,
        (s.activeLeases - s.overdueCount) + ' paid up · ' + s.overdueCount + ' in arrears'),
      stat('clock', 'Outstanding', U.tzsMarkup(s.outstanding),
        s.overdueCount
          ? 'Across ' + s.overdueCount + (s.overdueCount === 1 ? ' tenant' : ' tenants')
          : 'Everyone is up to date',
        s.outstanding > 0 ? 'is-danger' : 'is-ok'),
    ].join('');
  }

  /* ---- quick actions ---- */
  function renderTiles(data) {
    var tiles = [
      { icon: 'home', label: 'Add a property', run: function () {
          TVActions.addProperty().then(reloadIf);
        } },
      { icon: 'door', label: 'Add a room', run: function () {
          TVActions.addRoom(data).then(reloadIf);
        } },
      { icon: 'userPlus', label: 'Add a tenant', run: function () {
          TVActions.assignTenant(data).then(reloadIf);
        } },
      { icon: 'receipt', label: 'Record a payment', run: function () {
          TVActions.recordPayment(data).then(reloadIf);
        } },
    ];

    if (!data.houses.length) {
      tiles.push({ icon: 'zap', label: 'Load sample data', run: function () {
        TVActions.loadDemoData().then(reloadIf);
      } });
    }

    var host = document.getElementById('tiles');
    host.innerHTML = tiles
      .map(function (t, i) {
        return (
          '<button class="tile" type="button" data-tile="' + i + '">' +
            '<span class="ti">' + U.icon(t.icon) + '</span>' +
            '<b>' + U.esc(t.label) + '</b>' +
          '</button>'
        );
      })
      .join('');
    host.querySelectorAll('[data-tile]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        tiles[Number(btn.dataset.tile)].run();
      });
    });
  }

  /* ---- property performance ---- */
  function renderPerformance(data) {
    var body = document.getElementById('perfRows');
    if (!data.houses.length) {
      U.emptyRow(body, 5, {
        icon: 'home',
        title: 'No properties yet',
        text: 'Add a property and its rooms to see performance here.',
        actionLabel: 'Add property',
        onAction: function () { TVActions.addProperty().then(reloadIf); },
      });
      return;
    }

    body.innerHTML = data.houses
      .map(function (h) {
        var arrears = h.tenants.reduce(function (sum, t) {
          return t.isOverdue ? sum + t.balanceDue : sum;
        }, 0);
        var tone = h.occupancyRate >= 100 ? '' : h.occupancyRate >= 60 ? 'warn' : 'danger';
        return (
          '<tr>' +
            '<td class="strong"><a href="rooms.html?house=' + h.id + '">' +
              '<span class="t">' + U.esc(h.name) + '</span>' +
              '<span class="s">' + U.esc(h.location || '') + '</span></a></td>' +
            '<td><span class="prog"><span class="track">' +
              '<i class="' + tone + '" style="width:' + Math.round(h.occupancyRate) + '%"></i>' +
              '</span><span class="pct">' + Math.round(h.occupancyRate) + '%</span></span></td>' +
            '<td class="num">' + h.occupiedCount + '/' + h.roomCount + '</td>' +
            '<td class="num">' + U.money(h.rentValue) + '</td>' +
            '<td class="num"' + (arrears > 0 ? ' style="color:var(--danger)"' : '') + '>' +
              (arrears > 0 ? U.money(arrears) : '—') + '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  /* ---- recent receipts ---- */
  function renderReceipts(data) {
    var body = document.getElementById('receiptRows');
    var recent = data.payments.slice(0, 6);

    if (!recent.length) {
      U.emptyRow(body, 5, {
        icon: 'receipt',
        title: 'No payments yet',
        text: 'Record a payment and the receipt will appear here.',
        actionLabel: 'Record payment',
        onAction: function () { TVActions.recordPayment(data).then(reloadIf); },
      });
      return;
    }

    body.innerHTML = recent
      .map(function (p) {
        /* A voided receipt stays in the list — struck through, never counted. */
        var isVoid = p.status === 'cancelled';
        return (
          '<tr style="cursor:pointer" data-receipt="' + U.esc(p.id) + '">' +
            '<td class="id">' + U.esc(p.receipt_number || '—') + '</td>' +
            '<td class="strong">' + U.esc(p.tenantName) + '</td>' +
            '<td>' + U.esc(U.label(p.payment_method)) +
              (isVoid ? ' ' + U.pill('cancelled', 'Void') : '') + '</td>' +
            '<td>' + U.date(p.payment_date) + '</td>' +
            '<td class="num"' + (isVoid ? ' style="text-decoration:line-through;color:var(--text-3)"' : '') +
              '>' + U.money(p.amount) + '</td>' +
          '</tr>'
        );
      })
      .join('');

    body.querySelectorAll('[data-receipt]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        var p = data.payments.find(function (x) { return x.id === tr.dataset.receipt; });
        if (p) TVActions.showReceipt(p);
      });
    });
  }

  /* ---- needs collecting ---- */
  function renderCollect(data) {
    var host = document.getElementById('collectList');
    var rows = data.overdueTenants.slice(0, 5);

    if (!rows.length) {
      U.empty(host, {
        icon: 'check',
        title: 'Nothing outstanding',
        text: data.activeTenants.length
          ? 'Every tenant is up to date. Nothing to chase.'
          : 'Add a tenant to start tracking rent.',
      });
      return;
    }

    host.innerHTML = rows
      .map(function (t) {
        return (
          '<div class="list-row">' +
            '<span class="lead">' + U.icon('clock') + '</span>' +
            '<span class="body"><b>' + U.esc(t.fullName) + '</b>' +
              '<span>' + U.esc(t.houseName) + ' · ' + U.esc(t.roomNumber) +
              ' · ' + t.daysLate + ' days late</span></span>' +
            '<span class="tail"><b>' + U.money(t.balanceDue) + '</b>' +
              '<span><button class="err-link" type="button" data-remind="' + t.id + '" ' +
              'style="color:var(--green-700);font-size:11px">Remind</button></span></span>' +
          '</div>'
        );
      })
      .join('');

    host.querySelectorAll('[data-remind]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = data.tenantById[btn.dataset.remind];
        if (t) TVActions.remindTenant(t).then(reloadIf);
      });
    });
  }

  /* ---- vacant rooms ---- */
  function renderVacant(data) {
    var host = document.getElementById('vacantList');
    var rows = data.rooms.filter(function (r) { return r.status === 'vacant'; }).slice(0, 5);

    if (!rows.length) {
      U.empty(host, {
        icon: 'check',
        title: 'Every room is let',
        text: data.rooms.length
          ? 'No vacancies right now — nothing sitting idle.'
          : 'Add rooms to your properties to begin.',
      });
      return;
    }

    host.innerHTML = rows
      .map(function (r) {
        return (
          '<div class="list-row">' +
            '<span class="lead">' + U.icon('door') + '</span>' +
            '<span class="body"><b>' + U.esc(r.room_number) + '</b>' +
              '<span>' + U.esc(r.houseName) + (r.floor ? ' · ' + U.esc(r.floor) : '') + '</span></span>' +
            '<span class="tail"><b>' + U.money(r.rent_amount) + '</b>' +
              '<span><button class="err-link" type="button" data-let="' + r.id + '" ' +
              'style="color:var(--green-700);font-size:11px">Add tenant</button></span></span>' +
          '</div>'
        );
      })
      .join('');

    host.querySelectorAll('[data-let]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var room = data.roomById[btn.dataset.let];
        TVActions.assignTenant(data, { houseId: room.house_id, roomId: room.id }).then(reloadIf);
      });
    });
  }

  /* ---- rent running out soon ----
     A tenancy has no fixed expiry to count down to — it runs for as long as it
     is paid for. What is worth seeing coming is whose rent is about to run out,
     which is their paid-through date. */
  function renderLeases(data, s) {
    var host = document.getElementById('leaseList');
    var rows = s.rentRunningOut.slice(0, 5);

    if (!rows.length) {
      U.empty(host, {
        icon: 'calendar',
        title: 'No rent running out soon',
        text: 'Every tenant is paid up beyond the next 60 days.',
      });
      return;
    }

    host.innerHTML = rows
      .map(function (t) {
        var days = TVData.daysBetween(new Date(), t.paidThrough);
        return (
          '<div class="list-row">' +
            '<span class="lead">' + U.icon('calendar') + '</span>' +
            '<span class="body"><b>' + U.esc(t.fullName) + '</b>' +
              '<span>' + U.esc(t.houseName) + ' · ' + U.esc(t.roomNumber) + '</span></span>' +
            '<span class="tail"><b>' + days + ' days</b>' +
              '<span>' + U.date(t.paidThrough) + '</span></span>' +
          '</div>'
        );
      })
      .join('');
  }

  function reloadIf(result) {
    if (result) TVPage.reload();
  }

  /* ---- header actions ---- */
  document.getElementById('recordBtn').addEventListener('click', function () {
    TVActions.recordPayment(TVPage.data).then(reloadIf);
  });

  document.getElementById('remindAllBtn').addEventListener('click', function () {
    var data = TVPage.data;
    if (!data) return;
    if (!data.overdueTenants.length) {
      TVAlert.toast({
        variant: 'ok',
        label: 'Nothing to send',
        message: 'No tenant is in arrears right now.',
        onDismiss: false,
      });
      return;
    }
    window.location.href = 'overdue.html';
  });

  TVPage.boot({ render: render });
})();
