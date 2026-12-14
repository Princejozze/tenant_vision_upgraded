/* Rooms page — every rentable unit, with status changes and CRUD. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');
  var tableWrap = document.getElementById('tableWrap');
  var cardsWrap = document.getElementById('cardsWrap');
  var cardsGrid = document.getElementById('cardsGrid');
  var viewRowsBtn = document.getElementById('viewRowsBtn');
  var viewCardsBtn = document.getElementById('viewCardsBtn');

  var viewMode = localStorage.getItem('tv_rooms_view') || 'rows';
  var sort = { key: 'room_number', dir: 'asc' };
  var filter = 'all';
  var query = '';
  var houseFilter = new URLSearchParams(location.search).get('house') || '';
  var page = 0;
  var PER_PAGE = 25;

  function setViewMode(mode) {
    viewMode = mode;
    localStorage.setItem('tv_rooms_view', mode);
    if (viewRowsBtn) viewRowsBtn.classList.toggle('is-active', mode === 'rows');
    if (viewCardsBtn) viewCardsBtn.classList.toggle('is-active', mode === 'cards');
    if (tableWrap) tableWrap.hidden = (mode === 'cards');
    if (cardsWrap) cardsWrap.hidden = (mode === 'rows');
  }

  if (viewRowsBtn) {
    viewRowsBtn.addEventListener('click', function () { setViewMode('rows'); });
  }
  if (viewCardsBtn) {
    viewCardsBtn.addEventListener('click', function () { setViewMode('cards'); });
  }
  setViewMode(viewMode);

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
      if (cardsGrid) {
        cardsGrid.innerHTML =
          '<div style="grid-column:1/-1;text-align:center;padding:48px 24px;background:var(--surface);border:1px dashed var(--border);border-radius:var(--r-lg)">' +
            '<div style="width:48px;height:48px;border-radius:var(--r-pill);background:var(--green-50);color:var(--green-700);display:grid;place-items:center;margin:0 auto 14px">' +
              U.icon('door') +
            '</div>' +
            '<h3 style="font-size:16px;font-weight:600;margin-bottom:6px">No rooms yet</h3>' +
            '<p style="color:var(--text-3);font-size:13.5px;max-width:380px;margin:0 auto 16px">Add rooms to a property to start letting and assigning tenants.</p>' +
            '<button class="btn btn-primary" type="button" id="cardEmptyAddRoomBtn">' + U.icon('plus') + ' Add room</button>' +
          '</div>';
        var ceBtn = document.getElementById('cardEmptyAddRoomBtn');
        if (ceBtn) ceBtn.addEventListener('click', add);
      }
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
      if (cardsGrid) {
        cardsGrid.innerHTML =
          '<div style="grid-column:1/-1;text-align:center;padding:48px 24px;background:var(--surface);border:1px dashed var(--border);border-radius:var(--r-lg)">' +
            '<div style="width:48px;height:48px;border-radius:var(--r-pill);background:var(--surface-2);color:var(--text-3);display:grid;place-items:center;margin:0 auto 14px">' +
              U.icon('search') +
            '</div>' +
            '<h3 style="font-size:16px;font-weight:600;margin-bottom:6px">Nothing matches</h3>' +
            '<p style="color:var(--text-3);font-size:13.5px;max-width:380px;margin:0 auto 16px">No room matches the current search or filter.</p>' +
            '<button class="btn btn-secondary btn-sm" type="button" id="cardClearFilterRoomBtn">Clear filter</button>' +
          '</div>';
        var ccfBtn = document.getElementById('cardClearFilterRoomBtn');
        if (ccfBtn) {
          ccfBtn.addEventListener('click', function () {
            filter = 'all'; query = ''; page = 0;
            document.getElementById('filterLabel').textContent = 'Filter';
            render(TVPage.data);
          });
        }
      }
      document.getElementById('foot').hidden = true;
      return;
    }

    /* Render Rows */
    rowsEl.innerHTML = slice.map(rowMarkup).join('');

    /* Render Cards */
    if (cardsGrid) {
      cardsGrid.innerHTML = slice.map(cardMarkup).join('');
    }

    /* Row navigation / click to manage */
    rowsEl.querySelectorAll('tr[data-room-id]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('[data-menu]') || e.target.closest('button') || e.target.closest('a')) return;
        var btn = tr.querySelector('[data-menu]');
        if (btn) openMenu(btn, data.roomById[tr.dataset.roomId], data);
      });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('[data-menu]') || e.target.closest('button') || e.target.closest('a')) return;
          e.preventDefault();
          var btn = tr.querySelector('[data-menu]');
          if (btn) openMenu(btn, data.roomById[tr.dataset.roomId], data);
        }
      });
    });

    /* Card navigation / click to manage */
    if (cardsGrid) {
      cardsGrid.querySelectorAll('.tv-room-card').forEach(function (card) {
        card.addEventListener('click', function (e) {
          if (e.target.closest('[data-menu]') || e.target.closest('button') || e.target.closest('a')) return;
          var btn = card.querySelector('[data-menu]');
          if (btn) openMenu(btn, data.roomById[card.dataset.roomId], data);
        });
        card.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.target.closest('[data-menu]') || e.target.closest('button') || e.target.closest('a')) return;
            e.preventDefault();
            var btn = card.querySelector('[data-menu]');
            if (btn) openMenu(btn, data.roomById[card.dataset.roomId], data);
          }
        });
      });
    }

    /* Bind 3-dots menus on both rows and cards */
    var menuButtons = [].slice.call(rowsEl.querySelectorAll('[data-menu]'));
    if (cardsGrid) {
      menuButtons = menuButtons.concat([].slice.call(cardsGrid.querySelectorAll('[data-menu]')));
    }
    menuButtons.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openMenu(btn, data.roomById[btn.dataset.menu], data);
      });
    });

    renderPager(all.length, pages, data);
  }

  function roomFallbackMarkup(r) {
    return (
      '<div class="card-media-fallback">' +
        '<div class="fallback-pattern"></div>' +
        '<div class="fallback-icon">' + U.icon('door') + '</div>' +
        '<span class="fallback-tag">' + U.esc(r.houseName) + '</span>' +
      '</div>'
    );
  }

  function cardMarkup(r) {
    var house = r.house;
    var photoUrl = (house && house.image_url) ? house.image_url : '';
    var mediaHtml;
    if (photoUrl) {
      mediaHtml =
        '<img src="' + U.esc(photoUrl) + '" alt="' + U.esc(r.houseName) + '" loading="lazy" ' +
          'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';">' +
        '<div style="display:none;width:100%;height:100%">' + roomFallbackMarkup(r) + '</div>';
    } else {
      mediaHtml = roomFallbackMarkup(r);
    }

    var occupantHtml;
    if (r.tenant) {
      occupantHtml =
        '<div class="room-occupant">' +
          '<div class="person">' +
            '<span class="pa">' + U.esc(r.tenant.fullName.slice(0, 2).toUpperCase()) + '</span>' +
            '<div class="pn"><b>' + U.esc(r.tenant.fullName) + '</b>' +
              '<span>' + U.esc(r.tenant.phone || 'Active tenant') + '</span></div>' +
          '</div>' +
        '</div>';
    } else {
      occupantHtml =
        '<div class="room-occupant is-vacant">' +
          U.icon('check') +
          '<span>Vacant &mdash; Ready for tenant</span>' +
        '</div>';
    }

    return (
      '<article class="tv-room-card" data-room-id="' + r.id + '" tabindex="0" role="button" ' +
        'aria-label="Manage room ' + U.esc(r.room_number) + ' in ' + U.esc(r.houseName) + '">' +
        '<div class="room-media">' +
          mediaHtml +
          '<span class="room-number-badge">' + U.esc(r.room_number) + '</span>' +
          '<div class="card-media-badge">' + U.pill(r.status) + '</div>' +
          '<button type="button" class="card-media-menu" data-menu="' + r.id + '" ' +
            'aria-label="Manage room ' + U.esc(r.room_number) + '">' +
            U.icon('more') +
          '</button>' +
        '</div>' +
        '<div class="room-content">' +
          '<div class="room-house">' +
            U.icon('home') +
            '<span>' + U.esc(r.houseName) + '</span>' +
          '</div>' +
          '<div class="room-floor">' +
            (r.floor ? 'Floor: ' + U.esc(r.floor) : 'Ground level') +
            (r.description ? ' · ' + U.esc(r.description) : '') +
          '</div>' +
          occupantHtml +
          '<div class="room-pricing">' +
            '<div>' +
              '<div style="font-size:10px;font-weight:600;text-transform:uppercase;color:var(--text-3);letter-spacing:0.06em">Rent / mo</div>' +
              '<div class="rent">' + U.tzs(r.rent_amount) + '</div>' +
            '</div>' +
            '<div style="text-align:right">' +
              '<div style="font-size:10px;font-weight:600;text-transform:uppercase;color:var(--text-3);letter-spacing:0.06em">Deposit</div>' +
              '<div class="deposit">' + (Number(r.deposit_amount) ? U.tzs(r.deposit_amount) : 'None') + '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function rowMarkup(r) {
    return (
      '<tr class="clickable-row" data-room-id="' + r.id + '" tabindex="0" role="button" ' +
        'aria-label="Manage room ' + U.esc(r.room_number) + '">' +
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
