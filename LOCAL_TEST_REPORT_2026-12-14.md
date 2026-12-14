# Local end-to-end test report (2026-12-14)

What was checked: everything from the client's feedback (Owner-scoped Admin, Owner can edit/delete Admin events, Admin can use AI) and the security fixes, run first to last on this Mac against a real backend. Nothing was deployed. Full change list: `CHANGES_2026-12-14_SECURITY_AND_ADMIN.md`.

## 1. Local environment

| Piece | How it ran locally |
|---|---|
| Backend API | `fam_sched_backend`, Node 22 (`/opt/homebrew/opt/node@22`), `npx ts-node --transpile-only src/server.ts`, API `http://localhost:2000/api/v1`, socket `http://localhost:2001` |
| MongoDB | single-node replica set `rs0` (MongoDB 7.0) on port 27027, throwaway data |
| Redis | `redis-server --port 6380` (Homebrew), no persistence |
| Email | local SMTP catcher on port 2525: OTP and invite mails are saved to files, nothing is sent out |
| AI server | `ai_server`, `uvicorn main:app --port 2007`, same `JWT_ACCESS_SECRET` as the backend |
| App | iOS simulator (iPhone 17 Pro), debug build, `.env` pointing to `localhost` |
| Firebase | no `firebase.json` locally, so push notifications are not sent (logged only) |

The backend `.env` and app `.env` written for this run are local-only, use fresh random secrets and are gitignored. Do not deploy them.

## 2. API end-to-end results: 65/65 passed

Four real accounts were used each run: Owner, Admin, Member and an Outsider. They signed up the normal way (sign-up → OTP from the email → login).

### Client feedback

| ID | Check | Result |
|---|---|---|
| MEM-1..5 | Owner invites Admin + Member; invite email sent; after sign-in both are `active`; Owner's list shows `member_admin` | PASS |
| MEM-6..7 | Invited person who signs up in the app with the same email (never opened the link) can log in and lands on the Owner's calendar as an active member | PASS (fixed today, see §4) |
| ROLE-1..4 | `my-profile.familyMemberships` gives Admin `role: member_admin` with `ownerName`, `ownerPremium`; Member gets `user`; `User.role` stays `user` | PASS |
| ADM-1..3 | Admin can list the Owner's members; Member and Outsider get 403 | PASS |
| ADM-4..7 | Admin can invite to the Owner's calendar; role forced to `user`; new person gets a single-use accept-invite link and can set a password | PASS |
| ADM-8..10 | Only the Owner can change roles or remove members (Admin and Member get 403) | PASS |
| EV-1..3 | Owner creates events; Admin creates on the Owner's calendar (`user = Owner`, `createdBy = Admin`) | PASS |
| EV-4..5 | Member and Outsider cannot create on the Owner's calendar (403) | PASS |
| EV-6..8 | Admin sees the Owner's whole calendar; Outsider sees nothing and gets 403 by id | PASS |
| EV-9 | Admin can edit the Owner's event | PASS |
| **EV-10** | **Owner can edit an Admin's event (client request)** | PASS |
| **EV-14** | **Owner can delete an Admin's event (client request)** | PASS |
| EV-11..12 | Member cannot edit or delete | PASS |
| EV-13, NOT-1..3 | Member accepts an assigned event; Owner gets the notification; only the owner of a notification can mark it read | PASS |
| EV-15 | Deleted event disappears from the Admin's view right away (cache cleared) | PASS |
| ADM-11..14 | Owner demotes Admin → loses create/edit at once; Owner promotes again | PASS |
| RT-1..4 | Socket needs a valid token; Owner gets `events::<id>` live when the Admin changes something; demoted user gets `membership::<id>` live | PASS |

### Security

| ID | Check | Result |
|---|---|---|
| SEC-1 | Invite link cannot be used twice | PASS |
| SEC-2..3 | Normal user cannot list or read other users | PASS |
| SEC-4 | OTP / reset tokens are refused as login tokens | PASS |
| SEC-5..6 | `{"$ne": null}` style login and wrong password refused | PASS |
| SEC-7..8 | Sign-up and profile update cannot set `role` | PASS |
| SEC-9 | RevenueCat webhook without the secret → 401 | PASS |
| SEC-10..11 | Password reset impossible without the emailed OTP; the real password still works | PASS |
| SEC-12 | CORS does not allow unknown browser origins | PASS |
| SEC-13 | Password guessing on one account → 429 | PASS |
| SEC-14 | Spoofed `X-Forwarded-For` / `CF-Connecting-IP` cannot bypass the limit | PASS (fixed today) |
| SEC-15 | Another account on the same Wi-Fi/IP can still log in while one is blocked | PASS (fixed today) |
| APP-1 | Terms URL used by the app (`/contents?key=termsAndConditions`) answers | PASS |

### AI server

| ID | Check | Result |
|---|---|---|
| AI-1..3 | No token, OTP token, forged token → 401 | PASS |
| AI-4 | Admin (`member_admin`) token is accepted by the AI server | PASS (auth) |
| AI-4 | Event generation itself | **Blocked: the `OPENAI_API_KEY` in `ai_server/.env` is rejected by OpenAI (invalid/revoked)**. The server now answers a clean 503 and the app shows "AI service is unavailable. Please try again later." |

In the app, an Admin's AI button works on the Owner's plan: `Entitlement.hasPremiumAccess` = own subscription OR an active `member_admin` membership whose `ownerPremium` is not `false`.

### Other automated checks

- Backend `npx tsc --noEmit`: OK. Backend jest: 3 suites, 16 tests passed.
- AI server pytest: 9 passed.
- App `flutter test test/family_role_test.dart`: 7 passed. `flutter analyze` on changed files: no new issues.

## 3. App on the simulator

iOS simulator (iPhone 17 Pro), debug build against the local backend. Theme, colors and texts looked unchanged.

| ID | Step | What happened | Result |
|---|---|---|---|
| UI-1 | Onboarding → sign in as Admin | Logged in; home shows the Owner's calendar (Owner's and Admin's events) | PASS |
| UI-2 | Admin while the Owner has **no** plan | Subscription sheet shown (expected: Admin works on the Owner's plan) | PASS |
| UI-3 | Owner given an active plan (local DB) → Admin reopens app | No subscription sheet; Admin has premium tools | PASS |
| UI-4 | Admin → + → Create with AI | AI consent dialog → AI screen → request reaches AI server with the Admin's token; shows "AI service is unavailable. Please try again later." because the OpenAI key is invalid | PASS (generation blocked by key) |
| UI-5 | Owner creates an event (API) while Admin is on the calendar | Appears on the Admin's screen within ~2 s without refresh (socket) | PASS |
| UI-6 | Admin opens the Owner's event | Edit, Delete and Resend invite shown | PASS |
| UI-7 | Admin → Account → Group Member | Owner's members listed with Admin/Member and Active badges; "Add Group Members" shown | PASS |
| UI-8 | Log out → sign in as Member | Member sees only events assigned to them | PASS |
| UI-9 | Member opens an event | Only Accept / Reject (no Edit/Delete) | PASS |
| UI-10 | Member taps Accept | "Event accepted successfully", pending dot gone | PASS |

The backend log showed no unexpected errors during the run (only the expected "no Firebase project" notices).

Local test accounts (password `Passw0rd!`, local database only):

| Account | Email |
|---|---|
| Owner | owner.local@anyday.test |
| Admin (member_admin) | admin.local@anyday.test |
| Member | member.local@anyday.test |

## 4. Bugs found by testing and fixed today

| # | Problem | Fix |
|---|---|---|
| T-1 | Rate limiter read `X-Forwarded-For` / `CF-Connecting-IP` straight from the request, so anyone could dodge the login limit by sending a fake header. | `src/app/middleware/security.ts`: uses `req.ip`; `CF-Connecting-IP` only when `TRUST_CLOUDFLARE_IP=true`. `src/app.ts`: `trust proxy` defaults to private-network proxies only (`TRUST_PROXY` env to override). |
| T-2 | Login limit was 30 per IP: one family on one Wi-Fi could lock each other out, and one IP could guess 30 passwords on one account. | Login limit is now 10 per IP+email plus 100 per IP (15 min). |
| T-3 | If Firebase had a problem (outage, credentials), every email login failed with "FCM Token is invalid", and a failed login push threw a 500. | `auth.utils.ts`: only a token Firebase calls invalid is refused; the login push is best effort. |
| T-4 | A person invited by email who signs up in the app instead of opening the link got "User already exists" and was stuck. | `user.service.ts` + `otp.service.ts`: they can sign up with the same email; after the emailed OTP is verified the invite completes and they join the calendar. The invite link keeps working. |
| T-5 | AI errors (bad OpenAI key, outage) returned a bare 500, and the app showed "Server Error: 500. Check if URL is correct." | `ai_server/app/routes/api_service.py`: clean 503 JSON. `event_repository.dart`: shows the server's message when there is one (old texts kept as fallback). |

| T-6 | With real Firebase connected, a missing or invalid push token blocked sign-in ("FCM Token is invalid"). The app sent the text `"null"` when it had no token (simulator, push permission denied), so those people could not log in at all — email, Google or Apple. Likely related to ANY-003. | Backend `auth.utils.ts` `usableFcmToken()` + `auth.service.ts` (email, Google, Apple): sign-in goes ahead and an unusable token is simply not stored. App `sign_in_controller.dart`: sends `''` instead of `"null"`. |

| T-7 | "Keep me logged in" stored the password in plain text on the device. | App `sign_in_controller.dart`: remembers the email only; old saved passwords are deleted on first open. UI text unchanged. |

Theme, colors and the client's JSON texts were not touched.

### Retest with the client's Firebase service account (same day)

- `firebase.json` (project `fam-sched-app`) loaded: backend starts without the "Firebase not found" warning; push and token checks now go to real Firebase.
- API e2e: 65/65 still pass; backend jest 16/16.
- OpenAI key supplied again is the **same key** already in `ai_server/.env`; OpenAI still answers `401 invalid_api_key`. A newly created key is needed.

### Other observations from the app run

- **Password saved in plain text on the phone — fixed (T-7).** "Keep me logged in" used to store the email **and password** in GetStorage (`savedPassword`). Decision (2026-12-14): keep only the email. `sign_in_controller.dart` no longer saves the password and deletes any password saved by older versions on first open. Checked on the simulator: after login with the box ticked, storage holds the email and session token only; the password text is nowhere in the file.
- **Account switch seen once:** after logging out as Admin and in as Member, a later app relaunch opened as the Admin again (stored token/`MyId` were the Admin's while Member-only data was also present). "Keep me logged in" was ticked with the Admin's saved credentials. Could not reproduce cleanly on the simulator; to be retested on a real device.


## 5. Still open (needs the client / server owner)

- **Backend `.env` is still tracked by git** (it holds local test secrets right now). Before any commit: `git rm --cached .env` in `fam_sched_backend` (it is already in `.gitignore`), then commit. Never commit a real `.env`.

- New `OPENAI_API_KEY` (the current one, also the one sent again on 2026-12-14, is rejected by OpenAI) — AI cannot work until then. Create a new key in the OpenAI dashboard and revoke the old one.
- Web page `CLIENT_URL/accept-invite` must exist on the dashboard (the invite email links there). Until it does, invitees can join by signing up in the app with the same email (T-4).
- `ownerPremium` comes from RevenueCat: configure the webhook with `REVENUECAT_WEBHOOK_SECRET`, otherwise Admins see the subscription sheet for AI/premium tools.
- Production `.env`: set `TRUST_PROXY` to match the real setup (empty when behind nginx/cloudflared on the same host), `TRUST_CLOUDFLARE_IP=true` only if the API is reachable solely through Cloudflare.
- Everything from `CHANGES_2026-12-14_SECURITY_AND_ADMIN.md` §6 (rotate secrets, run the role migration, HTTPS, SPF/DKIM/DMARC, TestFlight for Dara Falahi).

## 6. Run it yourself (what was used today)

1. Node 22: `export PATH=/opt/homebrew/opt/node@22/bin:$PATH` (Node 26 breaks `jsonwebtoken`).
2. Redis: `/opt/homebrew/opt/redis/bin/redis-server --port 6380 --save ''`
3. MongoDB replica set: any MongoDB 7 started with `--replSet rs0` (today: an in-memory one via `mongodb-memory-server` on port 27027). Production uses `docker-compose.yml`.
4. Backend: fill `.env` from `.env.example` (local values: `DATABASE_URL=mongodb://127.0.0.1:27027/anyday?replicaSet=rs0`, `REDIS_HOST=127.0.0.1`, `REDIS_PORT=6380`, `PORT=2000`, `SOCKET_PORT=2001`, SMTP to a local catcher), then `npx ts-node --transpile-only src/server.ts`.
5. AI server: `cd ai_server && JWT_ACCESS_SECRET=<same as backend> python -m uvicorn main:app --port 2007` (needs a working `OPENAI_API_KEY`).
6. App: `.env` with `BASE_URL=http://localhost:2000/api/v1`, `SOCKET_URL=http://localhost:2001`, `AI_URL=http://127.0.0.1:2007/api/v1/generate-events`, `PRODUCTION=false`; then `flutter run` on the iOS simulator (Android emulator: use `10.0.2.2` instead of `localhost`).
