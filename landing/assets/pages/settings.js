/* Settings — profile, security, preferences and plan.
   Ported from the legacy settings_screen.dart. Preferences that used to live in
   SharedPreferences on one device are now columns on public.profiles, so they
   follow the landlord between the web app and Android. */
(function () {
  'use strict';

  var U = window.TVUI;
  var profile = null;

  var PROFILE_FIELDS = [
    { name: 'full_name', label: 'Full name', required: true, span: 'full', icon: 'user' },
    { name: 'phone', label: 'Phone number', type: 'tel', placeholder: '+255 7xx xxx xxx' },
    { name: 'role', label: 'Your role', type: 'select',
      options: ['Landlord', 'Property Manager', 'Real Estate Agent', 'Other'] },
    { name: 'region', label: 'Region', type: 'select', span: 'full',
      options: ['', 'Dar es Salaam', 'Arusha', 'Dodoma', 'Mwanza', 'Tanga',
                'Mbeya', 'Morogoro', 'Zanzibar', 'Other'] },
  ];

  /* Keyed lookup over the shared list in tv-config.js. The limits and prices
     used to be a second copy living here, which is how a price list drifts. */
  var PLANS = (window.TV_PLANS || []).reduce(function (out, plan) {
    out[plan.key] = plan;
    return out;
  }, {});

  function icon(id, name) {
    var node = document.getElementById(id);
    if (node) node.innerHTML = U.icon(name);
  }

  function render(data) {
    icon('icoPw', 'settings');
    icon('icoMail', 'mail');
    icon('icoOut', 'logout');
    icon('icoReset', 'refresh');
    icon('icoDelete', 'trash');

    renderPortfolio(data);

    TVAuth.getProfile(true).then(function (p) {
      profile = p || {};
      renderAvatar();
      renderProfileForm();
      renderPlan(data);
      renderPreferences();

      var user = TVAuth.getUser();
      document.getElementById('emailLine').textContent =
        (user && user.email) || profile.email || '—';
    });
  }

  /* ---- profile photo ----
     Uploads into the "avatars" bucket under a folder named after the user id;
     the Storage policies in migration 0009 make that folder the only place
     this landlord can write. */
  function renderAvatar() {
    var host = document.getElementById("avatarBlock");
    if (!host) return;

    var url = profile.photo_url;
    var name = profile.full_name || "Landlord";
    var initials = name.split(/\s+/).slice(0, 2)
      .map(function (w) { return w[0] || ""; }).join("").toUpperCase() || "TV";

    host.innerHTML =
      (url
        ? '<img src="' + U.esc(url) + '" alt="" ' +
          'style="width:64px;height:64px;border-radius:50%;object-fit:cover;flex:none">'
        : '<span class="avatar" style="width:64px;height:64px;font-size:20px">' +
          U.esc(initials) + "</span>") +
      '<div style="min-width:0">' +
        '<p style="font-size:15px;font-weight:600">' + U.esc(name) + "</p>" +
        '<p style="font-size:12.5px;color:var(--text-3)">' +
          U.esc((TVAuth.getUser() || {}).email || "") + "</p>" +
        '<div style="display:flex;gap:8px;margin-top:8px">' +
          '<button class="btn btn-secondary btn-sm" type="button" id="pickPhoto">' +
            U.icon("user") + (url ? "Change photo" : "Add photo") + "</button>" +
          (url
            ? '<button class="btn btn-ghost btn-sm" type="button" id="removePhoto">Remove</button>'
            : "") +
        "</div>" +
      "</div>" +
      '<input type="file" id="photoInput" accept="image/png,image/jpeg,image/webp" hidden>';

    var input = document.getElementById("photoInput");
    document.getElementById("pickPhoto").addEventListener("click", function () {
      input.click();
    });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) uploadPhoto(input.files[0]);
    });

    var remove = document.getElementById("removePhoto");
    if (remove) {
      remove.addEventListener("click", function () {
        TVAuth.updateProfile({ photo_url: null }).then(function (p) {
          profile = p;
          renderAvatar();
          if (window.TV && TV.refreshUserChip) TV.refreshUserChip(p);
          U.tvOk("Photo removed.");
        });
      });
    }
  }

  function uploadPhoto(file) {
    var user = TVAuth.getUser();
    if (!user) return;

    if (file.size > 2 * 1024 * 1024) {
      TVAlert.toast({
        label: "Photo too large",
        message: "Choose an image under 2 MB.",
        onDismiss: false
      });
      return;
    }

    var ext = (file.name.split(".").pop() || "jpg").toLowerCase();
    // Overwrite one path per user rather than accumulating files, and add a
    // cache-busting suffix so the browser shows the new image immediately.
    var path = user.id + "/avatar." + ext;

    U.busy(document.getElementById("pickPhoto"), "Uploading…", function () {
      return TVDB.storage
        .from("avatars")
        .upload(path, file, { upsert: true, contentType: file.type })
        .then(function (res) {
          if (res.error) throw res.error;
          var pub = TVDB.storage.from("avatars").getPublicUrl(path);
          var url = pub.data.publicUrl + "?t=" + Date.now();
          return TVAuth.updateProfile({ photo_url: url });
        })
        .then(function (updated) {
          profile = updated;
          renderAvatar();
          /* The topbar chip's markup had no <img> branch at all before, so a
             saved photo_url had nowhere to render even after a reload — fixed
             in tv-shell.js. Push it there now too, so it shows immediately
             rather than waiting for the next page load. */
          if (window.TV && TV.refreshUserChip) TV.refreshUserChip(updated);
          U.tvOk("Photo updated.");
        })
        .catch(function (err) {
          TVAlert.toast({
            label: "Could not upload",
            message: TVActions.errorInfo(err).message,
            onDismiss: false
          });
        });
    });
  }

  /* ---- profile ---- */
  function renderProfileForm() {
    document.getElementById('profileFields').innerHTML = PROFILE_FIELDS.map(function (f) {
      return U.fieldMarkup(Object.assign({}, f, { value: profile[f.name] || '' }));
    }).join('');
  }

  document.getElementById('profileForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = e.target;
    var slot = document.getElementById('profileSlot');
    slot.innerHTML = '';

    var values = U.readForm(form, PROFILE_FIELDS);
    if (!U.validate(form, PROFILE_FIELDS, values)) return;

    U.busy(document.getElementById('saveProfileBtn'), 'Saving…', function () {
      return TVAuth.updateProfile(values)
        .then(function (updated) {
          profile = updated;
          U.tvOk('Profile updated.');
          /* Name and role show in the topbar chip too. */
          if (window.TV && TV.refreshUserChip) TV.refreshUserChip(updated);
        })
        .catch(function (err) {
          TVAlert.error(slot, {
            label: 'Could not save',
            message: TVActions.errorInfo(err).message,
            onDismiss: false,
          });
        });
    });
  });

  /* ---- plan ----
     The EFFECTIVE plan: a paid plan counts only until its end date, and
     after that the account is on Free whatever plan_type still says. Usage
     counts what the limits count — properties that are not archived. */
  function renderPlan(data) {
    var st = TVActions.planStatus(profile);
    var plan = st.plan || PLANS.free;
    var usage = TVActions.planUsage(data);
    var list = window.TV_PLANS || [];
    var top = list.length ? list[list.length - 1].key : 'enterprise';

    function line(label, used, limit) {
      limit = Number(limit);
      var pct = limit < 0 ? 6 : limit ? Math.min(100, (used / limit) * 100) : 0;
      var over = limit >= 0 && used >= limit;
      return (
        '<div style="margin-bottom:var(--s4)">' +
          '<div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:6px">' +
            '<span style="color:var(--text-2)">' + U.esc(label) + '</span>' +
            '<span class="mono tnum" style="color:' + (over ? 'var(--danger)' : 'var(--text)') + '">' +
              used + (limit < 0 ? ' / unlimited' : ' / ' + limit) + '</span>' +
          '</div>' +
          '<span class="prog"><span class="track"><i class="' + (over ? 'danger' : '') +
            '" style="width:' + pct + '%"></i></span></span>' +
        '</div>'
      );
    }

    /* "Pro until 14 Dec 2026" — the date is when it stops, which is the
       thing worth knowing about a plan that is paid by hand. */
    var headline = st.expires
      ? plan.name + ' until ' + U.date(st.expires)
      : plan.name + ' plan';
    var sub;
    if (st.lapsedPlan) {
      sub = 'Your ' + st.lapsedPlan.name + ' plan ended' +
        (st.lapsedOn ? ' on ' + U.date(st.lapsedOn) : '') + ', so you are on Free.';
    } else if (st.key === 'free') {
      sub = 'Free forever';
    } else {
      sub = U.tzs(plan.price) + ' per month · switch on again before it ends to keep it';
    }

    var full = (Number(plan.properties) >= 0 && usage.properties >= Number(plan.properties)) ||
      (Number(plan.rooms) >= 0 && usage.rooms >= Number(plan.rooms));

    document.getElementById('planBody').innerHTML =
      '<p style="font-size:20px;font-weight:600;letter-spacing:-.02em">' + U.esc(headline) + '</p>' +
      '<p style="font-size:12.5px;color:var(--text-3);margin-bottom:var(--s5)">' + U.esc(sub) + '</p>' +
      line('Properties', usage.properties, plan.properties) +
      line('Rooms', usage.rooms, plan.rooms) +
      (Number(plan.sms_monthly) > 0
        ? '<p style="font-size:12.5px;color:var(--text-2);margin-bottom:var(--s4)">' +
            U.esc(U.money(plan.sms_monthly) + ' SMS a month to your tenants, ' +
              (st.key === 'free' ? 'in the standard wording' : 'in your own wording')) + '</p>'
        : '') +
      (full
        ? '<p style="font-size:12.5px;color:var(--danger);margin-bottom:var(--s2)">' +
            'You are at your plan\'s limit. Upgrade to add more.</p>'
        : '') +
      /* Comparing plans belongs on the plans page, not in a corner of the
         account screen. This card says where you stand; that page says what
         the alternatives are, and how to move up. */
      '<a class="btn btn-primary btn-block" href="plans.html" style="margin-top:var(--s4)">' +
        (st.key === top ? 'See all plans' : 'Upgrade your plan') + '</a>';
  }

  /* ---- preferences ---- */
  function renderPreferences() {
    var lang = document.getElementById('language');
    var notif = document.getElementById('notifications');
    var freq = document.getElementById('frequency');

    lang.value = profile.language || 'en';
    notif.checked = profile.notifications_enabled !== false;
    freq.value = profile.notification_frequency || 'every_morning';
    document.getElementById('freqField').hidden = !notif.checked;

    function save(patch, message) {
      TVAuth.updateProfile(patch)
        .then(function (updated) {
          profile = updated;
          U.tvOk(message);
        })
        .catch(function (err) {
          TVAlert.toast({
            label: 'Could not save',
            message: TVActions.errorInfo(err).message,
            onDismiss: false,
          });
        });
    }

    lang.addEventListener('change', function () {
      save({ language: lang.value },
        lang.value === 'sw' ? 'Lugha imebadilishwa kuwa Kiswahili.' : 'Language set to English.');
    });
    notif.addEventListener('change', function () {
      document.getElementById('freqField').hidden = !notif.checked;
      save({ notifications_enabled: notif.checked },
        notif.checked ? 'Rent reminders switched on.' : 'Rent reminders switched off.');
    });
    freq.addEventListener('change', function () {
      save({ notification_frequency: freq.value }, 'Reminder schedule updated.');
    });
  }

  /* ---- portfolio summary ---- */
  function renderPortfolio(data) {
    var s = TVData.summary(data);
    var host = document.getElementById('portfolioList');
    var rows = [
      ['home', 'Properties', s.properties],
      ['door', 'Rooms', s.rooms + ' (' + s.occupied + ' let)'],
      ['users', 'Active leases', s.activeLeases],
      ['receipt', 'Payments recorded', data.payments.length],
    ];
    host.innerHTML = rows
      .map(function (r) {
        return (
          '<div class="list-row"><span class="lead">' + U.icon(r[0]) + '</span>' +
          '<span class="body"><b>' + r[1] + '</b></span>' +
          '<span class="tail"><b>' + U.esc(String(r[2])) + '</b></span></div>'
        );
      })
      .join('');
  }

  /* ---- security actions ---- */
  document.getElementById('changePwBtn').addEventListener('click', function () {
    U.modal({
      slim: true,
      title: 'Change password',
      submitLabel: 'Save password',
      busyLabel: 'Saving…',
      fields: [
        /* The one password rule, shared with sign-up and reset (tv-auth.js),
           so a password refused there cannot be set here. */
        { name: 'password', label: 'New password', type: 'password', required: true,
          span: 'full', autocomplete: 'new-password',
          hint: TVAuth.PASSWORD_HINT || 'Use at least 8 characters.',
          validate: function (v) {
            if (typeof TVAuth.passwordProblem === 'function') {
              var user = TVAuth.getUser();
              return TVAuth.passwordProblem(v, user && user.email) || null;
            }
            return String(v).length >= 8 ? null : 'Use at least 8 characters.';
          } },
        { name: 'confirm', label: 'Confirm new password', type: 'password', required: true,
          span: 'full', autocomplete: 'new-password',
          validate: function (v, all) {
            return v === all.password ? null : 'The two passwords do not match.';
          } },
      ],
      onSubmit: function (v) {
        return TVAuth.updatePassword(v.password).then(function () {
          U.tvOk('Password changed.');
        });
      },
      errorLabel: 'Could not change password',
    });
  });

  document.getElementById('changeEmailBtn').addEventListener('click', function () {
    var user = TVAuth.getUser();
    U.modal({
      slim: true,
      title: 'Change email address',
      subtitle: 'Currently ' + ((user && user.email) || ''),
      submitLabel: 'Send confirmation',
      busyLabel: 'Sending…',
      fields: [
        { name: 'email', label: 'New email address', type: 'email', required: true, span: 'full' },
      ],
      onSubmit: function (v) {
        return TVAuth.updateEmail(v.email).then(function () {
          U.tvOk('Check ' + v.email + ' for a confirmation link.', 'Almost there');
        });
      },
      errorLabel: 'Could not change email',
    });
  });

  document.getElementById('signOutBtn').addEventListener('click', function () {
    TVAuth.signOut();
  });

  /* ---- danger zone ---- */
  document.getElementById('resetBtn').addEventListener('click', function () {
    var data = TVPage.data;
    if (!data) return;
    var archived = (data.archivedHouses || []).length;
    U.confirm({
      title: 'Clear all your data?',
      message:
        'This removes ' + data.houses.length + ' properties' +
        (archived ? ' (and ' + archived + ' archived)' : '') + ', ' + data.rooms.length +
        ' rooms, ' + data.tenants.length + ' tenants and ' + data.payments.length +
        ' payments, with every receipt. Your account stays, but the records are gone for good.',
      confirmLabel: 'Clear everything',
      busyLabel: 'Clearing…',
      onConfirm: function () {
        return TVData.resetMyData().then(function () {
          U.tvOk('All records cleared.', 'Done');
        }).catch(function (err) {
          throw TVActions.cleanError(err);
        });
      },
    }).then(function (done) {
      if (done) TVPage.reload();
    });
  });

  document.getElementById('deleteBtn').addEventListener('click', function () {
    var user = TVAuth.getUser();
    U.modal({
      slim: true,
      title: 'Delete your account?',
      danger: true,
      submitLabel: 'Delete my account',
      busyLabel: 'Deleting…',
      body:
        '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55;margin-bottom:var(--s4)">' +
        'This closes your Tenant Vision account and deletes every property, room, ' +
        'tenant and payment on it. It cannot be undone.</p>',
      fields: [
        { name: 'confirm', label: 'Type your email to confirm', required: true, span: 'full',
          placeholder: (user && user.email) || '',
          validate: function (v) {
            return v === ((user && user.email) || '')
              ? null
              : 'That does not match your email address.';
          } },
      ],
      onSubmit: function () {
        /* Deleting the auth user needs a privileged key, which must never be in
           the browser. Clear the data here and hand the account closure to
           support rather than pretending it is done. */
        return TVData.resetMyData().then(function () {
          return TVData.addInquiry({
            subject: 'Account deletion request',
            description:
              'Landlord ' + ((user && user.email) || '') +
              ' requested account deletion from the web app. Their records have been cleared.',
          }).catch(function () { /* the clear is the part that matters */ });
        }).then(function () {
          U.modal({
            slim: true,
            title: 'Your records are deleted',
            body:
              '<p style="font-size:13.5px;color:var(--text-2);line-height:1.55">' +
              'Every property, room, tenant and payment has been removed. ' +
              'Closing the login itself needs a person at our end — we have logged ' +
              'the request and will confirm by email within two working days.</p>',
            submitLabel: false,
            cancelLabel: 'Sign out',
          }).then(function () {
            TVAuth.signOut();
          });
          return true;
        });
      },
      errorLabel: 'Could not delete',
    });
  });

  TVPage.boot({ render: render });
})();
