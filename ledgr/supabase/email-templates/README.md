# LEDGR email templates

Branded versions of the emails Supabase sends (confirm sign-up, reset password, magic link, change email, invite).

To use them: Supabase dashboard -> Authentication -> Email Templates. For each one, set the subject below and paste the matching file's HTML into "Message body", then Save.

| Template in Supabase | File | Subject |
|---|---|---|
| Confirm signup | confirm-signup.html | Confirm your LEDGR email |
| Reset Password | reset-password.html | Reset your LEDGR password |
| Magic Link | magic-link.html | Your LEDGR sign-in link |
| Change Email Address | change-email.html | Confirm your new LEDGR email |
| Invite user | invite.html | You're invited to LEDGR |

Edit the wording in make.py and run `python3 make.py` to rebuild them.

## Why the links go to /auth/confirm

Every template links to `https://www.ledgrjournal.app/auth/confirm?token_hash={{ .TokenHash }}&type=…`.
That page signs the person in with `verifyOtp`, so the link works in any browser or on any device,
including inside the Gmail or Mail app. The old `{{ .ConfirmationURL }}` link only worked in the browser
where the person signed up.
