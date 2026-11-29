# Le Michel Salon: website redesign

A complete visual and UX redesign of https://lemichelsalons.com. The business and all of its content stay the same.

- **Static site.** Plain HTML, CSS and JS with no dependencies. Deploy the folder to any static host.
- **Same URLs.** Every original page slug is kept (`/about-us/`, `/hair/`, `/branch-locations/edition-hotel-branch/` …), so existing links and search rankings carry over.
- **Original images only.** Every image is loaded from its original URL under `lemichelsalons.com/wp-content/uploads/`. No stock or AI images were added. **Do not delete the WordPress uploads folder** when you switch over.

## Pages

| URL | Page |
| --- | --- |
| `/` | Home: hero slider, intro and figures, who we are, services, about, branches, product brands, reviews, gallery, booking and contact form |
| `/about-us/` | Story, founder, team, philosophy, Schwarzkopf products |
| `/services/` | **New.** Every service on one page, grouped by category, with links to the branch menus |
| `/hair/` `/nail/` `/facial/` `/waxing/` `/eyebrow/` | Service category pages (original slugs) |
| `/branch-locations/` | All four branches |
| `/majestic-hotel-branch/`, `/bonnington-hotel-branch/`, `/branch-locations/edition-hotel-branch/`, `/branch-locations/radisson-hotel-branch/` | Branch pages: service menu tabs, colour menu, map, WhatsApp booking |
| `/about/gallery/` | Gallery with lightbox (all 9 original images, original order) |
| `/about/blog/` | Blog listing (all 10 posts on page 1; "Read article" links go to the original posts) |
| `/contact/` | Contact details, form, all four branches with maps |

## Editing

All text, images and links live in `_build/content.py`, and the templates are in `_build/build.py`. After any change, run:

```bash
python3 lemichel-salon/_build/build.py
```

Styles are in `assets/css/style.css` and behaviour is in `assets/js/main.js`.

To preview locally, run:

```bash
cd lemichel-salon && python3 -m http.server 8000
```

## Booking and forms

- **Book now** (in the header and throughout the site) opens a branch picker. Each branch books on its own WhatsApp number, exactly as on the current site.
- The floating WhatsApp button keeps the original site-wide chat contact (+971 50 405 5147).
- **Contact form.** The original posts to WordPress Contact Form 7 (form 2306). A static site cannot do that, so the redesigned form opens the visitor's email app, pre-filled and addressed to info@lemichelsalons.com. The field names (`your-name`, `your-email`, `your-subject`, `your-message`) and the `_wpcf7` id match CF7, so the form can be pointed back at WordPress, or at a form service such as Formspree, without changing the markup.

See `CONTENT-INVENTORY.md` for the full record of what was preserved.
