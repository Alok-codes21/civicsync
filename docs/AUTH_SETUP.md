# Turning on Google sign-in and email codes

The backend ships with both sign-in methods **off**. With no configuration:

- `POST /api/auth/email/otp/request` answers `503` and sends nothing.
- `/api/auth/google/start` answers `503`.
- `GET /api/auth/providers` reports `google.enabled:false` and `emailOtp.enabled:false`, so the frontend can hide the buttons.
- Username + password login and citizen signup keep working exactly as before.

You need three things: a Google OAuth client, a way to send email, and five environment variables. Steps are in the order to do them.

---

## 1. Google OAuth client (about 10 minutes)

Do this with the Google account that should own the project, in https://console.cloud.google.com/.

1. **Create or pick a project.** Top bar → project selector → **New project** → name it `CivicSync` → Create, then make sure it is the selected project.
2. **Register the app** (the console calls this *Google Auth Platform*; older screens call it *OAuth consent screen*). Open **Google Auth Platform → Branding** (or **APIs & Services → OAuth consent screen**):
   - App name: `CivicSync`, user support email: your email, developer contact: your email.
   - Audience / User type: **External**. Save.
3. **Add scopes.** **Data Access** → Add or remove scopes → tick `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile` → Update → Save. Nothing else is needed; the backend asks for exactly these three.
4. **Add test users while the app is in Testing.** **Audience → Test users → Add users**: your own Gmail plus anyone who should be able to sign in during the demo (up to 100). Testing mode is fine for a demo and needs no Google verification. If you later press **Publish app**, anyone with a Google account can sign in.
5. **Create the client.** **Clients → Create client** (older screens: **Credentials → Create credentials → OAuth client ID**):
   - Application type: **Web application**
   - Name: `CivicSync backend`
   - **Authorized JavaScript origins**: leave empty (the backend, not the browser, talks to Google).
   - **Authorized redirect URIs** — add each address you will actually run, exactly, including scheme, port and path:
     - `http://127.0.0.1:3001/api/auth/google/callback` (local)
     - `https://civicsync-limited-demo.onrender.com/api/auth/google/callback` (the Render demo)
     - add `http://localhost:3001/api/auth/google/callback` only if you also browse the backend as `localhost` rather than `127.0.0.1` — Google treats them as different addresses.
   - Create, then copy the **Client ID** and **Client secret**. The secret is shown once.

What the backend needs from this step:

| Variable | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | the `...apps.googleusercontent.com` client ID |
| `GOOGLE_CLIENT_SECRET` | the client secret |
| `GOOGLE_REDIRECT_URI` | the exact callback URL for this deployment, e.g. `https://civicsync-limited-demo.onrender.com/api/auth/google/callback` |

A mismatch between `GOOGLE_REDIRECT_URI` and the registered redirect URI is the usual cause of Google's `redirect_uri_mismatch` page. Note also that Google deletes OAuth clients that stay unused for six months.

---

## 2. Sending the email code

**Use Brevo if the backend runs on Render's free plan.** Render's free web services cannot open outbound connections on SMTP ports 25, 465 or 587, so an SMTP login times out there even with correct credentials (Render changelog, 16 Sep 2025: https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports). Brevo's HTTPS API works on the free plan.

### Option A — Brevo API (recommended for the Render demo)

1. Create a free account at https://www.brevo.com/ (free plan: 300 emails/day, shared by transactional and campaign mail).
2. **Verify the sender address.** Settings → **Senders, Domains & IPs → Senders → Add a sender**: use the address you want the code to come from (your Gmail is fine). Brevo emails a 6-digit code to that address; enter it to verify. A free-mail sender works for a demo; for anything real, authenticate a domain you own.
3. **Create an API key.** Settings → **SMTP & API → API keys** → create a v3 key (Restricted access is fine) and copy it. This is an API key, not the SMTP key.
4. Set:

| Variable | Value |
|---|---|
| `EMAIL_PROVIDER` | `brevo` |
| `BREVO_API_KEY` | the `xkeysib-...` key |
| `MAIL_FROM` | the verified sender address |
| `MAIL_FROM_NAME` | `CivicSync` (optional) |

### Option B — Gmail SMTP (local machine only)

Only for running on your own laptop, because of the Render port block. Gmail requires 2-Step Verification on the account.

1. Turn on 2-Step Verification: https://myaccount.google.com/security → **2-Step Verification**.
2. Create an app password: https://myaccount.google.com/apppasswords → name it `CivicSync` → copy the 16-character password (spaces are fine).
3. Set:

| Variable | Value |
|---|---|
| `EMAIL_PROVIDER` | `smtp` |
| `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_PORT` | `587` (STARTTLS) |
| `SMTP_USER` | the full Gmail address |
| `SMTP_PASS` | the 16-character app password |
| `MAIL_FROM` | the same Gmail address (Gmail will not send as another address) |

Any other provider works the same way: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (`SMTP_SECURE=true` for implicit TLS on port 465). A server that does not offer STARTTLS is refused rather than sent to in the clear; `SMTP_ALLOW_PLAINTEXT=true` exists only for a local sink such as Mailpit or MailHog on port 1025. `SMTP_CA_FILE` takes a PEM file when your mail server uses a private certificate authority.

---

## 3. Two more variables

| Variable | Why |
|---|---|
| `OTP_SECRET` | keys the HMAC that protects stored codes. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Without it a random per-process key is used, and every restart invalidates outstanding codes. |
| `AUTH_REDIRECT_ORIGINS` | comma-separated origins allowed to receive the browser back after Google sign-in, e.g. `http://localhost:5173,https://civicsync-limited-demo.onrender.com`. Anything not listed is refused, so the callback cannot be used as an open redirect. |

Optional tuning: `OTP_TTL_MINUTES` (default 10, allowed 2-30), `OTP_MAX_ATTEMPTS` (default 5, allowed 3-10), `OTP_RESEND_SECONDS` (default 60, allowed 30-600).

---

## 4. Set them and check

Local:

```
EMAIL_PROVIDER=brevo BREVO_API_KEY=... MAIL_FROM=... OTP_SECRET=... \
GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... \
GOOGLE_REDIRECT_URI=http://127.0.0.1:3001/api/auth/google/callback \
AUTH_REDIRECT_ORIGINS=http://localhost:5173 \
DEMO_MODE=true npm start
```

Render: dashboard → your service → **Environment** → add the same variables → save and let it redeploy.

Then check one endpoint:

```
curl https://<your-host>/api/auth/providers
```

Expected once everything is set:

```json
{"password":true,
 "google":{"enabled":true,"clientId":"....apps.googleusercontent.com"},
 "emailOtp":{"enabled":true,"delivery":"brevo"},
 "sessionHours":12}
```

If `emailOtp.enabled` is false, `EMAIL_PROVIDER` and `MAIL_FROM` did not both land. If `google.enabled` is false, one of the three `GOOGLE_*` variables is missing.

---

## Frontend contract

Email code:

1. `POST /api/auth/email/otp/request` with `{"email":"citizen@example.com"}` → `202 {"sent":true,"expiresInSec":600,"resendAfterSec":60}`. The answer is identical whether or not that address has an account, so do not treat it as "account exists". `429` carries `Retry-After`; `503` means email is not configured on that server.
2. `POST /api/auth/email/otp/verify` with `{"email":"...","code":"123456","name":"optional"}` → `200 {"token":"...","user":{...}}`. `401` means wrong, expired, already used, or too many guesses: ask for a new code. The session is the same 12-hour bearer token as password login, so send it as `Authorization: Bearer <token>`.

Google:

1. Send the browser to `GET /api/auth/google/start?return_to=<frontend URL>`. Without `return_to` the callback answers JSON instead of redirecting (handy with curl); add `&format=json` to get the Google URL as JSON instead of a redirect.
2. After Google, the browser lands on `return_to` with either `#code=<one-time code>` or `#error=<message>` in the fragment.
3. `POST /api/auth/google/exchange` with `{"code":"..."}` → `200 {"token":"...","user":{...}}`. The code lasts two minutes and works once, so the token itself never appears in a URL or browser history.

Both flows only ever produce a `citizen` session. Staff roles still come from seeding or `scripts/provision-user.cjs` and sign in with username and password.
