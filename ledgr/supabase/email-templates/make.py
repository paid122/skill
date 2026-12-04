"""Builds LEDGR's Supabase Auth email templates.

Paste each .html into Supabase: Authentication -> Email Templates (see README.md).
Images are served from ledgrjournal.app/email/ (ledgr/public/email), so they only show once the site is deployed.
"""
import pathlib

SITE = "https://www.ledgrjournal.app"
IMG = f"{SITE}/email"
FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
MONO = "'JetBrains Mono',SFMono-Regular,Menlo,Consolas,monospace"


def features(rows):
    out = ""
    for icon, title, text in rows:
        out += f"""<tr><td style="padding:0 0 18px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
<td width="44" style="vertical-align:top;"><img src="{IMG}/icon-{icon}.png" width="44" height="44" alt="" style="display:block;border:0;border-radius:12px;"></td>
<td style="vertical-align:top;padding-left:16px;font-family:{FONT};">
<p style="margin:2px 0 3px 0;font-size:15px;font-weight:600;color:#ffffff;">{title}</p>
<p style="margin:0;font-size:14px;line-height:1.5;color:#8f8f8f;">{text}</p>
</td></tr></table></td></tr>"""
    return f"""<tr><td style="padding:34px 40px 0 40px;">
<p style="margin:0 0 20px 0;font-family:{MONO};font-size:11px;letter-spacing:2px;color:#6b6b6b;">WHAT'S WAITING FOR YOU</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">{out}</table></td></tr>"""


def notice(icon, text):
    return f"""<tr><td style="padding:30px 40px 0 40px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#141414;border:1px solid #242424;border-radius:14px;"><tr>
<td width="44" style="padding:16px 0 16px 16px;vertical-align:middle;"><img src="{IMG}/icon-{icon}.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:10px;"></td>
<td style="padding:16px 18px 16px 14px;vertical-align:middle;font-family:{FONT};font-size:13px;line-height:1.55;color:#a3a3a3;">{text}</td>
</tr></table></td></tr>"""


def page(kind, pre, eyebrow, title, body, button, extra, after):
    # token_hash links work in any browser (e.g. inside the Gmail or Mail app), unlike {{ .ConfirmationURL }}.
    url = f"{SITE}/auth/confirm?token_hash={{{{ .TokenHash }}}}&amp;type={kind}"
    return f"""<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark">
<title>{title}</title>
<style>
@media (max-width:620px){{ .px{{padding-left:24px!important;padding-right:24px!important}} .h1{{font-size:28px!important}} }}
:root{{color-scheme:dark}}
</style></head>
<body style="margin:0;padding:0;background:#000000;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">{pre}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#000000" style="background:#000000;">
<tr><td align="center" style="padding:32px 12px 40px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">

<tr><td align="center" style="padding:0 0 22px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle;"><img src="{SITE}/icon-192.png" width="30" height="30" alt="" style="display:block;border:0;border-radius:8px;"></td>
<td style="vertical-align:middle;padding-left:11px;font-family:{FONT};font-size:14px;font-weight:700;letter-spacing:6px;color:#ffffff;">LEDGR</td>
</tr></table></td></tr>

<tr><td bgcolor="#0b0b0b" style="background:#0b0b0b;border:1px solid #222222;border-radius:24px;overflow:hidden;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding:0;"><img src="{IMG}/hero.png" width="600" alt="LEDGR" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:24px 24px 0 0;"></td></tr>
<tr><td style="padding:0 40px;"><div style="height:1px;line-height:1px;background:#1f1f1f;">&nbsp;</div></td></tr>

<tr><td class="px" style="padding:36px 40px 0 40px;font-family:{FONT};">
<p style="margin:0 0 12px 0;font-family:{MONO};font-size:11px;letter-spacing:2px;color:#6b6b6b;">{eyebrow}</p>
<h1 class="h1" style="margin:0 0 14px 0;font-size:32px;line-height:1.15;font-weight:800;letter-spacing:-0.8px;color:#ffffff;">{title}</h1>
<p style="margin:0;font-size:16px;line-height:1.65;color:#a3a3a3;">{body}</p>
</td></tr>

<tr><td class="px" style="padding:30px 40px 0 40px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#ffffff" style="border-radius:14px;background-color:#ffffff;background-image:linear-gradient(#ffffff,#ffffff);">
<a href="{url}" target="_blank" style="display:block;padding:17px 24px;font-family:{FONT};font-size:16px;font-weight:700;color:#000000;text-decoration:none;border-radius:14px;border:2px solid #ffffff;background-color:#ffffff;background-image:linear-gradient(#ffffff,#ffffff);"><span style="color:#000000;-webkit-text-fill-color:#000000;">{button}&nbsp;&rarr;</span></a>
</td></tr></table></td></tr>

{extra}

<tr><td class="px" style="padding:30px 40px 36px 40px;font-family:{FONT};">
<p style="margin:0 0 14px 0;font-size:13px;line-height:1.6;color:#7a7a7a;">{after}</p>
<p style="margin:0;font-size:12px;line-height:1.6;color:#555555;">Button not working? Copy this link into your browser:<br>
<a href="{url}" style="color:#8f8f8f;word-break:break-all;">{url}</a></p>
</td></tr>
</table></td></tr>

<tr><td align="center" style="padding:30px 20px 0 20px;font-family:{FONT};">
<p style="margin:0 0 14px 0;font-size:14px;font-style:italic;color:#8a8a8a;">Discipline over impulse.</p>
<p style="margin:0 0 16px 0;font-size:13px;">
<a href="{SITE}" style="color:#d4d4d4;text-decoration:none;">Website</a><span style="color:#3a3a3a;">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>
<a href="https://www.instagram.com/ledgrjournal" style="color:#d4d4d4;text-decoration:none;">Instagram</a><span style="color:#3a3a3a;">&nbsp;&nbsp;&middot;&nbsp;&nbsp;</span>
<a href="{SITE}/dashboard" style="color:#d4d4d4;text-decoration:none;">Open LEDGR</a></p>
<p style="margin:0;font-size:11px;line-height:1.7;color:#4d4d4d;">You got this email because {{{{ .Email }}}} was used on LEDGR.<br>
LEDGR is a trading journal, not financial advice.</p>
</td></tr>

</table></td></tr></table></body></html>
"""


WELCOME = features([
    ("journal", "Journal every trade", "Log your setup, notes and how you felt, in seconds."),
    ("score", "See your discipline score", "Find the habits that cost you money, not just the trades."),
    ("sync", "Synced everywhere", "Your journal on your laptop, phone and tablet."),
])

T = {
    "confirm-signup": ("email", "One click and your trading journal is ready.", "ONE LAST STEP", "Confirm your email",
                       "Welcome to LEDGR. Confirm your email and your journal syncs to your account, safe on every device.",
                       "Confirm my email", WELCOME, "Didn't sign up for LEDGR? Ignore this email and no account will be created."),
    "reset-password": ("recovery", "Choose a new password for your LEDGR account.", "ACCOUNT SECURITY", "Reset your password",
                       "Someone asked to reset the password for your LEDGR account. Choose a new one below. The link works for one hour.",
                       "Choose a new password", notice("shield", "<b style=\"color:#ffffff;\">Didn't ask for this?</b> Ignore this email. Your password stays the same and your journal is safe."),
                       "For your security, this link can only be used once."),
    "magic-link": ("email", "Your one-click sign-in link for LEDGR.", "SIGN IN", "Your sign-in link",
                   "Click below to sign in to LEDGR. The link works once and expires in one hour.",
                   "Sign in to LEDGR", notice("shield", "<b style=\"color:#ffffff;\">Didn't try to sign in?</b> Ignore this email. Nobody can get in without this link."),
                   "Links like this are never sent unless someone asks for one."),
    "change-email": ("email_change", "Confirm the new email for your LEDGR account.", "ACCOUNT SECURITY", "Confirm your new email",
                     "Click below to make {{ .NewEmail }} the email for your LEDGR account.",
                     "Confirm new email", notice("shield", "<b style=\"color:#ffffff;\">Didn't ask for this?</b> Ignore this email and your email stays the same."),
                     "Your journal and settings stay exactly as they are."),
    "invite": ("invite", "You're invited to LEDGR, the trading journal built for discipline.", "YOU'RE INVITED", "Join LEDGR",
               "You've been invited to LEDGR, the trading journal built for discipline. Accept below to set up your account.",
               "Accept invite", WELCOME, "Weren't expecting this? You can ignore this email."),
}

here = pathlib.Path(__file__).parent
for name, args in T.items():
    (here / f"{name}.html").write_text(page(*args))
print("written", len(T))
