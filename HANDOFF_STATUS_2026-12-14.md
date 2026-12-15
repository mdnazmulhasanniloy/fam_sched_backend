# Handoff: where the project stands (2026-12-14)

Read this first in a new session. It says what is done, what is not, where every piece lives and how to run it.
Details: `CHANGES_2026-12-14_SECURITY_AND_ADMIN.md` (what changed), `LOCAL_TEST_REPORT_2026-12-14.md` (tests, bugs T-1..T-7), `ADMIN_ACCESS_AND_TRACKER_STATUS.md` (tracker + client decisions).

## 1. Repos and branches

| Repo | Path | Branch | State |
|---|---|---|---|
| App (Flutter, "Anyday") | `/Users/ziaulhoque/flutter_projects/fam_sched` | `bug_fixing`, merged into `main` (2026-12-15) | Committed and pushed |
| Backend (Express/TS + `ai_server/` FastAPI) | `/Users/ziaulhoque/Backend_projects/fam_sched_backend` | `bug_fixing`, merged into `main` (2026-12-15) | Committed and pushed |

Copies of the change log, test report and this file are also in the backend root.

## 2. Client rules (do not break)

- **Never change the theme, colors or the client's JSON/text.** The client set their business colors and texts themselves.
- Client decisions (2026-12-14):
  - Admin access follows the Owner-scoped model.
  - The Owner can edit and delete Admin events.
  - Admins can use AI on the Owner's plan.
- Send the build to Dara Falahi (TestFlight).

## 3. Status against client feedback

### Done (tested locally)
| Item | Note |
|---|---|
| ANY-004, 006, 007, 009, 010, 013, 014 | Client verified earlier |
| ANY-002 | Invited member is Pending until they accept or sign in, then Active |
| ANY-008 | Role saved on the membership (`member_admin`); promote and demote work live |
| ANY-011 | Owner gets "Member joined" when an invitee becomes Active |
| Owner-scoped Admin | Admin can create, edit and delete events on the Owner's calendar and invite members (always as plain members). Only the Owner can change roles or billing. |
| Owner edits/deletes Admin events | Client request, tested |
| Admin uses AI on Owner's plan | Gate works in the app. Generation is blocked only by the OpenAI key (see §4). |
| Malware removal + security fixes | API e2e 65/65, backend jest 16/16, AI pytest 9/9, app role tests 7/7 |
| Bugs from testing T-1..T-7 | Rate-limit IP spoof, per-account login limit, Firebase outage blocked login, invited user stuck at sign-up, raw AI 500 message, invalid/"null" FCM token blocked login (likely ANY-003 cause), plain-text password in "Keep me logged in" |

### Partly done
| Item | Done | Left |
|---|---|---|
| ANY-001 branded, non-spam invite | Branded Anyday email sends | SPF/DKIM/DMARC on the sending domain (DNS owner) |
| ANY-003 invitee sign-in incl. Google/Apple | Invite link + app sign-up with the same email both work; FCM login fix (T-6) | Test Google/Apple on a real device; confirm the dashboard has a `CLIENT_URL/accept-invite` page |
| ANY-005 notification + live event | Socket live update (~2 s) works | Push on a real phone |
| ANY-012 invite visible + reminder | Pending invites visible; reminder job exists (`src/app/job/event.worker.ts`) | Time-based reminder not tested |

### Not done / needs the user or client
1. **New OpenAI key.** The key in `ai_server/.env`, which the client sent again, is rejected by OpenAI (`401 invalid_api_key`). AI does not work until it is replaced.
2. **Real-device tests:**
   - Google and Apple sign-in.
   - Push notifications.
   - Account switch seen once on the simulator: after logging out as Admin and in as Member, a relaunch opened as Admin. It could not be reproduced.
3. **Real subscription account.** It lives in production. The user tests it themselves; Claude does not log in to production with someone's password. That password was shared in chat, so it should be changed.
4. **Before deploy:**
   - Rotate all secrets.
   - Backend `.env` is no longer tracked (checked 2026-12-15: only `.env.example` is tracked; `.gitignore` covers `.env`). The old `.env` still exists in git history (commit `9d43de1` removed it earlier), so rotating every secret is what protects you.
   - Run the role migration: `npx ts-node scripts/migrate-member-roles.ts` (dry run), then add `--apply`.
   - Put HTTPS on the API (the app default is still `http://<ip>:2000`).
   - Set `CORS_ORIGINS`, `REVENUECAT_WEBHOOK_SECRET`, `TRUST_PROXY` and `TRUST_CLOUDFLARE_IP`.
   - Configure the RevenueCat webhook. Without it `ownerPremium` stays false and Admins hit the paywall.
5. Both repos are committed and merged into `main`. Cloudflare tunnel / upload not done.

## 4. Secrets: where they are (never commit, never paste values in docs)

| Secret | Location | Git |
|---|---|---|
| Firebase service account (project `fam-sched-app`) | backend `firebase.json` | ignored |
| OpenAI key | backend `ai_server/.env` and backend `.env` (`OPENAI_API_KEY`) | ignored |
| Local JWT/SMTP test values | backend `.env` (local only) | ignored (not tracked) |
| App config | app `.env` (points at `localhost` for local testing) | ignored |

## 5. Run everything locally

- **Node:** use Node 22 (`export PATH=/opt/homebrew/opt/node@22/bin:$PATH`). Node 26 breaks `jsonwebtoken`.
- **Redis:** `/opt/homebrew/opt/redis/bin/redis-server --port 6380 --save ''`
- **MongoDB:** needs a replica set `rs0`. On 2026-12-14 it ran in memory via `mongodb-memory-server` on port 27027 (the helper lived in a temporary scratchpad, so recreate it if needed). Docker or Homebrew `mongod --replSet rs0` also works.
- **Backend:**
  ```bash
  cd fam_sched_backend && npx ts-node --transpile-only src/server.ts
  ```
  - API: `:2000/api/v1`
  - Socket: `:2001`
  - Email went to a local SMTP catcher on `:2525`.
- **AI server:**
  ```bash
  cd ai_server && JWT_ACCESS_SECRET=<same as backend> python -m uvicorn main:app --port 2007
  ```
- **App:** create a `.env` with:
  ```
  BASE_URL=http://localhost:2000/api/v1
  SOCKET_URL=http://localhost:2001
  AI_URL=http://127.0.0.1:2007/api/v1/generate-events
  PRODUCTION=false
  ```
  - Build for the simulator: `flutter build ios --simulator --debug`.
  - Use `10.0.2.2` instead of `localhost` on the Android emulator.
  - **After every build** restore the regenerated files:
    ```bash
    git checkout -- pubspec.lock macos/Flutter/GeneratedPluginRegistrant.swift windows/flutter/generated_plugin_registrant.cc windows/flutter/generated_plugins.cmake
    ```
    The newer Flutter SDK rewrites them and they are not part of this work.
- **Local test accounts:** password `Passw0rd!`, local database only, gone when the in-memory DB stops.
  - `owner.local@anyday.test` (has a fake paid plan in the local DB)
  - `admin.local@anyday.test`
  - `member.local@anyday.test`
- **Tests:**
  - Backend: `npx jest` (Node 22) and `npx tsc --noEmit`.
  - AI server: `python -m pytest tests`.
  - App: `flutter test test/family_role_test.dart`.
  - `test/widget_test.dart` was already broken before this work.

## 6. Files changed today after the main change log

- Backend:
  - `src/app/middleware/security.ts` and `src/app.ts`: rate-limit IP, login limits, trust proxy.
  - `src/app/modules/auth/auth.utils.ts` and `auth.service.ts`: FCM token handling.
  - `src/app/modules/user/user.service.ts` and `src/app/modules/otp/otp.service.ts`: invitee sign-up.
  - `ai_server/app/routes/api_service.py`: clean 503.
  - `.env.example`: `TRUST_PROXY`, `TRUST_CLOUDFLARE_IP`.
  - `.gitignore`: `.env`.
- App:
  - `lib/view/homeView/addEventView/event_repository/event_repository.dart`: shows the AI server's error message.
  - `lib/view/AuthenticationView/controller/sign_in_controller.dart`: `fcmToken ?? ''`; remembers the email only.
