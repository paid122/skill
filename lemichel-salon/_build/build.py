#!/usr/bin/env python3
"""Generate the Le Michel Salon static site from content.py.

    python3 lemichel-salon/_build/build.py

Pages keep the original URL slugs of lemichelsalons.com so existing links and
search rankings carry over.
"""
import json
import os
from html import escape as esc

import content as C

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
VERSION = "1"

NAV = [
    ("Home", ""),
    ("About", "about-us/"),
    ("Services", "services/"),
    ("Branches", "branch-locations/"),
    ("Gallery", "about/gallery/"),
    ("Blog", "about/blog/"),
    ("Contact", "contact/"),
]


def pre(path):
    """Relative prefix from a page at `path` back to the site root."""
    depth = path.count("/")
    return "../" * depth


def img(src, alt="", cls="", eager=False, sizes=None, w=None, h=None):
    attrs = [f'src="{esc(src)}"', f'alt="{esc(alt)}"']
    if cls:
        attrs.append(f'class="{cls}"')
    if w and h:
        attrs.append(f'width="{w}" height="{h}"')
    attrs.append('loading="eager" fetchpriority="high"' if eager else 'loading="lazy"')
    attrs.append('decoding="async"')
    return f"<img {' '.join(attrs)}>"


def para(text):
    return "".join(f"<p>{esc(line)}</p>" for line in text.split("\n"))


ICON = {
    "arrow": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "wa": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.8-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.5-.3Z"/></svg>',
    "phone": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M6.6 3h2.6l1.4 4.2-2 1.3a12 12 0 0 0 6.9 6.9l1.3-2L21 14.8v2.6A2.6 2.6 0 0 1 18.4 20 15.4 15.4 0 0 1 4 5.6 2.6 2.6 0 0 1 6.6 3Z" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "pin": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="9.5" r="2.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "mail": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m3.5 6 8.5 7 8.5-7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "star": '<svg viewBox="0 0 24 24" aria-hidden="true" class="star"><path fill="currentColor" d="m12 2.8 2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9L12 2.8Z"/></svg>',
    "prev": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "next": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
    "close": '<svg viewBox="0 0 24 24" aria-hidden="true" class="ico"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
}


# ------------------------------------------------------------------ chrome

def head(path, title, desc, og_img, jsonld=None):
    P = pre(path)
    canonical = f"{C.SITE}/{path}"
    ld = ""
    if jsonld:
        ld = f'<script type="application/ld+json">{json.dumps(jsonld, ensure_ascii=False)}</script>'
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Le Michel Salon">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{canonical}">
<meta property="og:image" content="{esc(og_img)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#F8F6F2">
<link rel="icon" href="{C.BRAND['favicon32']}" sizes="32x32">
<link rel="icon" href="{C.BRAND['favicon192']}" sizes="192x192">
<link rel="apple-touch-icon" href="{C.BRAND['apple_icon']}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,400&family=Manrope:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{P}assets/css/style.css?v={VERSION}">
{ld}
</head>"""


def header(path, overlay=False):
    P = pre(path)
    links = []
    svc_paths = {f"{c['slug']}/" for c in C.SERVICE_CATS}
    for label, href in NAV:
        on = (href == path) or (href and path.startswith(href)) or (label == "Services" and path in svc_paths) \
            or (label == "Branches" and any(path == b["path"] for b in C.BRANCHES))
        cur = ' aria-current="page"' if on else ""
        if label == "Services":
            sub = "".join(
                f'<li><a href="{P}{c["slug"]}/">{esc(c["card_title"])}</a></li>' for c in C.SERVICE_CATS)
            links.append(
                f'<li class="has-sub"><a href="{P}{href}"{cur}>{label}</a>'
                f'<ul class="sub" aria-label="Services">{sub}</ul></li>')
        else:
            links.append(f'<li><a href="{P}{href}"{cur}>{label}</a></li>')
    cls = "site-header is-overlay" if overlay else "site-header"
    return f"""
<a class="skip" href="#main">Skip to content</a>
<header class="{cls}" data-header>
  <div class="bar">
    <a class="brand" href="{P}" aria-label="Le Michel Salon, home">
      <img class="logo logo-dark" src="{C.BRAND['logo_dark']}" alt="Le Michel Salon" width="666" height="375">
      <img class="logo logo-light" src="{C.BRAND['logo_light']}" alt="" width="666" height="375" aria-hidden="true">
    </a>
    <nav class="nav" id="site-nav" aria-label="Main">
      <ul>{''.join(links)}</ul>
      <a class="nav-phone" href="{C.BRAND['phone_href']}">{ICON['phone']}<span>{C.BRAND['phone']}</span></a>
    </nav>
    <button class="btn btn-solid btn-book" type="button" data-book>Book now</button>
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav" data-menu>
      <span class="sr">Menu</span><span class="bars" aria-hidden="true"></span>
    </button>
  </div>
</header>"""


def booking_dialog():
    rows = []
    for b in C.BRANCHES:
        phone = (f'<a class="link" href="{b["phone_href"]}">{ICON["phone"]}{esc(b["phone"])}</a>'
                 if b["phone"] else "")
        rows.append(f"""
      <li class="book-row">
        <div>
          <p class="book-name">{esc(b['name'])}</p>
          <p class="book-addr">{esc(b['address'])}</p>
        </div>
        <div class="book-actions">
          <a class="btn btn-solid btn-sm" href="{b['book_wa']}" target="_blank" rel="noopener">{ICON['wa']}Book on WhatsApp</a>
          {phone}
        </div>
      </li>""")
    return f"""
<dialog class="book-dialog" id="book-dialog" aria-labelledby="book-title">
  <form method="dialog" class="dialog-close"><button aria-label="Close">{ICON['close']}</button></form>
  <p class="kicker">Reservations</p>
  <h2 id="book-title">Book an appointment</h2>
  <p class="muted">Choose your nearest salon. Each branch takes bookings directly on WhatsApp.</p>
  <ul class="book-list">{''.join(rows)}</ul>
</dialog>"""


def whatsapp_widget():
    return f"""
<div class="wa" data-wa>
  <div class="wa-panel" id="wa-panel" role="dialog" aria-labelledby="wa-title" hidden>
    <div class="wa-head">
      <p id="wa-title">Hello!</p>
      <p>Click one of our contacts below to chat on WhatsApp</p>
      <button class="wa-x" type="button" aria-label="Close chat" data-wa-close>{ICON['close']}</button>
    </div>
    <a class="wa-contact" href="https://api.whatsapp.com/send?phone={C.BRAND['whatsapp']}" target="_blank" rel="noopener">
      <img src="{C.BRAND['monogram']}" alt="" width="44" height="44">
      <span><small>Support</small><strong>Le Michel Salon</strong><small>For more information chat with us</small></span>
    </a>
  </div>
  <button class="wa-btn" type="button" aria-expanded="false" aria-controls="wa-panel" aria-label="Chat with us on WhatsApp" data-wa-toggle>{ICON['wa']}</button>
</div>"""


def footer(path):
    P = pre(path)
    svc = "".join(f'<li><a href="{P}{c["slug"]}/">{esc(c["card_title"])}</a></li>' for c in C.SERVICE_CATS)
    br = "".join(f'<li><a href="{P}{b["path"]}">{esc(b["short"])}</a></li>' for b in C.BRANCHES)
    return f"""
<footer class="site-footer">
  <div class="wrap foot-grid">
    <div class="foot-brand">
      <img src="{C.BRAND['logo_light']}" alt="Le Michel Salon" width="666" height="375" loading="lazy">
      <p>{esc(C.BRAND['newsletter_line'])}</p>
    </div>
    <div>
      <h2 class="foot-h">Services</h2>
      <ul>{svc}<li><a href="{P}services/">All services</a></li></ul>
    </div>
    <div>
      <h2 class="foot-h">Branches</h2>
      <ul>{br}<li><a href="{P}branch-locations/">All locations</a></li></ul>
    </div>
    <div>
      <h2 class="foot-h">Contact</h2>
      <ul class="foot-contact">
        <li>E: <a href="{C.BRAND['email_href']}">{C.BRAND['email']}</a></li>
        <li>A: {C.BRAND['address']}</li>
        <li>T: <a href="{C.BRAND['phone_href']}">{C.BRAND['phone']}</a></li>
        <li><a href="https://api.whatsapp.com/send?phone={C.BRAND['whatsapp']}" target="_blank" rel="noopener">WhatsApp</a></li>
      </ul>
    </div>
  </div>
  <div class="wrap foot-base">
    <p>All rights reserved Le Michel Salon 2022</p>
    <ul class="foot-links">
      <li><a href="{P}about-us/">About Us</a></li><li><a href="{P}about/gallery/">Gallery</a></li>
      <li><a href="{P}about/blog/">Blog</a></li><li><a href="{P}contact/">Contact Us</a></li>
    </ul>
  </div>
</footer>"""


def page(path, title, desc, og_img, body, overlay=False, jsonld=None):
    P = pre(path)
    html = (head(path, title, desc, og_img, jsonld)
            + f'\n<body class="{"has-overlay" if overlay else ""}">'
            + header(path, overlay)
            + f'\n<main id="main">{body}</main>'
            + footer(path) + booking_dialog() + whatsapp_widget()
            + f'\n<script src="{P}assets/js/main.js?v={VERSION}" defer></script>\n</body>\n</html>\n')
    out = os.path.join(ROOT, path, "index.html")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)


def page_hero(title, img_src, kicker=None, text=None, crumbs=None, P=""):
    k = f'<p class="kicker">{esc(kicker)}</p>' if kicker else ""
    t = f'<p class="lede">{esc(text)}</p>' if text else ""
    bc = ""
    if crumbs:
        items = "".join(f'<li><a href="{P}{h}">{esc(l)}</a></li>' for l, h in crumbs)
        bc = f'<nav aria-label="Breadcrumb"><ol class="crumbs">{items}<li aria-current="page">{esc(title)}</li></ol></nav>'
    return f"""
<section class="page-hero">
  {img(img_src, "", "page-hero-img", eager=True)}
  <div class="wrap page-hero-inner">
    {bc}{k}
    <h1>{esc(title)}</h1>
    {t}
  </div>
</section>"""


def contact_form(P, idp="cf"):
    # Field names mirror the original Contact Form 7 form so it can be
    # re-wired to WordPress (form id 2306) without changes.
    return f"""
<form class="form" data-contact-form novalidate>
  <input type="hidden" name="_wpcf7" value="{C.CF7_ID}">
  <div class="field"><label for="{idp}-name">Your name</label><input id="{idp}-name" name="your-name" autocomplete="name" required></div>
  <div class="field"><label for="{idp}-email">Your email</label><input id="{idp}-email" name="your-email" type="email" autocomplete="email" required></div>
  <div class="field field-full"><label for="{idp}-subject">Subject</label><input id="{idp}-subject" name="your-subject"></div>
  <div class="field field-full"><label for="{idp}-message">Your message <span class="opt">(optional)</span></label><textarea id="{idp}-message" name="your-message" rows="4"></textarea></div>
  <div class="field-full form-foot">
    <button class="btn btn-solid" type="submit">Send message</button>
    <p class="form-status" role="status" aria-live="polite"></p>
  </div>
</form>"""


def stars(n):
    return f'<span class="stars" role="img" aria-label="{n} out of 5 stars">{ICON["star"] * n}</span>'


def reviews_block(P):
    cards = []
    for name, date, rating, text, avatar in C.REVIEWS:
        cards.append(f"""
      <li class="review">
        {stars(rating)}
        <blockquote>{para(text)}</blockquote>
        <footer>
          <span class="avatar" aria-hidden="true">{esc(name[:1].upper())}<img src="{avatar}" alt="" width="40" height="40" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"></span>
          <span><strong>{esc(name)}</strong><small>{esc(date)}</small></span>
        </footer>
      </li>""")
    s = C.REVIEWS_SUMMARY
    r = C.RECOGNITION
    return f"""
<section class="section reviews" aria-labelledby="reviews-title">
  <div class="wrap">
    <div class="reviews-head">
      <div>
        <p class="kicker">Client reviews</p>
        <h2 id="reviews-title">Kind words from our guests</h2>
      </div>
      <div class="rating-summary">
        <p class="g-src">Google reviews<img src="{s['google_logo']}" alt="" width="72" height="24" loading="lazy" onerror="this.remove()"></p>
        <p><strong>{s['label']}</strong> {stars(5)}</p>
        <p class="muted">Based on {s['count']} reviews</p>
      </div>
    </div>
    <div class="carousel" data-carousel>
      <ul class="track" tabindex="0" aria-label="Reviews, scroll horizontally">{''.join(cards)}</ul>
      <div class="carousel-ctrl">
        <button type="button" class="round" data-prev aria-label="Previous reviews">{ICON['prev']}</button>
        <button type="button" class="round" data-next aria-label="Next reviews">{ICON['next']}</button>
      </div>
    </div>
    <a class="recognised" href="{r['href']}" target="_blank" rel="noopener">
      <img src="{r['img']}" alt="{esc(r['alt'])}" width="96" height="96" loading="lazy">
      <span>{esc(r['title'])} <strong>Dubai’s Best</strong> — best hair salons in Dubai</span>
    </a>
  </div>
</section>"""


def gallery_grid(P, items, limit=None, lightbox_group="g"):
    out = []
    for i, src in enumerate(items[:limit] if limit else items):
        out.append(f"""<li><a href="{src}" data-lightbox="{lightbox_group}" aria-label="Open image {i + 1} of {len(items)}">{img(src, f"Le Michel Salon gallery image {i + 1}")}</a></li>""")
    return "".join(out)


def org_jsonld():
    return {
        "@context": "https://schema.org",
        "@type": "HairSalon",
        "name": "Le Michel Salon",
        "url": C.SITE + "/",
        "logo": C.BRAND["logo_dark"],
        "image": C.HERO_SLIDES[0]["img"],
        "email": "info@lemichelsalons.com",
        "telephone": "+971504055147",
        "foundingDate": "2007-02",
        "founder": {"@type": "Person", "name": "Michel Habib"},
        "aggregateRating": {"@type": "AggregateRating", "ratingValue": "5", "reviewCount": str(C.REVIEWS_SUMMARY["count"])},
        "department": [branch_jsonld(b) for b in C.BRANCHES],
    }


def branch_jsonld(b):
    d = {
        "@type": "BeautySalon",
        "name": f"Le Michel Salon – {b['short']}",
        "url": f"{C.SITE}/{b['path']}",
        "image": b["card_img"],
        "address": {"@type": "PostalAddress", "streetAddress": b["address"], "addressLocality": "Dubai", "addressCountry": "AE"},
        "geo": {"@type": "GeoCoordinates", "latitude": b["geo"][0], "longitude": b["geo"][1]},
        "hasMap": b["directions"],
    }
    if b["phone"]:
        d["telephone"] = b["phone_href"].replace("tel:", "")
    return d


def service_card(P, c, heading="h3"):
    return f"""
<li class="svc-card">
  <a href="{P}{c['slug']}/">
    <span class="frame">{img(c['card_img'], c['card_title'])}</span>
    <{heading}>{esc(c['card_title'])}</{heading}>
    <p>{esc(c['summary'])}</p>
    <span class="more">Discover {ICON['arrow']}</span>
  </a>
</li>"""


def branch_card(P, b, i):
    phone = (f'<li><a href="{b["phone_href"]}">{ICON["phone"]}{esc(b["phone"])}</a></li>' if b["phone"] else "")
    return f"""
<article class="branch {'flip' if i % 2 else ''}">
  <a class="branch-img" href="{P}{b['path']}" tabindex="-1" aria-hidden="true">{img(b['card_img'], '')}</a>
  <div class="branch-body">
    <h3><a href="{P}{b['path']}">{esc(b['name'])}</a></h3>
    <p class="addr">{ICON['pin']}<span>{esc(b['address'])}</span></p>
    <p>{esc(b['blurb'])}</p>
    <ul class="branch-links">
      {phone}
      <li><a href="{b['directions']}" target="_blank" rel="noopener">{ICON['pin']}Directions</a></li>
      <li><a href="{b['book_wa']}" target="_blank" rel="noopener">{ICON['wa']}Book on WhatsApp</a></li>
    </ul>
    <a class="btn btn-line" href="{P}{b['path']}">View services</a>
  </div>
</article>"""


# ------------------------------------------------------------------ pages

def build_home():
    path, P = "", ""
    slides = []
    for i, s in enumerate(C.HERO_SLIDES):
        slides.append(f"""
    <figure class="slide{' is-active' if i == 0 else ''}" data-slide>
      {img(s['img'], '', eager=(i == 0))}
    </figure>""")
    captions = []
    for i, s in enumerate(C.HERO_SLIDES):
        tag = "h1" if i == 0 else "p"
        captions.append(f"""
      <div class="cap{' is-active' if i == 0 else ''}" data-cap aria-hidden="{'false' if i == 0 else 'true'}">
        <p class="cap-sub">{esc(s['sub'])}</p>
        <{tag} class="cap-title">{esc(s['title'])}</{tag}>
      </div>""")
    dots = "".join(
        f'<button type="button" class="dot{" is-active" if i == 0 else ""}" data-dot="{i}" aria-label="Show slide {i + 1}: {esc(s["title"])}"><span></span></button>'
        for i, s in enumerate(C.HERO_SLIDES))
    H = C.HOME
    counters = "".join(f'<li><strong>{esc(n)}</strong><span>{esc(l)}</span></li>' for n, l in H["counters"])
    pillars = "".join(f'<li><h3>{esc(t)}</h3><p>{esc(d)}</p></li>' for t, d in H["pillars"])
    svc = "".join(service_card(P, c) for c in C.SERVICE_CATS)
    branches = "".join(branch_card(P, b, i) for i, b in enumerate(C.BRANCHES))
    brands = []
    for name, logo, href in C.BRANDS:
        inner = f'<img src="{logo}" alt="{esc(name)}" width="135" height="55" loading="lazy">'
        if href:
            inner = f'<a href="{href}" target="_blank" rel="noopener">{inner}</a>'
        brands.append(f"<li>{inner}</li>")
    focus = "".join(f"<p>{esc(t)}</p>" for t in H["focus"])
    book_btns = "".join(
        f'<li><a href="{b["book_wa"]}" target="_blank" rel="noopener"><span>{esc(b["short"])}</span>{ICON["arrow"]}</a></li>'
        for b in C.BRANCHES)

    body = f"""
<section class="hero" data-hero aria-roledescription="carousel" aria-label="Le Michel Salon">
  <div class="slides">{''.join(slides)}</div>
  <div class="hero-shade" aria-hidden="true"></div>
  <div class="wrap hero-inner">
    <div class="caps" aria-live="polite">{''.join(captions)}</div>
    <p class="hero-lede">Hair, nails, skin and brows by Dubai’s team of experts since 2007, across four hotel salons.</p>
    <div class="hero-actions">
      <button class="btn btn-light" type="button" data-book>Book an appointment</button>
      <a class="btn btn-ghost-light" href="services/">Explore the salon</a>
    </div>
    <div class="dots" role="group" aria-label="Choose slide">{dots}</div>
  </div>
</section>

<section class="section intro" aria-labelledby="intro-title">
  <div class="wrap intro-grid">
    <figure class="intro-img">{img(H['intro_img'], 'Stylist at Le Michel Salon finishing a client’s waves')}</figure>
    <div class="intro-copy">
      <p class="kicker">Le Michel</p>
      <h2 id="intro-title">{esc(H['intro_title'])}</h2>
      <p class="lede">{esc(H['intro_text'])}</p>
      <button class="btn btn-solid" type="button" data-book>Book now</button>
      <ul class="counters">{counters}</ul>
    </div>
  </div>
</section>

<section class="section who" aria-labelledby="who-title">
  <div class="wrap">
    <div class="who-head">
      <p class="kicker">{esc(H['who_kicker'])}</p>
      <h2 id="who-title">{esc(H['who_title'])}</h2>
      <a class="link-arrow" href="contact/">Contact us {ICON['arrow']}</a>
    </div>
    <ol class="pillars">{pillars}</ol>
  </div>
</section>

<section class="section services-preview" aria-labelledby="svc-title">
  <div class="wrap">
    <div class="section-head">
      <h2 id="svc-title">Our services</h2>
      <a class="link-arrow" href="services/">View all services {ICON['arrow']}</a>
    </div>
    <ul class="svc-grid">{svc}</ul>
  </div>
</section>

<section class="section about-home" aria-labelledby="about-title">
  <div class="wrap about-grid">
    <div class="about-imgs">
      <figure class="a1">{img(H['about_imgs'][0], 'Hair artistry at Le Michel Salon')}</figure>
      <figure class="a2">{img(H['about_imgs'][1], 'Styling tools on a salon tray')}</figure>
    </div>
    <div class="about-copy">
      <p class="kicker">About us · Since 2007</p>
      <h2 id="about-title">One of Dubai’s leading salons</h2>
      <p class="lede">{esc(C.ABOUT_P1)}</p>
      <p>{esc(C.ABOUT_P1b)}</p>
      <p>{esc(C.ABOUT_P2)}</p>
      <div class="focus">
        <h3>{esc(H['focus_title'])}</h3>
        {focus}
      </div>
      <a class="btn btn-line" href="about-us/">Our story</a>
    </div>
  </div>
</section>

<section class="section branches-home" aria-labelledby="branches-title">
  <div class="wrap">
    <div class="section-head">
      <h2 id="branches-title">Four salons across Dubai</h2>
      <a class="link-arrow" href="branch-locations/">All locations {ICON['arrow']}</a>
    </div>
    <div class="branch-list">{branches}</div>
  </div>
</section>

<section class="section brands" aria-labelledby="brands-title">
  <div class="wrap">
    <h2 id="brands-title" class="center">{esc(H['products_title'])}</h2>
    <ul class="brand-row">{''.join(brands)}</ul>
  </div>
</section>

{reviews_block(P)}

<section class="section gallery-home" aria-labelledby="gal-title">
  <div class="wrap">
    <div class="section-head">
      <h2 id="gal-title">Gallery</h2>
      <a class="link-arrow" href="about/gallery/">View the gallery {ICON['arrow']}</a>
    </div>
    <ul class="gal-grid gal-preview">{gallery_grid(P, C.GALLERY, 6, 'home')}</ul>
  </div>
</section>

<section class="book-cta" aria-labelledby="cta-title">
  {img(H['contact_bg'], '', 'book-cta-bg')}
  <div class="wrap book-cta-grid">
    <div class="book-cta-copy">
      <p class="kicker">Reservations</p>
      <h2 id="cta-title">Your chair is waiting</h2>
      <p>Book directly with the salon nearest you on WhatsApp.</p>
      <ul class="cta-branches">{book_btns}</ul>
    </div>
    <div class="book-cta-form">
      <h2 class="h3">{esc(H['contact_title'])}</h2>
      {contact_form(P, 'home')}
    </div>
  </div>
</section>"""
    page(path, "Le Michel Salon | Luxury Hair & Beauty Salon in Dubai",
         "Le Michel Salon, est. 2007: hair, nail, facial, waxing and eyebrow services by expert stylists at four Dubai hotel salons – Majestic, Bonnington JLT, Dubai EDITION and Radisson Palm Jumeirah.",
         C.HERO_SLIDES[0]["img"], body, overlay=True, jsonld=org_jsonld())


def build_about():
    path = "about-us/"
    P = pre(path)
    A = C.ABOUT_PAGE
    standards = "".join(f"""
      <li>
        <figure>{img(src, title)}</figure>
        <h3>{esc(title)}</h3>
        <p>{esc(text)}</p>
      </li>""" for src, title, text in A["standards"])
    body = page_hero("About Us", A["hero"], "Le Michel Salon", "Who we are", crumbs=[("Home", "")], P=P) + f"""
<section class="section story" aria-labelledby="story-title">
  <div class="wrap story-grid">
    <div class="story-year" aria-hidden="true">2007</div>
    <div class="story-copy">
      <h2 id="story-title">Who we are</h2>
      <p class="lede">{esc(C.ABOUT_P1)}</p>
      <p>{esc(C.ABOUT_P1b)}</p>
    </div>
  </div>
</section>

<section class="section founder" aria-labelledby="founder-title">
  {img(A['who_bg'], '', 'section-bg')}
  <div class="wrap narrow center">
    <p class="kicker">Our founder</p>
    <h2 id="founder-title">Led by {esc(C.BRAND['owner'])}</h2>
    <p class="lede">{esc(C.ABOUT_P2)}</p>
  </div>
</section>

<section class="section dark team" aria-labelledby="team-title">
  {img(A['luxury_bg'], '', 'section-bg')}
  <div class="wrap">
    <div class="team-head">
      <p class="kicker">{esc(A['team_kicker'])}</p>
      <h2 id="team-title">{esc(A['team_title'])}</h2>
      <p class="lede">{esc(A['team_text'])}</p>
    </div>
    <ul class="standards">{standards}</ul>
  </div>
</section>

<section class="section philosophy" aria-labelledby="focus-title">
  <div class="wrap narrow">
    <h2 id="focus-title">{esc(C.HOME['focus_title'])}</h2>
    {''.join(f'<p class="lede">{esc(t)}</p>' if i == 0 else f'<p>{esc(t)}</p>' for i, t in enumerate(C.HOME['focus']))}
  </div>
</section>

<section class="split flip product" aria-labelledby="product-title">
  <figure class="split-img contain">{img(A['product_img'], 'Schwarzkopf Professional products at Le Michel Salon')}</figure>
  <div class="split-copy">
    <img class="product-logo" src="{A['product_logo']}" alt="Schwarzkopf" width="240" height="121" loading="lazy">
    <h2 id="product-title" class="sr">Our products: Schwarzkopf</h2>
    <p>{esc(A['product_text'])}</p>
  </div>
</section>

<section class="section cta-band">
  <div class="wrap cta-band-inner">
    <h2>Experience Le Michel</h2>
    <div class="hero-actions">
      <button class="btn btn-solid" type="button" data-book>Book an appointment</button>
      <a class="btn btn-line" href="{P}branch-locations/">Find a branch</a>
    </div>
  </div>
</section>"""
    page(path, "About Us | Le Michel Salon Dubai",
         "Since February 2007, Le Michel Salon has grown into one of Dubai’s leading salons under the leadership of owner Mr. Michel Habib – hair care, skin care, body care and nails.",
         A["hero"], body)


def build_services():
    path = "services/"
    P = pre(path)
    chips = "".join(f'<li><a href="#{c["slug"]}">{esc(c["name"])}</a></li>' for c in C.SERVICE_CATS)
    chips += '<li><a href="#branch-menus">Menus by branch</a></li>'
    cats = []
    for c in C.SERVICE_CATS:
        items = "".join(f"""
        <li class="svc-item">
          <figure>{img(src, name)}</figure>
          <div>
            <h4>{esc(name)}</h4>
            <p>{esc(desc)}</p>
          </div>
        </li>""" for name, desc, src in c["items"])
        trio = "".join(f'<li><h4>{esc(t)}</h4><p>{esc(d)}</p></li>' for t, d in c["trio"])
        cats.append(f"""
  <section class="svc-cat" id="{c['slug']}" aria-labelledby="{c['slug']}-h">
    <div class="svc-cat-head">
      <figure>{img(c['card_img'], c['card_title'])}</figure>
      <div>
        <h2 id="{c['slug']}-h">{esc(c['card_title'])}</h2>
        <p class="lede">{esc(c['summary'])}</p>
        <ul class="trio small">{trio}</ul>
        <div class="row-actions">
          <button class="btn btn-solid btn-sm" type="button" data-book>Book {esc(c['name'].lower())}</button>
          <a class="link-arrow" href="{P}{c['slug']}/">{esc(c['name'])} page {ICON['arrow']}</a>
        </div>
      </div>
    </div>
    <ul class="svc-items">{items}</ul>
  </section>""")
    menus = "".join(f"""
      <li><a href="{P}{b['path']}"><span>{esc(b['name'])}</span><small>{esc(', '.join(m[0] for m in b['menus']))}</small>{ICON['arrow']}</a></li>"""
                    for b in C.BRANCHES)
    body = page_hero("Services", C.SERVICE_CATS[0]["hero"], "Le Michel Salon",
                     "Everything you can do at the Le Michel Salon", crumbs=[("Home", "")], P=P) + f"""
<nav class="chips" aria-label="Service categories"><div class="wrap"><ul>{chips}</ul></div></nav>
<div class="wrap svc-cats">{''.join(cats)}</div>
<section class="section branch-menus" id="branch-menus" aria-labelledby="bm-title">
  <div class="wrap">
    <h2 id="bm-title">Full menus by branch</h2>
    <p class="muted">Each salon publishes its own complete service menu, including the colour menu.</p>
    <ul class="menu-links">{menus}</ul>
  </div>
</section>"""
    page(path, "Services | Hair, Nails, Facial, Waxing & Eyebrows | Le Michel Salon",
         "Hair cuts and colouring, manicure and pedicure, gel and acrylic nails, facials, waxing, eyebrow lamination and threading at Le Michel Salon, Dubai.",
         C.SERVICE_CATS[0]["card_img"], body)


def build_service_pages():
    for idx, c in enumerate(C.SERVICE_CATS):
        path = f"{c['slug']}/"
        P = pre(path)
        trio = "".join(f'<li><h2 class="h4">{esc(t)}</h2><p>{esc(d)}</p></li>' for t, d in c["trio"])
        items = "".join(f"""
    <li class="svc-feature {'flip' if i % 2 else ''}">
      <figure>{img(src, name)}</figure>
      <div>
        <h3>{esc(name)}</h3>
        <p>{esc(desc)}</p>
        <button class="btn btn-line btn-sm" type="button" data-book>Book {esc(name.lower())}</button>
      </div>
    </li>""" for i, (name, desc, src) in enumerate(c["items"]))
        quote = f'<blockquote class="pull">{esc(c["quote"])}</blockquote>' if c["quote"] else ""
        others = "".join(service_card(P, o, "h3") for o in C.SERVICE_CATS if o is not c)
        title_map = {"hair": "Hair", "nail": "Nail treatment", "facial": "Facial", "waxing": "Waxing", "eyebrow": "Eyebrow"}
        body = page_hero(title_map[c["slug"]], c["hero"], "Le Michel Salon", None,
                         crumbs=[("Home", ""), ("Services", "services/")], P=P) + f"""
<section class="section svc-intro" aria-labelledby="svc-intro-h">
  <div class="wrap">
    <div class="svc-intro-head">
      <h2 id="svc-intro-h">Everything you can do at the Le Michel Salon</h2>
      {quote}
      <a class="link-arrow" href="{P}branch-locations/">View location {ICON['arrow']}</a>
    </div>
    <ul class="trio">{trio}</ul>
  </div>
</section>
<section class="section" aria-label="{esc(c['name'])} services">
  <ul class="wrap svc-features">{items}</ul>
</section>
<section class="section cta-band">
  <div class="wrap cta-band-inner">
    <h2>Ready when you are</h2>
    <div class="hero-actions">
      <button class="btn btn-solid" type="button" data-book>Book an appointment</button>
      <a class="btn btn-line" href="{P}branch-locations/">View location</a>
    </div>
  </div>
</section>
<section class="section more-svc" aria-labelledby="more-h">
  <div class="wrap">
    <h2 id="more-h">More services</h2>
    <ul class="svc-grid four">{others}</ul>
  </div>
</section>"""
        page(path, f"{title_map[c['slug']]} | Le Michel Salon Dubai",
             f"{title_map[c['slug']]} at Le Michel Salon Dubai: {c['summary']}.", c["card_img"], body)


def build_branches():
    path = "branch-locations/"
    P = pre(path)
    cards = "".join(branch_card(P, b, i) for i, b in enumerate(C.BRANCHES))
    body = page_hero("Branches", C.PAGE_HEROES["branches"], "Le Michel Salon", C.BRANCHES_INTRO,
                     crumbs=[("Home", "")], P=P) + f"""
<section class="section" aria-label="Our branches">
  <div class="wrap branch-list">{cards}</div>
</section>"""
    page(path, "Branch Locations | Le Michel Salon Dubai",
         "Visit Le Michel Salon at the Majestic Hotel Bur Dubai, Bonnington Hotel JLT, Dubai EDITION Downtown and Radisson Beach Resort Palm Jumeirah.",
         C.BRANCHES[0]["card_img"], body)


def build_branch_pages():
    for b in C.BRANCHES:
        path = b["path"]
        P = pre(path)
        tabs, panels = [], []
        for i, (label, items) in enumerate(b["menus"]):
            tid = f"tab-{i}"
            tabs.append(f'<button role="tab" id="{tid}" aria-controls="panel-{i}" aria-selected="{"true" if i == 0 else "false"}" tabindex="{0 if i == 0 else -1}">{esc(label)}</button>')
            lis = "".join(f"<li>{esc(x)}</li>" for x in items)
            panels.append(f'<div role="tabpanel" id="panel-{i}" aria-labelledby="{tid}" tabindex="0"{"" if i == 0 else " hidden"}><ul class="menu-list">{lis}</ul></div>')
        colors = "".join(f"""
      <li class="color-card">
        <figure>{img(cm['img'], cm['name'])}</figure>
        <h3>{esc(cm['name'])}</h3>
        <p>{esc(cm['text'])}</p>
        <dl>
          <div><dt>Commitment</dt><dd>{esc(cm['commitment'])}</dd></div>
          <div><dt>Service time</dt><dd>{esc(cm['time'])}</dd></div>
          <div><dt>Great for</dt><dd>{esc(cm['great'])}</dd></div>
        </dl>
      </li>""" for cm in C.COLOR_MENU)
        phone = (f'<li><a href="{b["phone_href"]}">{ICON["phone"]}{esc(b["phone"])}</a></li>' if b["phone"] else "")
        title = b.get("page_title", b["name"])
        approach = "".join(f"<p>{esc(t)}</p>" for t in C.BRANCH_APPROACH)
        body = page_hero(title, b["hero"], "Le Michel Salon", b["address"],
                         crumbs=[("Home", ""), ("Branches", "branch-locations/")], P=P) + f"""
<section class="section branch-detail" aria-labelledby="bd-h">
  <div class="wrap bd-grid">
    <div class="bd-copy">
      <h2 id="bd-h">{esc(C.BRANCH_APPROACH_TITLE)}</h2>
      {approach}
      <p>{esc(b['blurb'])}</p>
    </div>
    <aside class="bd-card" aria-label="Visit this branch">
      <h3>Visit {esc(b['short'])}</h3>
      <p class="addr">{ICON['pin']}<span>{esc(b['address'])}</span></p>
      <ul class="branch-links col">
        {phone}
        <li><a href="{b['directions']}" target="_blank" rel="noopener">{ICON['pin']}Get directions</a></li>
      </ul>
      <a class="btn btn-solid" href="{b['book_wa']}" target="_blank" rel="noopener">{ICON['wa']}Book now</a>
    </aside>
  </div>
</section>
<section class="section menu" aria-labelledby="menu-h">
  <div class="wrap">
    <h2 id="menu-h">Services</h2>
    <div class="tabs" data-tabs>
      <div role="tablist" aria-label="Service menu">{''.join(tabs)}</div>
      {''.join(panels)}
    </div>
  </div>
</section>
<section class="section colour" aria-labelledby="color-h">
  <div class="wrap">
    <h2 id="color-h">Color menu</h2>
    <ul class="color-grid">{colors}</ul>
    <p class="muted small">{esc(C.COLOR_NOTE)}</p>
  </div>
</section>
<section class="map-wrap" aria-label="Map">
  <iframe src="{b['map_embed']}" title="Map of Le Michel Salon {esc(b['short'])}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
</section>
<section class="section cta-band">
  <div class="wrap cta-band-inner">
    <h2>Book at {esc(b['short'])}</h2>
    <div class="hero-actions">
      <a class="btn btn-solid" href="{b['book_wa']}" target="_blank" rel="noopener">{ICON['wa']}Book now</a>
      <a class="btn btn-line" href="{P}branch-locations/">Other branches</a>
    </div>
  </div>
</section>"""
        ld = dict(branch_jsonld(b), **{"@context": "https://schema.org"})
        page(path, f"{title} | Le Michel Salon Dubai",
             f"Le Michel Salon at {b['address']}. Hair, nail{', waxing, threading and facial' if len(b['menus']) > 2 else ''} services. Book on WhatsApp.",
             b["card_img"], body, jsonld=ld)


def build_gallery():
    path = "about/gallery/"
    P = pre(path)
    body = page_hero("Gallery", C.GALLERY[0], "Le Michel Salon", None, crumbs=[("Home", "")], P=P) + f"""
<section class="section" aria-label="Gallery">
  <div class="wrap">
    <ul class="gal-grid gal-full">{gallery_grid(P, C.GALLERY, None, 'gallery')}</ul>
  </div>
</section>"""
    page(path, "Gallery | Le Michel Salon Dubai",
         "Hair colour, cuts and styling inspiration from Le Michel Salon, Dubai.", C.GALLERY[0], body)


def build_blog():
    path = "about/blog/"
    P = pre(path)
    posts = []
    for p in C.BLOG:
        if p.get("gallery"):
            media = '<div class="post-gallery">' + "".join(img(s, "") for s in p["gallery"]) + "</div>"
        elif p.get("video"):
            media = f'<div class="ratio"><iframe src="{p["video"]}" title="{esc(p["title"])} (video)" loading="lazy" allow="fullscreen; picture-in-picture" allowfullscreen></iframe></div>'
        elif p.get("audio"):
            media = f'<iframe class="audio" src="{p["audio"]}" title="{esc(p["title"])} (audio)" loading="lazy"></iframe>'
        else:
            media = f'<a href="{p["url"]}" tabindex="-1" aria-hidden="true">{img(p["img"], "")}</a>'
        quote = ""
        if p.get("quote"):
            quote = f'<blockquote class="pull small"><p>{esc(p["quote"][0])}</p><cite>{esc(p["quote"][1])}</cite></blockquote>'
            if p.get("img"):
                media = f'<a href="{p["url"]}" tabindex="-1" aria-hidden="true">{img(p["img"], "")}</a>'
        posts.append(f"""
    <article class="post">
      <div class="post-media">{media}</div>
      <div class="post-body">
        <p class="post-meta"><span>{esc(p['cat'])}</span><time>{esc(p['date'])}</time></p>
        <h2><a href="{p['url']}">{esc(p['title'])}</a></h2>
        {quote}
        <p>{esc(p['excerpt'])}</p>
        <a class="link-arrow" href="{p['url']}">Read article {ICON['arrow']}</a>
      </div>
    </article>""")
    recent = "".join(f'<li><a href="{p["url"]}">{img(t, "")}<span>{esc(p["title"])}</span></a></li>'
                     for p, t in zip(C.BLOG[:5], C.BLOG_THUMBS))
    cats = "".join(f"<li>{esc(c)}</li>" for c in C.BLOG_CATEGORIES)
    body = page_hero("Our blog", C.PAGE_HEROES["blog"], "Le Michel Salon", None, crumbs=[("Home", "")], P=P) + f"""
<section class="section">
  <div class="wrap blog-grid">
    <div class="post-list">{''.join(posts)}
      <a class="btn btn-line" href="{C.BLOG_OLDER}">Older posts</a>
    </div>
    <aside class="blog-side" aria-label="Blog sidebar">
      <h2 class="h4">Recent posts</h2>
      <ul class="recent">{recent}</ul>
      <h2 class="h4">Categories</h2>
      <ul class="cats">{cats}</ul>
    </aside>
  </div>
</section>"""
    page(path, "Blog | Le Michel Salon Dubai", "Hair care tips, styling ideas and product notes from Le Michel Salon.",
         C.PAGE_HEROES["blog"], body)


def build_contact():
    path = "contact/"
    P = pre(path)
    rows = []
    for b in C.BRANCHES:
        label, addr = C.CONTACT_BRANCH_LABELS[b["key"]]
        phone = f'<a href="{b["phone_href"]}">{ICON["phone"]}{esc(b["phone"])}</a>' if b["phone"] else ""
        rows.append(f"""
      <li class="contact-branch">
        <div class="cb-map"><iframe src="{b['map_embed']}" title="Map of {esc(label)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div>
        <h3>{esc(label)}</h3>
        <p>{esc(addr)}</p>
        <p class="cb-links">{phone}<a href="{b['directions']}" target="_blank" rel="noopener">{ICON['pin']}Directions</a><a href="{b['book_wa']}" target="_blank" rel="noopener">{ICON['wa']}WhatsApp</a></p>
      </li>""")
    body = page_hero("Contact Us", C.PAGE_HEROES["contact"], "Le Michel Salon", None, crumbs=[("Home", "")], P=P) + f"""
<section class="section">
  <div class="wrap contact-grid">
    <div class="contact-info">
      <h2>Get in touch</h2>
      <p class="lede">{esc(C.BRAND['community_line'])}</p>
      <ul class="contact-lines">
        <li>{ICON['mail']}<a href="{C.BRAND['email_href']}">{C.BRAND['email']}</a></li>
        <li>{ICON['phone']}<a href="{C.BRAND['phone_href']}">{C.BRAND['phone']}</a></li>
        <li>{ICON['wa']}<a href="https://api.whatsapp.com/send?phone={C.BRAND['whatsapp']}" target="_blank" rel="noopener">Chat on WhatsApp</a></li>
        <li>{ICON['pin']}<span>{C.BRAND['address']}</span></li>
      </ul>
    </div>
    <div class="contact-form-card">
      <h2 class="h3">Send us a message</h2>
      {contact_form(P, 'contact')}
    </div>
  </div>
</section>
<section class="section contact-branches" aria-labelledby="cbr-h">
  <div class="wrap">
    <h2 id="cbr-h">Our salons</h2>
    <ul class="cb-grid">{''.join(rows)}</ul>
  </div>
</section>"""
    page(path, "Contact | Le Michel Salon Dubai",
         "Contact Le Michel Salon: Info@lemichelsalons.com, 050-405-5147, or WhatsApp. Branch phone numbers, addresses and maps.",
         C.PAGE_HEROES["contact"], body)


def build_404():
    path = "404/"
    body = f"""
<section class="section notfound">
  <div class="wrap narrow center">
    <h1>Page not found</h1>
    <p class="lede">The page you were looking for has moved. Start from the home page or book directly.</p>
    <div class="hero-actions center">
      <a class="btn btn-line" href="/">Home</a>
      <button class="btn btn-solid" type="button" data-book>Book now</button>
    </div>
  </div>
</section>"""
    page(path, "Page not found | Le Michel Salon", "Page not found.", C.HERO_SLIDES[0]["img"], body)
    # also provide /404.html for static hosts; rewrite relative asset paths to absolute
    src = os.path.join(ROOT, path, "index.html")
    with open(src, encoding="utf-8") as f:
        html = f.read().replace('href="../', 'href="/').replace('src="../', 'src="/')
    with open(os.path.join(ROOT, "404.html"), "w", encoding="utf-8") as f:
        f.write(html)
    os.remove(src)
    os.rmdir(os.path.join(ROOT, path))


def build_sitemap():
    paths = ["", "about-us/", "services/"] + [f"{c['slug']}/" for c in C.SERVICE_CATS] + \
            ["branch-locations/"] + [b["path"] for b in C.BRANCHES] + ["about/gallery/", "about/blog/", "contact/"]
    urls = "".join(f"<url><loc>{C.SITE}/{p}</loc></url>" for p in paths)
    with open(os.path.join(ROOT, "sitemap.xml"), "w") as f:
        f.write(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n')
    with open(os.path.join(ROOT, "robots.txt"), "w") as f:
        f.write(f"User-agent: *\nAllow: /\nSitemap: {C.SITE}/sitemap.xml\n")


if __name__ == "__main__":
    build_home()
    build_about()
    build_services()
    build_service_pages()
    build_branches()
    build_branch_pages()
    build_gallery()
    build_blog()
    build_contact()
    build_404()
    build_sitemap()
    print("built into", ROOT)
