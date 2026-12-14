/* =========================================================================
   TENANT VISION — public marketing pages
   =========================================================================
   Loaded (deferred) by index.html and the legal pages (privacy, terms,
   refund). It does the few things those static pages need from script:

     - the mobile menu below 960px
     - the scroll reveal and the hero photo crossfade (index)
     - the pricing cards, rendered from window.TV_PLANS (tv-config.js) so the
       price list exists exactly once
     - the #contact section, from TV_CONFIG.SUPPORT_WHATSAPP / SUPPORT_EMAIL —
       the only place contact details live

   Everything here is progressive: without script the pages still read, the
   nav links still work and the contact section points to the in-app Support
   page. tv-config.js is optional (the legal pages do not load it).
   ========================================================================= */
(function () {
  'use strict';

  var cfg = window.TV_CONFIG || {};
  var PLANS = window.TV_PLANS || [];
  var root = document.documentElement;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 25000 -> "25,000". Plain grouping, so every browser prints the same. */
  function money(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  var CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

  /* ------------------------------------------------------------------ */
  /* contact links                                                       */
  /* ------------------------------------------------------------------ */
  function whatsappNumber() {
    return String(cfg.SUPPORT_WHATSAPP || '').replace(/\D/g, '');
  }

  function supportEmail() {
    var e = String(cfg.SUPPORT_EMAIL || '').trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
  }

  function whatsappUrl(text) {
    var n = whatsappNumber();
    return n ? 'https://wa.me/' + n + (text ? '?text=' + encodeURIComponent(text) : '') : '';
  }

  function mailtoUrl(subject, body) {
    var e = supportEmail();
    if (!e) return '';
    var q = [];
    if (subject) q.push('subject=' + encodeURIComponent(subject));
    if (body) q.push('body=' + encodeURIComponent(body));
    return 'mailto:' + e + (q.length ? '?' + q.join('&') : '');
  }

  /* WhatsApp first, email if there is no number, the contact section if
     there is neither. */
  function contactUrl(text, subject) {
    return whatsappUrl(text) || mailtoUrl(subject || 'Tenant Vision', text) || '#contact';
  }

  function prettyNumber(n) {
    /* 255658599929 -> +255 658 599 929 */
    var m = /^255(\d{3})(\d{3})(\d{3})$/.exec(n);
    return m ? '+255 ' + m[1] + ' ' + m[2] + ' ' + m[3] : '+' + n;
  }

  function isExternal(href) {
    return /^https?:/.test(href);
  }

  /* ------------------------------------------------------------------ */
  /* mobile menu                                                         */
  /* ------------------------------------------------------------------ */
  function initNav() {
    var nav = document.querySelector('.site-nav');
    var toggle = nav && nav.querySelector('.nav-toggle');
    var menu = nav && document.getElementById(toggle ? toggle.getAttribute('aria-controls') : '');
    if (!nav || !toggle || !menu) return;

    function setOpen(open, focusToggle) {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      if (!open && focusToggle) toggle.focus();
    }

    toggle.addEventListener('click', function () {
      var open = !nav.classList.contains('is-open');
      setOpen(open);
      if (open) {
        var first = menu.querySelector('a');
        if (first) first.focus();
      }
    });

    /* A tapped link closes the menu (in-page anchors would otherwise leave it
       covering the section just scrolled to). */
    menu.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.key === 'Esc') && nav.classList.contains('is-open')) {
        setOpen(false, true);
      }
    });

    document.addEventListener('click', function (e) {
      if (nav.classList.contains('is-open') && !nav.contains(e.target)) setOpen(false);
    });

    /* Back to desktop width: the menu is a plain row again. */
    var wide = window.matchMedia ? window.matchMedia('(min-width: 961px)') : null;
    if (wide) {
      var onWide = function () { if (wide.matches) setOpen(false); };
      if (wide.addEventListener) wide.addEventListener('change', onWide);
      else if (wide.addListener) wide.addListener(onWide);
    }
  }

  /* ------------------------------------------------------------------ */
  /* hero photo crossfade (index)                                        */
  /* Only the first photo is in the HTML with a real src. The others wait  */
  /* in data-src / data-srcset until the page has loaded, so they never    */
  /* compete with the first paint, and the fade only moves to a photo that */
  /* has actually arrived — a photo is always on screen.                   */
  /* ------------------------------------------------------------------ */
  function initHero() {
    var photos = Array.prototype.slice.call(document.querySelectorAll('#heroMedia .hero-photo'));
    if (photos.length < 2) return;

    function hydrate() {
      photos.forEach(function (img) {
        var pic = img.parentNode && img.parentNode.tagName === 'PICTURE' ? img.parentNode : null;
        if (pic) {
          Array.prototype.forEach.call(pic.querySelectorAll('source[data-srcset]'), function (s) {
            s.srcset = s.getAttribute('data-srcset');
            s.removeAttribute('data-srcset');
          });
        }
        if (img.getAttribute('data-src')) {
          img.src = img.getAttribute('data-src');
          img.removeAttribute('data-src');
        }
      });
    }

    if (document.readyState === 'complete') setTimeout(hydrate, 300);
    else window.addEventListener('load', function () { setTimeout(hydrate, 300); });

    function ready(img) {
      return img.complete && img.naturalWidth > 0 && img.getAttribute('src');
    }

    var i = 0;
    var gap = reduce.matches ? 9000 : 5000;
    setInterval(function () {
      for (var step = 1; step < photos.length; step++) {
        var next = (i + step) % photos.length;
        if (ready(photos[next])) {
          photos[i].classList.remove('is-active');
          photos[next].classList.add('is-active');
          i = next;
          return;
        }
      }
    }, gap);
  }

  /* ------------------------------------------------------------------ */
  /* scroll reveal — always resolves to the visible resting state         */
  /* ------------------------------------------------------------------ */
  function initReveal() {
    var items = Array.prototype.slice.call(document.querySelectorAll('.reveal'));

    /* Anything already on screen is marked visible BEFORE .js switches the
       hiding on, so the first screen never blinks out and back in. */
    items.forEach(function (el) {
      if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('in');
    });
    root.classList.add('js');

    if (reduce.matches || !('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('in'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.style.transitionDelay = en.target.style.getPropertyValue('--d') || '0s';
          en.target.classList.add('in');
          io.unobserve(en.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(function (el) {
      if (!el.classList.contains('in')) io.observe(el);
    });
  }

  /* ------------------------------------------------------------------ */
  /* pricing (index) — one card per TV_PLANS entry                        */
  /* ------------------------------------------------------------------ */
  function limitsLine(p) {
    if (p.properties < 0 && p.rooms < 0) return 'Unlimited properties and rooms';
    var props = p.properties < 0 ? 'Unlimited properties'
      : p.properties + (p.properties === 1 ? ' property' : ' properties');
    var rooms = p.rooms < 0 ? 'unlimited rooms' : 'up to ' + p.rooms + ' rooms';
    return props + ', ' + rooms;
  }

  function priceCard(p, i) {
    var paid = Number(p.price) > 0;
    var payOnline = cfg.PAYMENTS_ENABLED === true;
    var items = [limitsLine(p)];
    if (Number(p.sms_monthly) > 0) items.push(money(p.sms_monthly) + ' SMS a month');
    (p.features || []).forEach(function (f) { items.push(f); });

    var cta;
    if (!paid) {
      cta = '<a class="btn ' + (p.featured ? 'btn-primary' : 'btn-secondary') + '" href="signup.html">Start free</a>' +
        /* same slot as the paid cards' "Contact us to upgrade", so the
           buttons line up across the row */
        (payOnline ? '' : '<span class="price-alt is-note">No card needed</span>');
    } else if (payOnline) {
      cta = '<a class="btn ' + (p.featured ? 'btn-primary' : 'btn-secondary') + '" href="signup.html">' +
        'Choose ' + esc(p.name) + '</a>';
    } else {
      /* No online checkout: everyone starts on Free, and a person switches
         the paid plan on once the payment has arrived. */
      var href = contactUrl(
        'Hello Tenant Vision, I would like to upgrade to the ' + p.name + ' plan.',
        'Upgrade to ' + p.name
      );
      cta = '<a class="btn ' + (p.featured ? 'btn-primary' : 'btn-secondary') + '" href="signup.html">Start free</a>' +
        '<a class="price-alt" href="' + esc(href) + '"' +
        (isExternal(href) ? ' target="_blank" rel="noopener"' : '') + '>Contact us to upgrade</a>';
    }

    return (
      '<article class="price reveal' + (p.featured ? ' feature' : '') + '"' +
        (i ? ' style="--d:' + (i * 0.06).toFixed(2) + 's"' : '') + '>' +
        '<h3>' + esc(p.name) + '</h3>' +
        (p.tagline ? '<p class="tag">' + esc(p.tagline) + '</p>' : '') +
        (paid
          ? '<p class="amt"><span class="c">TZS</span>' + money(p.price) + '</p>' +
            '<p class="per">per month</p>' +
            (Number(p.price_yearly) > 0
              ? '<p class="yr">or TZS ' + money(p.price_yearly) + ' a year — 2 months free</p>'
              : '')
          : '<p class="amt word">Free</p><p class="per">forever</p>') +
        '<ul>' + items.map(function (t) { return '<li>' + CHECK + esc(t) + '</li>'; }).join('') + '</ul>' +
        cta +
      '</article>'
    );
  }

  function renderPricing() {
    var grid = document.getElementById('priceGrid');
    if (!grid || !PLANS.length) return;
    grid.innerHTML = PLANS.map(priceCard).join('');

    var note = document.getElementById('priceNote');
    if (note) {
      note.innerHTML = cfg.PAYMENTS_ENABLED === true
        ? 'Paid plans run monthly or yearly and never renew on their own.'
        : 'Every account starts on Free. To move to a paid plan, ' +
          '<a href="#contact">contact us</a> — we switch it on as soon as your ' +
          'mobile money or bank payment arrives. Plans never renew on their own.';
      note.hidden = false;
    }

    /* "from 30 a month on Free to 3,000 on Enterprise" in the SMS feature */
    var smsRange = document.querySelector('[data-sms-range]');
    var withSms = PLANS.filter(function (p) { return Number(p.sms_monthly) > 0; });
    if (smsRange && withSms.length > 1) {
      var lo = withSms[0];
      var hi = withSms[withSms.length - 1];
      smsRange.textContent = ' — from ' + money(lo.sms_monthly) + ' a month on ' + lo.name +
        ' to ' + money(hi.sms_monthly) + ' on ' + hi.name;
    }
  }

  /* ------------------------------------------------------------------ */
  /* contact section (index) and contact links elsewhere                  */
  /* ------------------------------------------------------------------ */
  var ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.6-5.3' +
    'A8.4 8.4 0 1 1 21 11.5z"/></svg>';
  var ICON_MAIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/>' +
    '<path d="m3 7 9 6 9-6"/></svg>';

  function renderContact() {
    var grid = document.getElementById('contactGrid');
    if (!grid) return;
    var cards = [];

    var wa = whatsappUrl('Hello Tenant Vision, I have a question.');
    if (wa) {
      cards.push(
        '<a class="contact-card" href="' + esc(wa) + '" target="_blank" rel="noopener">' +
          '<span class="ci">' + ICON_CHAT + '</span>' +
          '<span class="cb"><b>WhatsApp</b><span class="mono">' + esc(prettyNumber(whatsappNumber())) + '</span></span>' +
          '<span class="cgo">Message us</span>' +
        '</a>'
      );
    }
    var mail = mailtoUrl('Tenant Vision enquiry');
    if (mail) {
      cards.push(
        '<a class="contact-card" href="' + esc(mail) + '">' +
          '<span class="ci">' + ICON_MAIL + '</span>' +
          '<span class="cb"><b>Email</b><span>' + esc(supportEmail()) + '</span></span>' +
          '<span class="cgo">Write to us</span>' +
        '</a>'
      );
    }
    if (!cards.length) return;      /* keep the static fallback line */
    grid.innerHTML = cards.join('');
    grid.hidden = false;
  }

  /* ------------------------------------------------------------------ */
  function boot() {
    initNav();
    renderPricing();      /* before reveal, so the new cards get observed */
    renderContact();
    initReveal();
    initHero();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
