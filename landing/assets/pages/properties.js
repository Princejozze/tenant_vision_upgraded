/* Properties page — live list of every house, with full CRUD. */
(function () {
  'use strict';

  var U = window.TVUI;
  var rowsEl = document.getElementById('rows');
  var statsEl = document.getElementById('stats');

  var sort = { key: 'name', dir: 'asc' };
  var filter = 'all';
  var query = '';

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

  /* ---- table ---- */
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
      return;
    }

    rowsEl.innerHTML = rows.map(rowMarkup).join('');
    rowsEl.querySelectorAll('[data-menu]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openMenu(btn, data.houseById[btn.dataset.menu]);
      });
    });
    rowsEl.querySelectorAll('[data-open]').forEach(function (link) {
      link.addEventListener('click', function (e) {
        e.preventDefault();
        window.location.href = 'rooms.html?house=' + link.dataset.open;
      });
    });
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
      '<tr>' +
        '<td class="strong">' +
          '<a href="rooms.html?house=' + h.id + '" data-open="' + h.id + '">' +
            '<span class="t">' + U.esc(h.name) + '</span>' +
            '<span class="s">' + U.esc(h.location || h.address || '') + '</span>' +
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
      { label: 'Edit property', icon: 'edit', onClick: function () {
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
