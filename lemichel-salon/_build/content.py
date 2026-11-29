"""
All content for the Le Michel Salon redesign, taken from the live site
https://lemichelsalons.com (inventoried 2026-11-29).

Rules followed:
  * Every image is referenced by its ORIGINAL URL on lemichelsalons.com.
  * Text is the original wording. Only obvious spelling slips were corrected
    (see CONTENT-INVENTORY.md for the list).
  * No services, prices, reviews or images were invented.
"""

SITE = "https://lemichelsalons.com"
U = SITE + "/wp-content/uploads/"


def up(path):
    return U + path


BRAND = {
    "name": "Le Michel Salon",
    "logo_dark": up("2022/07/logo-removebg-preview.png"),   # header logo (dark artwork)
    "logo_light": up("2022/07/image.png"),                  # footer logo (white artwork)
    "monogram": up("2022/07/cropped-M-PNG.png"),
    "favicon32": up("2022/07/cropped-M-PNG-32x32.png"),
    "favicon192": up("2022/07/cropped-M-PNG-192x192.png"),
    "apple_icon": up("2022/07/cropped-M-PNG-180x180.png"),
    "email": "Info@lemichelsalons.com",
    "email_href": "mailto:info@lemichelsalons.com",
    "phone": "050-405-5147",
    "phone_href": "tel:+971504055147",
    "address": "UAE, Dubai",
    "whatsapp": "971504055147",  # site-wide WhatsApp chat widget ("Support – Le Michel Salon")
    "newsletter_line": "Stay informed about our monthly promotions, reviews & more.",
    "community_line": "Become part of our global community with exclusive access to special offers, the latest news, and events.",
    "founded": "February 2007",
    "owner": "Mr. Michel Habib",
}

# Home hero slider – original three slides, original headings.
HERO_SLIDES = [
    {"img": up("2022/08/image-16.jpg"), "title": "A Balearic Beauty Escape", "sub": "Explore The Salon"},
    {"img": up("2022/08/image-1-8.jpg"), "title": "Welcome To", "sub": "Le Michel Salon"},
    {"img": up("2022/07/image-1-1-scaled.jpg"), "title": "Quality Service", "sub": "In Every Appointment"},
]

HOME = {
    "intro_img": up("2022/07/marvin-bellendorf-pgG-HrFh6s8-unsplash-1-scaled.jpg"),
    "intro_title": "We tell amazing stories with hair",
    "intro_text": "At Le Michel Salon, our goal is to make each customer look and feel fantastic. We believe that today high pressure and high stress lifestyles require time out as a reward for your hard work, and to help regain balance in your life",
    "counters": [
        ("4", "Locations"),
        ("15", "Top colorists"),
        ("100%", "Unique styles"),
        ("25+", "Best products"),
    ],
    "who_kicker": "Who we are",
    "who_title": "Bringing style back to Dubai",
    "pillars": [
        ("Modern techniques", "We bring the latest trends and techniques to hair and beauty, led by talented and well-trained hairstylists who have traveled the world"),
        ("Top of the line products", "We are committed to your beauty by using the absolute best products and high-end brands in the market"),
        ("Priority on service", "We’ll always go out of our way to meet your needs. Ask any staff member, and expect immediate service"),
    ],
    "about_imgs": [up("2022/08/about-ImResizer.jpg"), up("2022/07/now.jpg")],
    "focus_title": "Our Main Focus",
    "focus": [
        "To provide our clients with everything they need in terms of Professional Services and Quality Products.",
        "Le Michel consists of Well Trained, Experienced, Passionate, and Innovative Professionals who provide effective Hair & Beauty care Solutions.",
        "Le Michel Salon not only thinks “Out of the box” but actually Reinvent itself to meet and exceed Client’s needs and elevate The progression of our valued customers in the Industry",
    ],
    "products_title": "We use the best products for you",
    "contact_bg": up("2022/08/dark-image-2-1.jpg"),
    "contact_title": "We’d love to hear from you",
}

ABOUT_P1 = ("Le Michel Salon set shop in February 2007 and quickly established Itself as one of the Expert in the field of "
            "arising Beauty Industry In the U.A.E. Specializing in Hair care, Skin care, Body care & Nails.")
ABOUT_P1b = ("Le Michel Salon pursues this with an unwavering commitment to Excellence with its strong belief that lasting true "
             "beauty begins At the hands of the professional Beauty Expert, enhancing this With the outstanding product line and "
             "with the unchangeable Commitment to delivering Only Excellent Services.")
ABOUT_P2 = ("The salon has come a long way from its humble beginning to become one of the leading salons in Dubai. our success is "
            "based on a highly qualified team of professionals, under the outstanding leadership of Mr. Michel Habib, owner of "
            "LE MICHEL SALON. Le Michel teams are united and sparing no effort for Le Michel Salon’s bright and promising future.")

ABOUT_PAGE = {
    "hero": up("2022/08/image-15.jpg"),
    "who_bg": up("2021/09/background_04.jpg"),
    "luxury_bg": up("2021/09/background_03.jpg"),
    "team_kicker": "Luxury",
    "team_title": "A highly creative international UAE team",
    "team_text": ("The Le Michel Salon was founded with a vision to revolutionize personalized hair, nail, and skincare, a concept "
                  "that came to life. Our team of professionals, award-winning stylists, and talented artists are committed to "
                  "delivering the most exceptional customer experience, one that you will remember and incorporate in your weekly "
                  "self-love routine"),
    "standards": [
        (up("2021/09/background_image_01.jpg"), "World class standards", "We shape, style and tell stories with hair."),
        (up("2021/09/background_image_02.jpg"), "We focus on the quality", "Specializing in: cutting, balayage, creative hair."),
        (up("2021/09/background_image_03.jpg"), "Value for your money", "We can make your hair color vegan, gluten-free."),
    ],
    "product_img": up("2022/08/lms-1.png"),
    "product_logo": up("2022/08/schwarzkopf.png"),
    "product_text": ("The brand Schwarzkopf is a cosmetic hair brand that has represented quality, expertise and innovation for more "
                     "than 120 years. Schwarzkopf enjoys the complete trust of consumers. Schwarzkopf stands for innovation, "
                     "reliability, quality, trust, and competence. Evolution has been constant as the Schwarzkopf brand has grown "
                     "over the last century. From being the first company to invent powder shampoo, liquid shampoo, and hairspray, "
                     "Schwarzkopf continues to keep on innovating and elevating its hair care products and formulas Now Schwarzkopf "
                     "is one of the most internationally successful brands."),
}

# Product brands strip on the home page (original logos + original outbound links).
BRANDS = [
    ("Goldwell", up("2023/08/test.webp"), "https://www.goldwell.com/en-us/home/"),
    ("L’Oréal", up("2023/08/test5.webp"), "https://www.loreal.com/en/"),
    ("Lycon", up("2023/08/test6.webp"), "https://www.lyconindia.com/"),
    ("Essie", up("2023/08/Untitled-7.webp"), "https://www.essie.com/"),
    ("Dreamgirl", up("2023/08/Untitled-9.webp"), None),
    ("Kevin.Murphy", up("2023/08/test4.webp"), "https://kevinmurphy.com.au/"),
    ("K18", up("2023/08/test3.webp"), "https://www.k18hair.com/"),
    ("Wella", up("2023/08/test2.webp"), "https://www.wella.com/professional/en-EN/home"),
    ("MK", up("2023/08/Untitled-10.webp"), None),
]

RECOGNITION = {
    "title": "Recognised by",
    "img": up("2023/08/db.png"),
    "alt": "Dubai’s Best",
    "href": "https://www.dubaisbest.com/best-hair-salons-dubai/",
}

# Google reviews (Trustindex widget on the original home page). All rated 5 stars.
REVIEWS_SUMMARY = {"label": "Excellent", "count": 23, "source": "Google",
                   "google_logo": "https://cdn.trustindex.io/assets/platform/Google/logo.svg"}
REVIEWS = [
    ("Armaan Bhatia", "August 17, 2022", 5, "Love this place, I keep coming back!!!",
     "https://lh3.googleusercontent.com/a-/AFdZucp-zmqFmJfnkpeHvThZ4lSGnAv11r5vV2HdnFasBQ=s120-c-c-rp-w64-h64-mo-br100"),
    ("Roshni Chhabria", "August 16, 2022", 5, "This is a great spot with a very skilled team. Great vibe and great at what they do!",
     "https://lh3.googleusercontent.com/a-/AFdZucpwLj2h8tQl5XOO_YmvRziuUONsv4ad8seKmwDmKg=s120-c-c-rp-w64-h64-mo-br100"),
    ("Alefia Tambawala", "August 16, 2022", 5, "Have been going to Le Michel since 13yrs. They are very good at what they do, wouldnt trust anyone else with my Hair.",
     "https://lh3.googleusercontent.com/a-/AFdZucpg6bA-QQoXEhXvHkM1cBcSB9X-ohU-EFt3q0m1bg=s120-c-c-rp-w64-h64-mo-br100"),
    ("Vanitaa Bhatia", "August 16, 2022", 5, "Excellent salon! Manisha is the best for waxing, facials & threading. For hair Hoseib is excellent.",
     "https://lh3.googleusercontent.com/a-/AFdZucrVba7H_zB0-hYul6MS7FyH3fdrTSG98SxPyZQfUA=s120-c-c-rp-w64-h64-mo-br100"),
    ("Hamsa Paramalingam", "August 16, 2022", 5, "Manisha is wonderful and very good at threading and waxing.",
     "https://lh3.googleusercontent.com/a/AItbvmmadTzN0g0I-Ig6GM5aR8bOrn_VxyOpa9L40uP9=s120-c-c-rp-w64-h64-mo-br100"),
    ("chinky devnani", "August 15, 2022", 5, "My experience is great each time I visit for any services.\nHygienic and all the staff are very well trained and professional.\nManisha especially is amazing and great at her work.",
     "https://lh3.googleusercontent.com/a/AItbvmkX0yLjZKpT8xjthGFlmYc4IyFfJBkHE_7rgF-k=s120-c-c-rp-w64-h64-mo-br100"),
    ("Aliya F ajmal", "August 15, 2022", 5, "The salon is overall quite nice. I have been visiting for years and their hygiene, etiquette and process is very professional.",
     "https://lh3.googleusercontent.com/a-/AFdZuco_OEuJaYK2DpiW-XPR0_SP6V5a1qHr89xIq3eaug=s120-c-c-rp-w64-h64-mo-br100"),
    ("Richa Swaika", "August 15, 2022", 5, "I have been coming here for the last 12 years! Michele is absolutely AMAZING! I always receive compliments on my hair ( I have very short hair and its often hard to find someone as skilled as Michele to cut and style it).\nThey also have other branches! Highly recommend them fir hair services!",
     "https://lh3.googleusercontent.com/a-/AFdZucqsi5p5wWGxy0bz5AvLEcXL6TAjBhM3X5ipGgRtAA=s120-c-c-rp-w64-h64-mo-br100"),
    ("Amrita Vaidya", "August 15, 2022", 5, "Manisha and Verinia are fabulous",
     "https://lh3.googleusercontent.com/a/AItbvmkYckka8pE_t_9JGclmCm6J0A9lNOVuAUFoeKH5Dzk=s120-c-c-rp-w64-h64-mo-br100"),
    ("pragya singh", "August 14, 2022", 5, "I have been using this parlor for almost all my beauty services for years now.\nManisha and Remy are the best. Am so so happy with their services.",
     "https://lh3.googleusercontent.com/a-/AFdZucorfef2noEDMzB9da2N3hGcJuW7zBcEJrqr19D3zCc=s120-c-c-rp-w64-h64-mo-br100"),
]

# ---------------------------------------------------------------- services
# slug, name, home-card image, home-card summary, page hero, page intro trio, services list
SERVICE_CATS = [
    {
        "slug": "hair", "name": "Hair", "card_title": "Hair services",
        "card_img": up("2022/08/image-1.jpg"),
        "summary": "Where creative, classic, or cutting-edge cuts can all be achieved at the hands of skilled experts",
        "hero": up("2022/08/image-12.jpg"),
        "quote": None,
        "trio": [
            ("Future", "No matter the occasion, our professional hair, and makeup services aim to get you picture-perfect for your upcoming functions"),
            ("Goal", "Our goal is to help feel beautiful and confident in your own skin, and we accomplish this by providing detailed and personalized services"),
            ("Experience", "We are not satisfied until you absolutely love the look for your big day. Our signature relaxing service will keep you stress-free on your wedding day"),
        ],
        "items": [
            ("Hair cut", "Be a cut above the rest with our wide range of stylish haircuts. Trendy and glam, its’s time to show-stop everyday", up("2022/08/image-1-5.jpg")),
            ("Hair coloring", "Say good bye to boring hair and don some color with our vibrant range of hues and tones designed to make your hand stand out", up("2022/08/image-11.jpg")),
        ],
    },
    {
        "slug": "nail", "name": "Nail", "card_title": "Nail treatment",
        "card_img": up("2022/08/image-2-2.jpg"),
        "summary": "Manicure, pedicure, french manicure and pedicure, change polish, acrylic or gel extension, overlay, refill, per tip, removal",
        "hero": up("2022/07/image-5.jpg"),
        "quote": "I used to think there were only 7 colors. That was before I started shopping for nail polish",
        "trio": [
            ("Basic polish", "The nail tech will start off by soaking your hands in warm soapy water to soothe and soften dead skin cells"),
            ("Shellac", "It’s basically a hybrid of gel and nail polish that’s cured and hardened with a UV light"),
            ("Gel", "The main difference from Shellac (or soak-off gel) is that you can extend the length of the nail, which can be sculpted and shaped just like acrylic."),
        ],
        "items": [
            ("Manicure", "A manicure usually consists of filing and shaping the free edge of nails, pushing and clipping (with a cuticle pusher and cuticle nippers) any nonliving tissue", up("2022/08/image-5.jpg")),
            ("Pedicure", "A manicure refers to the curation and care of a client’s hands and a pedicure refers to the curation and care of a client’s feet", up("2022/08/image-4.jpg")),
            ("French manicure and pedicure", "A French manicure or pedicure is a specific style of painting the nails that consist of a natural-looking clear, pink, or nude-toned base polish paired with thin white tips", up("2022/08/image-6.jpg")),
            ("Change polish", "Try Our Nail Grooming Services And Have Your Nails Look Good On Any Given Day", up("2022/08/image-7.jpg")),
            ("Acrylic or gel extension", "Acrylic and gel nails are artificial nail enhancements done in place of natural nails", up("2022/08/image-3.jpg")),
            ("Overlay", "Overlays are a coating of a very thin layer of acrylic or gel products applied on top of the natural nails without the need to extend", up("2022/08/image-1-1.jpg")),
            ("Refill", "During weeks the Natural Nail continues to grow and the Extended part with the Gel Nails moves away from the Cuticles area…exactly as it happens to the hair with the dye!", up("2022/08/image-2.jpg")),
            ("Per tip", "Nail tips are perhaps what comes to mind when thinking about fake nails. They are made out of acrylic plastic", up("2022/08/image-3-1.jpg")),
        ],
    },
    {
        "slug": "facial", "name": "Facial", "card_title": "Facial",
        "card_img": up("2022/08/image-1-6.jpg"),
        "summary": "Deep cleansing, ordinary",
        "hero": up("2022/07/image-facial.jpg"),
        "quote": None,
        "trio": [
            ("Delay", "Common and widely popular skincare treatment. It is a multi-step manual treatment that generally takes an hour and so to perform."),
            ("Involve", "It starts with cleansing your face with a gentle cleanser to get all the dirt, sweat and oil off from face"),
            ("Who can", "There are a zillion facial treatments available in the Le Michel beauty world for every skin type, occasion, and age group"),
        ],
        "items": [
            ("Deep cleansing", "This cleansing helps rid the skin of unwanted buildup of oil, toxins, dirt, bacteria, and all skin cell debris", up("2022/08/image-1-3.jpg")),
            ("Ordinary cleansing", "It helps to reduce fine lines and wrinkles, boost hydration, fade pigmentation, brighten dull skin, and firm and smooth skin texture", up("2022/08/image-9.jpg")),
        ],
    },
    {
        "slug": "waxing", "name": "Waxing", "card_title": "Waxing",
        "card_img": up("2022/08/image-13.jpg"),
        "summary": "Half leg, full leg, bikini line, full leg wi bikini, half arm, under arm, full arm, full body",
        "hero": up("2022/07/image-1-3.jpg"),
        "quote": None,
        "trio": [
            ("Cold waxing", "One of the many advantages of cold waxing is the fact that it is effective from the first application"),
            ("Hot waxing", "Hot waxing is that you can see very accurate results, making this an ideal method for small areas like eyebrows"),
            ("Soft waxing", "This method is more suitable for large areas of skin like the legs and hands"),
        ],
        "items": [
            ("Half leg", "Half leg (sometimes called lower leg) waxing is everything from just above the knee downwards. This will often include the feet/toes if required", up("2022/08/image-7-1.jpg")),
            ("Full leg", "A full leg wax commonly comprises hair removal from the top of the thighs to the base of the ankles (front and back).", up("2022/08/image-6-1.jpg")),
            ("Bikini line", "A bikini wax involves removing hair from areas seen outside a bathing suit or underwear while leaving the hair on your pubic bone", up("2022/08/image-5-1.jpg")),
            ("Full leg w/ bikini", "With leg waxing, clients will take off pants or wear a skirt that they can lift to wax. They are allowed to keep underwear on, we aren’t going into the bikini area", up("2022/08/image-4-1.jpg")),
            ("Half arm", "This wax includes everything from the elbow down. This normally includes the hands and fingers too", up("2022/08/image-3-2.jpg")),
            ("Under arm", "This is due to the accumulation of dead skin cells over time. Waxing not only removes hair, but it also removes the dead skin along with it", up("2022/08/image-2-1.jpg")),
            ("Full arm", "A full arm wax will include everything from your shoulder downwards, including hands and fingers if required", up("2022/08/image-1-4.jpg")),
            ("Full body", "A full body wax include either a bikini or Brazilian wax, arm and/or leg wax, upper lip and eyebrow, stomach, and back", up("2022/08/image-10.jpg")),
        ],
    },
    {
        "slug": "eyebrow", "name": "Eyebrow", "card_title": "Eyebrow",
        "card_img": up("2022/08/image.jpg"),
        "summary": "Eyebrow Lamination & Tinting, Semi-Permanent Eyeliner & Kajal",
        "hero": up("2022/08/image-1-7.jpg"),
        "quote": None,
        "trio": [
            ("Maintain", "Life gets in the way sometimes and it can be hard to maintain an exact schedule for something like your brows. We still recommend trying to maintain as consistent a schedule as possible"),
            ("Condition", "No matter where you live, we recommend using a moisturizer with at least SPF 30 in it, to both keep your skin healthy and protect it from the sun"),
        ],
        "items": [
            ("Eyebrow lamination & tinting", "Eyebrow lamination is a treatment that involves giving brows a new shape by setting the hairs in place, like a perm for your eyebrows", up("2022/08/img.jpg")),
            ("Semi-permanent eyeliner & kajal", "Our Head Trainers have experienced artists who provide the most advanced techniques in Eyeliner tattooing, including the hottest trends", up("2022/08/image-14.jpg")),
            ("Eyebrow sculpt", "It is the ideal service to do for your eyebrows before a night out", up("2022/08/image-1-2.jpg")),
            ("Eyebrow threading", "Just looking for a quick shape & clean quality? Search no longer, book with us your preferred method between Threading and leave with perfecting shaped brows", up("2022/08/image-8.jpg")),
        ],
    },
]

# ---------------------------------------------------------------- branches
MENU_HAIR = ["Adult's haircut", "Kid's haircut", "Fringe cut", "Blowdry (normal)", "Blowdry (curly)", "Blowdry with extension",
             "Hair style", "Haircut and blowdry", "Hair extension sticker", "Hair extension", "Toning", "Roots colouring normal",
             "Roots colouring ammonia", "Full colouring", "Highlights", "Halfhead highlights", "Lowlights", "Ombre", "Wipe out", "Perming"]
MENU_NAIL = ["Classic mani/pedi", "Classic polish hands/feet", "Classic French mani/pedi", "Dipping natural / French",
             "Dipping natural full set", "Dipping French full set", "Dipping overlay", "Dipping removal", "Gel couture application",
             "Gel couture mani/pedi", "Nail art / glitter", "Tip/nail repair", "Callus", "Acrylic refill Gelish polish",
             "Acrylic overlay natural", "Acrylic natural full set", "Acrylic French full set", "Gelish mani/pedi", "Gelish polish only",
             "Gelish French", "Gelish ombre", "Gelish removal", "Gelish cat eye", "Gelish chrome", "Stone"]
MENU_WAX = ["Half arm", "Full arm", "3/4 arm", "Under arm", "Half leg", "Full leg", "3/4 leg", "Buttocks", "Full body",
            "Full body w/ Brazilian", "Half back", "Full back", "Half bikini", "Full bikini", "Bikini line", "Eyebrow", "Upper lip",
            "Forehead", "Chin", "Full face"]
MENU_FACIAL = ["Bleaching", "Face mask", "Clean up", "Facial"]

COLOR_MENU = [
    {"name": "Balayage", "img": up("2022/07/Colour_1600x1200_-2314.jpg"),
     "text": "Balayage is a popular freehand colouring technique, targeting our longer-haired clients. Painted onto the hairs surface, it creates seamless blends of varying tonal reflections throughout the lengths of the hair",
     "commitment": "Low (2 – 3 months)", "time": "Approx. 1 hour 30 mins+ *",
     "great": "Creating soft, sun-kissed hair that looks natural, wearable and versatile."},
    {"name": "Face Framing", "img": up("2022/07/Colour_1600x1200_7-2320_1.jpg"),
     "text": "Face Frames are a great way of brightening and lifting your natural base to create lightness and contrast around the face.",
     "commitment": "Low (2 – 3 months)", "time": "30 mins+ *",
     "great": "Ideal as an introduction to color; with a low level of commitment but with a high WOW factor."},
    {"name": "Low Lights", "img": up("2022/07/Colour_1600x1200_4-2317.jpg"),
     "text": "Lowlights for natural-looking hair can be darker than the lightest parts of the hair, but not darker than the darkest parts of the natural base. The best part about lowlights is that they work for all hair colors",
     "commitment": "Low (2 – 3 months)", "time": "Approx 1 hour 30 mins+*",
     "great": "Enhancing your natural color to create lightness and contrast to all hair lengths."},
    {"name": "Highlights", "img": up("2022/07/Colour_1600x1200_8-2321-1.jpg"),
     "text": "Highlighting is an ideal choice to enhance your natural color, brightening and lifting your natural base to create lightness and contrast to all hair lengths",
     "commitment": "Low (2 – 3 months)", "time": "Approx 1 hour 30 mins+*",
     "great": "Enhancing your natural color to create lightness and contrast to all hair lengths."},
]
COLOR_NOTE = "*Service time can vary depending on the length of hair"

BRANCH_APPROACH_TITLE = "Approach to shape & balance"
BRANCH_APPROACH = [
    "At Le Michel salon, we offer a complete range of services from head to toe using the best and most suitable products for our customers!",
    "By employing the most professional and trained technicians and therapists, we are dedicated to exceeding our customers’ expectations by providing them with excellent service. We deliver five-star hair, hands, feet, and makeup services at appropriate prices. Visit us in Dubai to enhance your beauty and improve your relaxation!",
]

BRANCHES_INTRO = ("We invite you to experience our great service and top-quality products, special offers, and staff, Our diverse "
                  "product offerings and highly trained staff assure you of a wonderful experience no matter what your needs are at "
                  "an affordable price.")

BRANCHES = [
    {
        "key": "majestic", "name": "Majestic Hotel Branch", "short": "Majestic Hotel",
        "path": "majestic-hotel-branch/",
        "address": "1st Floor, Majestic Hotel, Mankhool st. Bur Dubai",
        "phone": "04-352-5431", "phone_href": "tel:+97143525431",
        "book_wa": "https://api.whatsapp.com/send?phone=9710508490449",
        "card_img": up("2022/07/majestic-1.jpg"),
        "hero": up("2022/07/image-3-1-1-scaled.jpg"),
        "blurb": "At Le Michel salon and spa we offer a complete range of services from head to toe using the best and most suitable products for our customers! By employing the most professional and trained technicians and therapists, we are dedicated to exceeding our customers’ expectations by providing them with excellent service",
        "map_embed": "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3608.5037703268354!2d55.291175014906315!3d25.25363353560595!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3e5f433d34cd93c9%3A0x41036c5240944baa!2sMajestic%20City%20Retreat%20Hotel!5e0!3m2!1sen!2sin!4v1657784016237!5m2!1sen!2sin",
        "directions": "https://www.google.com/maps/search/?api=1&query=Majestic+City+Retreat+Hotel+Mankhool+Bur+Dubai",
        "geo": (25.25363353560595, 55.291175014906315),
        "menus": [("Hair treatment", MENU_HAIR), ("Nail care", MENU_NAIL), ("Waxing / threading", MENU_WAX), ("Facial", MENU_FACIAL)],
    },
    {
        "key": "bonnington", "name": "Bonnington Hotel Branch", "short": "Bonnington Hotel",
        "path": "bonnington-hotel-branch/",
        "address": "11th Floor, Bonnington Hotel Cluster J, Jumeirah Lakes Tower",
        "phone": "04-356-0544", "phone_href": "tel:+97143560544",
        "book_wa": "https://api.whatsapp.com/send?phone=9710509300894",
        "card_img": up("2022/07/bonni.jpg"),
        "hero": up("2022/07/image-2-1.jpg"),
        "blurb": "We deliver five-star hair, hands, feet, makeup, and spa services at appropriate prices. Visit us in Dubai to enhance your beauty and improve your relaxation!",
        "map_embed": "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3614.0122143778976!2d55.139921514903236!3d25.06757514309891!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3e5f6cb205ed0337%3A0x9d3f28574dd77e0f!2sBonnington%20Jumeirah%20Lakes%20Towers%20-%20Jumeirah%20Lakes%20Towers%20-%20JLT%20Cluster%20J%20-%20Dubai%20-%20United%20Arab%20Emirates!5e0!3m2!1sen!2sin!4v1657784426794!5m2!1sen!2sin",
        "directions": "https://www.google.com/maps/search/?api=1&query=Bonnington+Jumeirah+Lakes+Towers+Cluster+J+Dubai",
        "geo": (25.06757514309891, 55.139921514903236),
        "menus": [("Hair treatment", MENU_HAIR), ("Nail care", MENU_NAIL)],
    },
    {
        "key": "edition", "name": "Edition Hotel Branch", "short": "Edition Hotel",
        "path": "branch-locations/edition-hotel-branch/",
        "address": "Dubai Edition Hotel, Downtown, Burj Khalifa Blvd, Dubai",
        "phone": "04-602-3145", "phone_href": "tel:+97146023145",
        "book_wa": "https://api.whatsapp.com/send?phone=971507952078",
        "card_img": up("2022/07/34231f1707603f692bffecd79e2e29ae.jpg"),
        "hero": up("2022/07/edition.jpg"),
        "blurb": "Le Michel Spa pursues this with an unwavering commitment to excellence with its strong belief that lasting true beauty begins at the hands of professional Beauty Experts, enhancing this with the outstanding product line and with the unchangeable commitment to delivering only excellent services.",
        "map_embed": "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3610.328871313577!2d55.27847871477685!3d25.19212951426598!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3e5f682f5ba7e403%3A0xebe3c6281770c24c!2sThe%20Dubai%20EDITION!5e0!3m2!1sen!2sin!4v1658576009798!5m2!1sen!2sin",
        "directions": "https://www.google.com/maps/search/?api=1&query=The+Dubai+EDITION+Burj+Khalifa+Blvd",
        "geo": (25.19212951426598, 55.27847871477685),
        "menus": [("Hair treatment", MENU_HAIR), ("Nail care", MENU_NAIL), ("Waxing / threading", MENU_WAX), ("Facial", MENU_FACIAL)],
    },
    {
        "key": "radisson", "name": "Radisson Beach Resort", "page_title": "Radisson Hotel Branch", "short": "Radisson Beach Resort",
        "path": "branch-locations/radisson-hotel-branch/",
        "address": "Palm West Beach, Palm Jumeirah, Dubai, United Arab Emirates",
        "phone": None, "phone_href": None,
        "book_wa": "https://api.whatsapp.com/send?phone=971562344771",
        "card_img": up("2023/08/raddison-beach-resort.jpg"),
        "hero": up("2022/07/raddison.jpg"),
        "blurb": "We offer every salon service you can think of and we serve you with a sincere objective to bring your best lookout so that you can fall in love with yourself all over again",
        "map_embed": "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3612.814112708707!2d55.14024411490386!3d25.108153041469055!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3e5f6bd2c1051991%3A0x4dec0443e0d4cbe8!2sRadisson%20Beach%20Resort%20Palm%20Jumeirah!5e0!3m2!1sen!2sin!4v1658576296502!5m2!1sen!2sin",
        "directions": "https://www.google.com/maps/search/?api=1&query=Radisson+Beach+Resort+Palm+Jumeirah",
        "geo": (25.108153041469055, 55.14024411490386),
        "menus": [("Hair treatment", ["Blowdry", "Haircutting", "Colouring", "Highlighting", "Treatment", "Hair extensions"]),
                  ("Nail care", ["Manicure", "Pedicure", "Nail extensions"])],
    },
]

PAGE_HEROES = {
    "branches": up("2022/07/image-3-1.jpg"),
    "contact": up("2021/10/hero_contact.jpg"),
    "blog": up("2022/07/image-1-2.jpg"),
}

# Contact-page names kept as on the original ("Majestic Hotel" etc.)
CONTACT_BRANCH_LABELS = {
    "majestic": ("Majestic Hotel", "1st Floor, Mankhool st. Bur Dubai"),
    "bonnington": ("Bonnington Hotel", "11th Floor, Jumeirah Lakes Tower"),
    "edition": ("Edition Hotel", "Downtown, Burj Khalifa Blvd, Dubai"),
    "radisson": ("Radisson Hotel", "Palm West Beach, Palm Jumeirah, Dubai"),
}

# ---------------------------------------------------------------- gallery (original order)
GALLERY = [
    up("2022/07/360_F_248028043_WP8MzSe8qaA4WKTukNWjEIm0KCJr3K4Q.jpg"),
    up("2022/07/jessica-felicio-_cvwXhGqG-o-unsplash-min.jpg"),
    up("2022/07/sd.jpg"),
    up("2022/07/raphael-lovaski-acJTuAzH9RQ-unsplash.jpg"),
    up("2022/07/logo-1.jpg"),
    up("2022/07/istockphoto-1314488650-170667a.jpg"),
    up("2022/07/istockphoto-1331462058-170667a-1.jpg"),
    up("2022/07/gustavo-spindula-M0NkWmz98o8-unsplash-1.jpg"),
    up("2022/07/istockphoto-1203559192-612x612-1.jpg"),
]

# ---------------------------------------------------------------- blog (original listing, page 1)
BLOG = [
    {"title": "A Natural Hair Guru Shares Tips for Hair", "cat": "Hair", "date": "October 5, 2018",
     "url": SITE + "/2018/10/05/a-natural-hair-guru-shares-tips-for-hair/", "img": up("2021/10/post_11-1280x640.jpg"),
     "excerpt": "Holistically pontificate installed base portals after maintainable products. Phosfluorescently engage worldwide methodologies with technology. Proactively envisioned multimedia based expertise and cross-media growth strategies. Seamlessly visualize quality intellectual capital without superior collaboration and idea-sharing."},
    {"title": "8 Frizzy Hair Solutions That Actually Work", "cat": "Hairstyle", "date": "January 10, 2018",
     "url": SITE + "/2018/01/10/8-frizzy-hair-solutions-that-actually-work/", "img": up("2018/09/post_02-1280x640.jpg"),
     "excerpt": "Collaboratively administrate empowered markets via plug-and-play networks. Dynamically procrastinate B2C users after installed base benefits. Dramatically visualize customer directed convergence without revolutionary ROI. Whatever brunch vice mlkshk hashtag affogato messenger bag activated charcoal glossier godard."},
    {"title": "What Does a Healthy Scalp Look Like?", "cat": "Products", "date": "January 10, 2018",
     "url": SITE + "/2018/01/10/what-does-a-healthy-scalp-look-like/", "img": up("2018/09/post_03-1280x640.jpg"),
     "excerpt": "Holistically pontificate installed base portals after maintainable products. Phosfluorescently engage worldwide methodologies with technology. Proactively envisioned multimedia based expertise and cross-media growth strategies. Holistically pontificate installed base portals after maintainable products."},
    {"title": "5 Types of Hair Brushes You Need to Use", "cat": "Products", "date": "January 9, 2018",
     "url": SITE + "/2018/01/09/5-types-of-hair-brushes-you-need-to-use/", "img": up("2018/09/post_04.jpg"),
     "gallery": [up("2018/09/post_04.jpg"), up("2018/09/post_05.jpg"), up("2018/09/post_06.jpg")],
     "excerpt": "Collaboratively administrate turnkey channels whereas virtual e-tailers. Objectively seize scalable metrics whereas proactive e-services. Keeping your eye on the ball while performing a deep dive on the start-up mentality to derive convergence on cross-platform integration visualize customer directed convergence without revolutionary."},
    {"title": "How to Keep Every Type of Curly Hair Healthy", "cat": "Beauty", "date": "January 9, 2018",
     "url": SITE + "/2018/01/09/how-to-keep-every-type-of-curly-hair-healthy/", "video": "https://player.vimeo.com/video/321355484",
     "excerpt": "Energistically scale future-proof core competencies vis-a-vis impactful experiences. Dramatically synthesize integrated schemas with networks. Collaboratively administrate empowered markets via plug-and-play networks. Dynamically procrastinate B2C users after installed base benefits the start-up mentality to derive."},
    {"title": "Products Hair Stylist Gerome Cheveux Swears By", "cat": "Products", "date": "January 9, 2018",
     "url": SITE + "/2018/01/09/products-hair-stylist-gerome-cheveux-swears-by/", "img": up("2018/09/post_06-1280x640.jpg"),
     "excerpt": "Capitalize on low hanging fruit to identify a ballpark value added activity to beta test. Override the digital divide with clickthroughs. Proactively envisioned multimedia based expertise and cross-media growth strategies. Seamlessly visualize quality intellectual capital without superior collaboration and idea-sharing holistically pontificate."},
    {"title": "Tips to Help Your Hair Color Last Longer", "cat": "Hairstyle", "date": "January 9, 2018",
     "url": SITE + "/2018/01/09/tips-to-help-your-hair-color-last-longer/", "img": up("2018/09/post_01-1280x640.jpg"),
     "excerpt": "Taking seamless key performance indicators offline to maximise the long tail. Keeping your eye on the ball while performing a deep dive. Collaboratively administrate empowered markets via plug-and-play networks. Dynamically procrastinate B2C users after installed base benefits. Dramatically visualize customer directed."},
    {"title": "Most Flattering Bangs for Your Face Shape", "cat": "Beauty", "date": "January 9, 2018",
     "url": SITE + "/2018/01/09/most-flattering-bangs-for-your-face-shape/",
     "audio": "https://w.soundcloud.com/player/?url=https%3A//api.soundcloud.com/tracks/588201783&color=%23b49a70&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=true",
     "excerpt": "Quickly maximize timely deliverables for real-time schemas. Dramatically maintain clicks-and-mortar solutions without functional solutions. Objectively innovate empowered manufactured products whereas parallel platforms. Holisticly predominate extensible testing procedures for reliable supply chains after maintainable products."},
    {"title": "How to Moisturize Hair That’s Feeling Dry", "cat": "Beauty", "date": "January 8, 2018",
     "url": SITE + "/2018/01/08/how-to-moisturize-hair-thats-feeling-dry/", "img": up("2021/10/post_12-1280x640.jpg"),
     "excerpt": "Collaboratively administrate empowered markets via plug-and-play networks. Dynamically procrastinate B2C users after installed base benefits. Dramatically visualize customer directed convergence without revolutionary ROI. Bespoke la croix portland tacos pork belly hot chicken scenester umami cliche vape poutine."},
    {"title": "9 Reasons to Use Coconut Oil in Your Routine", "cat": "Products", "date": "July 20, 2017",
     "url": SITE + "/2017/07/20/9-reasons-to-use-coconut-oil-in-your-routine/", "img": up("2018/09/post_08-1280x640.jpg"),
     "quote": ("Hair is a beautiful form of self-expression.", "Carolyn Aronson"),
     "excerpt": "Professionally fashion wireless leadership rather than prospective experiences. Energistically myocardinate clicks-and-mortar testing procedures. Interactively coordinate proactive e-commerce via process-centric “outside the box” thinking. Completely pursue scalable customer service through sustainable potentialities engage."},
]
BLOG_OLDER = SITE + "/about/blog/page/2/"
BLOG_CATEGORIES = ["Beauty", "Hair", "Hairstyle", "Products"]
# Recent-post thumbnails used in the original sidebar
BLOG_THUMBS = [up("2021/10/post_11-160x160.jpg"), up("2018/09/post_02-160x160.jpg"), up("2018/09/post_03-160x160.jpg"),
               up("2018/09/post_04-160x160.jpg"), up("2018/09/post_05-160x160.jpg")]

# Contact form – fields of the original Contact Form 7 form (id 2306)
CF7_ID = "2306"
