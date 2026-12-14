/* =========================================================================
   TENANT VISION — data layer
   =========================================================================
   Every query and every derived figure the app pages need.

   THE DERIVED FIGURES ARE A PORT, NOT AN INVENTION.
   expectedRent / totalPaid / balanceDue / isOverdue / nextDueDate /
   paymentStatusBadge are line-for-line equivalents of the getters on
   lib/src/models/tenant.dart, and occupancy mirrors house.dart. The design
   system requires the same number to appear on every page; the same number
   also has to appear in the Android app. If you change the maths here, change
   it in tenant.dart (and in expected_rent() in migration 0005) too.

   Rows come back exactly as the database stores them (snake_case). Derived
   values are attached as camelCase properties, so it is always obvious which
   is which.
   ========================================================================= */
(function () {
  'use strict';

  var db = window.TVDB;

  /* ---------------------------------------------------------------------
     Dates. 'YYYY-MM-DD' is parsed by hand: new Date('2026-03-01') is parsed
     as UTC midnight, which lands on the previous day in any timezone west of
     Greenwich and would shift every due date by one.
     --------------------------------------------------------------------- */
  function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return value;
    var m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function toDateInput(d) {
    if (!d) return '';
    var dt = parseDate(d);
    if (!dt) return '';
    return (
      dt.getFullYear() +
      '-' + String(dt.getMonth() + 1).padStart(2, '0') +
      '-' + String(dt.getDate()).padStart(2, '0')
    );
  }

  function daysBetween(a, b) {
    return Math.floor((b - a) / 86400000);
  }

  function daysInMonth(year, month) {
    /* Day 0 of the next month is the last day of this one. */
    return new Date(year, month + 1, 0).getDate();
  }

  /* ---------------------------------------------------------------------
     Derived figures — see the header note before editing.
     --------------------------------------------------------------------- */

  /**
   * The day of the month rent falls due. It is not a setting: it is the day the
   * landlord handed over the room. rent_due_day is derived from start_date by
   * the database (migration 0011), and falling back to the start date here
   * keeps an un-migrated row consistent instead of silently billing on the 1st.
   */
  function dueDayOf(tenant) {
    if (tenant.rent_due_day) return Number(tenant.rent_due_day);
    var start = parseDate(tenant.start_date);
    return start ? start.getDate() : 1;
  }

  /**
   * A tenancy that began on the 31st has no due day in February. Rent is then
   * due on the last day of that month — so every comparison and every date we
   * build goes through this, never the raw day.
   */
  function effectiveDueDay(dueDay, year, month) {
    return Math.min(Math.max(Number(dueDay) || 1, 1), daysInMonth(year, month));
  }

  /** Tenant.expectedRent */
  function expectedRent(tenant) {
    var start = parseDate(tenant.start_date);
    if (!start) return 0;
    var now = new Date();
    if (now < start) return 0;

    var months =
      (now.getFullYear() - start.getFullYear()) * 12 +
      (now.getMonth() - start.getMonth());
    if (now.getDate() >= effectiveDueDay(dueDayOf(tenant), now.getFullYear(), now.getMonth())) {
      months += 1;
    }

    return Number(tenant.monthly_rent || 0) * Math.max(0, months);
  }

  /** Tenant.totalPaid — completed payments only. */
  function totalPaid(tenant) {
    return (tenant.payments || []).reduce(function (sum, p) {
      return p.status === 'completed' ? sum + Number(p.amount || 0) : sum;
    }, 0);
  }

  /**
   * Tenant.monthsPaidCount — the only place money becomes time. What the tenant
   * has handed over, divided by the agreed monthly rent, is how many months of
   * tenancy they have bought. A part-month remainder buys nothing; it stays in
   * the balance until it reaches a full month's rent.
   */
  function monthsPaidCount(tenant) {
    var rent = Number(tenant.monthly_rent || 0);
    return rent > 0 ? Math.floor(totalPaid(tenant) / rent) : 0;
  }

  /** Tenant.balanceDue — never negative; paying ahead is not a debt. */
  function balanceDue(tenant) {
    return Math.max(0, expectedRent(tenant) - totalPaid(tenant));
  }

  /**
   * Tenant.nextDueDate — also the paid-through date, because they are the same
   * moment seen from either side: the rent is settled up to it, and the next
   * month's rent falls due on it. It moves forward one month for every month's
   * rent recorded, and replaces the fixed lease-end date the form used to ask
   * for. Never stored; always recomputed.
   */
  function nextDueDate(tenant) {
    var start = parseDate(tenant.start_date);
    if (!start) return null;
    var year = start.getFullYear();
    var month = start.getMonth() + monthsPaidCount(tenant);
    /* Normalise first: month may be >= 12, and the due day must be clamped
       against the month it actually lands in, not the month it started in. */
    var landing = new Date(year, month, 1);
    return new Date(
      landing.getFullYear(),
      landing.getMonth(),
      effectiveDueDay(dueDayOf(tenant), landing.getFullYear(), landing.getMonth())
    );
  }

  /** Tenant.paymentStatusBadge */
  function paymentStatusBadge(tenant) {
    if (tenant.status === 'vacated') return 'Vacated';
    if (tenant.status === 'evicted') return 'Evicted';
    var paid = totalPaid(tenant);
    if (paid === 0) return 'Payment Pending';
    var due = balanceDue(tenant);
    if (due > 0) {
      var rent = Number(tenant.monthly_rent || 0);
      var months = rent > 0 ? Math.ceil(due / rent) : 1;
      return 'Overdue (' + (months > 1 ? months + ' mos' : '1 mo') + ')';
    }
    return 'Up to date';
  }

  /** How late the outstanding balance is, in days. Drives the Overdue page. */
  function daysLate(tenant) {
    var due = nextDueDate(tenant);
    if (!due || balanceDue(tenant) <= 0) return 0;
    return Math.max(0, daysBetween(due, new Date()));
  }

  /** Attach every derived value once, so pages never recompute inconsistently. */
  function decorateTenant(tenant) {
    tenant.totalPaid = totalPaid(tenant);
    tenant.expectedRent = expectedRent(tenant);
    tenant.balanceDue = balanceDue(tenant);
    tenant.isOverdue = tenant.balanceDue > 0 && tenant.status === 'active';
    tenant.nextDueDate = nextDueDate(tenant);
    /* Same date, named for what the landlord is actually reading off it. */
    tenant.paidThrough = tenant.nextDueDate;
    tenant.monthsPaid = monthsPaidCount(tenant);
    tenant.rentDueDay = dueDayOf(tenant);
    tenant.badge = paymentStatusBadge(tenant);
    tenant.daysLate = daysLate(tenant);
    tenant.fullName = ((tenant.first_name || '') + ' ' + (tenant.last_name || '')).trim();
    tenant.initials =
      ((tenant.first_name || ' ')[0] + (tenant.last_name || ' ')[0]).toUpperCase().trim();
    return tenant;
  }

  /* ---------------------------------------------------------------------
     Loading
     --------------------------------------------------------------------- */
  var cache = null;
  var inflight = null;

  function check(res) {
    if (res.error) throw res.error;
    return res.data || [];
  }

  function load(force) {
    if (!db) return Promise.reject(new Error(window.TV_DB_ERROR || 'No database client.'));
    if (cache && !force) return Promise.resolve(cache);
    if (inflight && !force) return inflight;

    inflight = Promise.all([
      db.from('houses').select('*').order('created_at', { ascending: true }).then(check),
      db.from('rooms').select('*').order('room_number', { ascending: true }).then(check),
      db.from('tenants').select('*').order('created_at', { ascending: false }).then(check),
      db.from('payments').select('*').order('payment_date', { ascending: false }).then(check),
    ])
      .then(function (parts) {
        var houses = parts[0];
        var rooms = parts[1];
        var tenants = parts[2];
        var payments = parts[3];

        var houseById = {};
        houses.forEach(function (h) {
          h.rooms = [];
          h.tenants = [];
          houseById[h.id] = h;
        });

        var roomById = {};
        rooms.forEach(function (r) {
          roomById[r.id] = r;
          r.house = houseById[r.house_id] || null;
          r.houseName = r.house ? r.house.name : '—';
          if (r.house) r.house.rooms.push(r);
        });

        var paymentsByTenant = {};
        payments.forEach(function (p) {
          (paymentsByTenant[p.tenant_id] = paymentsByTenant[p.tenant_id] || []).push(p);
        });

        var tenantById = {};
        tenants.forEach(function (t) {
          t.payments = paymentsByTenant[t.id] || [];
          decorateTenant(t);
          tenantById[t.id] = t;
          t.house = houseById[t.house_id] || null;
          t.houseName = t.house ? t.house.name : '—';
          t.room = t.room_id ? roomById[t.room_id] || null : null;
          t.roomNumber = t.room ? t.room.room_number : '—';
          if (t.house) t.house.tenants.push(t);
          if (t.room && t.status === 'active') t.room.tenant = t;
        });

        payments.forEach(function (p) {
          p.tenant = tenantById[p.tenant_id] || null;
          p.tenantName = p.tenant ? p.tenant.fullName : 'Unknown tenant';
          p.houseName = p.tenant ? p.tenant.houseName : '—';
          p.roomNumber = p.tenant ? p.tenant.roomNumber : '—';
        });

        /* House-level roll-ups, from the rooms actually loaded rather than
           from the stored counters — so a page can never disagree with the
           table right underneath it. */
        houses.forEach(function (h) {
          h.roomCount = h.rooms.length;
          h.occupiedCount = h.rooms.filter(function (r) {
            return r.status === 'occupied';
          }).length;
          h.vacantCount = h.rooms.filter(function (r) {
            return r.status === 'vacant';
          }).length;
          h.occupancyRate = h.roomCount > 0 ? (h.occupiedCount / h.roomCount) * 100 : 0;
          h.rentValue = h.rooms.reduce(function (s, r) {
            return s + Number(r.rent_amount || 0);
          }, 0);
        });

        cache = {
          houses: houses,
          rooms: rooms,
          tenants: tenants,
          payments: payments,
          houseById: houseById,
          roomById: roomById,
          tenantById: tenantById,
          activeTenants: tenants.filter(function (t) {
            return t.status === 'active';
          }),
          overdueTenants: tenants
            .filter(function (t) {
              return t.isOverdue;
            })
            .sort(function (a, b) {
              return b.daysLate - a.daysLate;
            }),
          loadedAt: new Date(),
        };
        return cache;
      })
      .finally(function () {
        inflight = null;
      });

    return inflight;
  }

  function invalidate() {
    cache = null;
    return load(true);
  }

  /* ---------------------------------------------------------------------
     Portfolio-wide summary — the dashboard KPIs.
     --------------------------------------------------------------------- */
  function summary(d) {
    var rooms = d.rooms;
    var occupied = rooms.filter(function (r) {
      return r.status === 'occupied';
    }).length;
    var vacant = rooms.filter(function (r) {
      return r.status === 'vacant';
    }).length;

    var billed = d.activeTenants.reduce(function (s, t) {
      return s + t.expectedRent;
    }, 0);
    var collected = d.activeTenants.reduce(function (s, t) {
      return s + t.totalPaid;
    }, 0);
    var outstanding = d.overdueTenants.reduce(function (s, t) {
      return s + t.balanceDue;
    }, 0);

    var now = new Date();
    var monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    var collectedThisMonth = d.payments.reduce(function (s, p) {
      var when = parseDate(p.payment_date);
      return p.status === 'completed' && when && when >= monthStart
        ? s + Number(p.amount || 0)
        : s;
    }, 0);

    var expectedMonthly = d.activeTenants.reduce(function (s, t) {
      return s + Number(t.monthly_rent || 0);
    }, 0);

    return {
      properties: d.houses.length,
      rooms: rooms.length,
      occupied: occupied,
      vacant: vacant,
      maintenance: rooms.filter(function (r) {
        return r.status === 'maintenance';
      }).length,
      reserved: rooms.filter(function (r) {
        return r.status === 'reserved';
      }).length,
      occupancyRate: rooms.length ? (occupied / rooms.length) * 100 : 0,
      activeLeases: d.activeTenants.length,
      overdueCount: d.overdueTenants.length,
      outstanding: outstanding,
      expectedMonthly: expectedMonthly,
      collectedThisMonth: collectedThisMonth,
      rentValue: rooms.reduce(function (s, r) {
        return s + Number(r.rent_amount || 0);
      }, 0),
      averageRent: rooms.length
        ? rooms.reduce(function (s, r) {
            return s + Number(r.rent_amount || 0);
          }, 0) / rooms.length
        : 0,
      /* Of everything billed to date, how much has actually arrived. */
      collectionRate: billed > 0 ? (collected / billed) * 100 : 100,
      /* There is no fixed lease end to count down to any more — a tenancy runs
         for as long as it is paid for. What a landlord needs to see coming is
         whose rent runs out next, which is their paid-through date. Tenants
         already past it are overdue, and belong on the Overdue page instead. */
      rentRunningOut: d.activeTenants
        .filter(function (t) {
          if (!t.paidThrough) return false;
          var days = daysBetween(new Date(), t.paidThrough);
          return days >= 0 && days <= 60;
        })
        .sort(function (a, b) {
          return a.paidThrough - b.paidThrough;
        }),
    };
  }

  /* ---------------------------------------------------------------------
     Writes. Each one invalidates the cache so the next render is live.
     --------------------------------------------------------------------- */
  function one(res) {
    if (res.error) throw res.error;
    return res.data;
  }

  function after(promise) {
    return promise.then(function (value) {
      cache = null;
      return value;
    });
  }

  var api = {
    /* ---- properties ----
       A property is provisioned with its rentable spaces in one call, so it can
       never exist with a capacity the landlord declared and no rooms to back it.
       units_per_floor carries one count per floor — see
       architecture/sop_house_room_management.md §3.

       Rooms are provisioned UNPRICED. Rent is a property of the tenancy, not of
       the building: rooms in the same house are not worth the same, and the
       figure that matters is the one agreed with the tenant who takes the room.
       The RPC still accepts p_default_rent / p_default_deposit, both defaulting
       to 0 — nothing here sends them. */
    addHouse: function (h) {
      var units = h.units_per_floor;
      if (!Array.isArray(units) || !units.length) {
        units = [Number(h.total_units || 0)];
      }
      return after(
        db
          .rpc('create_property_with_rooms', {
            p_name: h.name,
            p_location: h.location,
            p_address: h.address,
            p_property_type: h.property_type || 'single',
            p_units_per_floor: units.map(function (n) {
              return Number(n) || 0;
            }),
            p_description: h.description || null,
            p_has_utilities: !!h.has_utilities,
          })
          .then(one)
          .then(function (row) {
            if (h.image_url) {
              return db.from('houses').update({ image_url: h.image_url }).eq('id', row.id).select().single().then(one);
            }
            return row;
          })
      );
    },
    updateHouse: function (id, patch) {
      return after(db.from('houses').update(patch).eq('id', id).select().single().then(one));
    },
    deleteHouse: function (id) {
      return after(db.from('houses').delete().eq('id', id).then(one));
    },

    /* ---- rooms ---- */
    addRoom: function (r) {
      return after(
        db
          .from('rooms')
          .insert({
            house_id: r.house_id,
            room_number: r.room_number,
            floor: r.floor || null,
            rent_amount: Number(r.rent_amount || 0),
            deposit_amount: Number(r.deposit_amount || 0),
            description: r.description || null,
            status: r.status || 'vacant',
          })
          .select()
          .single()
          .then(one)
      );
    },
    updateRoom: function (id, patch) {
      return after(db.from('rooms').update(patch).eq('id', id).select().single().then(one));
    },
    deleteRoom: function (id) {
      return after(db.from('rooms').delete().eq('id', id).then(one));
    },

    /* ---- tenants ----
       assign / vacate go through the RPCs in migration 0007 so the tenant row
       and the room status can never disagree.

       No rent_due_day and no lease_end_date: the due day is derived from
       start_date server-side, and a tenancy has no end until the tenant is
       vacated. Sending either would be sending a value the server overrides. */
    assignTenant: function (t) {
      return after(
        db
          .rpc('assign_tenant', {
            p_house_id: t.house_id,
            p_room_id: t.room_id,
            p_first_name: t.first_name,
            p_last_name: t.last_name,
            p_monthly_rent: Number(t.monthly_rent || 0),
            p_start_date: t.start_date,
            p_email: t.email || null,
            p_phone: t.phone || null,
            p_national_id: t.national_id || null,
            p_emergency_contact: t.emergency_contact || null,
          })
          .then(one)
      );
    },
    updateTenant: function (id, patch) {
      return after(db.from('tenants').update(patch).eq('id', id).select().single().then(one));
    },
    vacateTenant: function (id) {
      return after(db.rpc('vacate_tenant', { p_tenant_id: id }).then(one));
    },

    /* ---- payments ----
       record_payment stamps a unique receipt number server-side; generating it
       in the client collided often enough to trip the unique index. */
    recordPayment: function (p) {
      return after(
        db
          .rpc('record_payment', {
            p_tenant_id: p.tenant_id,
            p_amount: Number(p.amount || 0),
            p_payment_method: p.payment_method || 'cash',
            p_payment_type: p.payment_type || 'rent',
            p_reference: p.reference || null,
            p_notes: p.notes || null,
            p_payment_date: p.payment_date || new Date().toISOString(),
          })
          .then(one)
      );
    },
    deletePayment: function (id) {
      return after(db.from('payments').delete().eq('id', id).then(one));
    },

    /* ---- reminders ---- */
    logReminder: function (r) {
      return db
        .from('reminders')
        .insert({
          tenant_id: r.tenant_id,
          house_id: r.house_id || null,
          channel: r.channel || 'sms',
          message: r.message || null,
          amount_due: r.amount_due || null,
        })
        .select()
        .single()
        .then(one);
    },
    getReminders: function () {
      return db
        .from('reminders')
        .select('*')
        .order('sent_at', { ascending: false })
        .then(check);
    },

    /* ---- utilities ---- */
    getUtilityTypes: function (houseId) {
      var q = db.from('utility_types').select('*').order('name');
      if (houseId) q = q.eq('house_id', houseId);
      return q.then(check);
    },
    addUtilityType: function (u) {
      return db.from('utility_types').insert(u).select().single().then(one);
    },
    updateUtilityType: function (id, patch) {
      return db.from('utility_types').update(patch).eq('id', id).select().single().then(one);
    },
    deleteUtilityType: function (id) {
      return db.from('utility_types').delete().eq('id', id).then(one);
    },
    getUtilityBills: function (houseId) {
      var q = db.from('utility_bills').select('*').order('month', { ascending: false });
      if (houseId) q = q.eq('house_id', houseId);
      return q.then(check);
    },
    addUtilityBill: function (b) {
      return db.from('utility_bills').insert(b).select().single().then(one);
    },
    updateUtilityBill: function (id, patch) {
      return db.from('utility_bills').update(patch).eq('id', id).select().single().then(one);
    },
    deleteUtilityBill: function (id) {
      return db.from('utility_bills').delete().eq('id', id).then(one);
    },

    /* ---- expenses ---- */
    getExpenses: function () {
      return db
        .from('expenses')
        .select('*')
        .order('expense_date', { ascending: false })
        .then(check);
    },
    addExpense: function (e) {
      return db.from('expenses').insert(e).select().single().then(one);
    },
    deleteExpense: function (id) {
      return db.from('expenses').delete().eq('id', id).then(one);
    },

    /* ---- support ---- */
    addInquiry: function (i) {
      return db.from('support_inquiries').insert(i).select().single().then(one);
    },

    /* ---- demo data ---- */
    seedDemoData: function () {
      return after(db.rpc('seed_demo_data').then(one));
    },
    resetMyData: function () {
      return after(db.rpc('reset_my_data').then(one));
    },
  };

  /* ---------------------------------------------------------------------
     Utility bill splitting — ported from utility_service.dart
     --------------------------------------------------------------------- */
  function splitEqually(total, tenantIds) {
    var out = {};
    if (!tenantIds.length) return out;
    var each = Math.round((Number(total) / tenantIds.length) * 100) / 100;
    tenantIds.forEach(function (id) {
      out[id] = each;
    });
    /* Put any rounding remainder on the first tenant so the parts sum exactly
       to the bill — otherwise the split silently loses or invents shillings. */
    var sum = each * tenantIds.length;
    if (sum !== Number(total)) {
      out[tenantIds[0]] = Math.round((out[tenantIds[0]] + (Number(total) - sum)) * 100) / 100;
    }
    return out;
  }

  function billStatus(bill) {
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    var ids = Object.keys(amounts);
    var settled = ids.filter(function (id) {
      return paid[id];
    });
    if (!ids.length) return 'pending';
    if (settled.length === ids.length) return 'settled';
    return settled.length ? 'partial' : 'pending';
  }

  function billOutstanding(bill) {
    var amounts = bill.tenant_amounts || {};
    var paid = bill.tenant_paid_status || {};
    return Object.keys(amounts).reduce(function (s, id) {
      return paid[id] ? s : s + Number(amounts[id] || 0);
    }, 0);
  }

  window.TVData = Object.assign(api, {
    load: load,
    invalidate: invalidate,
    summary: summary,
    peek: function () {
      return cache;
    },

    /* derived, exported so pages and tests can use them directly */
    expectedRent: expectedRent,
    totalPaid: totalPaid,
    balanceDue: balanceDue,
    nextDueDate: nextDueDate,
    /* The same date under the name the UI uses for it. */
    paidThrough: nextDueDate,
    monthsPaidCount: monthsPaidCount,
    dueDayOf: dueDayOf,
    effectiveDueDay: effectiveDueDay,
    paymentStatusBadge: paymentStatusBadge,
    daysLate: daysLate,
    decorateTenant: decorateTenant,

    splitEqually: splitEqually,
    billStatus: billStatus,
    billOutstanding: billOutstanding,

    parseDate: parseDate,
    toDateInput: toDateInput,
    daysBetween: daysBetween,
  });
})();
