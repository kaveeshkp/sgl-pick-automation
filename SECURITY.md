# Security and private data

Do not commit passwords, API tokens, `.env` files, user databases, customer workbooks, allocation exports or generated picks. Keep this business repository private unless its owner explicitly approves publication. A private repository does not make it safe to commit credentials.

The supported main application uses first-party accounts with administrator approval. Bootstrap the first administrator locally using `setup-admin.ps1`. No default password exists. Accounts and session data are stored in the ignored `data` directory. Passwords are hashed; sessions use HttpOnly cookies and CSRF verification. The product currently allows any non-empty password at the owner's request; no minimum strength is enforced. Use HTTPS when hosting outside localhost.

Cloud Worker/D1 code is experimental and not the main application. Cloud authentication writes are disabled in its template until hosting capacity and same-origin routing are verified. Older Clerk/R2 backend code is retained for compatibility and tests; those integrations are not required for the main local workflow.

Report vulnerabilities privately to the repository owner. Do not attach real credentials or company records to a public issue. If a credential is committed, revoke/rotate it first; removing it from the latest commit alone does not remove it from Git history.
