> Historical architecture: the current main app uses first-party native accounts. This document does not describe the supported local setup. See `native-auth.md` and the root README.

# Cloud Authentication & Cloudflare R2 Storage Architecture

This document specifies the managed authentication provider, fail-closed security defaults, R2 optimistic concurrency control (`If-Match` / `If-None-Match`), immutable input versioning, output freshness guarantees, proposed retention semantics, and the A–D live account setup checklist.

---

## 1. Managed Authentication: Clerk (`@clerk/clerk-react` + FastAPI RS256 JWKS)

### Official Pricing & Free-Budget Verification (2026)
- **Plan**: Clerk **Hobby Free Plan** (`$0 / month`).
- **Allowance**: **50,000 Monthly Retained Users (MRUs)** per application.
- **No Database or Pausing Dependency**: Clerk is an always-on managed identity provider requiring no external database and never pausing on inactivity.

### Frontend & Backend Authentication Flow
- **Frontend (`frontend/src/main.tsx`)**:
  - Reads `VITE_CLERK_PUBLISHABLE_KEY` (public key only; backend secrets are never placed in `VITE_*` variables).
  - When `VITE_CLERK_PUBLISHABLE_KEY` is configured, wraps the application in `<ClerkProvider publishableKey={VITE_CLERK_PUBLISHABLE_KEY} afterSignOutUrl="/">`, renders `<SignInButton mode="modal">` inside `<SignedOut>`, and renders `<UserButton />` + `<SignOutButton>` + `<PickWorkspace>` inside `<SignedIn>`.
  - Every API call invokes `const token = await getToken()` from Clerk's `useAuth()` hook and sends `Authorization: Bearer ${token}`.
- **Fail-Closed Default (`backend/auth.py` & `frontend/src/main.tsx`)**:
  - `SGL_AUTH_MODE` defaults to `"required"`.
  - In `"required"` mode, if `CLERK_ISSUER` or `CLERK_JWKS_URL`/`CLERK_PEM_PUBLIC_KEY` is missing on the backend, every protected endpoint fails closed with **`HTTP 503 Service Unavailable`** (and if `VITE_CLERK_PUBLISHABLE_KEY` is missing on the frontend while `local_unauthenticated_allowed` is `false`, the UI renders an explicit configuration-required error screen instead of allowing unauthenticated uploads).
- **How Local Development Mode Is Explicitly Enabled**:
  - To run offline local multipart development without Clerk or Cloudflare R2 credentials, explicitly set `SGL_AUTH_MODE=local_dev` in the backend environment (with `CLERK_*` and `R2_*` unset). If either Clerk or R2 credentials are set, `is_local_unauthenticated_allowed()` returns `False` even if `SGL_AUTH_MODE=local_dev`.

---

## 2. Concurrency Control on `job.json` (`If-Match` / `If-None-Match`)

### Supported R2 Mechanism & Guarantees
Cloudflare R2 natively supports S3 conditional write headers on `PutObject`:
- **`If-None-Match: "*"` (`IfNoneMatch="*"` in `boto3`)**: Used in `create_job` when writing `users/{safe_user_id}/jobs/{job_id}/job.json` for the first time, guaranteeing a new job never overwrites an existing manifest.
- **`If-Match: "<ETag>"` (`IfMatch=etag` in `boto3`)**: Used in `_mutate_job_manifest_cas(s3, bucket, user_id, job_id, mutator)` for every manifest update (`issue_upload_url`, `validate_r2_job`, `export_r2_job_outbound`, `export_r2_job_review_report`).
  1. Loads `job.json` along with its current R2 `ETag` (`load_job_manifest_with_etag`) and increments `manifest_version`.
  2. Applies `mutator(working_copy)` to an isolated deep copy of the manifest. For example, `export_r2_job_outbound` mutates only `outputs["outbound"]`, while `export_r2_job_review_report` mutates only `outputs["review_report"]`.
  3. Calls `put_object(..., IfMatch=etag)`. If a concurrent request updated `job.json` in the meantime, R2 rejects the stale write with **`HTTP 412 PreconditionFailed`**, and `_mutate_job_manifest_cas` re-fetches the latest `job.json` and `ETag`, re-applies `mutator`, and retries (up to `MAX_CAS_RETRIES = 8`).
  4. **Simultaneous Export & Review-Report Generation**: Because each mutator updates only its own key inside `manifest["outputs"]` on top of the freshly fetched manifest, running `/export` and `/review-report` concurrently preserves both `outputs["outbound"]` and `outputs["review_report"]` without lost updates.

---

## 3. Immutable Input Versions, In-Flight Replacement Protection & Output Freshness

1. **Immutable Per-Upload Object Keys**:
   - Every `POST /api/jobs/{job_id}/upload-url` call generates a unique `upload_id` (`up_<16-hex>`) and a distinct object key:
     `users/{safe_user_id}/jobs/{job_id}/inputs/{role}_{upload_id}.xlsx`.
   - Re-uploading an input never overwrites a previous object key in place, and resets `manifest["outputs"] = {}` and `manifest["last_validation"] = None` via CAS.
2. **Stale In-Flight Run Rejection (`_assert_inputs_match_snapshot`)**:
   - When `/validate`, `/export`, or `/review-report` starts, `_load_job_inputs` reads each input object from R2, verifies its actual byte size (`0 < size <= R2_MAX_UPLOAD_BYTES`) and OpenXML workbook structure, computes its server-side SHA-256 hash, and records an `input_snapshot` mapping each role to `{upload_id, object_key, etag, sha256, actual_size}`.
   - When committing the validation or export result back to `job.json` inside `_mutate_job_manifest_cas`, the mutator calls `_assert_inputs_match_snapshot(latest["inputs"], input_snapshot)`.
   - If a newer `/upload-url` (or in-place object replacement) occurred while validation or export was running, `_assert_inputs_match_snapshot` raises `ConcurrentModificationError` (**`HTTP 409 Conflict`**) and aborts the commit, preventing an older run from publishing its output as the result for newer inputs.
3. **Output Freshness Verification on `/download-url` (`StaleOutputError`)**:
   - Each completed output entry in `job.json` stores the exact `input_snapshot` and `parameters` used to generate it.
   - When `GET /api/jobs/{job_id}/download-url/{role}` is called, `issue_download_url` checks that:
     - The authenticated user's verified `user_id` matches `manifest["owner_id"]` and the object key prefix `users/{safe_user_id}/jobs/{job_id}/outputs/`.
     - `outputs[role].status == "ready"` and any requested `object_key` matches `outputs[role]["object_key"]`.
     - Every role in `outputs[role]["input_snapshot"]` still matches the job's current `inputs` (`upload_id`, `object_key`, `sha256`) AND a live `head_object` check confirms the R2 input object's `ETag` has not changed (protecting against direct overwrite of a previously issued presigned `PUT` URL). If any input changed after the output was created, `/download-url` rejects the output with **`HTTP 409 Conflict` (`StaleOutputError`)**.
   - **Important Presigned URL Lifetime Note**: Once a presigned S3 `GET` or `PUT` URL is issued, S3/R2 validates the signature cryptographically until `R2_PRESIGN_TTL_SECONDS` (default 300 seconds / 5 minutes) expires; presigned URLs are not revoked mid-TTL once returned to a client. However, if a client re-uses an already-issued presigned `PUT` URL to overwrite an input object in R2, the changed R2 `ETag` and SHA-256 are detected at processing and `/download-url` time, invalidating prior outputs and review decisions.

---

## 4. Proposed Retention Policy (`R2_RETENTION_DAYS=7`, Pending Owner Confirmation)

- **Pending Owner Choice**: A 7-day retention period (`R2_RETENTION_DAYS=7`) is proposed as a configuration default, and `build_bucket_lifecycle_configuration(7)` generates the matching rule definition, **but no lifecycle rule is applied automatically**. The bucket owner can choose whether and when to enable lifecycle expiration in Cloudflare R2.
- **How Expiration Applies to Inputs, Outputs, and Manifests**:
  - If a prefix-wide lifecycle rule on `users/` is enabled in R2, R2 evaluates object age (`Days` since each object's `LastModified` timestamp) **independently per object** (`inputs/{role}_{upload_id}.xlsx`, `outputs/{run_tag}_...xlsx`, and `job.json`):
    - Because `inputs/` are uploaded first, `outputs/` are written later, and `job.json` is updated on every validation/export, `inputs/` can expire slightly earlier than `job.json` or `outputs/` if a job is revisited near the 7-day boundary.
- **What Users See After Objects Expire (`HTTP 410 Gone` / `HTTP 403`)**:
  - If `inputs/` or `outputs/` have expired while `job.json` still exists, `head_object` returns `404`/`NoSuchKey`, which `_fetch_and_verify_workbook` and `issue_download_url` translate into `ExpiredJobObjectError` (**`HTTP 410 Gone`**) with an explicit message instructing the operator to upload or export again.
  - Once `job.json` itself expires, `/api/jobs/{job_id}` returns `403` (`Job not found, expired, or access denied`), and the UI starts a fresh job on the next check.

---

## 5. Step-by-Step Live Account Setup Checklist (Ordered A → D)

### A. Clerk Development Application & Exact Variable Mapping
1. Sign in to [Clerk Dashboard](https://dashboard.clerk.com/) and create a new application (e.g. `SGL Pick Automation`).
2. Open **Configure → Developers → API Keys** and map the values to your local `.env` (backend) and `frontend/.env.local` (frontend) as follows:

| Clerk Dashboard Field | Target Variable | File Location | Security Scope |
| :--- | :--- | :--- | :--- |
| **Publishable key** (`pk_test_...`) | `VITE_CLERK_PUBLISHABLE_KEY` | `frontend/.env.local` | Public browser key (only variable prefixed with `VITE_`) |
| **JWKS URL** (`https://<domain>.clerk.accounts.dev/.well-known/jwks.json`) | `CLERK_JWKS_URL` | `.env` (root) | Server-side verification URL |
| **Frontend API URL / Issuer** (`https://<domain>.clerk.accounts.dev`) | `CLERK_ISSUER` | `.env` (root) | Server-side JWT `iss` claim check |
| **PEM Public Key** *(optional fallback)* | `CLERK_PEM_PUBLIC_KEY` | `.env` (root) | Server-side RS256 public key |
| *(Never used in frontend)* | `SGL_AUTH_MODE=required` | `.env` (root) | Enforces fail-closed JWT verification on all endpoints |
| Local Vite dev origin (`http://127.0.0.1:5173`) | `CLERK_AUTHORIZED_PARTIES` & `FRONTEND_ALLOWED_ORIGINS` | `.env` (root) | Restricts JWT `azp` claim and FastAPI CORS |

### B. Private Cloudflare R2 Bucket & Bucket-Scoped Credentials
1. In the [Cloudflare Dashboard](https://dash.cloudflare.com/), copy your **Account ID** (32-character hex string) into `R2_ACCOUNT_ID` in `.env`.
2. Navigate to **R2 Object Storage → Overview → Create bucket**:
   - Name: `sgl-pick-private` (set `R2_BUCKET_NAME=sgl-pick-private` in `.env`).
   - Keep **Public Access (`r2.dev` subdomain)** and custom public domains **Disabled**.
   - Do **not** enable object lifecycle deletion rules until you confirm the retention duration (e.g. 7 days).
3. Navigate to **R2 Object Storage → Overview → Manage R2 API Tokens → Create User API Token**:
   - **Permissions**: Select **Object Read & Write** (do not select Admin Read & Write).
   - **Specify bucket(s)**: Select **Apply to specific buckets only → `sgl-pick-private`**.
   - Copy the generated **Access Key ID** and **Secret Access Key** into `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in `.env` (server-side only).

### C. Local Frontend Origin CORS Configuration on the R2 Bucket
1. In Cloudflare Dashboard → **R2 Object Storage → `sgl-pick-private` → Settings → CORS Policy → Add CORS policy**, paste the following JSON allowing direct browser `PUT` and `GET` requests from the local Vite origin (`http://127.0.0.1:5173`):
```json
[
  {
    "AllowedOrigins": [
      "http://127.0.0.1:5173"
    ],
    "AllowedMethods": [
      "PUT",
      "GET",
      "HEAD"
    ],
    "AllowedHeaders": [
      "Content-Type",
      "Content-Length",
      "If-Match",
      "If-None-Match"
    ],
    "ExposeHeaders": [
      "ETag",
      "Content-Length",
      "Content-Disposition"
    ],
    "MaxAgeSeconds": 3600
  }
]
```
2. Save the CORS policy. (When deploying to Vercel later, add your `https://<project>.vercel.app` origin to `AllowedOrigins`, `CLERK_AUTHORIZED_PARTIES`, and `FRONTEND_ALLOWED_ORIGINS`).

### D. Live Synthetic-Workbook Upload, Validation, Export & Download Test
*(Perform this verification with synthetic 1-row test workbooks before uploading any real SGL business files)*:
1. Generate two synthetic `.xlsx` files locally (do not use real customer or inventory reports):
   - `synthetic_request.xlsx` containing columns `SERIAL | Item Code | Approved No | Job Id | Req Qty` and row `SYNTH001 | ITEM-SYNTH-1 | LOAD-SYNTH-1 | 99999 | 1`.
   - `synthetic_inventory.xlsx` containing columns `Supplier Hu | Pallet | Display Item Number | Actual Qty | Unavailable Qty | Status | Color | Size | Style | Supplier | Plant | Client So | Client So Line | Po Cust Dec | Customer Ref Number | Item Id | Invoice Number 1` and row `SYNTH001 | PAL-SYNTH-1 | ITEM-SYNTH-1 | 1 | 0 | Available | 1 | SZ1 | NA | NA | GOD | NA | NA | NA | NA | NA | NA`.
2. Start the backend (`.\.venv\Scripts\python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000`) and frontend (`npm --prefix frontend run dev`), and open `http://127.0.0.1:5173/`.
3. Verify `/api/health` reports `{"auth_mode": "required", "r2_configured": true, "auth_configured": true, "local_unauthenticated_allowed": false}`.
4. Confirm the UI displays the **Sign in to SGL Pick Automation** screen; click **Sign in with Clerk** and sign in with your test operator account.
5. With **Cloudflare R2 Presigned URLs** selected, choose **Barcode Pick**, select `synthetic_request.xlsx` and `synthetic_inventory.xlsx`, and click **Check matches**:
   - In browser DevTools → Network, verify:
     - `POST /api/jobs` returns `200 OK` with `job_id`.
     - Two `POST /api/jobs/{job_id}/upload-url` requests return presigned R2 URLs with unique `inputs/request_up_<id>.xlsx` and `inputs/inventory_up_<id>.xlsx` keys.
     - Two direct `PUT https://<account>.r2.cloudflarestorage.com/...` requests return `200 OK`.
     - `POST /api/jobs/{job_id}/validate` returns `200 OK` with `1` matched/ready row and SHA-256 `file_hashes`.
6. Enter explicit test export dates, week `1`, and pick label `SYNTH TEST`, then click **Download Master + Detail**:
   - Verify `POST /api/jobs/{job_id}/export` returns `200 OK` with a presigned `download_url`, and the browser downloads `SGL_barcode_outbound.xlsx` directly from R2.
7. Click **Sign out** in the top header and verify the UI immediately returns to the `<SignedOut>` screen.


## Cloud regression hardening (2026-11-24)

- Signed input PUTs require `If-None-Match: *`. The frontend forwards the API's
  `required_headers`; the bucket CORS configuration must allow `If-None-Match`.
  Reusing an upload URL after a successful upload must fail with HTTP 412.
- Same-role exports publish only while their run tag is current. A superseded
  run returns a conflict instead of replacing a newer result.
- Revalidation invalidates existing outputs, including in-flight exports, even
  when the files are unchanged. Re-export after validation. Changing load date
  or operator decisions also invalidates outputs when starting an export/report.
- Workbook snapshots use the ETag of the GET response that supplied the bytes.
- Regression tests use fake storage in both API and storage-module bindings.
  Passing these tests does not verify live Clerk, R2 CORS, or WMS acceptance.
