/* Reports — income vs expenses vs net profit.
   Ported from financial_screen.dart / analytics_screen.dart, with the same
   Monthly / Yearly toggle. Tables only: DESIGN_SYSTEM.md rules out charts, and
   for a landlord reconciling shillings the exact figure is the point anyway.

   Expenses were SharedPreferences-only in the legacy app, so they never synced
   or survived a reinstall. They are now rows in public.expenses. */
(function () {
  'use strict';

  var U = window.TVUI;
  var period = 'monthly';
  var expenses = [];

  var CATEGORIES = ['Maintenance', 'Utilities', 'Taxes', 'Salaries', 'Other'];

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

  /** Bucket key for a date: '2026-09' monthly, '2026' yearly. */
  function keyOf(date) {
    var d = TVData.parseDate(date);
    if (!d) return null;
    return period === 'monthly'
      ? d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      : String(d.getFullYear());
  }

  function labelOf(key) {
    if (period === 'yearly') return key;
    var parts = key.split('-');
    return U.MONTHS[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function buildBuckets(data) {
    var buckets = {};

    function bucket(key) {
      if (!buckets[key]) buckets[key] = { key: key, income: 0, expenses: 0, count: 0 };
      return buckets[key];
    }

    data.payments.forEach(function (p) {
      if (p.status !== 'completed') return;
      var k = keyOf(p.payment_date);
      if (!k) return;
      var b = bucket(k);
      b.income += Number(p.amount || 0);
      b.count += 1;
    });

    expenses.forEach(function (e) {
      var k = keyOf(e.expense_date);
      if (!k) return;
      bucket(k).expenses += Number(e.amount || 0);
    });

    return Object.keys(buckets)
      .sort()
      .reverse()
      .map(function (k) {
        var b = buckets[k];
        b.net = b.income - b.expenses;
        return b;
      });
  }

  function render(data) {
    var rows = buildBuckets(data);
    var totalIncome = rows.reduce(function (s, r) { return s + r.income; }, 0);
    var totalExpenses = rows.reduce(function (s, r) { return s + r.expenses; }, 0);
    var s = TVData.summary(data);

    document.getElementById('pageSub').textContent = data.payments.length
      ? U.tzs(totalIncome) + ' collected and ' + U.tzs(totalExpenses) +
        ' spent, across ' + rows.length + (rows.length === 1 ? ' period.' : ' periods.')
      : 'Record a payment or an expense and the figures will appear here.';

    document.getElementById('stats').innerHTML = [
      stat('wallet', 'Total income', U.tzsMarkup(totalIncome),
        data.payments.length + (data.payments.length === 1 ? ' receipt' : ' receipts'), 'is-ok'),
      stat('minus', 'Total expenses', U.tzsMarkup(totalExpenses),
        expenses.length + (expenses.length === 1 ? ' entry' : ' entries'),
        totalExpenses ? 'is-warn' : ''),
      stat('chart', 'Net profit', U.tzsMarkup(totalIncome - totalExpenses),
        totalIncome ? Math.round(((totalIncome - totalExpenses) / totalIncome) * 100) + '% margin' : '—',
        totalIncome - totalExpenses >= 0 ? 'is-ok' : 'is-danger'),
      stat('clock', 'Still owed', U.tzsMarkup(s.outstanding),
        s.overdueCount
          ? 'From ' + s.overdueCount + (s.overdueCount === 1 ? ' tenant' : ' tenants')
          : 'Everyone is up to date',
        s.outstanding ? 'is-danger' : 'is-ok'),
    ].join('');

    renderPeriodTable(rows);
    renderExpenses(data);
    renderByProperty(data);
  }

  function renderPeriodTable(rows) {
    var body = document.getElementById('rows');
    document.getElementById('periodCol').textContent = period === 'monthly' ? 'Month' : 'Year';

    if (!rows.length) {
      U.emptyRow(body, 5, {
        icon: 'chart',
        title: 'Nothing to report yet',
        text: 'Once you record payments and expenses, they are summarised here.',
      });
      return;
    }

    body.innerHTML = rows
      .map(function (r) {
        return (
          '<tr>' +
            '<td class="strong">' + U.esc(labelOf(r.key)) + '</td>' +
            '<td class="num">' + r.count + '</td>' +
            '<td class="num">' + U.money(r.income) + '</td>' +
            '<td class="num">' + (r.expenses ? U.money(r.expenses) : '—') + '</td>' +
            '<td class="num" style="color:' +
              (r.net >= 0 ? 'var(--ok)' : 'var(--danger)') + '">' + U.money(r.net) + '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  function renderExpenses(data) {
    var body = document.getElementById('expenseRows');
    document.getElementById('expenseHint').textContent = expenses.length
      ? expenses.length + (expenses.length === 1 ? ' entry' : ' entries')
      : '';

    if (!expenses.length) {
      U.emptyRow(body, 5, {
        icon: 'wallet',
        title: 'No expenses recorded',
        text: 'Add repairs, levies and salaries to see true net profit.',
        actionLabel: 'Add expense',
        onAction: addExpense,
      });
      return;
    }

    body.innerHTML = expenses
      .map(function (e) {
        var house = e.house_id ? data.houseById[e.house_id] : null;
        return (
          '<tr>' +
            '<td>' + U.date(e.expense_date) + '</td>' +
            '<td><span class="pill neutral plain">' + U.esc(e.category) + '</span></td>' +
            '<td>' + U.esc(house ? house.name : 'All properties') + '</td>' +
            '<td class="num">' + U.money(e.amount) + '</td>' +
            '<td class="row-actions">' +
              '<button type="button" data-del="' + e.id + '" aria-label="Delete expense">' +
                U.icon('trash') + '</button>' +
            '</td>' +
          '</tr>'
        );
      })
      .join('');

    body.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var e = expenses.find(function (x) { return x.id === btn.dataset.del; });
        U.confirm({
          title: 'Delete this expense?',
          message: U.tzs(e.amount) + ' — ' + e.category + ' on ' + U.date(e.expense_date) + '.',
          confirmLabel: 'Delete',
          onConfirm: function () {
            return TVData.deleteExpense(e.id);
          },
        }).then(function (done) {
          if (done) refresh();
        });
      });
    });
  }

  function renderByProperty(data) {
    var body = document.getElementById('byPropertyRows');

    if (!data.houses.length) {
      U.emptyRow(body, 4, {
        icon: 'home',
        title: 'No properties',
        text: 'Add a property to break income down by building.',
      });
      return;
    }

    var totals = data.houses.map(function (h) {
      var collected = data.payments.reduce(function (sum, p) {
        return p.status === 'completed' && p.tenant && p.tenant.house_id === h.id
          ? sum + Number(p.amount || 0)
          : sum;
      }, 0);
      var outstanding = h.tenants.reduce(function (sum, t) {
        return t.isOverdue ? sum + t.balanceDue : sum;
      }, 0);
      return { house: h, collected: collected, outstanding: outstanding };
    });

    var grand = totals.reduce(function (s, t) { return s + t.collected; }, 0);

    body.innerHTML = totals
      .sort(function (a, b) { return b.collected - a.collected; })
      .map(function (t) {
        var share = grand ? Math.round((t.collected / grand) * 100) : 0;
        return (
          '<tr>' +
            '<td class="strong">' + U.esc(t.house.name) + '</td>' +
            '<td class="num">' + U.money(t.collected) + '</td>' +
            '<td class="num"' + (t.outstanding ? ' style="color:var(--danger)"' : '') + '>' +
              (t.outstanding ? U.money(t.outstanding) : '—') + '</td>' +
            '<td><span class="prog"><span class="track">' +
              '<i style="width:' + share + '%"></i></span>' +
              '<span class="pct">' + share + '%</span></span></td>' +
          '</tr>'
        );
      })
      .join('');
  }

  /* ---- expense entry ---- */
  function addExpense() {
    var data = TVPage.data;
    U.modal({
      title: 'Add an expense',
      subtitle: 'Repairs, levies, salaries — anything the property costs you.',
      submitLabel: 'Save expense',
      fields: [
        { name: 'category', label: 'Category', type: 'select', required: true,
          options: CATEGORIES, value: 'Maintenance' },
        { name: 'amount', label: 'Amount', type: 'money', required: true,
          suffix: 'TZS', placeholder: '180000',
          validate: function (v) {
            return Number(v) > 0 ? null : 'Enter an amount greater than zero.';
          } },
        { name: 'house_id', label: 'Property', type: 'select', span: 'full',
          options: [{ value: '', label: 'All properties' }].concat(
            data.houses.map(function (h) { return { value: h.id, label: h.name }; })
          ) },
        { name: 'expense_date', label: 'Date', type: 'date', required: true,
          value: TVData.toDateInput(new Date()) },
        { name: 'notes', label: 'Notes', span: 'full', placeholder: 'e.g. Roof repair, block B' },
      ],
      onSubmit: function (v) {
        if (!v.house_id) v.house_id = null;
        return TVData.addExpense(v).then(function () {
          U.tvOk('Expense recorded.');
        });
      },
    }).then(function (saved) {
      if (saved) refresh();
    });
  }

  function refresh() {
    return TVData.getExpenses()
      .then(function (list) {
        expenses = list;
        render(TVPage.data);
      })
      .catch(function (err) {
        TVAlert.toast({
          label: 'Could not load expenses',
          message: TVPage.friendly(err).message,
          onDismiss: false,
        });
      });
  }

  /* ---- controls ---- */
  document.getElementById('addExpenseBtn').addEventListener('click', addExpense);

  document.getElementById('periodSeg').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-period]');
    if (!btn) return;
    period = btn.dataset.period;
    this.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b === btn);
    });
    render(TVPage.data);
  });

  document.getElementById('exportBtn').addEventListener('click', function () {
    var rows = buildBuckets(TVPage.data);
    if (!rows.length) {
      TVAlert.toast({
        label: 'Nothing to export',
        message: 'Record a payment or an expense first.',
        onDismiss: false,
      });
      return;
    }
    U.csv(
      'tenant-vision-' + period + '-report-' + TVData.toDateInput(new Date()) + '.csv',
      [period === 'monthly' ? 'Month' : 'Year', 'Payments', 'Income (TZS)', 'Expenses (TZS)', 'Net profit (TZS)'],
      rows.map(function (r) {
        return [labelOf(r.key), r.count, r.income, r.expenses, r.net];
      })
    );
  });

  var loadedExpenses = false;

  TVPage.boot({
    render: function (data) {
      render(data);
      if (!loadedExpenses) {
        loadedExpenses = true;
        TVData.getExpenses()
          .then(function (list) {
            expenses = list;
            render(data);
          })
          .catch(function () {
            /* Income still reports correctly without the expense side. */
          });
      }
    },
  });
})();
