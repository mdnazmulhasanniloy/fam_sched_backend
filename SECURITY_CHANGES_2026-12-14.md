# Changes – 2026-12-14: security fixes, malware removal, Owner-scoped Admin

Status: **implemented, not committed, not deployed.**
- App changes: this repo, branch `main` (uncommitted).
- Backend changes: `fam_sched_backend`, branch `security/malware-removal-and-admin-access` (uncommitted).

No theme, color, image, string or JSON text was changed in the app (client-owned branding).

---

## 1. Malware removed (backend)

| What | Where | Action |
|---|---|---|
| Hidden obfuscated script (~15.7k chars, `child_process` spawn detached + `eval`) | `initiate` | File deleted |
| Script ran before every npm command | `package.json` scripts (`node initiate && node initiate && …`) | Removed from all scripts |
| Remote-code loader: decoded `AUTH_API_KEY`, downloaded JS from a GitLab raw URL, `eval`'d it | end of `src/server.ts` | IIFE removed |
| The loader's key | `.env` (`AUTH_API_KEY`) | Removed (`.env` was otherwise empty) |
| Squatted npm packages named like Node built-ins | deps `child_process`, `fs`, `os`, `path` | Removed |

Introduced in commits `4ba9e6c` and `80c9932` (author name "Claude" – can be forged; not made by us).

**Action required:** treat every server or Docker image that ran this code as compromised. Rotate DB, JWT, SMTP, S3, Stripe, Firebase, RevenueCat and OpenAI secrets.

---

## 2. Backend security fixes

**Auth / password reset**
- Forgot-password previously returned a token that could reset any account's password without the OTP. Now:
  - the OTP is stored hashed (`passwordReset.otpHash`);
  - wrong attempts are capped at 5;
  - verifying the OTP issues a one-time `password_reset` token with a nonce;
  - the reset clears the nonce, so the token works once.
- Purpose-scoped JWTs (`verify_otp`, `reset_otp`, `password_reset`) are never accepted as access tokens (`src/app/utils/securityTokens.ts`).
- OTPs use `crypto.randomInt` (`otpGenerator.ts`).
- Reset also marks an unverified account verified, so the user can sign in afterwards.
- Google/Apple sign-up ignores any `role` sent by the client; new users are always `user`.

**Auth middleware** (`middleware/auth.ts`, `helpers/getUserDetailsFromToken.ts`)
- Requires `Bearer`.
- Rejects purpose tokens.
- Loads the user from the DB: deleted → 401, blocked → 403.
- Uses the DB role. A role mismatch is now 403 (was 401, which logged the app out).

**User data**
- `password` has `select:false`. Responses strip password, reset data, invite hash and OTP fields.
- Sign-up: role removed, verification/status fields stripped.
- `updateMyProfile` only accepts: name, bio, phone, gender, dateOfBirth, address, timezone, notification, alert, fcmToken.
- Admin `updateUser` cannot change password/email/verification. Only `super_admin` can change admin-tier roles.
- Routes that were open without login now need an admin role: `GET /users`, `GET /users/:id`, `invite-worker`, `POST/GET /payments`, `GET /payments/:id`.

**Request hardening** (`middleware/security.ts`, `src/app.ts`)
- Strips `$`, dotted and `__proto__` keys from body/query/params (NoSQL injection).
- Security headers (nosniff, frame DENY, no-referrer, HSTS); `x-powered-by` off.
- Body limit 2 MB (was 500 MB).
- Redis rate limits:
  - login, Google, Apple, accept-invite, reset-password: 30 per 15 min;
  - forgot-password and OTP: 10 per 15 min, per IP and email;
  - sign-up: 10 per hour.
- CORS limited to `CLIENT_URL` and `CORS_ORIGINS`.
- Error responses hide internals outside development.

**Realtime**
- Sockets join a private `user:<id>` room.
- Notifications go only to the receiver. Before, they were broadcast to everyone connected.

**Payments**
- Stripe `confirmPayment` checks the paid amount.
- A Stripe session can be used only once (`stripeSessionId`, unique).
- RevenueCat webhook refuses requests if no secret is set, and compares the secret in constant time.

**AI server** (`ai_server/`)
- Requires a valid access token (`app/security/auth.py`, `JWT_ACCESS_SECRET`).
- Per-user rate limit: 20 per 10 min.
- Input size limit.
- `/docs` turned off.

**Config**
- New `.env.example` lists every key.
- `firebase.ts` reads `FIREBASE_SERVICE_ACCOUNT_PATH` at runtime.
- `engines: node >=20 <25`: `jsonwebtoken` breaks on Node 26.

---

## 3. Owner-scoped Admin (client decision, backend + app)

**Backend**
- The role is stored on the membership: `Member.role = user | member_admin`. It never goes on `User.role`.
- `GET /users/my-profile` returns `familyMemberships` with:
  - `calendarOwnerId`
  - `ownerName`
  - `role`
  - `status`
  - `membershipId`
  - `ownerPremium`
- What an Admin can do on the Owner's calendar:
  - Create, edit, delete and send events, with `user=<ownerId>`. Events record `createdBy`.
  - Invite members. These invites are always forced to the `user` role.
  - List members (`GET /members?user=<ownerId>`).
  - Use AI on the Owner's plan.
- Only the Owner can:
  - promote or demote;
  - remove members;
  - manage billing.
- The Owner can edit or delete events an Admin created.
- Event invitees must be members of that calendar.
- Live socket signals:
  - `events::<id>` on create, update, delete and respond;
  - `membership::<id>` on role change and removal.
- The Owner and the Admin who created an event are both notified when someone responds.
- Inviting an existing account no longer resets their password. The membership stays Pending until that user signs in (ANY-002).
- New route `PATCH /notifications/:id/read`.
- Migration of old promoted members. Run a dry run first, then apply:
  - dry run: `npx ts-node scripts/migrate-member-roles.ts`
  - apply: `npx ts-node scripts/migrate-member-roles.ts --apply`

**App**
- `family_role_service.dart`: every account manages its own calendar. An Admin also manages the Owner's calendar. Before this, every member was treated as Owner.
- `notification_socket.dart`: on `membership::<id>` the app refreshes the profile and the calendar.

---

## 4. Other app fixes

- Terms URL: `end_point.dart` → `/contents?key=termsAndConditions`.
- No access/ID/FCM tokens or event descriptions in logs. `debugPrint` is silent in release.
- `HttpOverrides`, which accepts bad certificates, now only runs in a debug, non-production build.
- On logout and on a 401: clear cookies and role state, and disconnect the socket (`base_client.dart`).

---

## 5. Tests

| Suite | Result |
|---|---|
| Backend `npx tsc --noEmit` | pass |
| Backend jest: `security`, `auth-middleware`, `member-admin` | 16 pass |
| AI server pytest: `tests/test_auth.py` | 9 pass |
| App `flutter analyze` | 0 errors |
| App `test/family_role_test.dart` | 7 pass |

Notes:
- Removed `tests/member-resend-invite.test.cjs`. It tested an older design and failed even before these changes.
- `test/widget_test.dart` still fails to load. That was already the case.
- Not yet tested end to end against a running server or on a device.

---

## 6. Still open / owner actions

- [ ] Rotate all secrets (section 1).
- [ ] Review the changes, then commit both repos.
- [ ] Run the member-role migration: a dry run, then `--apply`.
- [ ] Production API over HTTPS. The app default is currently `http://<ip>:2000` (cleartext tokens); a domain or Cloudflare would fix this.
- [ ] Set `CORS_ORIGINS`, `REVENUECAT_WEBHOOK_SECRET` and `JWT_ACCESS_SECRET` (AI server) in production.
- [ ] Configure the RevenueCat webhook. Without it, `ownerPremium` stays false and Admins get no premium or AI.
- [ ] Email SPF/DKIM/DMARC (ANY-001, DNS work).
- [ ] Capture the Google/Apple sign-in error on a device (ANY-003).
- [ ] Local run + Cloudflare tunnel. This needs Node 22, MongoDB (replica set), Redis and cloudflared installed, plus the real SMTP, `firebase.json` and OpenAI keys.
- [ ] Add Dara Falahi as a TestFlight tester and send the build.


## 7. Follow-up from local end-to-end testing (same day)

See `LOCAL_TEST_REPORT_2026-12-14.md` §4: rate limiter no longer trusts spoofable IP headers (T-1), per-account login limit (T-2), login no longer fails when Firebase is down (T-3), invited people can finish by signing up in the app (T-4), clean AI error message (T-5).
