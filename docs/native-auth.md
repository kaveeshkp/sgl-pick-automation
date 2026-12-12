# Accounts and sessions

The app uses its own sign-in, account request and administrator pages. Cloudflare Worker endpoints keep accounts, session digests, throttles and audit records in D1. Vercel provides the same-origin gateway and a private Node scrypt service (N=32768, r=8, p=3). No external login provider or Python server is required.

Operators register as pending and need administrator approval. Only administrators can list/approve/reject/disable users. The Worker checks role and current status on protected requests; disabling access or changing a password revokes sessions. Administrator accounts cannot be changed through the operator approval controls.

Passwords accept non-empty input up to 128 characters, as requested. Passwords have random salts and are never stored as plaintext. Sessions use random 256-bit tokens; D1 stores SHA-256 token digests. Expiry is eight hours. Cookies are HttpOnly, Secure and SameSite=Strict with the __Host- prefix on HTTPS. Localhost HTTP uses a separate development cookie. Mutation routes require exact Origin matching and CSRF verification. CSRF values stay in React memory.

Use `npm run setup:admin` to prepare the initial cloud administrator SQL privately, then apply it to the intended D1 database. There is no public bootstrap endpoint or default production password. Existing local SQLite accounts are not uploaded or automatically migrated. Email password recovery is not implemented.

Follow [deployment steps](vercel-cloudflare-hosting.md) for the server secrets and origin settings. Login, registration and password changes remain disabled by default in the deployment template until configuration is complete. Browser files and history stay account-scoped in that browser; clearing browser data or using another device requires restoring files.
