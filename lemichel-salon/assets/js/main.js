/* Le Michel Salon — site behaviour. No dependencies. */
(function () {
  "use strict";
  var doc = document.documentElement;
  doc.classList.add("js");
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ---------- sticky header: solid once scrolled past the hero */
  var header = $("[data-header]");
  if (header && header.classList.contains("is-overlay")) {
    var onScroll = function () { header.classList.toggle("is-solid", window.scrollY > 40); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ---------- mobile menu */
  var toggle = $("[data-menu]");
  var nav = $("#site-nav");
  if (toggle && nav) {
    var setMenu = function (open) {
      toggle.setAttribute("aria-expanded", String(open));
      nav.classList.toggle("is-open", open);
      document.body.classList.toggle("menu-open", open);
    };
    toggle.addEventListener("click", function () { setMenu(toggle.getAttribute("aria-expanded") !== "true"); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && nav.classList.contains("is-open")) { setMenu(false); toggle.focus(); } });
    $$("a", nav).forEach(function (a) { a.addEventListener("click", function () { setMenu(false); }); });
    window.matchMedia("(min-width: 1025px)").addEventListener("change", function (m) { if (m.matches) setMenu(false); });
  }

  /* ---------- hero slider */
  var hero = $("[data-hero]");
  if (hero) {
    var slides = $$("[data-slide]", hero), caps = $$("[data-cap]", hero), dots = $$("[data-dot]", hero);
    var idx = 0, timer = null, MS = 6500;
    hero.style.setProperty("--slide-ms", MS + "ms");
    var go = function (n) {
      idx = (n + slides.length) % slides.length;
      slides.forEach(function (s, i) { s.classList.toggle("is-active", i === idx); });
      caps.forEach(function (c, i) { c.classList.toggle("is-active", i === idx); c.setAttribute("aria-hidden", String(i !== idx)); });
      dots.forEach(function (d, i) {
        d.classList.remove("is-active");
        if (i === idx) { void d.offsetWidth; d.classList.add("is-active"); d.setAttribute("aria-current", "true"); }
        else d.removeAttribute("aria-current");
      });
    };
    var play = function () { stop(); if (!reduce) timer = setInterval(function () { go(idx + 1); }, MS); hero.classList.toggle("is-paused", reduce); };
    var stop = function () { clearInterval(timer); timer = null; };
    dots.forEach(function (d, i) { d.addEventListener("click", function () { go(i); play(); }); });
    hero.addEventListener("mouseenter", function () { stop(); hero.classList.add("is-paused"); });
    hero.addEventListener("mouseleave", function () { hero.classList.remove("is-paused"); go(idx); play(); });
    hero.addEventListener("focusin", stop);
    document.addEventListener("visibilitychange", function () { document.hidden ? stop() : play(); });
    // warm the cache for later slides once the first has painted
    window.addEventListener("load", function () { slides.slice(1).forEach(function (s) { var im = $("img", s); if (im) im.loading = "eager"; }); });
    play();
  }

  /* ---------- reviews carousel (scroll-snap + buttons) */
  $$("[data-carousel]").forEach(function (c) {
    var track = $(".track", c), prev = $("[data-prev]", c), next = $("[data-next]", c);
    var step = function () { var it = track.firstElementChild; return it ? it.getBoundingClientRect().width + 24 : track.clientWidth; };
    var sync = function () {
      prev.disabled = track.scrollLeft <= 4;
      next.disabled = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
    };
    prev.addEventListener("click", function () { track.scrollBy({ left: -step(), behavior: reduce ? "auto" : "smooth" }); });
    next.addEventListener("click", function () { track.scrollBy({ left: step(), behavior: reduce ? "auto" : "smooth" }); });
    track.addEventListener("scroll", sync, { passive: true });
    track.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { e.preventDefault(); next.click(); }
      if (e.key === "ArrowLeft") { e.preventDefault(); prev.click(); }
    });
    window.addEventListener("resize", sync);
    sync();
  });

  /* ---------- lightbox */
  var groups = {};
  $$("[data-lightbox]").forEach(function (a) {
    var g = a.getAttribute("data-lightbox");
    (groups[g] = groups[g] || []).push(a);
    a.addEventListener("click", function (e) { e.preventDefault(); openLB(g, groups[g].indexOf(a)); });
  });
  var lb = null, lbIdx = 0, lbGroup = null, lbReturn = null;
  function openLB(g, i) {
    lbGroup = groups[g]; lbIdx = i; lbReturn = document.activeElement;
    lb = document.createElement("div");
    lb.className = "lightbox"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true"); lb.setAttribute("aria-label", "Image viewer");
    lb.innerHTML = '<img alt=""><button class="lb-close" aria-label="Close">' + svg("M6 6l12 12M18 6 6 18") + '</button>' +
      '<button class="lb-prev" aria-label="Previous image">' + svg("M15 5l-7 7 7 7") + '</button>' +
      '<button class="lb-next" aria-label="Next image">' + svg("M9 5l7 7-7 7") + '</button><p class="lb-count" aria-live="polite"></p>';
    document.body.appendChild(lb);
    document.body.style.overflow = "hidden";
    $(".lb-close", lb).addEventListener("click", closeLB);
    $(".lb-prev", lb).addEventListener("click", function () { showLB(lbIdx - 1); });
    $(".lb-next", lb).addEventListener("click", function () { showLB(lbIdx + 1); });
    lb.addEventListener("click", function (e) { if (e.target === lb) closeLB(); });
    document.addEventListener("keydown", lbKeys);
    showLB(i);
    requestAnimationFrame(function () { lb.classList.add("is-open"); $(".lb-close", lb).focus(); });
  }
  function showLB(i) {
    lbIdx = (i + lbGroup.length) % lbGroup.length;
    var a = lbGroup[lbIdx], im = $("img", lb), src = $("img", a);
    im.src = a.getAttribute("href"); im.alt = src ? src.alt : "";
    $(".lb-count", lb).textContent = (lbIdx + 1) + " / " + lbGroup.length;
  }
  function closeLB() {
    document.removeEventListener("keydown", lbKeys);
    document.body.style.overflow = "";
    if (lb) lb.remove(); lb = null;
    if (lbReturn) lbReturn.focus();
  }
  function lbKeys(e) {
    if (e.key === "Escape") closeLB();
    else if (e.key === "ArrowRight") showLB(lbIdx + 1);
    else if (e.key === "ArrowLeft") showLB(lbIdx - 1);
    else if (e.key === "Tab") { // keep focus inside
      var f = $$("button", lb), first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  function svg(d) { return '<svg viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'; }

  /* ---------- tabs (branch menus) */
  $$("[data-tabs]").forEach(function (t) {
    var tabs = $$('[role="tab"]', t);
    var select = function (tab, focus) {
      tabs.forEach(function (x) {
        var on = x === tab;
        x.setAttribute("aria-selected", String(on));
        x.tabIndex = on ? 0 : -1;
        document.getElementById(x.getAttribute("aria-controls")).hidden = !on;
      });
      if (focus) tab.focus();
    };
    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () { select(tab); });
      tab.addEventListener("keydown", function (e) {
        var n = null;
        if (e.key === "ArrowRight") n = tabs[(i + 1) % tabs.length];
        if (e.key === "ArrowLeft") n = tabs[(i - 1 + tabs.length) % tabs.length];
        if (e.key === "Home") n = tabs[0];
        if (e.key === "End") n = tabs[tabs.length - 1];
        if (n) { e.preventDefault(); select(n, true); }
      });
    });
  });

  /* ---------- booking dialog */
  var dlg = $("#book-dialog");
  $$("[data-book]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (dlg && typeof dlg.showModal === "function") dlg.showModal();
      else window.location.href = (document.querySelector('a[href$="branch-locations/"]') || {}).href || "/branch-locations/";
    });
  });
  if (dlg) dlg.addEventListener("click", function (e) { if (e.target === dlg) dlg.close(); });

  /* ---------- WhatsApp widget */
  var waT = $("[data-wa-toggle]"), waP = $("#wa-panel"), waX = $("[data-wa-close]");
  if (waT && waP) {
    var setWA = function (open) { waP.hidden = !open; waT.setAttribute("aria-expanded", String(open)); };
    waT.addEventListener("click", function () { setWA(waP.hidden); });
    waX.addEventListener("click", function () { setWA(false); waT.focus(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !waP.hidden) { setWA(false); waT.focus(); } });
  }

  /* ---------- service chips: highlight the category in view */
  var chips = $$(".chips a");
  if (chips.length && "IntersectionObserver" in window) {
    var map = {};
    chips.forEach(function (c) { map[c.getAttribute("href").slice(1)] = c; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting && map[en.target.id]) {
          chips.forEach(function (c) { c.classList.remove("is-on"); });
          map[en.target.id].classList.add("is-on");
        }
      });
    }, { rootMargin: "-40% 0px -55% 0px" });
    Object.keys(map).forEach(function (id) { var el = document.getElementById(id); if (el) io.observe(el); });
  }

  /* ---------- contact form
     The original site posts to WordPress Contact Form 7 (form 2306). As a static
     site this opens the visitor's email app with the message filled in, addressed
     to the salon. Field names match CF7, so the form can be pointed back at
     WordPress unchanged. */
  $$("[data-contact-form]").forEach(function (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var status = $(".form-status", form);
      var bad = null;
      ["your-name", "your-email"].forEach(function (n) {
        var f = form.elements[n];
        var ok = f.value.trim() && (n !== "your-email" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.value.trim()));
        f.setAttribute("aria-invalid", ok ? "false" : "true");
        if (!ok && !bad) bad = f;
      });
      if (bad) {
        status.textContent = bad.name === "your-email" ? "Enter a valid email address so we can reply." : "Enter your name so we know who to reply to.";
        bad.focus();
        return;
      }
      var v = function (n) { return form.elements[n].value.trim(); };
      var subject = v("your-subject") || "Enquiry from lemichelsalons.com";
      var body = "Name: " + v("your-name") + "\nEmail: " + v("your-email") + "\n\n" + v("your-message");
      window.location.href = "mailto:info@lemichelsalons.com?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
      status.textContent = "Your email app is opening with the message ready to send.";
    });
  });
})();
