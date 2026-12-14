/* ==========================================================================
   TENANT VISION — ERROR METHODOLOGY
   The vanilla-JS equivalent of the AIErrorHandler React component, rendered
   as a compact inline error (see the reference image):

        (!)  Email Error:  This email address is already in use.

   an icon, a bold "<Label>:" and the message on one line — no card. A Retry
   (spinner + "Retrying…" while its promise is pending) and a Dismiss appear
   on a second line only when supplied.

   Entry points:
     TVAlert.error(container, { label, message | error, onRetry, onDismiss, variant })
       -> an inline .err prepended into `container`
     TVAlert.toast({ label, message | error, onRetry, variant, timeout })
       -> the same, floating top-right
     TVAlert.field(el, "Label", "message" | false)
       -> set / clear an inline .err inside a form field's .field (the label
          is no longer printed; the message is linked to the control with
          aria-describedby and announced with role="alert")

   `onRetry` may return a promise. Resolve (or return anything but false) to
   clear the error; reject / return false to leave it up for another try.
   ========================================================================== */
(function () {
  "use strict";

  var P = {
    /* octagon-alert (lucide) — matches the reference image */
    alert:   '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M12 8v4M12 16h.01"/>',
    retry:   '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
    spinner: '<path d="M21 12a9 9 0 1 1-6.2-8.6"/>',
    x:       '<path d="M6 6l12 12M18 6 6 18"/>',
    /* check-circle — confirmations use the same one-line treatment as errors,
       so a save and a failure read identically apart from icon and colour */
    check:   '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.6-4.9"/>'
  };

  function svg(path, cls) {
    return '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + path + '</svg>';
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* string | Error | null  ->  message (getErrorMessage) */
  function messageOf(err) {
    if (!err) return "";
    if (typeof err === "string") return err;
    return err.message || "An error occurred";
  }

  var variantClass = { warn: " is-warn", info: " is-info", ok: " is-ok" };

  /* Retry: <RefreshCw/> Retry  <->  <Loader2 spin/> Retrying… */
  function setRetryLoading(btn, loading) {
    btn.dataset.loading = loading ? "true" : "false";
    btn.disabled = !!loading;
    btn.setAttribute("aria-busy", loading ? "true" : "false");
    btn.innerHTML = loading
      ? svg(P.spinner, "spin") + "<span>Retrying…</span>"
      : svg(P.retry) + "<span>Retry</span>";
  }

  function runRetry(btn, onRetry, onResolve) {
    setRetryLoading(btn, true);
    Promise.resolve()
      .then(onRetry)
      .then(function (result) {
        if (result !== false) onResolve();
        else setRetryLoading(btn, false);
      })
      .catch(function () { setRetryLoading(btn, false); });
  }

  /* build the inline .err node */
  function build(opts, extraClass) {
    opts = opts || {};
    var label = opts.label || opts.title || "Error";
    var msg = messageOf(opts.message || opts.error);

    var el = document.createElement("div");
    el.className = "err" + (variantClass[opts.variant] || "") + (extraClass ? " " + extraClass : "");
    el.setAttribute("role", "alert");
    el.setAttribute("aria-live", opts.variant === "info" ? "polite" : "assertive");

    var actions = "";
    if (opts.onRetry || opts.onDismiss !== false) {
      actions = '<div class="err-actions">' +
        (opts.onRetry
          ? '<button class="btn btn-danger btn-sm" type="button" data-retry>' + svg(P.retry) + '<span>Retry</span></button>'
          : '') +
        (opts.onDismiss !== false
          ? '<button class="err-link" type="button" data-x>Dismiss</button>'
          : '') +
        '</div>';
    }

    el.innerHTML =
      svg(opts.variant === "ok" ? P.check : P.alert) +
      '<div class="err-text">' +
        '<b>' + esc(label) + ':</b> ' + esc(msg) +
        actions +
      '</div>';

    function dismiss() {
      el.remove();
      if (typeof opts.onDismiss === "function") opts.onDismiss();
    }
    var x = el.querySelector("[data-x]");
    if (x) x.addEventListener("click", dismiss);
    var retry = el.querySelector("[data-retry]");
    if (retry) retry.addEventListener("click", function () {
      runRetry(retry, opts.onRetry, function () { el.remove(); });
    });

    return { el: el, dismiss: dismiss };
  }

  /* ---- inline error into a container ---- */
  function error(container, opts) {
    var host = typeof container === "string" ? document.querySelector(container) : container;
    if (!host) return null;
    var built = build(opts);
    host.prepend(built.el);
    return built;
  }

  /* ---- form field error: <div class="field"> … <p class="field-err"> ----
     The message sits directly under the field it belongs to, so it carries no
     "Name Error:" style prefix — `label` is accepted for backwards
     compatibility and ignored. For assistive tech the message is a
     role="alert" (announced when it appears), the control is marked
     aria-invalid, and aria-describedby links the two so the error is read out
     again whenever the field takes focus. Existing describedby ids (a hint,
     say) are preserved. */
  var fieldSeq = 0;

  function describedBy(control, id, on) {
    var ids = (control.getAttribute("aria-describedby") || "").split(/\s+/)
      .filter(function (x) { return x && x !== id; });
    if (on) ids.push(id);
    if (ids.length) control.setAttribute("aria-describedby", ids.join(" "));
    else control.removeAttribute("aria-describedby");
  }

  function field(fieldEl, label, message) {
    var el = typeof fieldEl === "string" ? document.querySelector(fieldEl) : fieldEl;
    if (!el) return;
    var wrap = el.querySelector(".field-input");
    var control = el.querySelector("input:not([type=hidden]), select, textarea");
    var slot = el.querySelector(".field-err");
    if (message === false || message == null || message === "") {
      if (wrap) wrap.classList.remove("has-error");
      if (control) {
        control.removeAttribute("aria-invalid");
        if (slot && slot.id) describedBy(control, slot.id, false);
      }
      if (slot) slot.remove();
      return;
    }
    if (wrap) wrap.classList.add("has-error");
    if (!slot) {
      slot = document.createElement("p");
      slot.className = "field-err";
      slot.id = (el.id || "tvField" + (++fieldSeq)) + "-err";
      slot.setAttribute("role", "alert");
      el.appendChild(slot);
    }
    slot.innerHTML = svg(P.alert) + '<span class="err-text">' + esc(messageOf(message)) + '</span>';
    if (control) {
      control.setAttribute("aria-invalid", "true");
      describedBy(control, slot.id, true);
    }
  }

  /* ---- transient toast ---- */
  function toastWrap() {
    var w = document.querySelector(".toast-wrap");
    if (!w) {
      w = document.createElement("div");
      w.className = "toast-wrap";
      w.setAttribute("role", "region");
      w.setAttribute("aria-label", "Notifications");
      document.body.appendChild(w);
    }
    return w;
  }

  function toast(opts) {
    opts = opts || {};
    var card = document.createElement("div");
    card.className = "toast" + (variantClass[opts.variant] || "");
    var built = build(opts, null);
    // close acts on the toast card, with the leaving animation
    built.el.querySelector("[data-x]") && built.el.querySelector("[data-x]").addEventListener("click", function () {
      close();
    });
    card.appendChild(built.el);
    var closeBtn = document.createElement("button");
    closeBtn.className = "toast-close";
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Dismiss");
    closeBtn.innerHTML = svg(P.x);
    card.appendChild(closeBtn);

    function close() {
      card.classList.add("leaving");
      setTimeout(function () { card.remove(); }, 220);
    }
    closeBtn.addEventListener("click", close);

    toastWrap().appendChild(card);
    var life = opts.timeout != null ? opts.timeout : (opts.onRetry ? 0 : 6000);
    if (life > 0) setTimeout(close, life);
    return { el: card, dismiss: close };
  }

  /* ---- wire errors already in the HTML ----
     <div class="err" data-err> … <button data-retry> … <button data-x> …
     The page sets el.__onRetry / el.__onDismiss to give the buttons work. */
  function wireStatic(root) {
    (root || document).querySelectorAll(".err[data-err], .alert[data-alert]").forEach(function (el) {
      var x = el.querySelector("[data-x]");
      if (x && !x.__wired) {
        x.__wired = 1;
        x.addEventListener("click", function () {
          el.remove();
          if (typeof el.__onDismiss === "function") el.__onDismiss();
        });
      }
      var retry = el.querySelector("[data-retry]");
      if (retry && !retry.__wired) {
        retry.__wired = 1;
        retry.addEventListener("click", function () {
          if (typeof el.__onRetry !== "function") return;
          runRetry(retry, el.__onRetry, function () { el.remove(); });
        });
      }
    });
  }

  /* ---- confirmation toast: "Saved: Property "Tegeta Annex" created." ---- */
  function success(message, label) {
    return toast({
      variant: "ok",
      label: label || "Saved",
      message: message,
      onDismiss: false,
      timeout: 4000
    });
  }

  window.TVAlert = {
    error: error, toast: toast, field: field, success: success,
    wireStatic: wireStatic, _svg: svg, _P: P
  };

  if (document.readyState !== "loading") wireStatic();
  else document.addEventListener("DOMContentLoaded", function () { wireStatic(); });
})();
