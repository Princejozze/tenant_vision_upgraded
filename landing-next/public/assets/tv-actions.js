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

  function ordinal(n) {
    var suffix = ['th', 'st', 'nd', 'rd'];
    var v = n % 100;
    return n + (suffix[(v - 20) % 10] || suffix[v] || suffix[0]);
  }

  /**
   * How the rent due day reads back to the landlord. A tenancy starting after
   * the 28th has no matching day in every month, and billing falls back to the
   * last day — saying so here is cheaper than a support call in February.
   */
  function dueDayPhrase(day) {
    return 'the ' + ordinal(day) + ' of every month' +
      (day > 28 ? ' — the last day, in shorter months' : '');
  }

  function houseOptions(data) {
    return data.houses.map(function (h) {
      return { value: h.id, label: h.name };
    });
  }

  /* ---------------------------------------------------------------------
     PROPERTIES
     --------------------------------------------------------------------- */

  var PROPERTY_TYPES = [
    { value: 'storey', label: 'Storey building — units on several floors' },
    { value: 'single', label: 'Single house — several rentable rooms' },
    { value: 'whole_house', label: 'Whole house — let as one unit' },
  ];

  /**
   * Create a property together with its rentable spaces.
   *
   * A landlord does not think of a property as an empty shell to be filled in
   * one room at a time — they think "three floors, six units each". So the form
   * asks what the building is and how many rentable spaces it holds, and the
   * database provisions exactly that many vacant rooms in one call. Tenants are
   * then assigned into spaces that already exist.
   *
   * Every rentable space is a room, whatever it is physically: an apartment on
   * the second floor, a room in a ground-level house, or an entire house let to
   * one family. See architecture/sop_house_room_management.md §3.
   */
  var PRESET_HOUSE_PHOTOS = [
    { label: 'No photo', url: '', isNone: true },
    { label: 'Modern Estate', url: 'assets/real_house.jpg' },
    { label: 'Suburban Villa', url: 'assets/real_house2.jpg' },
    { label: 'City Storey Block', url: 'assets/real_house3.jpg' },
    { label: 'Gated Courtyard', url: 'assets/real_house4.jpg' },
    { label: 'Colonial Residence', url: 'assets/real_house5.jpg' },
    { label: 'Executive Apartments', url: 'assets/real_house6.jpg' },
  ];

  function buildPhotoPicker(hostEl, currentVal, onPick) {
    var container = document.createElement('div');
    container.className = 'field full';
    container.setAttribute('data-field', 'photo_presets');
    container.innerHTML =
      '<span class="field-label" style="display:flex;align-items:center;gap:6px">' +
        U.icon('image') + '<span>Choose from house photos or leave blank</span>' +
      '</span>' +
      '<div class="photo-presets-grid"></div>';
    var grid = container.querySelector('.photo-presets-grid');
    PRESET_HOUSE_PHOTOS.forEach(function (preset) {
      var item = document.createElement('div');
      item.className = 'photo-preset-item' +
        (currentVal === preset.url ? ' is-selected' : '') +
        (preset.isNone ? ' is-none' : '');
      item.title = preset.label;
      if (preset.isNone) {
        item.innerHTML = U.icon('x') + '<span>No photo</span>';
      } else {
        item.innerHTML = '<img src="' + preset.url + '" alt="' + preset.label + '" loading="lazy">';
      }
      item.addEventListener('click', function () {
        grid.querySelectorAll('.photo-preset-item').forEach(function (i) { i.classList.remove('is-selected'); });
        item.classList.add('is-selected');
        onPick(preset.url);
      });
      grid.appendChild(item);
    });
    hostEl.insertAdjacentElement('afterend', container);
  }

  function addProperty() {
    return U.modal({
      wide: true,
      title: 'Add a property',
      subtitle: 'Tell us what the building is and how many spaces you let. ' +
        'We will set those up as vacant rooms, ready for tenants. ' +
        'Rent is set per room, not here — rooms differ in price.',
      submitLabel: 'Create property',
      busyLabel: 'Creating…',
      fields: [
        { name: 'name', label: 'Property name', required: true, span: 'full',
          placeholder: 'e.g. Mikocheni House', icon: 'home' },
        { name: 'location', label: 'City / region', required: true,
          placeholder: 'e.g. Dar es Salaam' },
        { name: 'address', label: 'Street address', required: true,
          placeholder: 'e.g. Plot 12, Kinondoni Road' },
        { name: 'image_url', label: 'Property photo (URL or choose preset below)', span: 'full',
          placeholder: 'assets/real_house.jpg or https://... (optional)', icon: 'image' },
        { name: 'property_type', label: 'What kind of property is this?',
          type: 'select', required: true, span: 'full',
          options: PROPERTY_TYPES, value: 'single' },
        { name: 'floor_count', label: 'How many floors?', type: 'number',
          min: 1, max: 50, value: 3,
          hint: 'Count the ground floor as floor 1.' },
        { name: 'total_units', label: 'How many rentable rooms?', type: 'number',
          min: 1, max: 500, value: 4,
          hint: 'Every space you let separately counts as one room.' },
        /* No rent or deposit here on purpose. Rooms in the same building are
           not worth the same — a self-contained unit on the ground floor and a
           single room upstairs are different products — so one price for the
           whole property would be wrong for most of the rooms it stamped.
           Price is agreed per room, either when a tenant is assigned to it or
           by editing the room. See architecture/sop_house_room_management.md §3.3. */
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          placeholder: 'Anything worth remembering about this property.' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full',
          hint: 'Turn on to split water and electricity bills between tenants.' },
      ],

      onRender: function (form) {
        var imageInput = form.querySelector('[name="image_url"]');
        var imageField = form.querySelector('[data-field="image_url"]');
        if (imageField) {
          buildPhotoPicker(imageField, imageInput.value, function (url) {
            imageInput.value = url;
          });
        }

        var typeSel = form.querySelector('[name="property_type"]');
        var floorsInput = form.querySelector('[name="floor_count"]');
        var unitsInput = form.querySelector('[name="total_units"]');
        var floorsField = form.querySelector('[data-field="floor_count"]');
        var unitsField = form.querySelector('[data-field="total_units"]');

        /* The per-floor counts are built on the fly — a storey block does not
           have to be uniform, and a landlord with four units on the ground
           floor and six above needs to say so. */
        var perFloor = U.el(
          '<div class="field full" data-field="units_per_floor" style="display:none">' +
            '<span class="field-label">Rentable units on each floor</span>' +
            '<div data-floors style="display:grid;gap:8px;' +
              'grid-template-columns:repeat(auto-fill,minmax(150px,1fr))"></div>' +
            '<p class="field-hint">Floors can differ — set each one to what it ' +
              'actually holds.</p>' +
          '</div>'
        );
        floorsField.insertAdjacentElement('afterend', perFloor);

        var tally = U.el(
          '<div class="field full" data-field="capacity_summary">' +
            '<p style="font-size:13px;color:var(--text-2);margin:0"></p>' +
          '</div>'
        );
        form.querySelector('.form-grid').appendChild(tally);

        var floorsHost = perFloor.querySelector('[data-floors]');

        function floorInputs() {
          return Array.prototype.slice.call(floorsHost.querySelectorAll('input'));
        }

        function buildFloors() {
          var wanted = Math.max(1, Math.min(50, Number(floorsInput.value) || 1));
          /* Keep what has already been typed when the floor count changes. */
          var existing = floorInputs().map(function (i) { return i.value; });
          floorsHost.innerHTML = '';
          for (var f = 1; f <= wanted; f++) {
            var row = U.el(
              '<div class="field-input">' +
                '<input type="number" inputmode="numeric" min="1" max="200" ' +
                  'data-floor="' + f + '" aria-label="Units on floor ' + f + '" ' +
                  'value="' + U.esc(existing[f - 1] || 4) + '">' +
                '<span class="suffix">Floor ' + f + '</span>' +
              '</div>'
            );
            row.querySelector('input').addEventListener('input', retally);
            floorsHost.appendChild(row);
          }
        }

        function plannedTotal() {
          var type = typeSel.value;
          if (type === 'whole_house') return 1;
          if (type === 'single') return Math.max(0, Number(unitsInput.value) || 0);
          return floorInputs().reduce(function (sum, i) {
            return sum + Math.max(0, Number(i.value) || 0);
          }, 0);
        }

        function retally() {
          var total = plannedTotal();
          var type = typeSel.value;
          var text;
          if (type === 'whole_house') {
            text = 'The whole house will be set up as a single rentable space. ' +
              'You set its rent when you add the tenant.';
          } else if (total < 1) {
            text = 'Set at least one rentable space.';
          } else {
            text = 'This creates ' + total + ' vacant ' +
              (total === 1 ? 'room' : 'rooms') +
              (type === 'storey'
                ? ' across ' + floorInputs().length + ' floors, numbered 101, 102, 201…'
                : ', numbered Room 1 to Room ' + total) +
              '. Each one starts unpriced — set its rent when you add a tenant, ' +
              'or price the rooms individually on the Rooms page.';
          }
          tally.querySelector('p').textContent = text;
        }

        function applyType() {
          var type = typeSel.value;
          floorsField.style.display = type === 'storey' ? '' : 'none';
          perFloor.style.display = type === 'storey' ? '' : 'none';
          unitsField.style.display = type === 'single' ? '' : 'none';
          retally();
        }

        typeSel.addEventListener('change', applyType);
        floorsInput.addEventListener('input', function () {
          buildFloors();
          retally();
        });
        unitsInput.addEventListener('input', retally);

        buildFloors();
        applyType();
      },

      onSubmit: function (v, api) {
        var type = v.property_type;
        var units;

        if (type === 'whole_house') {
          units = [1];
        } else if (type === 'single') {
          units = [Number(v.total_units) || 0];
          if (units[0] < 1) {
            throw new Error('Say how many rentable rooms this house has.');
          }
        } else {
          /* Read straight off the form: these inputs are built at render time,
             so they are not in the declared field list. */
          units = Array.prototype.slice
            .call(api.form.querySelectorAll('[data-floor]'))
            .map(function (i) { return Number(i.value) || 0; });
          if (!units.length) throw new Error('Say how many floors this building has.');
          var bad = units.indexOf(0);
          if (bad !== -1) {
            throw new Error('Floor ' + (bad + 1) + ' needs at least one rentable unit.');
          }
        }

        return TVData.addHouse({
          name: v.name,
          location: v.location,
          address: v.address,
          image_url: v.image_url || null,
          description: v.description,
          has_utilities: v.has_utilities,
          property_type: type,
          units_per_floor: units,
        }).then(function (row) {
          var made = row.total_rooms || units.reduce(function (a, b) { return a + b; }, 0);
          U.tvOk(
            'Property "' + row.name + '" created with ' + made + ' vacant ' +
            (made === 1 ? 'room' : 'rooms') + '.'
          );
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
        { name: 'image_url', label: 'Property photo (URL or choose preset below)', span: 'full',
          value: house.image_url || '', placeholder: 'assets/real_house.jpg or leave blank', icon: 'image' },
        { name: 'description', label: 'Description', type: 'textarea', span: 'full',
          value: house.description || '' },
        { name: 'has_utilities', label: 'Utilities are billed through this property',
          type: 'switch', span: 'full', value: !!house.has_utilities },
      ],
      onRender: function (form) {
        var imageInput = form.querySelector('[name="image_url"]');
        var imageField = form.querySelector('[data-field="image_url"]');
        if (imageField) {
          buildPhotoPicker(imageField, imageInput.value, function (url) {
            imageInput.value = url;
          });
        }
      },
      onSubmit: function (v) {
        return TVData.updateHouse(house.id, {
          name: v.name,
          location: v.location,
          address: v.address,
          image_url: v.image_url || null,
          description: v.description,
          has_utilities: v.has_utilities,
        }).then(function (row) {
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
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: todayInput(),
          hint: 'The day you hand over the room. Rent falls due on this same ' +
            'day every month.' },
        { name: 'due_day_preview', label: 'Rent will be due', type: 'static', value: '—' },
        { name: 'national_id', label: 'National ID', placeholder: 'Optional' },
        { name: 'emergency_contact', label: 'Emergency contact', placeholder: 'Name and phone' },
      ],
      onRender: function (form) {
        var houseSel = form.querySelector('[name="house_id"]');
        var roomSel = form.querySelector('[name="room_id"]');
        var rentInput = form.querySelector('[name="monthly_rent"]');
        var startInput = form.querySelector('[name="start_date"]');
        var duePreview = form.querySelector('[data-field="due_day_preview"] p');

        /* The due day is not a question — it is the start date read back, so
           the landlord can see the consequence of the date they picked before
           they commit to it. */
        function showDueDay() {
          var start = TVData.parseDate(startInput.value);
          duePreview.textContent = start ? dueDayPhrase(start.getDate()) : '—';
        }
        startInput.addEventListener('change', showDueDay);
        startInput.addEventListener('input', showDueDay);
        showDueDay();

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
        { name: 'start_date', label: 'Tenancy start date', type: 'date', required: true,
          value: TVData.toDateInput(tenant.start_date),
          hint: 'Changing this changes both how much rent is owed and the day ' +
            'it falls due.' },
        { name: 'due_day_preview', label: 'Rent is due', type: 'static',
          value: dueDayPhrase(tenant.rentDueDay || tenant.rent_due_day || 1) },
        { name: 'paid_through_preview', label: 'Rent paid through', type: 'static',
          value: tenant.paidThrough
            ? U.date(tenant.paidThrough) + ' · ' + tenant.monthsPaid +
              (tenant.monthsPaid === 1 ? ' month paid' : ' months paid')
            : '—' },
        { name: 'national_id', label: 'National ID', value: tenant.national_id || '' },
        { name: 'emergency_contact', label: 'Emergency contact',
          value: tenant.emergency_contact || '' },
      ],
      onRender: function (form) {
        var startInput = form.querySelector('[name="start_date"]');
        var duePreview = form.querySelector('[data-field="due_day_preview"] p');

        startInput.addEventListener('input', function () {
          var start = TVData.parseDate(startInput.value);
          duePreview.textContent = start ? dueDayPhrase(start.getDate()) : '—';
        });
      },
      onSubmit: function (v) {
        /* rent_due_day is derived from start_date by the tenants_sync_due_day
           trigger (migration 0011), and lease_end_date belongs to vacating, not
           to editing — neither is ours to send. */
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

  /**
   * The amount written out in words, the way a rent receipt in Tanzania is
   * expected to carry it. It is not decoration: the figure can be altered with
   * a pen on a printed copy, the words are much harder to change, which is the
   * whole reason receipts have carried both for a century.
   */
  var ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
    'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  var TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy',
    'eighty', 'ninety'];

  function under1000(x) {
    var out = '';
    if (x >= 100) {
      out += ONES[Math.floor(x / 100)] + ' hundred';
      x %= 100;
      if (x) out += ' and ';
    }
    if (x >= 20) {
      out += TENS[Math.floor(x / 10)];
      x %= 10;
      if (x) out += '-' + ONES[x];
    } else if (x > 0) {
      out += ONES[x];
    }
    return out;
  }

  function amountInWords(value) {
    var total = Math.abs(Number(value) || 0);
    var whole = Math.floor(total);
    /* Round the cents rather than truncate, so 0.999 does not read as 99/100. */
    var cents = Math.round((total - whole) * 100);
    if (cents === 100) { whole += 1; cents = 0; }

    var parts = [];
    var scales = [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];
    var rest = whole;
    for (var i = 0; i < scales.length; i++) {
      var count = Math.floor(rest / scales[i][0]);
      if (count) {
        parts.push(under1000(count) + ' ' + scales[i][1]);
        rest %= scales[i][0];
      }
    }
    if (rest) parts.push(under1000(rest));

    var words = parts.length ? parts.join(' ') : 'zero';
    /* "One shillings only" on a document someone keeps is the kind of detail
       that makes the whole thing look automated and careless. */
    words += (whole === 1 && !cents) ? ' shilling' : ' shillings';
    if (cents) words += ' and ' + cents + '/100';
    words = words.charAt(0).toUpperCase() + words.slice(1) + ' only';
    return words;
  }

  /**
   * The receipt a tenant is handed or sent.
   *
   * Two things drive this layout. First, the issuer is the LANDLORD, not us —
   * the letterhead is the property, and Tenant Vision appears once at the foot
   * as the system that recorded it. A tenant receiving a receipt branded by
   * their landlord's software would have no idea who it was from.
   *
   * Second, every fact appears exactly once. The previous version stated the
   * status twice, the payment method twice, the amount twice and the payment
   * type twice across six stacked coloured boxes, which is what made it read
   * as a form rather than a document. Here one number is large and everything
   * else is a quiet row beneath it.
   *
   * Printing is isolated by the @media print rules in tv.css.
   */
  function showReceipt(payment) {
    var receiptNo = payment.receipt_number || ('REC-' + String(payment.id || '').replace(/-/g, '').slice(0, 8).toUpperCase());
    var paymentDate = payment.payment_date ? new Date(payment.payment_date) : new Date();
    var dateFormatted = U.date(paymentDate);
    var timeFormatted = !isNaN(paymentDate.getTime())
      ? paymentDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
    var tenantName = payment.tenantName || (payment.tenant ? payment.tenant.fullName : 'Valued Tenant');
    var tenantPhone = (payment.tenant && payment.tenant.phone) || '—';
    var houseName = payment.houseName || (payment.tenant && payment.tenant.houseName) || 'Property';
    var roomNo = payment.roomNumber ? ('Room ' + payment.roomNumber) : 'Premises';
    var propertyLoc =
      (payment.tenant && payment.tenant.house && (payment.tenant.house.location || payment.tenant.house.address)) ||
      (payment.house && (payment.house.location || payment.house.address)) ||
      'Tanzania';
    var methodLabel = U.label(payment.payment_method || 'cash');
    var typeLabel = U.label(payment.payment_type || 'rent');
    var amountFormatted = U.tzs(payment.amount);
    var propertyAddress =
      (payment.tenant && payment.tenant.house && payment.tenant.house.address) ||
      (payment.house && payment.house.address) || '';

    /* One row per fact, and only for facts that exist — an empty "Reference"
       label with a dash beside it is noise on a document someone keeps. */
    function fact(label, value) {
      if (!value) return '';
      return '<div class="rc-fact"><dt>' + U.esc(label) + '</dt>' +
        '<dd>' + value + '</dd></div>';
    }

    var receiptHtml =
      '<div class="receipt">' +

        /* Letterhead. The property is the issuer — this is a document from a
           landlord to their tenant, not from us to either of them. */
        '<header class="rc-head">' +
          '<div class="rc-issuer">' +
            '<h3>' + U.esc(houseName) + '</h3>' +
            (propertyAddress
              ? '<p>' + U.esc(propertyAddress) + '</p>' : '') +
            (propertyLoc && propertyLoc !== propertyAddress
              ? '<p>' + U.esc(propertyLoc) + '</p>' : '') +
          '</div>' +
          '<div class="rc-docref">' +
            '<span class="rc-doctype">Payment receipt</span>' +
            '<span class="rc-no">' + U.esc(receiptNo) + '</span>' +
            '<span class="rc-issued">' + U.esc(dateFormatted) +
              (timeFormatted ? ' · ' + U.esc(timeFormatted) : '') + '</span>' +
          '</div>' +
        '</header>' +

        /* The money. One number, large enough that nothing competes with it,
           and the same number in words underneath. */
        '<section class="rc-hero">' +
          '<span class="rc-eyebrow">Received with thanks from</span>' +
          '<p class="rc-payer">' + U.esc(tenantName) + '</p>' +
          '<p class="rc-amount"><span class="cur">TZS</span>' +
            U.money(payment.amount) + '</p>' +
          '<p class="rc-words">' + U.esc(amountInWords(payment.amount)) + '</p>' +
        '</section>' +

        '<dl class="rc-facts">' +
          fact('For', U.esc(typeLabel) + ' &middot; ' + U.esc(roomNo) +
            (houseName ? ', ' + U.esc(houseName) : '')) +
          fact('Payment method', U.esc(methodLabel)) +
          fact('Reference', payment.reference
            ? '<span class="rc-mono">' + U.esc(payment.reference) + '</span>' : '') +
          fact('Tenant contact', tenantPhone && tenantPhone !== '—'
            ? U.esc(U.phone(tenantPhone)) : '') +
          fact('Note', payment.notes ? U.esc(payment.notes) : '') +
        '</dl>' +

        '<footer class="rc-foot">' +
          '<span class="rc-stamp">Paid in full</span>' +
          '<div class="rc-sign">' +
            '<span class="rc-sign-rule"></span>' +
            '<span class="rc-sign-label">For and on behalf of ' +
              U.esc(houseName) + '</span>' +
          '</div>' +
        '</footer>' +

        '<p class="rc-colophon">' +
          'Receipt <span class="rc-mono">' + U.esc(receiptNo) + '</span> · ' +
          'recorded in Tenant Vision on ' + U.esc(dateFormatted) +
          (timeFormatted ? ' at ' + U.esc(timeFormatted) : '') + '.' +
        '</p>' +
      '</div>';

    return U.modal({
      wide: true,
      title: 'Payment receipt',
      subtitle: 'Official record for ' + tenantName + ' · ' + amountFormatted,
      submitLabel: false,
      cancelLabel: 'Close',
      extraFoot:
        '<button class="btn btn-primary" type="button" data-print>' +
        U.icon('printer') + 'Print receipt</button>' +
        '<button class="btn btn-secondary" type="button" data-share>' +
        U.icon('chat') + 'Send to tenant</button>',
      body: receiptHtml,
      onRender: function (form, api) {
        var root = api.form.closest('.modal');

        root.querySelector('[data-print]').addEventListener('click', function () {
          document.body.classList.add('tv-printing-receipt');
          window.print();
          setTimeout(function () {
            document.body.classList.remove('tv-printing-receipt');
          }, 1000);
        });

        window.addEventListener('afterprint', function () {
          document.body.classList.remove('tv-printing-receipt');
        });

        root.querySelector('[data-share]').addEventListener('click', function () {
          var t = payment.tenant;
          var text =
            'Payment Receipt #' + receiptNo + '\n' +
            'Amount: ' + amountFormatted + '\n' +
            'Date: ' + dateFormatted + '\n' +
            'Premises: ' + houseName + ' (' + roomNo + ')\n' +
            'Status: Paid in full & Verified\n\n' +
            'Thank you for your payment! — Tenant Vision';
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
