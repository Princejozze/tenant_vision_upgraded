/* Properties page — live list of every house, with full CRUD. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');
  var statsEl = document.getElementById('stats');
  var tableWrap = document.getElementById('tableWrap');
  var cardsWrap = document.getElementById('cardsWrap');
  var cardsGrid = document.getElementById('cardsGrid');
  var viewRowsBtn = document.getElementById('viewRowsBtn');
  var viewCardsBtn = document.getElementById('viewCardsBtn');

  var viewMode = localStorage.getItem('tv_properties_view') || 'rows';
  var sort = { key: 'name', dir: 'asc' };
  var filter = 'all';
  var query = '';

  function setViewMode(mode) {
    viewMode = mode;
    localStorage.setItem('tv_properties_view', mode);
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

  /* ---- header stats ---- */
  function renderStats(data) {
    var s = TVData.summary(data);
    statsEl.innerHTML = [
      stat('home', 'Properties', s.properties,
        s.properties === 0 ? 'None yet' : locationSummary(data)),
      stat('door', 'Rooms', s.rooms,
        s.occupied + ' occupied · ' + s.vacant + ' vacant'),
      stat('check', 'Occupancy', Math.round(s.occupancyRate) + '<span class="cur">%</span>',
        s.rooms ? s.occupied + ' of ' + s.rooms + ' rooms let' : 'Add rooms to begin',
        s.occupancyRate >= 80 ? 'is-ok' : s.occupancyRate >= 50 ? '' : 'is-warn'),
      stat('wallet', 'Monthly rent value', U.tzsMarkup(s.rentValue), 'If every room is let'),
    ].join('');
  }

  function locationSummary(data) {
    var places = {};
    data.houses.forEach(function (h) {
      var city = String(h.location || '').split(',').pop().trim();
      if (city) places[city] = true;
    });
    var list = Object.keys(places);
    if (!list.length) return '—';
    return list.length === 1 ? 'All in ' + list[0] : 'Across ' + list.length + ' areas';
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

  /* ---- table & cards ---- */
  function visible(data) {
    var rows = data.houses.filter(function (h) {
      if (filter === 'vacancies' && h.vacantCount === 0) return false;
      if (filter === 'full' && h.vacantCount !== 0) return false;
      return U.matches(h, query, ['name', 'location', 'address']);
    });
    return U.sortBy(rows, sort.key, sort.dir);
  }

  function render(data) {
    renderStats(data);

    document.getElementById('pageSub').textContent =
      data.houses.length === 0
        ? 'No properties yet. Add your first one to get started.'
        : data.houses.length + (data.houses.length === 1 ? ' property, ' : ' properties, ') +
          data.rooms.length + (data.rooms.length === 1 ? ' room.' : ' rooms.') +
          ' Occupancy is counted from live room status.';

    var rows = visible(data);
    document.getElementById('countHint').textContent =
      rows.length === data.houses.length
        ? ''
        : rows.length + ' of ' + data.houses.length + ' shown';

    if (!data.houses.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'home',
        title: 'No properties yet',
        text: 'A property is a building or plot you let out. Add one, then add the rooms inside it.',
        actionLabel: 'Add property',
        onAction: add,
        secondaryLabel: 'Load sample data',
        onSecondary: demo,
      });
      if (cardsGrid) {
        cardsGrid.innerHTML =
          '<div style="grid-column:1/-1;text-align:center;padding:48px 24px;background:var(--surface);border:1px dashed var(--border);border-radius:var(--r-lg)">' +
            '<div style="width:48px;height:48px;border-radius:var(--r-pill);background:var(--green-50);color:var(--green-700);display:grid;place-items:center;margin:0 auto 14px">' +
              U.icon('home') +
            '</div>' +
            '<h3 style="font-size:16px;font-weight:600;margin-bottom:6px">No properties yet</h3>' +
            '<p style="color:var(--text-3);font-size:13.5px;max-width:380px;margin:0 auto 16px">Add a property to start tracking occupancy, rooms, and rent.</p>' +
            '<button class="btn btn-primary" type="button" id="cardEmptyAddBtn">' + U.icon('plus') + ' Add property</button>' +
          '</div>';
        var ceBtn = document.getElementById('cardEmptyAddBtn');
        if (ceBtn) ceBtn.addEventListener('click', add);
      }
      return;
    }

    if (!rows.length) {
      U.emptyRow(rowsEl, 8, {
        icon: 'search',
        title: 'Nothing matches',
        text: query
          ? 'No property matches "' + query + '".'
          : 'No property matches the current filter.',
        actionLabel: 'Clear filter',
        onAction: function () {
          filter = 'all';
          query = '';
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
            '<p style="color:var(--text-3);font-size:13.5px;max-width:380px;margin:0 auto 16px">' +
              (query ? 'No property matches "' + query + '".' : 'No property matches the current filter.') +
            '</p>' +
            '<button class="btn btn-secondary btn-sm" type="button" id="cardClearFilterBtn">Clear filter</button>' +
          '</div>';
        var ccfBtn = document.getElementById('cardClearFilterBtn');
        if (ccfBtn) {
          ccfBtn.addEventListener('click', function () {
            filter = 'all'; query = '';
            document.getElementById('filterLabel').textContent = 'Filter';
            render(TVPage.data);
          });
        }
      }
      return;
    }

    /* Render Table Rows */
    rowsEl.innerHTML = rows.map(rowMarkup).join('');

    /* Render Big Cards Grid */
    if (cardsGrid) {
      cardsGrid.innerHTML = rows.map(cardMarkup).join('');
    }

    /* Row navigation: clicking anywhere on a table row opens the property's rooms */
    rowsEl.querySelectorAll('tr[data-house-id]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('[data-menu]') || e.target.closest('button')) return;
        window.location.href = 'rooms.html?house=' + tr.dataset.houseId;
      });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('[data-menu]') || e.target.closest('button')) return;
          e.preventDefault();
          window.location.href = 'rooms.html?house=' + tr.dataset.houseId;
        }
      });
    });

    /* Card navigation: clicking anywhere on a property card opens the property's rooms */
    if (cardsGrid) {
      cardsGrid.querySelectorAll('.tv-prop-card').forEach(function (card) {
        card.addEventListener('click', function (e) {
          if (e.target.closest('[data-menu]') || e.target.closest('button')) return;
          window.location.href = 'rooms.html?house=' + card.dataset.houseId;
        });
        card.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.target.closest('[data-menu]') || e.target.closest('button')) return;
            e.preventDefault();
            window.location.href = 'rooms.html?house=' + card.dataset.houseId;
          }
        });
      });
    }

    /* Bind 3-dots menus across both table rows and cards */
    var menuButtons = [].slice.call(rowsEl.querySelectorAll('[data-menu]'));
    if (cardsGrid) {
      menuButtons = menuButtons.concat([].slice.call(cardsGrid.querySelectorAll('[data-menu]')));
    }
    menuButtons.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openMenu(btn, data.houseById[btn.dataset.menu]);
      });
    });

    rowsEl.querySelectorAll('[data-open]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        window.location.href = 'rooms.html?house=' + link.dataset.open;
      });
    });
  }

  /** What the landlord said this building is, read back in their own terms. */
  function typeSummary(h) {
    if (h.property_type === 'whole_house') return 'Whole house, let as one unit';
    if (h.property_type === 'storey') {
      return 'Storey building · ' + h.floor_count +
        (h.floor_count === 1 ? ' floor' : ' floors');
    }
    return 'Single house';
  }

  function cardFallbackMarkup(name) {
    return (
      '<div class="card-media-fallback">' +
        '<div class="fallback-pattern"></div>' +
        '<div class="fallback-icon">' + U.icon('home') + '</div>' +
        '<span class="fallback-tag">No photo provided</span>' +
      '</div>'
    );
  }

  function cardMarkup(h) {
    var tone = h.occupancyRate >= 100 ? '' : h.occupancyRate >= 60 ? 'warn' : 'danger';
    var statusPill =
      h.roomCount === 0
        ? '<span class="pill neutral">No rooms</span>'
        : h.vacantCount === 0
          ? '<span class="pill ok">Full</span>'
          : '<span class="pill warn">' + h.vacantCount + ' vacant</span>';

    var mediaHtml;
    if (h.image_url) {
      mediaHtml =
        '<img src="' + U.esc(h.image_url) + '" alt="' + U.esc(h.name) + '" loading="lazy" ' +
          'onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';">' +
        '<div style="display:none;width:100%;height:100%">' + cardFallbackMarkup(h.name) + '</div>';
    } else {
      mediaHtml = cardFallbackMarkup(h.name);
    }

    return (
      '<article class="tv-prop-card" data-house-id="' + h.id + '" tabindex="0" role="link" ' +
        'aria-label="View rooms in ' + U.esc(h.name) + '">' +
        '<div class="card-media">' +
          mediaHtml +
          '<div class="card-media-badge">' + statusPill + '</div>' +
          '<button type="button" class="card-media-menu" data-menu="' + h.id + '" ' +
            'aria-label="Manage ' + U.esc(h.name) + '" title="Manage ' + U.esc(h.name) + '">' +
            U.icon('more') +
          '</button>' +
        '</div>' +
        '<div class="card-content">' +
          '<div class="prop-title-row">' +
            '<h3 class="prop-name">' + U.esc(h.name) + '</h3>' +
          '</div>' +
          '<p class="prop-loc">' +
            U.icon('mapPin') +
            '<span>' + U.esc(h.location || h.address ? (h.location ? h.location + ' · ' : '') + (h.address || '') : typeSummary(h)) + '</span>' +
          '</p>' +
          '<div class="prop-occ-bar">' +
            '<div class="prop-occ-label">' +
              '<span>Occupancy</span>' +
              '<b>' + Math.round(h.occupancyRate) + '%</b>' +
            '</div>' +
            '<span class="prog" style="min-width:100%">' +
              '<span class="track"><i class="' + tone + '" style="width:' + Math.round(h.occupancyRate) + '%"></i></span>' +
            '</span>' +
          '</div>' +
          '<div class="prop-stats-grid">' +
            '<div class="prop-stat-item">' +
              '<span class="l">Rooms</span>' +
              '<span class="v">' + h.roomCount + ' <small style="font-weight:400;color:var(--text-3);font-size:11px">(' + h.occupiedCount + ' let)</small></span>' +
            '</div>' +
            '<div class="prop-stat-item">' +
              '<span class="l">Monthly rent</span>' +
              '<span class="v">' + U.money(h.rentValue) + '</span>' +
            '</div>' +
            '<div class="prop-stat-item">' +
              '<span class="l">Vacancies</span>' +
              '<span class="v">' + (h.vacantCount > 0 ? '<span style="color:var(--warn)">' + h.vacantCount + ' vacant</span>' : '<span style="color:var(--ok)">0 vacant</span>') + '</span>' +
            '</div>' +
            '<div class="prop-stat-item">' +
              '<span class="l">Utilities</span>' +
              '<span class="v" style="font-size:12px;font-family:inherit">' +
                '<span class="pill ' + (h.has_utilities ? 'ok' : 'neutral') + ' plain">' +
                  (h.has_utilities ? 'Included' : 'Metered') +
                '</span>' +
              '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function rowMarkup(h) {
    var tone = h.occupancyRate >= 100 ? '' : h.occupancyRate >= 60 ? 'warn' : 'danger';
    var statusPill =
      h.roomCount === 0
        ? '<span class="pill neutral">No rooms</span>'
        : h.vacantCount === 0
          ? '<span class="pill ok">Full</span>'
          : '<span class="pill warn">' + h.vacantCount + ' vacant</span>';

    return (
      '<tr class="clickable-row" data-house-id="' + h.id + '" tabindex="0" role="link" ' +
        'aria-label="View rooms in ' + U.esc(h.name) + '">' +
        '<td class="strong">' +
          '<a href="rooms.html?house=' + h.id + '" data-open="' + h.id + '">' +
            '<span class="t">' + U.esc(h.name) + '</span>' +
            '<span class="s">' + U.esc(typeSummary(h)) +
              (h.location || h.address ? ' · ' + U.esc(h.location || h.address) : '') +
            '</span>' +
          '</a>' +
        '</td>' +
        '<td><span class="prog"><span class="track">' +
          '<i class="' + tone + '" style="width:' + Math.round(h.occupancyRate) + '%"></i>' +
          '</span><span class="pct">' + Math.round(h.occupancyRate) + '%</span></span></td>' +
        '<td class="num">' + h.roomCount + '</td>' +
        '<td class="num">' + h.vacantCount + '</td>' +
        '<td class="num">' + U.money(h.rentValue) + '</td>' +
        '<td><span class="pill ' + (h.has_utilities ? 'ok' : 'neutral') + ' plain">' +
          (h.has_utilities ? 'Included' : 'Metered') + '</span></td>' +
        '<td>' + statusPill + '</td>' +
        '<td class="row-actions">' +
          '<button type="button" data-menu="' + h.id + '" aria-label="Manage ' + U.esc(h.name) + '">' +
            U.icon('more') + '</button>' +
        '</td>' +
      '</tr>'
    );
  }

  function openMenu(btn, house) {
    U.menu(btn, [
      { label: 'View rooms', icon: 'door', onClick: function () {
          window.location.href = 'rooms.html?house=' + house.id;
        } },
      { label: 'Add a room', icon: 'plus', onClick: function () {
          TVActions.addRoom(TVPage.data, house.id).then(reloadIf);
        } },
      { label: 'Add a tenant', icon: 'userPlus', onClick: function () {
          TVActions.assignTenant(TVPage.data, { houseId: house.id }).then(reloadIf);
        } },
      'divider',
      { label: 'Edit property & photo', icon: 'edit', onClick: function () {
          TVActions.editProperty(house).then(reloadIf);
        } },
      { label: 'Delete property', icon: 'trash', danger: true, onClick: function () {
          TVActions.deleteProperty(house).then(reloadIf);
        } },
    ]);
  }

  function reloadIf(result) {
    if (result) TVPage.reload();
  }

  function add() {
    TVActions.addProperty().then(reloadIf);
  }

  function demo() {
    TVActions.loadDemoData().then(reloadIf);
  }

  /* ---- controls ---- */
  document.getElementById('addBtn').addEventListener('click', add);

  document.getElementById('filterBtn').addEventListener('click', function () {
    var btn = this;
    U.menu(btn, [
      { label: 'All properties', icon: 'home', onClick: function () { setFilter('all', 'Filter'); } },
      { label: 'With vacancies', icon: 'door', onClick: function () { setFilter('vacancies', 'With vacancies'); } },
      { label: 'Fully let', icon: 'check', onClick: function () { setFilter('full', 'Fully let'); } },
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

  document.getElementById('exportBtn').addEventListener('click', function () {
    var data = TVPage.data;
    if (!data || !data.houses.length) {
      TVAlert.toast({ label: 'Nothing to export', message: 'Add a property first.', onDismiss: false });
      return;
    }
    U.csv(
      'tenant-vision-properties-' + TVData.toDateInput(new Date()) + '.csv',
      ['Property', 'Location', 'Address', 'Rooms', 'Occupied', 'Vacant', 'Occupancy %', 'Rent value (TZS)', 'Utilities'],
      visible(data).map(function (h) {
        return [
          h.name, h.location, h.address, h.roomCount, h.occupiedCount, h.vacantCount,
          Math.round(h.occupancyRate), h.rentValue, h.has_utilities ? 'Included' : 'Metered',
        ];
      })
    );
  });

  TVPage.boot({
    render: render,
    onSearch: function (q, data) {
      query = q;
      render(data);
    },
  });
})();
