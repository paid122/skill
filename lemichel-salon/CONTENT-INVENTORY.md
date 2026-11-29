# Content inventory: what was preserved

Inventoried from the live site on 29 Nov 2026: 11 navigation pages plus 4 branch detail pages.

## Preserved in full
- **Images.** All 96 original upload images found across the 15 pages are used at their original URLs, plus the favicon variants. The only file not referenced directly is `marvin-bellendorf-…-unsplash-1.jpg`, which is the same photo served as its `-scaled` version. Every referenced URL was checked and returns HTTP 200.
- **Navigation destinations.** Home, About Us, Blog, Gallery, Branch Locations and Contact Us, plus the 5 service pages and the 4 branch pages.
- **Services.**
  - 5 categories, each with its intro trio (for example Future / Goal / Experience).
  - 24 individual services, each with its original description and photo.
  - Full branch menus: 20 hair, 25 nail, 20 waxing/threading and 4 facial items, plus the Radisson menu.
  - The colour menu (Balayage, Face Framing, Low Lights, Highlights) with commitment, service time and "great for" notes.
- **Prices.** The original site publishes **no prices**, so none are shown and none were invented.
- **Branches.** All 4, with their original addresses, phone numbers (Majestic, Bonnington, Edition) and Google Maps embeds. Each branch's "Book Now" WhatsApp number is kept exactly as on the original.
- **Contact.** Info@lemichelsalons.com, T 050-405-5147, A: UAE, Dubai, and the site-wide WhatsApp widget (971504055147).
- **Reviews.** All 10 Google reviews, verbatim, with names, dates, avatars and 5-star ratings, plus the "Excellent, based on 23 reviews" summary.
- **Recognition and brands.**
  - The "Recognised by Dubai's Best" badge and its link.
  - All 9 product-brand logos with their original outbound links (Goldwell, L'Oréal, Lycon, Essie, Dreamgirl, Kevin.Murphy, K18, Wella, MK).
- **About content.**
  - Founded February 2007; owner Mr. Michel Habib.
  - "Our Main Focus".
  - The team text and its three standards.
  - The Schwarzkopf product text and imagery.
- **Home figures.** 4 Locations, 15 Top colorists, 100% Unique styles, 25+ Best products.
- **Blog.**
  - All 10 posts from page 1, with category, date, excerpt and media (image, gallery, Vimeo video, SoundCloud audio, quote).
  - Each post links to its original URL, and "Older posts" links to page 2.
- **Contact form.** The same four fields.

## Small text corrections
- "high preassure" → "high pressure"
- "Reconised by" → "Recognised by"
- "MAJETIC HOTEL" (contact page) → "Majestic Hotel"
- "ACRYLICH NATURAL FULL SET" → "Acrylic natural full set"
- "Le MIchel Salon" (WhatsApp widget) → "Le Michel Salon"
- ALL-CAPS headings set in sentence case. The wording is unchanged.

## Intentionally not carried over
- **"Unfortunately Site Can't be Reached"**: a hidden error pop-up in the old theme header, not real content.
- **"Developed ♥ by Pixellmedia"**: the previous developer's credit in the footer. Add it back to the footer in `_build/build.py` if it should stay.

## Items for the salon to review
- **Blog posts.** The posts on the current site are the WordPress theme's demo articles: lorem-style placeholder text dated 2017–2018. They are kept because nothing was to be deleted, but they should be replaced with real articles or removed.
- **WhatsApp numbers.** The booking numbers for Majestic (`9710508490449`) and Bonnington (`9710509300894`) include a leading `0` after the country code. WhatsApp normally expects `97150…`. They are kept exactly as on the current site; please confirm them.
- **Radisson branch.** The current site lists no phone number for this branch, so none is shown.
- **Gallery images.** Several gallery images have stock-photo filenames (`istockphoto-…`, `unsplash`). They were kept because they are on the current site, but check the licences.
