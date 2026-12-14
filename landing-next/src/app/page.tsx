"use client"

import React, { useEffect, useState } from "react";
import Demo from "@/components/demo";

export default function Home() {
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    setIsClient(true);
    // Vanilla JS from the original index.html
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

    // Hero photo crossfade
    const photos = document.querySelectorAll("#heroMedia .hero-photo");
    if (photos.length >= 2) {
      let i = 0;
      const gap = reduce.matches ? 9000 : 5000;
      const interval = setInterval(() => {
        photos[i].classList.remove("is-active");
        i = (i + 1) % photos.length;
        photos[i].classList.add("is-active");
      }, gap);
      return () => clearInterval(interval);
    }
  }, []);

  useEffect(() => {
    if (!isClient) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const items = document.querySelectorAll(".reveal");
    
    if (reduce.matches || !("IntersectionObserver" in window)) {
      items.forEach((el) => el.classList.add("in"));
    } else {
      const io = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            const delay = (en.target as HTMLElement).style.getPropertyValue("--d") || "0s";
            (en.target as HTMLElement).style.transitionDelay = delay;
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        });
      }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
      
      items.forEach((el) => io.observe(el));
      
      setTimeout(() => {
        items.forEach((el) => {
          if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add("in");
        });
      }, 80);
    }
  }, [isClient]);

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>

      {/* ============ NAV ============ */}
      <header className="site-nav">
        <div className="shell site-nav-in">
          <a className="brand" href="index.html" aria-label="Tenant Vision home">
            <img src="/assets/logo_wordmark.png" alt="Tenant Vision" />
          </a>
          <nav className="site-links" aria-label="Primary">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
          </nav>
          <div className="nav-cta">
            <a className="btn btn-ghost" href="login.html">Sign in</a>
            <a className="btn btn-primary" href="signup.html">Start for free</a>
          </div>
        </div>
      </header>

      <main id="main">

        {/* ============ HERO ============ */}
        <section className="hero">
          <div className="hero-media" id="heroMedia" aria-hidden="true">
            <img className="hero-photo is-active" src="/assets/real_house2.jpg" alt="" fetchPriority="high" decoding="async" />
            <img className="hero-photo" src="/assets/hero_house.jpg" alt="" loading="lazy" decoding="async" />
            <img className="hero-photo" src="/assets/real_house4.jpg" alt="" loading="lazy" decoding="async" />
            <img className="hero-photo" src="/assets/real_house5.jpg" alt="" loading="lazy" decoding="async" />
          </div>
          <span className="aurora a1" aria-hidden="true"></span>
          <span className="aurora a2" aria-hidden="true"></span>
          <div className="shell">
            <div className="hero-grid">
              <div className="hero-copy">
                <p className="eyebrow-s rise" style={{ "--d": ".05s" } as React.CSSProperties}>Rental management &middot; Dar es Salaam</p>
                <h1 className="rise" style={{ "--d": ".14s" } as React.CSSProperties}>Know who has paid.<br /><span className="accent">Before you ask.</span></h1>
                <p className="lead rise" style={{ "--d": ".26s" } as React.CSSProperties}>
                  Tenant Vision gathers the M-Pesa texts, the paper rent book and the three WhatsApp
                  groups into one ledger — every house, every room, every shilling, updating itself
                  as the money arrives.
                </p>
                <div className="hero-cta rise" style={{ "--d": ".36s" } as React.CSSProperties}>
                  <a className="btn btn-primary" href="signup.html">
                    Start for free
                  </a>
                  <a className="btn btn-secondary" href="#get">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 12 5 5 5-5"/><path d="M5 21h14"/></svg>
                    Get it on Google Play
                  </a>
                </div>
                <div className="hero-note rise" style={{ "--d": ".46s" } as React.CSSProperties}>
                  <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Free for your first property</span>
                  <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>No card needed</span>
                  <span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Set up in one evening</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ============ TRUST STRIP ============ */}
        <section className="trust">
          <div className="shell trust-in">
            <div className="trust-item"><b>TZS</b><span>Rent, deposits and utilities in one ledger</span></div>
            <div className="trust-item"><b>5</b><span>Ways to pay: cash, M-Pesa, TigoPesa, Airtel, bank</span></div>
            <div className="trust-item"><b>REC-</b><span>Numbered receipts, issued on the spot</span></div>
            <div className="trust-item"><b>2</b><span>Android app and web app, one account</span></div>
          </div>
        </section>

        {/* ============ THE PROBLEM + HOW ============ */}
        <section className="band sec" id="how">
          <div className="shell">
            <div className="sec-head reveal">
              <p className="eyebrow-s">The problem</p>
              <h2>The month is short.<br />But which room?</h2>
              <p className="lead">
                You usually know the money is missing before you know whose it is. Then the search
                starts — the notebook, the SMS inbox, three WhatsApp groups, and a phone call you
                would rather not make. Tenant Vision answers it before you go looking.
              </p>
            </div>

            <div className="steps">
              <div className="step reveal" style={{ "--d": ".05s" } as React.CSSProperties}>
                <p className="n">01</p>
                <h3>Record it once</h3>
                <p>Cash at the door or mobile money through Pesapal — both land in the same ledger, against the same room.</p>
              </div>
              <div className="step reveal" style={{ "--d": ".12s" } as React.CSSProperties}>
                <p className="n">02</p>
                <h3>The balance updates itself</h3>
                <p>Every room shows what was paid, what is short, and exactly how many days late it has been.</p>
              </div>
              <div className="step reveal" style={{ "--d": ".19s" } as React.CSSProperties}>
                <p className="n">03</p>
                <h3>Nudge before it is late</h3>
                <p>Send one reminder or the whole block. Each one is logged, so you can show what was sent and when.</p>
              </div>
              <div className="step reveal" style={{ "--d": ".26s" } as React.CSSProperties}>
                <p className="n">04</p>
                <h3>Close the month clean</h3>
                <p>Collections, arrears and occupancy are already counted. Nothing to reconcile on the last evening.</p>
              </div>
            </div>
          </div>
        </section>

        {/* ============ SPLIT: SECOND HOUSE ============ */}
        <section className="sec">
          <div className="shell">
            <div className="split">
              <div className="split-media reveal">
                <img src="/assets/real_house4.jpg" alt="A modern rental property with a courtyard, let room by room" />
                <span className="stamp">
                  <img src="/assets/logo_icon.png" alt="" />
                  <span>
                    <b>Tegeta Annex</b>
                    <span>3 rooms &middot; 2 let &middot; TZS 585,000</span>
                  </span>
                </span>
              </div>
              <div className="reveal" style={{ "--d": ".1s" } as React.CSSProperties}>
                <p className="eyebrow-s">Built for the block</p>
                <h2 style={{ fontSize: "var(--h2)", marginTop: "14px" }}>One house or ten.<br />Same five minutes.</h2>
                <p className="lead" style={{ marginTop: "16px" }}>
                  Tenant Vision is built the way Tanzanian rentals actually work — a house holds rooms,
                  a room holds a tenant, and the rent is rarely a single round number.
                </p>
                <ul className="checks">
                  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Every room carries its own rent, deposit and status — vacant, occupied, reserved or under maintenance.</li>
                  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Occupancy counts itself, so there is no spreadsheet waiting at month end.</li>
                  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Water and power are logged per house and billed alongside rent.</li>
                  <li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Tenant history stays with the room, long after someone has moved on.</li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ============ FEATURES ============ */}
        <section className="sec" id="features" style={{ paddingTop: "0" }}>
          <div className="shell">
            <div className="sec-head center reveal">
              <p className="eyebrow-s">Inside the app</p>
              <h2>Everything rent day needs.<br />Nothing it does not.</h2>
            </div>

            <div className="feat-grid">
              <article className="feat reveal">
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10 12 3l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg></span>
                <h3>Houses and rooms</h3>
                <p>Add a house, give it rooms, set the rent and deposit. Vacancy and occupancy rate are counted for you.</p>
              </article>
              <article className="feat reveal" style={{ "--d": ".06s" } as React.CSSProperties}>
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.8 3.2-6 7-6s7 2.2 7 6"/></svg></span>
                <h3>Tenants and leases</h3>
                <p>Allocate a room, hold the lease dates and contact details, and check someone out cleanly when they leave.</p>
              </article>
              <article className="feat reveal" style={{ "--d": ".12s" } as React.CSSProperties}>
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/></svg></span>
                <h3>Payments and receipts</h3>
                <p>Take cash, mobile money or card through Pesapal. Every payment writes a numbered receipt that cannot be quietly edited.</p>
              </article>
              <article className="feat reveal" style={{ "--d": ".18s" } as React.CSSProperties}>
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/></svg></span>
                <h3>Overdue, ranked</h3>
                <p>The list that matters on rent day: who is late, by how much, and for how long — sorted worst first.</p>
              </article>
              <article className="feat reveal" style={{ "--d": ".24s" } as React.CSSProperties}>
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/></svg></span>
                <h3>Reminders that land</h3>
                <p>Nudge one tenant or an entire property before the due date, and keep a record of every message sent.</p>
              </article>
              <article className="feat reveal" style={{ "--d": ".3s" } as React.CSSProperties}>
                <span className="fi"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/></svg></span>
                <h3>Money, summarised</h3>
                <p>Collection rate, arrears and average rent per room — enough to see which rooms are priced below the rest of the block.</p>
              </article>
            </div>
          </div>
        </section>

        {/* ============ TWO WAYS IN ============ */}
        <section className="sec band" id="get" style={{ paddingTop: "clamp(48px,6vw,84px)" }}>
          <div className="shell">
            <div className="sec-head center reveal" style={{ marginInline: "auto" }}>
              <p className="eyebrow-s">Two ways in</p>
              <h2>On the walk-around, or at the desk.</h2>
              <p className="lead">Both open the same data. Collect at the door on Android, close the month on a full screen in the browser.</p>
            </div>

            <div className="split" style={{ marginTop: "48px", alignItems: "stretch" }}>
              <div className="reveal" style={{ background: "rgba(255,255,255,.05)", border: "1px solid rgba(94,234,212,.2)", borderRadius: "18px", padding: "32px 28px", display: "flex", flexDirection: "column" }}>
                <span className="fi" style={{ width: "46px", height: "46px", borderRadius: "12px", display: "grid", placeItems: "center", background: "rgba(94,234,212,.14)", color: "var(--mint)", marginBottom: "18px" }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ width: "22px", height: "22px" }}><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18.5h2"/></svg>
                </span>
                <h3 style={{ color: "#fff", fontSize: "19px", marginBottom: "10px" }}>The Android app</h3>
                <p className="lead" style={{ fontSize: "15px", flex: 1 }}>Record a cash payment at the door, check a room in the corridor, and send a reminder before you have left the gate.</p>
                <a className="btn btn-primary" href="../build/app/outputs/flutter-apk/app-release.apk" download style={{ marginTop: "24px", height: "46px" }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 12 5 5 5-5"/><path d="M5 21h14"/></svg>
                  Download the APK
                </a>
                <p style={{ fontSize: "12.5px", color: "#7FA9A2", marginTop: "12px" }}>Android 7.0 and above &middot; 79.6 MB</p>
              </div>

              <div className="reveal" style={{ "--d": ".1s", background: "rgba(255,255,255,.05)", border: "1px solid rgba(94,234,212,.2)", borderRadius: "18px", padding: "32px 28px", display: "flex", flexDirection: "column" } as React.CSSProperties}>
                <span className="fi" style={{ width: "46px", height: "46px", borderRadius: "12px", display: "grid", placeItems: "center", background: "rgba(94,234,212,.14)", color: "var(--mint)", marginBottom: "18px" }}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ width: "22px", height: "22px" }}><rect x="2" y="4" width="20" height="15" rx="2"/><path d="M2 9h20"/></svg>
                </span>
                <h3 style={{ color: "#fff", fontSize: "19px", marginBottom: "10px" }}>The web app</h3>
                <p className="lead" style={{ fontSize: "15px", flex: 1 }}>Room to spread out — the full ledger, arrears ranked, and the month's collection on one screen.</p>
                <a className="btn btn-secondary" href="login.html" style={{ marginTop: "24px", height: "46px" }}>
                  Open the web app
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
                </a>
                <p style={{ fontSize: "12.5px", color: "#7FA9A2", marginTop: "12px" }}>Nothing to install &middot; any browser</p>
              </div>
            </div>
          </div>
        </section>

        {/* ============ PRICING (REPLACED WITH REACT COMPONENT) ============ */}
        <section id="pricing">
          <Demo />
        </section>

        {/* ============ CLOSING ============ */}
        <section className="cta-band">
          <div className="shell cta-in">
            <img className="mark" src="/assets/logo_icon.png" alt="" />
            <h2>Your next rent day can be quiet.</h2>
            <p className="lead">Set up your first house this evening. Bring the rest whenever you are ready.</p>
            <div className="hero-cta">
              <a className="btn btn-primary" href="signup.html">Start for free</a>
              <a className="btn btn-secondary" href="login.html">Open the web app</a>
            </div>
          </div>
        </section>

      </main>

      {/* ============ FOOTER ============ */}
      <footer className="site-foot">
        <div className="shell">
          <div className="foot-top">
            <div className="foot-brand">
              <img src="/assets/logo_wordmark.png" alt="Tenant Vision" />
              <p>Rent, rooms and tenants for landlords in Tanzania. Built on Supabase, paid through Pesapal.</p>
            </div>
            <div className="foot-cols">
              <div className="foot-col">
                <h4>Product</h4>
                <a href="#features">Features</a>
                <a href="#pricing">Pricing</a>
                <a href="#get">Google Play</a>
                <a href="login.html">Web app</a>
              </div>
              <div className="foot-col">
                <h4>App</h4>
                <a href="login.html">Dashboard</a>
                <a href="properties.html">Properties</a>
                <a href="tenants.html">Tenants</a>
                <a href="payments.html">Payments</a>
              </div>
              <div className="foot-col">
                <h4>Company</h4>
                <a href="#how">How it works</a>
                <a href="#">Support</a>
                <a href="#">Privacy</a>
                <a href="#">Terms</a>
              </div>
            </div>
          </div>
          <div className="foot-bot">
            <span>&copy; 2026 Tenant Vision. Dar es Salaam, Tanzania.</span>
            <span className="spacer"></span>
            <span>Prices in TZS</span>
          </div>
        </div>
      </footer>
    </>
  );
}
