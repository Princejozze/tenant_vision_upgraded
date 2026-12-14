/* Overdue page — who owes what, ranked by how late they are. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');

  var sort = { key: 'daysLate', dir: 'desc' };
  var filter = 'all';
  var query = '';
  var reminders = [];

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

  function lastReminderFor(tenantId) {
    var found = reminders.find(function (r) { return r.tenant_id === tenantId; });
    return found ? found.sent_at : null;
  }

  function visible(data) {
    var rows = data.overdueTenants.filter(function (t) {
      if (filter === 'severe' && t.daysLate < 14) return false;
      if (filter === 'recent' && t.daysLate >= 14) return false;
      return U.matches(t, query, ['fullName', 'phone', 'houseName', 'roomNumber']);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    var s = TVData.summary(data);
    /* Rent only — a deposit or a utility share is not rent collected. */
    var rate = TVActions.rentCollection(data).rate;
    var overdue = data.overdueTenants;

    var now = new Date();
    var monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    var sentThisMonth = reminders.filter(function (r) {
      var d = TVData.parseDate(r.sent_at);
      return d && d >= monthStart;
    }).length;

    document.getElementById('pageSub').textContent = overdue.length
      ? overdue.length + (overdue.length === 1 ? ' tenant owes ' : ' tenants owe ') +
        U.tzs(s.outstanding) + ' between them. Ranked by how late the balance is.'
      : 'Nobody is in arrears. Nothing to chase.';

    /* The banner restates the same numbers the stat cards show — they are
       computed once in TVData.summary so they cannot disagree. */
    var banner = document.getElementById('banner');
    banner.innerHTML = '';
    if (overdue.length) {
      var share = s.expectedMonthly > 0
        ? Math.round((s.outstanding / s.expectedMonthly) * 100)
        : 0;
      var wrap = U.el('<div style="margin-bottom:var(--s6)"></div>');
      banner.appendChild(wrap);
      TVAlert.error(wrap, {
        variant: 'warn',
        label: 'Outstanding',
        message:
          U.tzs(s.outstanding) +
          (share ? ', or ' + share + '% of a month’s billed rent' : '') + '. ' +
          overdue[0].fullName + ' has been late for ' + overdue[0].daysLate +
          (overdue[0].daysLate === 1 ? ' day' : ' days') + '.',
        onDismiss: false,
      });
    }

    document.getElementById('stats').innerHTML = [
      stat('clock', 'Total outstanding', U.tzsMarkup(s.outstanding),
        overdue.length
          ? 'Across ' + overdue.length + (overdue.length === 1 ? ' tenant' : ' tenants')
          : 'Everyone is up to date',
        overdue.length ? 'is-danger' : 'is-ok'),
      stat('calendar', 'Oldest arrear',
        overdue.length ? overdue[0].daysLate + '<span class="cur"> days</span>' : '—',
        overdue.length ? overdue[0].fullName + ' · ' + overdue[0].roomNumber : 'Nothing overdue',
        overdue.length ? 'is-warn' : ''),
      stat('bell', 'Reminders sent', sentThisMonth, 'This month'),
      stat('check', 'Rent collection rate', Math.round(rate) + '<span class="cur">%</span>',
        'Of rent billed to current tenants',
        rate >= 90 ? 'is-ok' : rate >= 70 ? 'is-warn' : 'is-danger'),
    ].join('');

    var rows = visible(data);
    document.getElementById('countHint').textContent =
      rows.length === overdue.length ? '' : rows.length + ' of ' + overdue.length + ' shown';

    document.getElementById('remindAllBtn').disabled = rows.length === 0;

    if (!overdue.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'check',
        title: data.activeTenants.length ? 'Everyone is up to date' : 'No tenants yet',
        text: data.activeTenants.length
          ? 'No tenant currently owes rent. This page fills in automatically when one falls behind.'
          : 'Add tenants and record their rent to track arrears here.',
        actionLabel: data.activeTenants.length ? null : 'Add tenant',
        onAction: function () {
          TVActions.assignTenant(data).then(reloadIf);
        },
      });
      return;
    }

    if (!rows.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'search',
        title: 'Nothing matches',
        text: 'No tenant in arrears matches the current search or filter.',
        actionLabel: 'Clear filter',
        onAction: function () {
          filter = 'all'; query = '';
          document.getElementById('filterLabel').textContent = 'Filter';
          render(TVPage.data);
        },
      });
      return;
    }

    rowsEl.innerHTML = rows.map(rowMarkup).join('');

    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openMenu(btn, data.tenantById[btn.dataset.menu], data);
      });
    });
    rowsEl.querySelectorAll('[data-remind]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        TVActions.remindTenant(data.tenantById[btn.dataset.remind]).then(function (sent) {
          if (sent) refresh();
        });
      });
    });
  }

  function rowMarkup(t) {
    var last = lastReminderFor(t.id);
    var tone = t.daysLate >= 14 ? 'danger' : 'warn';
    return (
      '<tr>' +
        '<td><span class="person"><span class="pa">' + U.esc(t.initials || '?') + '</span>' +
          '<span class="pn"><b>' + U.esc(t.fullName) + '</b>' +
          '<span>' + U.esc(t.houseName) + '</span></span></span></td>' +
        '<td>' + U.esc(t.roomNumber) + '</td>' +
        '<td class="num">' + U.esc(U.phone(t.phone)) + '</td>' +
        '<td class="num" style="color:var(--danger)">' + U.money(t.balanceDue) + '</td>' +
        '<td>' + U.date(t.nextDueDate) + '</td>' +
        '<td><span class="pill ' + tone + '">' + t.daysLate +
          (t.daysLate === 1 ? ' day' : ' days') + '</span></td>' +
        '<td>' + (last ? U.date(last) : '<span style="color:var(--text-3)">Never</span>') + '</td>' +
        '<td class="row-actions" style="width:auto;white-space:nowrap">' +
          '<button class="btn btn-secondary btn-sm" type="button" data-remind="' + t.id + '" ' +
            'style="margin-right:6px">Remind</button>' +
          '<button type="button" data-menu="' + t.id + '" ' +
            'aria-label="More actions for ' + U.esc(t.fullName) + '">' + U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, tenant, data) {
    U.menu(btn, [
      { label: 'Record payment', icon: 'receipt', onClick: function () {
          TVActions.recordPayment(data, { tenantId: tenant.id }).then(reloadIf);
        } },
      { label: 'Send a reminder', icon: 'bell', onClick: function () {
          TVActions.remindTenant(tenant).then(function (sent) { if (sent) refresh(); });
        } },
      { label: 'Payment history', icon: 'clock', onClick: function () {
          window.location.href = 'tenants.html?tenant=' + tenant.id;
        } },
      'divider',
      { label: 'Edit tenant', icon: 'edit', onClick: function () {
          TVActions.editTenant(tenant).then(reloadIf);
        } },
      { label: 'Vacate tenant', icon: 'userMinus', danger: true, onClick: function () {
          TVActions.vacateTenant(tenant).then(reloadIf);
        } },
    ]);
  }

  /* ---- send to everyone, one channel, one at a time ---- */
  function remindAll() {
    var data = TVPage.data;
    var rows = visible(data);
    if (!rows.length) return;

    var reachable = rows.filter(function (t) { return t.phone || t.email; });
    var unreachable = rows.length - reachable.length;

    U.modal({
      slim: true,
      title: 'Remind ' + reachable.length +
        (reachable.length === 1 ? ' tenant' : ' tenants'),
      subtitle: U.tzs(rows.reduce(function (s, t) { return s + t.balanceDue; }, 0)) + ' outstanding',
      submitLabel: false,
      cancelLabel: 'Close',
      body:
        '<p style="font-size:13px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        'Each reminder opens in your messaging app with the tenant’s own balance ' +
        'filled in, one after another.' +
        (unreachable
          ? ' ' + unreachable + (unreachable === 1 ? ' tenant has' : ' tenants have') +
            ' no phone or email saved and will be skipped.'
          : '') +
        '</p>' +
        '<div style="display:flex;flex-direction:column;gap:var(--s2)">' +
          '<button class="btn btn-primary btn-block" type="button" data-ch="whatsapp">' +
            U.icon('chat') + 'Send all on WhatsApp</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="sms">' +
            U.icon('phone') + 'Send all by SMS</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="email">' +
            U.icon('mail') + 'Send all by email</button>' +
        '</div>',
      onRender: function (form, api) {
        api.form.closest('.modal').querySelectorAll('[data-ch]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var channel = btn.dataset.ch;
            var targets = reachable.filter(function (t) {
              return channel === 'email' ? t.email : t.phone;
            });
            if (!targets.length) {
              api.error(new Error('No tenant has a ' +
                (channel === 'email' ? 'saved email address' : 'saved phone number') + '.'));
              return;
            }
            api.close(true);
            sendSequentially(targets, channel, 0);
          });
        });
      },
    });
  }

  /* Browsers block a burst of window.open calls, and an sms: link navigates
     away. Space them out and let the landlord step through. */
  function sendSequentially(list, channel, index) {
    if (index >= list.length) {
      U.tvOk(list.length + ' reminder' + (list.length === 1 ? '' : 's') + ' sent.', 'Done');
      refresh();
      return;
    }
    TVActions.sendReminder(list[index], channel).then(function () {
      setTimeout(function () {
        sendSequentially(list, channel, index + 1);
      }, 700);
    });
  }

  function reloadIf(result) {
    if (result) refresh();
  }

  /** Reload both the portfolio and the reminder log. */
  function refresh() {
    return TVData.getReminders()
      .then(function (list) { reminders = list; })
      .catch(function () { reminders = []; })
      .then(function () { return TVPage.reload(); });
  }

  /* ---- controls ---- */
  document.getElementById('remindAllBtn').addEventListener('click', remindAll);

  document.getElementById('filterBtn').addEventListener('click', function () {
    U.menu(this, [
      { label: 'Everyone in arrears', icon: 'users', onClick: function () { setFilter('all', 'Filter'); } },
      { label: '14 days or more', icon: 'clock', onClick: function () { setFilter('severe', '14+ days late'); } },
      { label: 'Under 14 days', icon: 'calendar', onClick: function () { setFilter('recent', 'Under 14 days'); } },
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

  /* The reminder log lives in its own table, so fetch it once alongside the
     first render rather than blocking the page on it. */
  var loadedReminders = false;

  TVPage.boot({
    render: function (data) {
      render(data);
      if (!loadedReminders) {
        loadedReminders = true;
        TVData.getReminders()
          .then(function (list) {
            reminders = list;
            render(data);
          })
          .catch(function () {
            /* The page is still useful without "last reminder" dates. */
          });
      }
    },
    onSearch: function (q, data) {
      query = q;
      render(data);
    },
  });
})();
