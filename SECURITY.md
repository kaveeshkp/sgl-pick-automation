# Security and private data

Keep passwords, tokens, server secrets, account databases, customer workbooks and generated picks outside Git. The repository is public at the owner's request. Report vulnerabilities privately; never attach real company records or credentials to a public issue.

Accounts and sessions use Cloudflare Worker/D1. The Vercel gateway and private password service have separate server secrets. Bootstrap the administrator privately using `npm run setup:admin`. There is no default production password or public bootstrap route. Users require approval; server-side role/status checks protect administrator actions. Passwords use salted scrypt and sessions use HttpOnly cookies and CSRF checks. The requested product policy allows any non-empty password up to 128 characters. HTTPS is required outside localhost.

Excel processing runs in the browser and preserves literal input strings; only application-generated totals become formulas. Workbook processing does not provide authoritative WMS allocation or shared inventory reservation. Browser files are stored per account on the current device. Real job, print and deployed hosting checks remain separate from synthetic tests.

Never set LOCAL_AUTH_TEST in deployed settings. Local integration tests are bound to loopback and use a separate synthetic D1 store. Authentication writes are disabled by default in the deployment template until settings are connected. No billing or live cloud resource is changed automatically by the test/build scripts.

If a credential enters Git, revoke it first. Removing it from the latest commit does not remove it from Git history.
