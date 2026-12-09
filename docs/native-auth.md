# First-party account access

The main frontend uses our own login/register pages. The Python API uses a local SQLite account store (`data/accounts.sqlite3`, excluded from Git), selected by `SGL_AUTH_MODE=native`. Clerk is no longer used by the frontend. Historical Clerk verifier code remains for older explicit configurations and tests; native mode does not accept Clerk bearer tokens.

## Local setup

From the project directory run `./setup-admin.ps1` in PowerShell. Enter the administrator email, name and a password of 15–128 characters. Password entry is hidden. The command refuses to create another administrator if one exists. There is no public administrator registration endpoint and no default password.

Start `./start-ai-preview.ps1 -Port 18081`, then visit `http://127.0.0.1:18081`. Registered operators wait for approval. An administrator uses **Administration > User management** to approve, reject, or disable accounts. The server rechecks account status and role on every protected request; disabling an account removes its sessions immediately. The panel cannot modify administrator accounts.

Users can change their password from the header. All their sessions are revoked after a change. A server operator can recover an account with `./setup-admin.ps1 -ResetPassword`; it also revokes all sessions. This local recovery command requires access to the server files. Email recovery is not implemented.

Passwords use salted scrypt (N=2^17, r=8, p=1) and are never stored in plaintext. Session tokens use 256 bits of random data; only their SHA-256 digests are stored. Sessions expire after eight hours. Cookies are HttpOnly, SameSite=Strict and Secure except on explicit localhost HTTP. Mutating requests require an allowed Origin and a session CSRF token. Login/register/password attempts have database-backed 15-minute limits. CSRF tokens are kept in React memory, not localStorage. Account and session records must be included in protected backups.

## Deployment boundary

This implementation is for the existing **same-origin Python app**, not a deployed Worker/D1 service. Keep the frontend and API on the same origin (for example a Vercel reverse proxy to the API); the existing Excel API fetch calls do not support cross-origin credential cookies. Require HTTPS outside localhost. Never disable Secure cookies to make a cross-site deployment work. Configure trusted reverse proxy forwarding before HTTPS termination.

Cloudflare Worker/D1 integration still requires a Worker runtime password-hashing implementation, deployed CPU/memory verification, D1 account/session migration, shared rate limits and same-origin API routing. The local SQLite file is not a D1 database. The public Cloudflare test Worker still only exposes its existing health check. Do not present this local implementation as a cloud deployment.

Existing Clerk-owned browser history is not automatically transferred to a newly created local account. No earlier source spreadsheets or completed jobs are deleted. Accounts can see their own saved browser history; this is not yet cloud job storage or a shared inventory reservation system.

The latest generated or uploaded Sales Order outbound workbook is retained in the account-scoped browser workspace until another outbound replaces it. Editing a new customer request, inventory or stock settings does not delete that saved export. On reload the retained outbound reopens the allocation step. The operator can download or replace it there. Canceling file selection keeps the current file. Replacing the outbound clears the old allocation, its completeness confirmation and generated final-pick link, so the new order is checked independently. Browser data removal or a different device/browser requires restoring a downloaded file or saved history.

References: [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html), [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
