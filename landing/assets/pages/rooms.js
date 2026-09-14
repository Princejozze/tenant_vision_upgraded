/* Rooms page — every rentable unit, with status changes and CRUD. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');

  var sort = { key: 'room_number', dir: 'asc' };
  var filter = 'all';
  var query = '';
  var houseFilter = new URLSearchParams(location.search).get('house') || '';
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

  function scope(data) {
    return houseFilter
      ? data.rooms.filter(function (r) { return r.house_id === houseFilter; })
      : data.rooms;
  }

  function visible(data) {
    var rows = scope(data).filter(function (r) {
      if (filter !== 'all' && r.status !== filter) return false;
      return U.matches(r, query, [
        'room_number', 'floor', 'houseName', 'description',
        function (x) { return x.tenant ? x.tenant.fullName : ''; },
      ]);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    var rooms = scope(data);
    var house = houseFilter ? data.houseById[houseFilter] : null;

    var occupied = rooms.filter(function (r) { return r.status === 'occupied'; });
    var vacant = rooms.filter(function (r) { return r.status === 'vacant'; });
    var maint = rooms.filter(function (r) { return r.status === 'maintenance'; });
    var idleValue = vacant.reduce(function (s, r) { return s + Number(r.rent_amount || 0); }, 0);
    var avg = rooms.length
      ? rooms.reduce(function (s, r) { return s + Number(r.rent_amount || 0); }, 0) / rooms.length
      : 0;

    document.getElementById('pageSub').textContent =
      (house ? house.name + ': ' : '') +
      (rooms.length
        ? rooms.length + (rooms.length === 1 ? ' room' : ' rooms') +
          (house ? '' : ' across ' + data.houses.length +
            (data.houses.length === 1 ? ' property' : ' properties')) +
          '. A room can be vacant, occupied, reserved or under maintenance.'
        : 'No rooms yet.');

    /* A property filter arrived in the URL — make it visible and escapable. */
    var banner = document.getElementById('banner');
    banner.innerHTML = house
      ? '<div class="toolbar"><span class="pill brand plain">Showing ' + U.esc(house.name) +
        '</span><button class="err-link" type="button" id="clearHouse" ' +
        'style="color:var(--green-700)">Show all properties</button></div>'
      : '';
    if (house) {
      document.getElementById('clearHouse').addEventListener('click', function () {
        houseFilter = '';
        history.replaceState(null, '', 'rooms.html');
        render(data);
      });
    }

    document.getElementById('stats').innerHTML = [
      stat('check', 'Occupied', occupied.length,
        rooms.length ? Math.round((occupied.length / rooms.length) * 100) + '% of all rooms' : '—',
        'is-ok'),
      stat('door', 'Vacant', vacant.length,
        idleValue ? U.tzs(idleValue) + ' not earning' : 'Nothing sitting idle',
        vacant.length ? 'is-warn' : ''),
      stat('wrench', 'Maintenance', maint.length,
        maint.length ? maint.map(function (r) {
          return r.houseName + ' ' + r.room_number;
        }).slice(0, 2).join(', ') : 'None out of service'),
      stat('wallet', 'Average rent', U.tzsMarkup(Math.round(avg)),
        'Across ' + rooms.length + (rooms.length === 1 ? ' room' : ' rooms')),
    ].join('');

    var all = visible(data);
    var pages = Math.max(1, Math.ceil(all.length / PER_PAGE));
    if (page >= pages) page = pages - 1;
    var slice = all.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

    document.getElementById('countHint').textContent =
      all.length === rooms.length ? '' : all.length + ' of ' + rooms.length + ' shown';

    if (!data.rooms.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'door',
        title: 'No rooms yet',
        text: 'Rooms are what you let. Add them to a property, then assign tenants.',
        actionLabel: 'Add room',
        onAction: add,
      });
      document.getElementById('foot').hidden = true;
      return;
    }

    if (!slice.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'search',
        title: 'Nothing matches',
        text: 'No room matches the current search or filter.',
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
    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openMenu(btn, data.roomById[btn.dataset.menu], data);
      });
    });

    renderPager(all.length, pages, data);
  }

  function rowMarkup(r) {
    return (
      '<tr>' +
        '<td class="strong">' + U.esc(r.room_number) + '</td>' +
        '<td>' + U.esc(r.houseName) + '</td>' +
        '<td>' + U.esc(r.floor || '—') + '</td>' +
        '<td class="num">' + U.money(r.rent_amount) + '</td>' +
        '<td class="num">' + U.money(r.deposit_amount) + '</td>' +
        '<td>' + (r.tenant ? U.esc(r.tenant.fullName) : '&mdash;') + '</td>' +
        '<td>' + U.pill(r.status) + '</td>' +
        '<td class="row-actions">' +
          '<button type="button" data-menu="' + r.id + '" ' +
            'aria-label="Manage room ' + U.esc(r.room_number) + '">' + U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, room, data) {
    var items = [];

    if (room.tenant) {
      items.push({ label: 'Record payment', icon: 'receipt', onClick: function () {
        TVActions.recordPayment(data, { tenantId: room.tenant.id }).then(reloadIf);
      } });
      items.push({ label: 'View tenant', icon: 'user', onClick: function () {
        window.location.href = 'tenants.html?tenant=' + room.tenant.id;
      } });
      items.push({ label: 'Vacate tenant', icon: 'userMinus', onClick: function () {
        TVActions.vacateTenant(room.tenant).then(reloadIf);
      } });
    } else {
      items.push({ label: 'Assign a tenant', icon: 'userPlus', onClick: function () {
        TVActions.assignTenant(data, { houseId: room.house_id, roomId: room.id }).then(reloadIf);
      } });
      /* Quick status changes, without opening the whole edit form. */
      TVActions.ROOM_STATUSES.filter(function (s) {
        return s.value !== room.status && s.value !== 'occupied';
      }).forEach(function (s) {
        items.push({ label: 'Mark ' + s.label.toLowerCase(), icon: 'refresh', onClick: function () {
          TVData.updateRoom(room.id, { status: s.value })
            .then(function () {
              U.tvOk('Room ' + room.room_number + ' marked ' + s.label.toLowerCase() + '.');
              TVPage.reload();
            })
            .catch(function (err) {
              TVAlert.toast({ label: 'Could not update', error: err, onDismiss: false });
            });
        } });
      });
    }

    items.push('divider');
    items.push({ label: 'Edit room', icon: 'edit', onClick: function () {
      TVActions.editRoom(data, room).then(reloadIf);
    } });
    items.push({ label: 'Delete room', icon: 'trash', danger: true, onClick: function () {
      TVActions.deleteRoom(room).then(reloadIf);
    } });

    U.menu(btn, items);
  }

  function renderPager(total, pages, data) {
    var foot = document.getElementById('foot');
    foot.hidden = total <= PER_PAGE;
    if (foot.hidden) return;

    var from = page * PER_PAGE + 1;
    var to = Math.min(total, (page + 1) * PER_PAGE);
    document.getElementById('pagerLabel').textContent =
      from + ' to ' + to + ' of ' + total + ' rooms';
    document.getElementById('prevBtn').disabled = page === 0;
    document.getElementById('nextBtn').disabled = page >= pages - 1;
  }

  function reloadIf(result) {
    if (result) TVPage.reload();
  }

  function add() {
    TVActions.addRoom(TVPage.data, houseFilter || undefined).then(reloadIf);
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
    var items = [{ label: 'All rooms', icon: 'door', onClick: function () { setFilter('all', 'Filter'); } }];
    TVActions.ROOM_STATUSES.forEach(function (s) {
      items.push({ label: s.label, icon: 'filter', onClick: function () { setFilter(s.value, s.label); } });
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
    if (!data || !data.rooms.length) {
      TVAlert.toast({ label: 'Nothing to export', message: 'Add a room first.', onDismiss: false });
      return;
    }
    U.csv(
      'tenant-vision-rooms-' + TVData.toDateInput(new Date()) + '.csv',
      ['Room', 'Property', 'Floor', 'Rent (TZS)', 'Deposit (TZS)', 'Occupant', 'Status'],
      visible(data).map(function (r) {
        return [
          r.room_number, r.houseName, r.floor || '', r.rent_amount, r.deposit_amount,
          r.tenant ? r.tenant.fullName : '', U.label(r.status),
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
