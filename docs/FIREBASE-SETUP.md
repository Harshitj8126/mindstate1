# Firebase Setup Guide — MindStack AI

This guide walks you through enabling Google, Apple, and Phone authentication in Firebase for your MindStack AI instance.

## Prerequisites

- A Firebase project (the default is `bliss-ai-2525`)
- Access to the Firebase Console: https://console.firebase.google.com

## 1. Get your Firebase config

1. Go to Firebase Console → Project Settings → General → Your apps
2. If no web app exists, click "Add app" → Web (the `</>` icon) → register an app
3. Copy the config values (apiKey, authDomain, projectId, etc.)
4. Put them in your `.env` file (see `.env.example` or the existing `.env`)

The required env vars:
```
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=bliss-ai-2525.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=bliss-ai-2525
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=bliss-ai-2525.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
NEXT_PUBLIC_FIREBASE_APP_ID=...
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=...
FIREBASE_PROJECT_ID=bliss-ai-2525
```

> **Why two `PROJECT_ID` vars?**
> `NEXT_PUBLIC_FIREBASE_PROJECT_ID` is exposed to the browser (the client
> Firebase SDK uses it to initialize the auth widget). `FIREBASE_PROJECT_ID`
> is server-only — the backend uses it to verify Firebase ID tokens against
> Google's JWKS. If only the `NEXT_PUBLIC_` one is set, the backend falls
> back to **DEV MODE** (skipping signature verification) — never deploy
> to production without `FIREBASE_PROJECT_ID` set.

## 2. Enable Google Sign-In

1. Firebase Console → Authentication → Sign-in method
2. Click "Google" → Enable it
3. Add your domain to "Authorized domains":
   - `localhost` (for development)
   - Your production domain (e.g. `mindstack.ai`)
4. Save

## 3. Enable Apple Sign-In

Apple Sign-In on the web uses a Service ID (not a Bundle ID) + a private key.

1. Firebase Console → Authentication → Sign-in method → Apple → Enable it
2. You need an Apple Developer account ($99/year)
3. In the Apple Developer Portal:
   - Create a Service ID (Identifiers → Services IDs → +)
     - Description: "MindStack AI"
     - Identifier: e.g. `ai.mindstack.web`
     - Configure Sign In with Apple:
       - Primary App ID: your app's App ID
       - Return URLs: `https://bliss-ai-2525.firebaseapp.com/__/auth/handler`
   - Create a private key (Keys → +)
     - Name: "MindStack Apple Sign-In"
     - Register with: "Sign in with Apple"
     - Configure: the Service ID above
     - Download the .p8 file (you can only download once!)
4. Back in Firebase Console → Apple:
   - Services ID: the identifier you created
   - Apple Team ID: your Apple Developer Team ID (found in Membership)
   - Key ID: the ID of the private key you created
   - Private key: paste the contents of the .p8 file
5. Save

## 4. Enable Phone Authentication

1. Firebase Console → Authentication → Sign-in method → Phone → Enable it
2. Add your domain to "Authorized domains":
   - `localhost` (for development — reCAPTCHA works on localhost)
   - Your production domain
3. For production, you need to verify your domain with Google reCAPTCHA Enterprise. Firebase handles the reCAPTCHA widget automatically — you just need to make sure your domain is in the authorized list.

## 5. Test it

1. Restart your dev server: `bun run dev`
2. Open the app in your browser
3. The auth page should show 3 buttons: "Continue with Google", "Continue with Apple", "Continue with Phone"
4. Click each one + confirm the popup appears
5. After authentication, if you're a new user, you'll see the business profile form → complete it → 14-day trial starts

## How token verification works (server-side)

MindStack does NOT use the `firebase-admin` SDK on the backend. Instead,
`src/lib/firebase-auth-service.ts` verifies ID tokens directly against
Google's public JWKS endpoint:

```
https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com
```

This means:

- No service-account JSON file needs to be deployed.
- The only server-side env var required is `FIREBASE_PROJECT_ID`.
- Verification checks: audience (`aud`), issuer (`iss`), expiry (`exp`),
  issued-at (`iat`), and the RS256 signature against Google's rotated
  certificates (cached for 6h).

If `FIREBASE_PROJECT_ID` is missing, the server logs:

```
[firebase-auth] DEV MODE — skipping ID token signature verification. Set FIREBASE_PROJECT_ID for production.
```

and trusts whatever the client sent. **Never deploy with DEV MODE on.**

## Protecting your `.env`

A pre-commit hook (`.githooks/pre-commit`) refuses to commit `.env` if any
of these 5 required vars are missing:

- `NEXT_PUBLIC_FIREBASE_API_KEY`
- `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
- `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
- `NEXT_PUBLIC_FIREBASE_APP_ID`
- `FIREBASE_PROJECT_ID`

If a commit tries to wipe them, it's refused with a one-line restore
command:

```
git show 27af793:.env > .env
```

To intentionally bypass the hook (not recommended): `git commit --no-verify`.

## Troubleshooting

- **"Firebase is not configured"**: check `.env` has all 8 Firebase vars + restart the server
- **"auth/unauthorized-domain"**: add your domain to Firebase Console → Authentication → Settings → Authorized domains
- **"auth/operation-not-allowed"**: enable the provider in Firebase Console → Authentication → Sign-in method
- **Apple Sign-In "invalid-client"**: check the Service ID + Return URL match exactly what Firebase shows
- **Phone "captcha-failed"**: make sure your domain is in Authorized domains + you're not behind a restrictive proxy
- **Server logs "DEV MODE"**: `FIREBASE_PROJECT_ID` is missing from `.env` — token verification is being skipped. Restore it before deploying.
