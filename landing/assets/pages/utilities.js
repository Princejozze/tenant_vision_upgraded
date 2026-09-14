/* Utilities — utility types and split bills.
   Ported from house_utilities_screen.dart + split_bill_dialog.dart +
   add_utility_type_dialog.dart in the legacy app. The new Supabase project had
   an empty `utilities` table with no code behind it; the real feature lives in
   utility_types + utility_bills (migration 0003). */
(function () {
  'use strict';

  var U = window.TVUI;

  var types = [];
  var bills = [];
  var houseFilter = '';
  var tab = 'bills';

  var BILLING_MODES = [
    { value: 'equalSplit', label: 'Split equally between tenants' },
    { value: 'fixedPerTenant', label: 'Fixed amount per tenant' },
    { value: 'customPerTenant', label: 'I set each tenant’s share' },
    { value: 'optInOnly', label: 'Only tenants who opt in' },
  ];

  function modeLabel(value) {
    var found = BILLING_MODES.find(function (m) { return m.value === value; });
    return found ? found.label : value;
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

  function scopedBills() {
    return houseFilter ? bills.filter(function (b) { return b.house_id === houseFilter; }) : bills;
  }

  function render(data) {
    var visible = scopedBills();
    var outstanding = visible.reduce(function (s, b) {
      return s + TVData.billOutstanding(b);
    }, 0);
    var billed = visible.reduce(function (s, b) { return s + Number(b.total_amount || 0); }, 0);
    var settled = visible.filter(function (b) { return TVData.billStatus(b) === 'settled'; });

    document.getElementById('pageSub').textContent = bills.length
      ? visible.length + (visible.length === 1 ? ' bill' : ' bills') + ', ' +
        U.tzs(outstanding) + ' still to collect from tenants.'
      : 'Split a shared water or electricity bill between the tenants in a house.';

    document.getElementById('stats').innerHTML = [
      stat('droplet', 'Bills raised', visible.length,
        settled.length + ' fully settled'),
      stat('wallet', 'Total billed', U.tzsMarkup(billed), 'Across all utility bills'),
      stat('clock', 'Outstanding', U.tzsMarkup(outstanding),
        outstanding ? 'Still to collect from tenants' : 'Everything collected',
        outstanding ? 'is-danger' : 'is-ok'),
      stat('zap', 'Utility types', types.length,
        types.length ? 'Defined across your properties' : 'None defined yet'),
    ].join('');

    document.getElementById('houseFilterLabel').textContent = houseFilter
      ? (data.houseById[houseFilter] || {}).name || 'All properties'
      : 'All properties';

    renderBills(data, visible);
    renderTypes(data);
  }

  /* ---- bills ---- */
  function renderBills(data, visible) {
    var host = document.getElementById('billList');
    document.getElementById('billHint').textContent = visible.length
      ? visible.length + (visible.length === 1 ? ' bill' : ' bills')
      : '';

    if (!visible.length) {
      U.empty(host, {
        icon: 'droplet',
        title: bills.length ? 'No bills for this property' : 'No utility bills yet',
        text: types.length
          ? 'Raise a bill and Tenant Vision splits it between the tenants in that house.'
          : 'First add a utility type — water or electricity — then raise a bill against it.',
        actionLabel: types.length ? 'New bill' : 'Add utility type',
        onAction: types.length ? addBill : addType,
      });
      return;
    }

    host.innerHTML = visible
      .map(function (b) {
        var status = TVData.billStatus(b);
        var amounts = b.tenant_amounts || {};
        var paid = b.tenant_paid_status || {};
        var ids = Object.keys(amounts);
        var paidCount = ids.filter(function (id) { return paid[id]; }).length;
        var house = data.houseById[b.house_id];

        return (
          '<div class="list-row" style="align-items:flex-start;flex-wrap:wrap">' +
            '<span class="lead">' + U.icon('droplet') + '</span>' +
            '<span class="body">' +
              '<b>' + U.esc(b.utility_type_name) + ' &middot; ' + U.esc(U.monthLabel(b.month)) + '</b>' +
              '<span>' + U.esc(house ? house.name : 'Unknown property') + ' &middot; ' +
                paidCount + ' of ' + ids.length + ' tenants paid' +
                (b.notes ? ' &middot; ' + U.esc(b.notes) : '') + '</span>' +
            '</span>' +
            '<span class="tail">' +
              '<b>' + U.money(b.total_amount) + '</b>' +
              '<span>' + U.pill(status, status === 'settled' ? 'Settled'
                : status === 'partial' ? 'Part paid' : 'Unpaid') + '</span>' +
            '</span>' +
            '<span style="flex-basis:100%;display:flex;gap:var(--s2);margin-top:var(--s3);padding-left:46px">' +
              '<button class="btn btn-secondary btn-sm" type="button" data-open="' + b.id + '">' +
                'Who owes what</button>' +
              '<button class="btn btn-ghost btn-sm" type="button" data-del-bill="' + b.id + '">' +
                'Delete</button>' +
            '</span>' +
          '</div>'
        );
      })
      .join('');

    host.querySelectorAll('[data-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        showBill(bills.find(function (b) { return b.id === btn.dataset.open; }), data);
      });
    });
    host.querySelectorAll('[data-del-bill]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var b = bills.find(function (x) { return x.id === btn.dataset.delBill; });
        U.confirm({
          title: 'Delete this bill?',
          message: b.utility_type_name + ' for ' + U.monthLabel(b.month) + ', ' +
            U.tzs(b.total_amount) + '. This cannot be undone.',
          confirmLabel: 'Delete bill',
          onConfirm: function () { return TVData.deleteUtilityBill(b.id); },
        }).then(function (done) { if (done) refresh(); });
      });
    });
  }

  /** Per-tenant breakdown, with a mark-paid toggle for each share. */
  function showBill(bill, data) {
    var amounts = bill.tenant_amounts || {};
    var paid = Object.assign({}, bill.tenant_paid_status || {});
    var ids = Object.keys(amounts);

    function rows() {
      return ids
        .map(function (id) {
          var t = data.tenantById[id];
          return (
            '<tr>' +
              '<td class="strong">' + U.esc(t ? t.fullName : 'Former tenant') + '</td>' +
              '<td>' + U.esc(t ? t.roomNumber : '—') + '</td>' +
              '<td class="num">' + U.money(amounts[id]) + '</td>' +
              '<td>' + (paid[id]
                ? '<span class="pill ok">Paid</span>'
                : '<span class="pill warn">Unpaid</span>') + '</td>' +
              '<td class="row-actions" style="width:auto">' +
                '<button class="btn btn-secondary btn-sm" type="button" data-toggle="' + id + '">' +
                  (paid[id] ? 'Mark unpaid' : 'Mark paid') + '</button>' +
              '</td>' +
            '</tr>'
          );
        })
        .join('');
    }

    return U.modal({
      wide: true,
      title: bill.utility_type_name + ' — ' + U.monthLabel(bill.month),
      subtitle: U.tzs(bill.total_amount) + ' split between ' + ids.length +
        (ids.length === 1 ? ' tenant' : ' tenants'),
      submitLabel: 'Save',
      busyLabel: 'Saving…',
      body:
        '<div class="table-wrap compact"><table class="tv" style="min-width:0">' +
          '<thead><tr><th>Tenant</th><th>Room</th><th>Share</th><th>Status</th><th></th></tr></thead>' +
          '<tbody id="billRows">' + rows() + '</tbody>' +
        '</table></div>',
      onRender: function (form, api) {
        function wire() {
          api.form.querySelectorAll('[data-toggle]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var id = btn.dataset.toggle;
              paid[id] = !paid[id];
              api.form.querySelector('#billRows').innerHTML = rows();
              wire();
            });
          });
        }
        wire();
      },
      onSubmit: function () {
        return TVData.updateUtilityBill(bill.id, { tenant_paid_status: paid }).then(function () {
          U.tvOk('Bill updated.');
        });
      },
    }).then(function (saved) {
      if (saved) refresh();
    });
  }

  /* ---- types ---- */
  function renderTypes(data) {
    var body = document.getElementById('typeRows');
    var visible = houseFilter
      ? types.filter(function (t) { return t.house_id === houseFilter; })
      : types;

    if (!visible.length) {
      U.emptyRow(body, 6, {
        icon: 'zap',
        title: 'No utility types yet',
        text: 'Define what you bill for — water, electricity, rubbish collection — and how it splits.',
        actionLabel: 'Add utility type',
        onAction: addType,
      });
      return;
    }

    body.innerHTML = visible
      .map(function (t) {
        var house = data.houseById[t.house_id];
        return (
          '<tr>' +
            '<td class="strong">' + U.esc(t.name) + '</td>' +
            '<td>' + U.esc(house ? house.name : '—') + '</td>' +
            '<td>' + U.esc(modeLabel(t.billing_type)) + '</td>' +
            '<td class="num">' + (t.default_amount ? U.money(t.default_amount) : '—') + '</td>' +
            '<td>' + (t.is_active
              ? '<span class="pill ok">Active</span>'
              : '<span class="pill neutral">Inactive</span>') + '</td>' +
            '<td class="row-actions">' +
              '<button type="button" data-type-menu="' + t.id + '" aria-label="Manage ' +
                U.esc(t.name) + '">' + U.icon('more') + '</button>' +
            '</td>' +
          '</tr>'
        );
      })
      .join('');

    body.querySelectorAll('[data-type-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var t = types.find(function (x) { return x.id === btn.dataset.typeMenu; });
        U.menu(btn, [
          { label: 'Edit', icon: 'edit', onClick: function () { editType(t, data); } },
          { label: t.is_active ? 'Make inactive' : 'Make active', icon: 'refresh',
            onClick: function () {
              TVData.updateUtilityType(t.id, { is_active: !t.is_active })
                .then(refresh)
                .catch(toastError);
            } },
          'divider',
          { label: 'Delete', icon: 'trash', danger: true, onClick: function () {
              U.confirm({
                title: 'Delete ' + t.name + '?',
                message: 'Bills already raised against it are kept.',
                confirmLabel: 'Delete',
                onConfirm: function () { return TVData.deleteUtilityType(t.id); },
              }).then(function (done) { if (done) refresh(); });
            } },
        ]);
      });
    });
  }

  function typeFields(data, existing) {
    return [
      { name: 'name', label: 'Utility name', required: true, span: 'full',
        value: existing ? existing.name : '', placeholder: 'e.g. Water, Electricity, Rubbish' },
      { name: 'house_id', label: 'Property', type: 'select', required: true, span: 'full',
        value: existing ? existing.house_id : houseFilter || (data.houses[0] || {}).id,
        options: data.houses.map(function (h) { return { value: h.id, label: h.name }; }) },
      { name: 'billing_type', label: 'How it splits', type: 'select', span: 'full',
        value: existing ? existing.billing_type : 'equalSplit', options: BILLING_MODES },
      { name: 'default_amount', label: 'Usual amount per tenant', type: 'money', suffix: 'TZS',
        value: existing && existing.default_amount ? Number(existing.default_amount) : '',
        hint: 'Optional. Pre-fills new bills.' },
      { name: 'is_active', label: 'Show in new bills', type: 'switch',
        value: existing ? existing.is_active : true },
    ];
  }

  function addType() {
    var data = TVPage.data;
    if (!data.houses.length) {
      TVAlert.toast({
        label: 'Add a property first',
        message: 'Utility types belong to a property.',
        onDismiss: false,
      });
      return;
    }
    U.modal({
      title: 'Add a utility type',
      subtitle: 'What you bill for, and how the cost is shared.',
      submitLabel: 'Add utility type',
      fields: typeFields(data, null),
      onSubmit: function (v) {
        return TVData.addUtilityType(v).then(function () {
          U.tvOk(v.name + ' added.');
        });
      },
    }).then(function (saved) { if (saved) refresh(); });
  }

  function editType(existing, data) {
    U.modal({
      title: 'Edit utility type',
      subtitle: existing.name,
      submitLabel: 'Save changes',
      fields: typeFields(data, existing),
      onSubmit: function (v) {
        return TVData.updateUtilityType(existing.id, v).then(function () {
          U.tvOk('Utility type updated.');
        });
      },
    }).then(function (saved) { if (saved) refresh(); });
  }

  /* ---- new bill: choose type + amount, then adjust each share ---- */
  function addBill() {
    var data = TVPage.data;
    var active = types.filter(function (t) { return t.is_active; });

    if (!active.length) {
      TVAlert.toast({
        label: 'No utility types',
        message: 'Add a utility type before raising a bill.',
        onDismiss: false,
      });
      return addType();
    }

    U.modal({
      title: 'New utility bill',
      subtitle: 'Enter the total, then check each tenant’s share.',
      submitLabel: 'Continue',
      fields: [
        { name: 'utility_type_id', label: 'Utility', type: 'select', required: true, span: 'full',
          options: active.map(function (t) {
            var h = data.houseById[t.house_id];
            return { value: t.id, label: t.name + ' — ' + (h ? h.name : '') };
          }) },
        { name: 'total_amount', label: 'Total bill', type: 'money', required: true, suffix: 'TZS',
          validate: function (v) {
            return Number(v) > 0 ? null : 'Enter an amount greater than zero.';
          } },
        { name: 'month', label: 'Billing month', type: 'date', required: true,
          value: TVData.toDateInput(new Date(new Date().getFullYear(), new Date().getMonth(), 1)) },
        { name: 'notes', label: 'Notes', span: 'full', placeholder: 'e.g. DAWASA meter reading' },
      ],
      onSubmit: function (v) {
        var type = types.find(function (t) { return t.id === v.utility_type_id; });
        var tenants = data.activeTenants.filter(function (t) {
          return t.house_id === type.house_id;
        });
        if (!tenants.length) {
          throw new Error('That property has no active tenants to split the bill between.');
        }
        return { values: v, type: type, tenants: tenants };
      },
    }).then(function (step1) {
      if (!step1) return;
      splitStep(step1, data);
    });
  }

  function splitStep(step1, data) {
    var total = Number(step1.values.total_amount);
    var ids = step1.tenants.map(function (t) { return t.id; });
    var split = TVData.splitEqually(total, ids);

    var fields = step1.tenants.map(function (t) {
      return {
        name: 'share_' + t.id,
        label: t.fullName + ' (' + t.roomNumber + ')',
        type: 'money',
        suffix: 'TZS',
        value: split[t.id],
      };
    });

    U.modal({
      wide: true,
      title: 'Check the split',
      subtitle: U.tzs(total) + ' across ' + ids.length +
        (ids.length === 1 ? ' tenant' : ' tenants') + '. Adjust any share.',
      submitLabel: 'Raise bill',
      busyLabel: 'Saving…',
      fields: fields,
      body: '<p class="field-hint" id="splitTotal" style="margin-top:var(--s3)"></p>',
      onRender: function (form, api) {
        var note = api.form.querySelector('#splitTotal');
        function recount() {
          var sum = fields.reduce(function (s, f) {
            var node = api.form.querySelector('[name="' + f.name + '"]');
            return s + (Number(String(node.value).replace(/[^\d.-]/g, '')) || 0);
          }, 0);
          var diff = Math.round((sum - total) * 100) / 100;
          note.textContent =
            'Shares total ' + U.tzs(sum) + ' of ' + U.tzs(total) +
            (diff === 0 ? ' — balanced.'
              : diff > 0 ? ' — ' + U.tzs(diff) + ' too much.'
              : ' — ' + U.tzs(-diff) + ' short.');
          note.style.color = diff === 0 ? 'var(--ok)' : 'var(--warn)';
        }
        api.form.querySelectorAll('input').forEach(function (input) {
          input.addEventListener('input', recount);
        });
        recount();
      },
      onSubmit: function (v) {
        var amounts = {};
        var paidStatus = {};
        step1.tenants.forEach(function (t) {
          amounts[t.id] = Number(v['share_' + t.id] || 0);
          paidStatus[t.id] = false;
        });

        return TVData.addUtilityBill({
          house_id: step1.type.house_id,
          utility_type_id: step1.type.id,
          utility_type_name: step1.type.name,
          month: step1.values.month,
          total_amount: total,
          tenant_amounts: amounts,
          tenant_paid_status: paidStatus,
          notes: step1.values.notes || null,
        }).then(function () {
          U.tvOk(step1.type.name + ' bill raised for ' + U.monthLabel(step1.values.month) + '.');
        });
      },
    }).then(function (saved) {
      if (saved) refresh();
    });
  }

  /* ---- shared ---- */
  function toastError(err) {
    TVAlert.toast({
      label: 'Could not save',
      message: TVPage.friendly(err).message,
      onDismiss: false,
    });
  }

  function refresh() {
    return Promise.all([TVData.getUtilityTypes(), TVData.getUtilityBills()])
      .then(function (parts) {
        types = parts[0];
        bills = parts[1];
        render(TVPage.data);
      })
      .catch(toastError);
  }

  /* ---- controls ---- */
  document.getElementById('addTypeBtn').addEventListener('click', addType);
  document.getElementById('addBillBtn').addEventListener('click', addBill);

  document.getElementById('tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    this.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', b === btn);
      b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
    });
    document.getElementById('billsPanel').hidden = tab !== 'bills';
    document.getElementById('typesPanel').hidden = tab !== 'types';
  });

  document.getElementById('houseFilterBtn').addEventListener('click', function () {
    var data = TVPage.data;
    var items = [{ label: 'All properties', icon: 'home', onClick: function () {
      houseFilter = '';
      render(data);
    } }];
    data.houses.forEach(function (h) {
      items.push({ label: h.name, icon: 'home', onClick: function () {
        houseFilter = h.id;
        render(data);
      } });
    });
    U.menu(this, items);
  });

  var loaded = false;

  TVPage.boot({
    render: function (data) {
      render(data);
      if (!loaded) {
        loaded = true;
        refresh();
      }
    },
  });
})();
