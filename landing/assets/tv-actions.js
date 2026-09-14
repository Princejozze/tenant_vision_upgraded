/* =========================================================================
   TENANT VISION — shared actions
   =========================================================================
   The dialogs and operations that more than one page needs: add/edit a
   property, add/edit a room, assign or vacate a tenant, record a payment, show
   and print a receipt, send a rent reminder.

   They live here rather than on a page because the dashboard's quick actions,
   the row menus and the page headers all raise the same ones — and because the
   Add-Tenant form has to behave identically whether it was opened from the
   Tenants page or from a vacant room on the Rooms page.

   Every one resolves to the created/updated row, or null when cancelled, so
   callers can simply:  TVActions.addProperty().then(r => r && TVPage.reload())
   ========================================================================= */
(function () {
  'use strict';

  var U = window.TVUI;

  var METHODS = [
    { value: 'cash', label: 'Cash' },
    { value: 'mpesa', label: 'M-Pesa (Vodacom)' },
    { value: 'tigopesa', label: 'TigoPesa' },
    { value: 'airtelmoney', label: 'Airtel Money' },
    { value: 'bank_transfer', label: 'Bank transfer' },
  ];

  var ROOM_STATUSES = [
    { value: 'vacant', label: 'Vacant' },
    { value: 'occupied', label: 'Occupied' },
    { value: 'maintenance', label: 'Under maintenance' },
    { value: 'reserved', label: 'Reserved' },
  ];

  var PAYMENT_TYPES = [
    { value: 'rent', label: 'Rent' },
    { value: 'deposit', label: 'Deposit' },
    { value: 'utility', label: 'Utility' },
    { value: 'penalty', label: 'Penalty' },
    { value: 'other', label: 'Other' },
  ];

  function todayInput() {
    return TVData.toDateInput(new Date());
  }

  function houseOptions(data) {
    return data.houses.map(function (h) {
      return { value: h.id, label: h.name };
    });
  }

  /* ---------------------------------------------------------------------
     PROPERTIES
     --------------------------------------------------------------------- */
  function addProperty() {
    return U.modal({
      title: 'Add a property',
      subtitle: 'A property is one building or plot. Rooms go inside it.',
      submitLabel: 'Create property',
      busyLabel: 'Creating…',
      fields: [
        { name: 'name', label: 'Property name', required: true, span: 'full',
          placeholder: 'e.g. Mikocheni House', icon: 'home' },
        { name: 'location', label: 'City / region', required: true,
          placeholder: 'e.g. Dar es Salaam' },
        { name: 'address', label: 'Street address', required: true,
          placeholder: 'e.g. Plot 12, Kinondoni Road' },
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          placeholder: 'Anything worth remembering about this property.' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full',
          hint: 'Turn on to split water and electricity bills between tenants.' },
      ],
      onSubmit: function (v) {
        return TVData.addHouse(v).then(function (row) {
          U.tvOk('Property "' + row.name + '" created.');
          return row;
        });
      },
    });
  }

  function editProperty(house) {
    return U.modal({
      title: 'Edit property',
      subtitle: house.name,
      submitLabel: 'Save changes',
      fields: [
        { name: 'name', label: 'Property name', required: true, span: 'full', value: house.name },
        { name: 'location', label: 'City / region', required: true, value: house.location },
        { name: 'address', label: 'Street address', required: true, value: house.address },
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          value: house.description || '' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full', value: !!house.has_utilities },
      ],
      onSubmit: function (v) {
        return TVData.updateHouse(house.id, v).then(function (row) {
          U.tvOk('Property updated.');
          return row;
        });
      },
    });
  }

  function deleteProperty(house) {
    var rooms = (house.rooms || []).length;
    var tenants = (house.tenants || []).filter(function (t) {
      return t.status === 'active';
    }).length;

    return U.confirm({
      title: 'Delete ' + house.name + '?',
      message:
        'This permanently removes the property, its ' + rooms +
        (rooms === 1 ? ' room' : ' rooms') +
        (tenants ? ', ' + tenants + ' active ' + (tenants === 1 ? 'tenancy' : 'tenancies') : '') +
        ' and every payment recorded against them. This cannot be undone.',
      confirmLabel: 'Delete property',
      busyLabel: 'Deleting…',
      onConfirm: function () {
        return TVData.deleteHouse(house.id).then(function () {
          U.tvOk('Property deleted.', 'Deleted');
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     ROOMS
     --------------------------------------------------------------------- */
  function addRoom(data, houseId) {
    if (!data.houses.length) return noPropertyYet();

    return U.modal({
      title: 'Add a room',
      subtitle: 'Rooms are what you let. Each one has its own rent.',
      submitLabel: 'Save room',
      fields: [
        { name: 'house_id', label: 'Property', type: 'select', required: true,
          span: 'full', options: houseOptions(data), value: houseId || data.houses[0].id },
        { name: 'room_number', label: 'Room / unit number', required: true,
          placeholder: 'e.g. A-101' },
        { name: 'floor', label: 'Floor', placeholder: 'e.g. Ground' },
        { name: 'rent_amount', label: 'Monthly rent', type: 'money', required: true,
          placeholder: '280000', suffix: 'TZS' },
        { name: 'deposit_amount', label: 'Security deposit', type: 'money',
          placeholder: '280000', suffix: 'TZS' },
        { name: 'status', label: 'Status', type: 'select', options: ROOM_STATUSES, value: 'vacant' },
        { name: 'description', label: 'Features', placeholder: 'e.g. Self-contained, balcony' },
      ],
      onSubmit: function (v) {
        return TVData.addRoom(v).then(function (row) {
          U.tvOk('Room ' + row.room_number + ' added.');
          return row;
        });
      },
    });
  }

  function editRoom(data, room) {
    return U.modal({
      title: 'Edit room',
      subtitle: room.room_number + ' · ' + room.houseName,
      submitLabel: 'Save changes',
      fields: [
        { name: 'room_number', label: 'Room / unit number', required: true, value: room.room_number },
        { name: 'floor', label: 'Floor', value: room.floor || '' },
        { name: 'rent_amount', label: 'Monthly rent', type: 'money', required: true,
          value: Number(room.rent_amount || 0), suffix: 'TZS' },
        { name: 'deposit_amount', label: 'Security deposit', type: 'money',
          value: Number(room.deposit_amount || 0), suffix: 'TZS' },
        { name: 'status', label: 'Status', type: 'select', options: ROOM_STATUSES,
          value: room.status, span: 'full',
          hint: room.tenant
            ? 'This room has an active tenant. Vacate them before marking it vacant.'
            : '',
          validate: function (value) {
            if (room.tenant && value !== 'occupied') {
              return 'Vacate ' + room.tenant.fullName + ' before changing this.';
            }
            return null;
          } },
        { name: 'description', label: 'Features', span: 'full', value: room.description || '' },
      ],
      onSubmit: function (v) {
        return TVData.updateRoom(room.id, v).then(function (row) {
          U.tvOk('Room updated.');
          return row;
        });
      },
    });
  }

  function deleteRoom(room) {
    if (room.tenant) {
      return U.modal({
        slim: true,
        title: 'Room is occupied',
        body:
          '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
          U.esc(room.tenant.fullName) +
          ' is currently living in ' + U.esc(room.room_number) +
          '. Vacate them first, then the room can be deleted.</p>',
        submitLabel: false,
        cancelLabel: 'Close',
      });
    }
    return U.confirm({
      title: 'Delete room ' + room.room_number + '?',
      message: 'This removes the room from ' + room.houseName + '. This cannot be undone.',
      confirmLabel: 'Delete room',
      busyLabel: 'Deleting…',
      onConfirm: function () {
        return TVData.deleteRoom(room.id).then(function () {
          U.tvOk('Room deleted.', 'Deleted');
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     TENANTS
     --------------------------------------------------------------------- */
  function noPropertyYet() {
    return U.modal({
      slim: true,
      title: 'Add a property first',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
        'Rooms and tenants belong to a property, so start by adding one.</p>',
      submitLabel: 'Add a property',
      cancelLabel: 'Not now',
      onSubmit: function () {
        return true;
      },
    }).then(function (r) {
      return r ? addProperty() : null;
    });
  }

  /**
   * Assign a tenant to a vacant room.
   * The room dropdown repopulates when the property changes and auto-fills the
   * agreed rent from the room, which is what a landlord expects and what the
   * Flutter dialog does.
   */
  function assignTenant(data, opts) {
    opts = opts || {};
    if (!data.houses.length) return noPropertyYet();

    function vacantRoomsIn(houseId) {
      return data.rooms.filter(function (r) {
        return r.house_id === houseId && (r.status === 'vacant' || r.status === 'reserved');
      });
    }

    var initialHouse = opts.houseId || data.houses[0].id;
    if (opts.roomId) {
      var seed = data.roomById[opts.roomId];
      if (seed) initialHouse = seed.house_id;
    }

    var available = vacantRoomsIn(initialHouse);
    if (!available.length && !opts.roomId) {
      var withVacancies = data.houses.filter(function (h) {
        return vacantRoomsIn(h.id).length;
      });
      if (!withVacancies.length) {
        return U.modal({
          slim: true,
          title: 'No vacant rooms',
          body:
            '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
            'Every room is occupied, reserved or under maintenance. Add a room, ' +
            'or vacate an existing tenant, then try again.</p>',
          submitLabel: 'Add a room',
          cancelLabel: 'Close',
          onSubmit: function () { return true; },
        }).then(function (r) {
          return r ? addRoom(data) : null;
        });
      }
      initialHouse = withVacancies[0].id;
      available = vacantRoomsIn(initialHouse);
    }

    function roomOptions(rooms) {
      return rooms.map(function (r) {
        return {
          value: r.id,
          label: r.room_number + ' — ' + U.tzs(r.rent_amount) + '/month',
        };
      });
    }

    var startRoom = opts.roomId || (available[0] && available[0].id) || '';
    var startRent = startRoom && data.roomById[startRoom]
      ? Number(data.roomById[startRoom].rent_amount || 0)
      : '';

    return U.modal({
      wide: true,
      title: 'Add a tenant',
      subtitle: 'Assign someone to a vacant room and start their rent clock.',
      submitLabel: 'Add tenant',
      busyLabel: 'Adding…',
      fields: [
        { name: 'house_id', label: 'Property', type: 'select', required: true,
          options: houseOptions(data), value: initialHouse },
        { name: 'room_id', label: 'Room', type: 'select', required: true,
          options: roomOptions(available), value: startRoom },
        { name: 'first_name', label: 'First name', required: true, placeholder: 'Asha' },
        { name: 'last_name', label: 'Last name', required: true, placeholder: 'Mwinyi' },
        { name: 'phone', label: 'Phone number', type: 'tel', placeholder: '0754 118 220',
          hint: 'Used for rent reminders by SMS and WhatsApp.' },
        { name: 'email', label: 'Email address', type: 'email', placeholder: 'asha@example.co.tz' },
        { name: 'monthly_rent', label: 'Agreed monthly rent', type: 'money', required: true,
          value: startRent, suffix: 'TZS' },
        { name: 'rent_due_day', label: 'Rent due on day', type: 'number', min: 1, max: 28,
          value: 1, hint: 'Day of the month, 1 to 28.' },
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: todayInput(), hint: 'Rent is charged from this date.' },
        { name: 'lease_end_date', label: 'Lease ends', type: 'date' },
        { name: 'national_id', label: 'National ID', placeholder: 'Optional' },
        { name: 'emergency_contact', label: 'Emergency contact', placeholder: 'Name and phone' },
      ],
      onRender: function (form) {
        var houseSel = form.querySelector('[name="house_id"]');
        var roomSel = form.querySelector('[name="room_id"]');
        var rentInput = form.querySelector('[name="monthly_rent"]');

        houseSel.addEventListener('change', function () {
          var rooms = vacantRoomsIn(houseSel.value);
          roomSel.innerHTML = rooms.length
            ? roomOptions(rooms)
                .map(function (o) {
                  return '<option value="' + o.value + '">' + U.esc(o.label) + '</option>';
                })
                .join('')
            : '<option value="">No vacant rooms in this property</option>';
          roomSel.dispatchEvent(new Event('change'));
        });

        roomSel.addEventListener('change', function () {
          var room = data.roomById[roomSel.value];
          /* Only overwrite the rent while the landlord has not typed their own. */
          if (room && (!rentInput.value || rentInput.dataset.auto !== 'no')) {
            rentInput.value = Number(room.rent_amount || 0);
          }
        });
        rentInput.addEventListener('input', function () {
          rentInput.dataset.auto = 'no';
        });
      },
      onSubmit: function (v) {
        if (!v.room_id) throw new Error('Choose a room for this tenant.');
        return TVData.assignTenant(v).then(function (row) {
          U.tvOk(row.first_name + ' ' + row.last_name + ' added.');
          return row;
        });
      },
    });
  }

  function editTenant(tenant) {
    return U.modal({
      wide: true,
      title: 'Edit tenant',
      subtitle: tenant.fullName + ' · ' + tenant.roomNumber,
      submitLabel: 'Save changes',
      fields: [
        { name: 'first_name', label: 'First name', required: true, value: tenant.first_name },
        { name: 'last_name', label: 'Last name', required: true, value: tenant.last_name },
        { name: 'phone', label: 'Phone number', type: 'tel', value: tenant.phone || '' },
        { name: 'email', label: 'Email address', type: 'email', value: tenant.email || '' },
        { name: 'monthly_rent', label: 'Monthly rent', type: 'money', required: true,
          value: Number(tenant.monthly_rent || 0), suffix: 'TZS' },
        { name: 'rent_due_day', label: 'Rent due on day', type: 'number', min: 1, max: 28,
          value: tenant.rent_due_day || 1 },
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: TVData.toDateInput(tenant.start_date),
          hint: 'Changing this changes how much rent is owed.' },
        { name: 'lease_end_date', label: 'Lease ends', type: 'date',
          value: TVData.toDateInput(tenant.lease_end_date) },
        { name: 'national_id', label: 'National ID', value: tenant.national_id || '' },
        { name: 'emergency_contact', label: 'Emergency contact',
          value: tenant.emergency_contact || '' },
      ],
      onSubmit: function (v) {
        if (!v.lease_end_date) v.lease_end_date = null;
        return TVData.updateTenant(tenant.id, v).then(function (row) {
          U.tvOk('Tenant updated.');
          return row;
        });
      },
    });
  }

  function vacateTenant(tenant) {
    var owing = tenant.balanceDue;
    return U.confirm({
      title: 'Vacate ' + tenant.fullName + '?',
      message:
        'Room ' + tenant.roomNumber + ' becomes vacant and can be let again. ' +
        'Their payment history is kept.' +
        (owing > 0
          ? ' Note they still owe ' + U.tzs(owing) + ' — that balance stays on record.'
          : ''),
      confirmLabel: 'Vacate tenant',
      busyLabel: 'Vacating…',
      onConfirm: function () {
        return TVData.vacateTenant(tenant.id).then(function () {
          U.tvOk(tenant.fullName + ' vacated. Room ' + tenant.roomNumber + ' is now free.');
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     PAYMENTS
     --------------------------------------------------------------------- */
  function recordPayment(data, opts) {
    opts = opts || {};
    var candidates = data.activeTenants;
    if (!candidates.length) {
      return U.modal({
        slim: true,
        title: 'No active tenants',
        body:
          '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
          'Add a tenant to a room before recording rent.</p>',
        submitLabel: 'Add a tenant',
        cancelLabel: 'Close',
        onSubmit: function () { return true; },
      }).then(function (r) {
        return r ? assignTenant(data) : null;
      });
    }

    var selected = opts.tenantId || candidates[0].id;
    var tenant = data.tenantById[selected] || candidates[0];

    function amountFor(t) {
      /* Default to what they owe; if they are square, default to one month. */
      return t.balanceDue > 0 ? t.balanceDue : Number(t.monthly_rent || 0);
    }

    return U.modal({
      title: 'Record a payment',
      subtitle: 'Issues a numbered receipt you can print or share.',
      submitLabel: 'Record & issue receipt',
      busyLabel: 'Recording…',
      fields: [
        { name: 'tenant_id', label: 'Tenant', type: 'select', required: true, span: 'full',
          value: selected,
          options: candidates.map(function (t) {
            return {
              value: t.id,
              label: t.fullName + ' — ' + t.roomNumber +
                (t.balanceDue > 0 ? ' (owes ' + U.tzs(t.balanceDue) + ')' : ' (up to date)'),
            };
          }) },
        { name: 'amount', label: 'Amount paid', type: 'money', required: true,
          value: amountFor(tenant), suffix: 'TZS',
          validate: function (v) {
            return Number(v) > 0 ? null : 'Enter an amount greater than zero.';
          } },
        { name: 'payment_method', label: 'Paid by', type: 'select', required: true,
          options: METHODS, value: 'cash' },
        { name: 'payment_type', label: 'This payment is for', type: 'select',
          options: PAYMENT_TYPES, value: 'rent' },
        { name: 'payment_date', label: 'Date received', type: 'date', value: todayInput() },
        { name: 'reference', label: 'Reference', span: 'full',
          placeholder: 'e.g. MPESA-QW892 or bank slip number' },
        { name: 'notes', label: 'Notes', type: 'textarea', span: 'full',
          placeholder: 'e.g. Rent for October 2026' },
      ],
      onRender: function (form) {
        var tenantSel = form.querySelector('[name="tenant_id"]');
        var amountInput = form.querySelector('[name="amount"]');
        tenantSel.addEventListener('change', function () {
          var t = data.tenantById[tenantSel.value];
          if (t && amountInput.dataset.auto !== 'no') amountInput.value = amountFor(t);
        });
        amountInput.addEventListener('input', function () {
          amountInput.dataset.auto = 'no';
        });
      },
      onSubmit: function (v) {
        v.payment_date = v.payment_date
          ? new Date(v.payment_date + 'T12:00:00').toISOString()
          : new Date().toISOString();
        return TVData.recordPayment(v).then(function (row) {
          U.tvOk('Payment recorded. Receipt ' + row.receipt_number + '.');
          return row;
        });
      },
    }).then(function (payment) {
      if (!payment) return null;
      /* Show the receipt straight away — that is the point of recording it. */
      return TVData.load(true).then(function (fresh) {
        return showReceipt(fresh.payments.find(function (p) { return p.id === payment.id; }) || payment)
          .then(function () { return payment; });
      });
    });
  }

  /** Read-only receipt, printable via the @media print rules in tv.css. */
  function showReceipt(payment) {
    var rows = [
      ['Tenant', payment.tenantName || '—'],
      ['Property', payment.houseName || '—'],
      ['Room', payment.roomNumber || '—'],
      ['Date received', U.dateTime(payment.payment_date)],
      ['Paid by', U.label(payment.payment_method)],
      ['Payment for', U.label(payment.payment_type)],
      ['Reference', payment.reference || '—'],
    ];
    if (payment.notes) rows.push(['Notes', payment.notes]);

    return U.modal({
      title: 'Payment receipt',
      submitLabel: false,
      cancelLabel: 'Close',
      extraFoot:
        '<button class="btn btn-secondary" type="button" data-print>' +
        U.icon('printer') + 'Print receipt</button>' +
        '<button class="btn btn-secondary" type="button" data-share>' +
        U.icon('chat') + 'Send to tenant</button>',
      body:
        '<div class="receipt">' +
          '<div class="receipt-head">' +
            '<img src="assets/logo_wordmark.png" alt="Tenant Vision">' +
            '<b>Payment receipt</b>' +
            '<span class="no">' + U.esc(payment.receipt_number || '—') + '</span>' +
          '</div>' +
          '<dl class="dl">' +
            rows.map(function (r) {
              return '<div class="dl-row"><dt>' + U.esc(r[0]) + '</dt><dd>' + U.esc(r[1]) + '</dd></div>';
            }).join('') +
          '</dl>' +
          '<div class="receipt-total"><span>Amount paid</span><b>' +
            U.tzs(payment.amount) + '</b></div>' +
        '</div>',
      onRender: function (form, api) {
        var root = api.form.closest('.modal');
        root.querySelector('[data-print]').addEventListener('click', function () {
          window.print();
        });
        root.querySelector('[data-share]').addEventListener('click', function () {
          var t = payment.tenant;
          var text =
            'Receipt ' + payment.receipt_number + '\n' +
            U.tzs(payment.amount) + ' received on ' + U.date(payment.payment_date) +
            ' for ' + (payment.roomNumber || 'your room') + '.\nThank you — Tenant Vision';
          if (t && t.phone) {
            window.open(
              'https://wa.me/' + U.intlPhone(t.phone) + '?text=' + encodeURIComponent(text),
              '_blank',
              'noopener'
            );
          } else {
            api.error(new Error('This tenant has no phone number saved. Add one to send receipts.'));
          }
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     REMINDERS
     Same URL-scheme approach as the legacy sms_service.dart — it hands off to
     the device's own SMS / WhatsApp / mail app, so there is no gateway to pay
     for. The difference is that each send is now logged, so "last reminder"
     and the monthly count are real.
     --------------------------------------------------------------------- */
  function reminderText(tenant) {
    return (
      'Hello ' + tenant.first_name + ', this is a reminder that rent of ' +
      U.tzs(tenant.balanceDue) + ' for room ' + tenant.roomNumber +
      ' is outstanding' +
      (tenant.daysLate > 0 ? ' (' + tenant.daysLate + ' days overdue)' : '') +
      '. Please pay when you can. Thank you.'
    );
  }

  function sendReminder(tenant, channel) {
    var text = reminderText(tenant);
    var opened = false;

    if (channel === 'whatsapp' && tenant.phone) {
      window.open(
        'https://wa.me/' + U.intlPhone(tenant.phone) + '?text=' + encodeURIComponent(text),
        '_blank',
        'noopener'
      );
      opened = true;
    } else if (channel === 'sms' && tenant.phone) {
      window.location.href = 'sms:' + tenant.phone + '?body=' + encodeURIComponent(text);
      opened = true;
    } else if (channel === 'email' && tenant.email) {
      window.location.href =
        'mailto:' + tenant.email +
        '?subject=' + encodeURIComponent('Rent reminder — room ' + tenant.roomNumber) +
        '&body=' + encodeURIComponent(text);
      opened = true;
    }

    if (!opened) {
      TVAlert.toast({
        label: 'Cannot send',
        message:
          tenant.fullName + ' has no ' +
          (channel === 'email' ? 'email address' : 'phone number') +
          ' saved. Add one from the row menu on the Tenants page.',
        onDismiss: false,
      });
      return Promise.resolve(false);
    }

    return TVData.logReminder({
      tenant_id: tenant.id,
      house_id: tenant.house_id,
      channel: channel,
      message: text,
      amount_due: tenant.balanceDue,
    })
      .then(function () { return true; })
      .catch(function () {
        /* The reminder did go out; only the audit record failed. Don't claim
           otherwise, but don't block the landlord either. */
        return true;
      });
  }

  /** Choose a channel, then send. */
  function remindTenant(tenant) {
    return U.modal({
      slim: true,
      title: 'Remind ' + tenant.fullName,
      subtitle: U.tzs(tenant.balanceDue) + ' outstanding · room ' + tenant.roomNumber,
      submitLabel: false,
      cancelLabel: 'Close',
      body:
        '<p style="font-size:13px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        U.esc(reminderText(tenant)) + '</p>' +
        '<div style="display:flex;flex-direction:column;gap:var(--s2)">' +
          '<button class="btn btn-primary btn-block" type="button" data-ch="whatsapp"' +
            (tenant.phone ? '' : ' disabled') + '>' + U.icon('chat') + 'Send on WhatsApp</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="sms"' +
            (tenant.phone ? '' : ' disabled') + '>' + U.icon('phone') + 'Send by SMS</button>' +
          '<button class="btn btn-secondary btn-block" type="button" data-ch="email"' +
            (tenant.email ? '' : ' disabled') + '>' + U.icon('mail') + 'Send by email</button>' +
        '</div>' +
        (!tenant.phone && !tenant.email
          ? '<p class="field-hint" style="margin-top:var(--s3)">No phone or email saved for this tenant.</p>'
          : ''),
      onRender: function (form, api) {
        api.form.closest('.modal').querySelectorAll('[data-ch]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            sendReminder(tenant, btn.dataset.ch).then(function (sent) {
              if (sent) api.close(true);
            });
          });
        });
      },
    });
  }

  /* ---------------------------------------------------------------------
     Demo data — the database starts empty, so give landlords a way in.
     --------------------------------------------------------------------- */
  function loadDemoData() {
    return U.confirm({
      title: 'Load sample data?',
      message:
        'Adds three example properties with rooms, tenants and payment history ' +
        'so you can see how everything fits together. You can clear it later ' +
        'from Settings.',
      confirmLabel: 'Load sample data',
      busyLabel: 'Loading…',
      danger: false,
      onConfirm: function () {
        return TVData.seedDemoData().then(function (message) {
          U.tvOk(String(message || 'Sample data loaded.'), 'Ready');
        });
      },
    });
  }

  window.TVActions = {
    addProperty: addProperty,
    editProperty: editProperty,
    deleteProperty: deleteProperty,
    addRoom: addRoom,
    editRoom: editRoom,
    deleteRoom: deleteRoom,
    assignTenant: assignTenant,
    editTenant: editTenant,
    vacateTenant: vacateTenant,
    recordPayment: recordPayment,
    showReceipt: showReceipt,
    remindTenant: remindTenant,
    sendReminder: sendReminder,
    reminderText: reminderText,
    loadDemoData: loadDemoData,
    METHODS: METHODS,
    ROOM_STATUSES: ROOM_STATUSES,
    PAYMENT_TYPES: PAYMENT_TYPES,
  };
})();
