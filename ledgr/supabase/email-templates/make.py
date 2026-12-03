"""Builds LEDGR's Supabase Auth email templates. Paste each .html into Supabase: Authentication -> Email Templates."""
import pathlib
LOGO = "https://www.ledgrjournal.app/icon-192.png"
def page(pre, title, body, button, url_var, after):
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light"><title>{title}</title></head>
<body style="margin:0;padding:0;background:#000000;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{pre}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#000000;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
<tr><td style="padding:0 4px 28px 4px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle;"><img src="{LOGO}" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;"></td>
<td style="vertical-align:middle;padding-left:12px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:5px;color:#ffffff;">LEDGR</td>
</tr></table></td></tr>
<tr><td style="background:#0f0f0f;border:1px solid #262626;border-radius:20px;padding:40px 36px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<h1 style="margin:0 0 14px 0;font-size:26px;line-height:1.25;font-weight:700;letter-spacing:-0.5px;color:#ffffff;">{title}</h1>
<p style="margin:0 0 30px 0;font-size:15px;line-height:1.6;color:#a3a3a3;">{body}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-radius:12px;background:#ffffff;">
<a href="{{{{ {url_var} }}}}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;color:#000000;text-decoration:none;border-radius:12px;">{button}</a>
</td></tr></table>
<p style="margin:30px 0 0 0;font-size:13px;line-height:1.6;color:#737373;">{after}</p>
<p style="margin:18px 0 0 0;font-size:12px;line-height:1.6;color:#525252;word-break:break-all;">Button not working? Paste this link into your browser:<br><a href="{{{{ {url_var} }}}}" style="color:#a3a3a3;">{{{{ {url_var} }}}}</a></p>
</td></tr>
<tr><td style="padding:26px 4px 0 4px;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:#525252;">
<span style="color:#8a8a8a;">Discipline over impulse.</span><br>
LEDGR · <a href="https://www.ledgrjournal.app" style="color:#8a8a8a;text-decoration:none;">ledgrjournal.app</a><br>
You got this email because someone used {{{{ .Email }}}} on LEDGR.
</td></tr>
</table></td></tr></table></body></html>
"""
T = {
 "confirm-signup": ("Confirm your email to start journaling.", "Confirm your email", "Welcome to LEDGR. Confirm your email and your journal will sync to your account, so it's safe on every device.", "Confirm email", ".ConfirmationURL", "If you didn't sign up for LEDGR, you can ignore this email. No account will be created."),
 "reset-password": ("Reset your LEDGR password.", "Reset your password", "Someone asked to reset the password for your LEDGR account. Click below to choose a new one. The link works for one hour.", "Choose a new password", ".ConfirmationURL", "If you didn't ask for this, ignore this email. Your password stays the same."),
 "magic-link": ("Your LEDGR sign-in link.", "Sign in to LEDGR", "Click below to sign in. The link works once and expires in one hour.", "Sign in", ".ConfirmationURL", "If you didn't try to sign in, ignore this email."),
 "change-email": ("Confirm your new email for LEDGR.", "Confirm your new email", "Click below to confirm {{ .NewEmail }} as the new email for your LEDGR account.", "Confirm new email", ".ConfirmationURL", "If you didn't ask for this change, ignore this email and your email stays the same."),
 "invite": ("You're invited to LEDGR.", "You're invited to LEDGR", "You've been invited to LEDGR, the trading journal built for discipline. Click below to accept and set up your account.", "Accept invite", ".ConfirmationURL", "If you weren't expecting this, you can ignore this email."),
}
here = pathlib.Path(__file__).parent
for name, (pre, title, body, btn, var, after) in T.items():
    (here / f"{name}.html").write_text(page(pre, title, body, btn, var, after))
print("written", len(T))
