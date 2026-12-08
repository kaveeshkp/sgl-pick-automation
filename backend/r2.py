"""Cloudflare R2 private bucket workflow for SGL Pick Automation.

Concurrency, Version-Binding, and Ownership Controls:
1. Optimistic Concurrency Control (CAS via S3 Conditional Writes):
   - Cloudflare R2 natively supports S3 `PutObject` conditional headers `IfMatch` (`If-Match: <ETag>`)
     and `IfNoneMatch` (`If-None-Match: "*"`).
   - Initial job creation uses `IfNoneMatch="*"` on `users/{safe_user_id}/jobs/{job_id}/job.json`.
   - Every subsequent manifest mutation runs through `_mutate_job_manifest_cas(s3, bucket, user_id, job_id, mutator_fn)`,
     which loads the current `job.json` and its `ETag`, applies `mutator_fn(manifest)` to a fresh snapshot,
     and writes back with `IfMatch=etag`. If a concurrent request modifies `job.json` first, R2 returns
     `412 PreconditionFailed` and the CAS loop re-reads the latest `job.json`, re-applies `mutator_fn`,
     and retries. This prevents lost updates when `/export` and `/review-report` run concurrently.
2. Immutable Per-Upload Object Keys & Stale-Run Prevention:
   - Every `/upload-url` call generates a unique `upload_id` (`up_<16-hex>`) and an immutable object key:
     `users/{safe_user_id}/jobs/{job_id}/inputs/{role}_{upload_id}{ext}`.
   - Re-uploading a file never overwrites an existing object key in place.
   - Before reading inputs, `/validate`, `/export`, and `/review-report` capture a snapshot of each role's
     `(upload_id, object_key, actual_etag, sha256)` (`input_snapshot`).
   - When writing the result back via `_mutate_job_manifest_cas`, the mutator verifies that the job's
     current `inputs` still match the exact `upload_id` and `object_key` from the start of the run.
     If an operator issued a new `/upload-url` while validation or export was running, the mutator aborts
     with a conflict error (`409 Conflict`) instead of publishing stale results over newer inputs.
3. Output Freshness & Download Verification:
   - Each completed output entry in `job.json` records `input_snapshot` (the exact `upload_id`, `object_key`,
     `etag`, and `sha256` of every input used to build that output).
   - `issue_download_url` checks job ownership, verifies that `outputs[role].status == "ready"`, and verifies
     that the job's current `inputs` still have the exact `upload_id`, `object_key`, and `sha256` recorded
     in `outputs[role]["input_snapshot"]` AND checks `head_object` on R2 to confirm the input object `ETag`
     has not changed. If any input was replaced after the output was generated, `/download-url` rejects
     the stale output (`409 Conflict`).
   - Note on presigned URL lifetime: Once a presigned S3 `GET` URL has been issued, it remains cryptographically
     valid against R2 until its TTL (`R2_PRESIGN_TTL_SECONDS`, default 300s) expires unless the underlying
     output object is deleted.
"""
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from io import BytesIO
import json
import os
import re
from typing import Any, Callable, Literal
import uuid
from zipfile import BadZipFile, ZipFile

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from openpyxl import load_workbook

from backend.excel import match_serials, sha256_hex, validate_sales_order
from backend.export import (
    build_outbound,
    build_sales_order_outbound,
    build_sales_order_review_report,
)

FlowType = Literal["barcode", "month_end", "sales_order"]
InputRole = Literal["request", "inventory", "item_master"]
OutputRole = Literal["outbound", "review_report"]

ALLOWED_INPUT_ROLES: dict[str, set[str]] = {
    "barcode": {"request", "inventory"},
    "month_end": {"request", "inventory"},
    "sales_order": {"request", "inventory", "item_master"},
}
REQUIRED_INPUT_ROLES: dict[str, set[str]] = {
    "barcode": {"request", "inventory"},
    "month_end": {"request", "inventory"},
    "sales_order": {"request", "inventory"},
}
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
JOB_ID_RE = re.compile(r"^job_[0-9a-f]{32}$")
UPLOAD_ID_RE = re.compile(r"^up_[0-9a-f]{16}$")
XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_CAS_RETRIES = 8


class ConcurrentModificationError(RuntimeError):
    """Raised when inputs were replaced during an in-flight operation or CAS retries were exhausted."""


class StaleOutputError(ValueError):
    """Raised when an output was generated from inputs that have since been replaced."""


class ExpiredJobObjectError(FileNotFoundError):
    """Raised when a job manifest or its input/output objects have expired from R2 storage."""


def is_r2_configured() -> bool:
    required = ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME")
    return all(bool(os.environ.get(k, "").strip()) for k in required)


def get_max_upload_bytes() -> int:
    raw = os.environ.get("R2_MAX_UPLOAD_BYTES", str(25 * 1024 * 1024)).strip()
    try:
        val = int(raw)
        return val if val > 0 else 25 * 1024 * 1024
    except ValueError:
        return 25 * 1024 * 1024


def get_presign_ttl_seconds() -> int:
    raw = os.environ.get("R2_PRESIGN_TTL_SECONDS", "300").strip()
    try:
        val = int(raw)
        return max(60, min(val, 3600))
    except ValueError:
        return 300


def get_retention_days() -> int:
    raw = os.environ.get("R2_RETENTION_DAYS", "7").strip()
    try:
        val = int(raw)
        return max(1, min(val, 365))
    except ValueError:
        return 7


def sanitize_user_id(user_id: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "_", (user_id or "").strip())
    if not cleaned or not SAFE_ID_RE.match(cleaned):
        raise ValueError("Invalid authenticated user identifier")
    return cleaned


def validate_job_id(job_id: str) -> str:
    if not job_id or not JOB_ID_RE.match(job_id):
        raise ValueError("Invalid job identifier format")
    return job_id


def sanitize_filename(filename: str) -> str:
    base = os.path.basename((filename or "").strip())
    base = re.sub(r"[^A-Za-z0-9._ -]", "_", base).strip()
    if not base.lower().endswith((".xlsx", ".xlsm")):
        raise ValueError("Workbook filename must end with .xlsx or .xlsm")
    return base[:120]


def build_s3_client():
    account_id = os.environ.get("R2_ACCOUNT_ID", "").strip()
    access_key = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
    secret_key = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
    endpoint = os.environ.get("R2_ENDPOINT_URL", "").strip() or f"https://{account_id}.r2.cloudflarestorage.com"
    if not (account_id and access_key and secret_key):
        raise RuntimeError("Cloudflare R2 credentials are not configured")
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="auto",
        config=Config(signature_version="s3v4"),
    )


def get_bucket_name() -> str:
    bucket = os.environ.get("R2_BUCKET_NAME", "").strip()
    if not bucket:
        raise RuntimeError("R2_BUCKET_NAME is not configured")
    return bucket


def build_bucket_cors_configuration(allowed_origins: list[str]) -> dict[str, Any]:
    """Generate the exact Cloudflare R2 S3 CORS configuration for direct browser PUT/GET."""
    origins = [o.strip() for o in allowed_origins if o.strip()]
    if not origins:
        raise ValueError("At least one explicit frontend origin is required for R2 CORS configuration")
    return {
        "CORSRules": [
            {
                "AllowedOrigins": origins,
                "AllowedMethods": ["PUT", "GET", "HEAD"],
                "AllowedHeaders": ["Content-Type", "Content-Length", "If-Match", "If-None-Match"],
                "ExposeHeaders": ["ETag", "Content-Length", "Content-Disposition"],
                "MaxAgeSeconds": 3600,
            }
        ]
    }


def build_bucket_lifecycle_configuration(retention_days: int | None = None) -> dict[str, Any]:
    """Generate the proposed Cloudflare R2 lifecycle rule expiring job objects after retention_days.
    Note: Kept as a proposed helper pending owner confirmation; never applied automatically by the app."""
    days = retention_days if retention_days is not None else get_retention_days()
    return {
        "Rules": [
            {
                "ID": f"proposed-expire-sgl-jobs-after-{days}-days",
                "Status": "Enabled",
                "Filter": {"Prefix": "users/"},
                "Expiration": {"Days": days},
                "AbortIncompleteMultipartUpload": {"DaysAfterInitiation": 1},
            }
        ]
    }


def _job_prefix(user_id: str, job_id: str) -> str:
    safe_user = sanitize_user_id(user_id)
    safe_job = validate_job_id(job_id)
    return f"users/{safe_user}/jobs/{safe_job}"


def _job_manifest_key(user_id: str, job_id: str) -> str:
    return f"{_job_prefix(user_id, job_id)}/job.json"


def _expected_input_key(user_id: str, job_id: str, role: str, upload_id: str, filename: str) -> str:
    if not UPLOAD_ID_RE.match(upload_id):
        raise ValueError("Invalid upload_id format")
    ext = ".xlsm" if filename.lower().endswith(".xlsm") else ".xlsx"
    return f"{_job_prefix(user_id, job_id)}/inputs/{role}_{upload_id}{ext}"


def _expected_output_key(user_id: str, job_id: str, role: OutputRole, run_tag: str, flow: str) -> str:
    suffix = "outbound" if role == "outbound" else "review_report"
    return f"{_job_prefix(user_id, job_id)}/outputs/{run_tag}_SGL_{flow}_{suffix}.xlsx"


def verify_key_belongs_to_job(user_id: str, job_id: str, object_key: str, category: Literal["inputs", "outputs"]) -> None:
    prefix = f"{_job_prefix(user_id, job_id)}/{category}/"
    if not object_key or ".." in object_key or not object_key.startswith(prefix):
        raise PermissionError("Object key does not belong to the authenticated user's job")


def load_job_manifest_with_etag(s3_client, bucket: str, user_id: str, job_id: str) -> tuple[dict[str, Any], str]:
    safe_user = sanitize_user_id(user_id)
    safe_job = validate_job_id(job_id)
    key = _job_manifest_key(safe_user, safe_job)
    try:
        response = s3_client.get_object(Bucket=bucket, Key=key)
        manifest = json.loads(response["Body"].read().decode("utf-8"))
        etag = str(response.get("ETag") or "").strip()
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "NotFound"):
            raise PermissionError("Job not found, expired, or access denied") from error
        raise
    if manifest.get("owner_id") != safe_user or manifest.get("job_id") != safe_job:
        raise PermissionError("Job ownership mismatch")
    return manifest, etag


def load_job_manifest(s3_client, bucket: str, user_id: str, job_id: str) -> dict[str, Any]:
    manifest, _ = load_job_manifest_with_etag(s3_client, bucket, user_id, job_id)
    return manifest


def _put_manifest_conditional(s3_client, bucket: str, manifest: dict[str, Any],
                              if_match: str | None = None, if_none_match: str | None = None) -> str:
    key = _job_manifest_key(manifest["owner_id"], manifest["job_id"])
    manifest["updated_at"] = datetime.now(timezone.utc).isoformat()
    manifest["manifest_version"] = int(manifest.get("manifest_version", 0)) + 1
    put_kwargs: dict[str, Any] = {
        "Bucket": bucket,
        "Key": key,
        "Body": json.dumps(manifest, indent=2).encode("utf-8"),
        "ContentType": "application/json",
    }
    if if_match is not None:
        put_kwargs["IfMatch"] = if_match
    if if_none_match is not None:
        put_kwargs["IfNoneMatch"] = if_none_match
    resp = s3_client.put_object(**put_kwargs)
    return str(resp.get("ETag") or "")


def _mutate_job_manifest_cas(s3_client, bucket: str, user_id: str, job_id: str,
                             mutator: Callable[[dict[str, Any]], None]) -> dict[str, Any]:
    """Read-modify-write `job.json` using R2 S3 conditional `IfMatch=ETag` with automatic retry on 412."""
    for _ in range(MAX_CAS_RETRIES):
        manifest, etag = load_job_manifest_with_etag(s3_client, bucket, user_id, job_id)
        working = deepcopy(manifest)
        mutator(working)
        try:
            _put_manifest_conditional(s3_client, bucket, working, if_match=etag if etag else None)
            return working
        except ClientError as error:
            code = str(error.response.get("Error", {}).get("Code", ""))
            status_code = int(error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0))
            if code in ("PreconditionFailed", "412", "ConditionalRequestConflict") or status_code in (409, 412):
                continue
            raise
    raise ConcurrentModificationError("Could not update job manifest after multiple concurrent retries")


def _assert_inputs_match_snapshot(current_inputs: dict[str, Any], expected_snapshot: dict[str, dict[str, Any]]) -> None:
    """Verify that the job's current `inputs` still match the exact `upload_id` and `object_key`
    from when the operation started."""
    if set(current_inputs.keys()) != set(expected_snapshot.keys()):
        raise ConcurrentModificationError(
            "Job inputs were modified while processing was in flight; discard stale run and retry"
        )
    for role, snap in expected_snapshot.items():
        curr = current_inputs.get(role) or {}
        if curr.get("upload_id") != snap.get("upload_id") or curr.get("object_key") != snap.get("object_key"):
            raise ConcurrentModificationError(
                f"Input '{role}' was replaced while processing was in flight; discard stale run and retry"
            )
        if curr.get("sha256") and snap.get("sha256") and curr.get("sha256") != snap.get("sha256"):
            raise ConcurrentModificationError(
                f"Input '{role}' content hash changed while processing was in flight"
            )


def _set_processing_context(manifest, load_date, resolutions):
    # Bind outputs to the operator choices as well as workbook versions.
    payload = json.loads(resolutions) if isinstance(resolutions, str) else resolutions
    context = {"load_date": load_date.isoformat() if load_date else "", "resolutions": payload or {}}
    fingerprint = sha256_hex(json.dumps(context, sort_keys=True, separators=(",", ":")).encode())
    if manifest.get("processing_context") != fingerprint:
        manifest["processing_context"] = fingerprint
        manifest["outputs"] = {}
        manifest["last_validation"] = None
    return fingerprint


def _assert_active_output(manifest, role, run_tag):
    if (manifest.get("outputs", {}).get(role) or {}).get("run_tag") != run_tag:
        raise ConcurrentModificationError("Export was superseded; discard stale run and retry")


def create_job(user_id: str, flow: FlowType, s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    if flow not in ALLOWED_INPUT_ROLES:
        raise ValueError(f"Unsupported flow '{flow}'")
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    safe_user = sanitize_user_id(user_id)
    job_id = f"job_{uuid.uuid4().hex}"
    now = datetime.now(timezone.utc)
    retention_days = get_retention_days()
    expires_at = now + timedelta(days=retention_days)
    manifest = {
        "job_id": job_id,
        "owner_id": safe_user,
        "flow": flow,
        "status": "created",
        "manifest_version": 0,
        "created_at": now.isoformat(),
        "updated_at": now.isoformat(),
        "proposed_retention_days": retention_days,
        "proposed_expires_at": expires_at.isoformat(),
        "inputs": {},
        "outputs": {},
        "last_validation": None,
        "last_error": None,
    }
    _put_manifest_conditional(s3, bkt, manifest, if_none_match="*")
    return manifest


def issue_upload_url(user_id: str, job_id: str, role: str, filename: str,
                     content_length: int, content_type: str = XLSX_CONTENT_TYPE,
                     s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    clean_filename = sanitize_filename(filename)
    max_bytes = get_max_upload_bytes()
    if content_length <= 0:
        raise ValueError("Upload content_length must be greater than 0 bytes")
    if content_length > max_bytes:
        raise ValueError(f"File size ({content_length} bytes) exceeds maximum allowed limit ({max_bytes} bytes)")

    upload_id = f"up_{uuid.uuid4().hex[:16]}"
    object_key = _expected_input_key(user_id, job_id, role, upload_id, clean_filename)
    verify_key_belongs_to_job(user_id, job_id, object_key, "inputs")
    ttl = get_presign_ttl_seconds()

    def _mutate(manifest: dict[str, Any]) -> None:
        flow = manifest["flow"]
        if role not in ALLOWED_INPUT_ROLES[flow]:
            raise ValueError(f"File role '{role}' is not allowed for flow '{flow}'")
        manifest["inputs"][role] = {
            "role": role,
            "upload_id": upload_id,
            "filename": clean_filename,
            "object_key": object_key,
            "declared_size": content_length,
            "content_type": content_type or XLSX_CONTENT_TYPE,
            "etag": None,
            "sha256": None,
            "verified": False,
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
        }
        manifest["status"] = "uploading"
        manifest["outputs"] = {}
        manifest["last_validation"] = None
        manifest["last_error"] = None

    _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _mutate)

    upload_url = s3.generate_presigned_url(
        ClientMethod="put_object",
        Params={
            "Bucket": bkt,
            "Key": object_key,
            "ContentType": content_type or XLSX_CONTENT_TYPE,
            "IfNoneMatch": "*",
        },
        ExpiresIn=ttl,
    )

    return {
        "job_id": job_id,
        "role": role,
        "upload_id": upload_id,
        "object_key": object_key,
        "upload_url": upload_url,
        "expires_in": ttl,
        "max_bytes": max_bytes,
        "required_headers": {"Content-Type": content_type or XLSX_CONTENT_TYPE, "If-None-Match": "*"},
    }


def _fetch_and_verify_workbook(s3_client, bucket: str, user_id: str, job_id: str,
                               input_entry: dict[str, Any]) -> tuple[bytes, str]:
    object_key = input_entry.get("object_key", "")
    verify_key_belongs_to_job(user_id, job_id, object_key, "inputs")
    max_bytes = get_max_upload_bytes()

    try:
        head = s3_client.head_object(Bucket=bucket, Key=object_key)
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "NotFound"):
            raise ExpiredJobObjectError(
                f"Uploaded file for role '{input_entry.get('role')}' was not found or has expired from R2; please upload again"
            ) from error
        raise

    actual_size = int(head.get("ContentLength", 0))
    actual_etag = str(head.get("ETag") or "").strip()
    if actual_size <= 0:
        raise ValueError(f"Uploaded file for role '{input_entry.get('role')}' is empty (0 bytes)")
    if actual_size > max_bytes:
        raise ValueError(
            f"Uploaded file for role '{input_entry.get('role')}' ({actual_size} bytes) exceeds maximum limit ({max_bytes} bytes)"
        )

    obj = s3_client.get_object(Bucket=bucket, Key=object_key)
    content = obj["Body"].read(max_bytes + 1)
    if len(content) > max_bytes:
        raise ValueError(f"Uploaded file for role '{input_entry.get('role')}' exceeds maximum size limit")

    # Verify OpenXML zip structure and workbook sheets at processing time
    try:
        with ZipFile(BytesIO(content)) as zf:
            names = set(zf.namelist())
            if "[Content_Types].xml" not in names or not any(n.startswith("xl/workbook") for n in names):
                raise ValueError(f"File '{input_entry.get('filename')}' is not a valid Excel OpenXML workbook")
            total_uncompressed = sum(info.file_size for info in zf.infolist())
            if total_uncompressed > 250 * 1024 * 1024:
                raise ValueError(f"Uncompressed workbook size ({total_uncompressed} bytes) exceeds safety limit")
        wb = load_workbook(BytesIO(content), read_only=True, data_only=True)
        try:
            if not wb.sheetnames:
                raise ValueError(f"Workbook '{input_entry.get('filename')}' contains no worksheets")
        finally:
            wb.close()
    except BadZipFile as error:
        raise ValueError(f"File '{input_entry.get('filename')}' is not a valid zip/Excel file") from error

    return content, str(obj.get("ETag") or actual_etag)


def _load_job_inputs(s3_client, bucket: str, manifest: dict[str, Any]) -> tuple[
    dict[str, tuple[bytes, dict[str, Any]]],
    dict[str, dict[str, Any]],
]:
    user_id = manifest["owner_id"]
    job_id = manifest["job_id"]
    flow = manifest["flow"]
    inputs = manifest.get("inputs") or {}

    missing = sorted(REQUIRED_INPUT_ROLES[flow] - set(inputs.keys()))
    if missing:
        raise ValueError(f"Missing required uploaded file(s) for flow '{flow}': {', '.join(missing)}")

    loaded: dict[str, tuple[bytes, dict[str, Any]]] = {}
    input_snapshot: dict[str, dict[str, Any]] = {}
    for role, entry in inputs.items():
        if role not in ALLOWED_INPUT_ROLES[flow]:
            raise ValueError(f"Unexpected input role '{role}' on job")
        entry_copy = deepcopy(entry)
        content, actual_etag = _fetch_and_verify_workbook(s3_client, bucket, user_id, job_id, entry_copy)
        digest = sha256_hex(content)
        entry_copy["actual_size"] = len(content)
        entry_copy["etag"] = actual_etag
        entry_copy["sha256"] = digest
        entry_copy["verified"] = True
        loaded[role] = (content, entry_copy)
        input_snapshot[role] = {
            "upload_id": entry_copy.get("upload_id"),
            "object_key": entry_copy.get("object_key"),
            "etag": actual_etag,
            "sha256": digest,
            "actual_size": len(content),
        }
    return loaded, input_snapshot


def validate_r2_job(user_id: str, job_id: str,
                    load_date: date | None = None,
                    resolutions: str | dict | None = None,
                    s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    validation_tag = uuid.uuid4().hex
    def _start_validation(latest):
        _set_processing_context(latest, load_date, resolutions)
        latest["validation_tag"] = validation_tag
        latest["outputs"] = {}
    manifest = _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _start_validation)
    flow = manifest["flow"]

    try:
        loaded, input_snapshot = _load_job_inputs(s3, bkt, manifest)
        req_bytes, req_meta = loaded["request"]
        inv_bytes, inv_meta = loaded["inventory"]
        im_tuple = loaded.get("item_master")
        im_bytes = im_tuple[0] if im_tuple else None
        im_name = im_tuple[1]["filename"] if im_tuple else ""

        if flow == "sales_order":
            result = validate_sales_order(
                req_bytes, inv_bytes,
                item_master_content=im_bytes,
                load_date=load_date,
                resolutions=resolutions,
                request_filename=req_meta["filename"],
                inventory_filename=inv_meta["filename"],
                item_master_filename=im_name,
            )
        else:
            result = match_serials(req_bytes, inv_bytes, flow)
            result["file_hashes"] = {
                "request": req_meta["sha256"],
                "inventory": inv_meta["sha256"],
                "item_master": "",
            }

        def _commit_validation(latest: dict[str, Any]) -> None:
            if latest.get("validation_tag") != validation_tag or latest.get("processing_context") != manifest.get("processing_context"):
                raise ConcurrentModificationError("Validation was superseded; retry")
            _assert_inputs_match_snapshot(latest.get("inputs") or {}, input_snapshot)
            for role, snap in input_snapshot.items():
                latest["inputs"][role]["actual_size"] = snap["actual_size"]
                latest["inputs"][role]["etag"] = snap["etag"]
                latest["inputs"][role]["sha256"] = snap["sha256"]
                latest["inputs"][role]["verified"] = True
            latest["status"] = "validated"
            latest["last_validation"] = {
                "validated_at": datetime.now(timezone.utc).isoformat(),
                "file_hashes": result.get("file_hashes"),
                "input_snapshot": input_snapshot,
                "load_date": load_date.isoformat() if load_date else "",
                "request_rows": result.get("request_rows"),
                "ready": result.get("ready"),
                "unresolved": result.get("unresolved", result.get("request_rows", 0) - result.get("ready", 0)),
            }
            latest["last_error"] = None

        _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _commit_validation)
        result["job_id"] = job_id
        result["input_snapshot"] = input_snapshot
        return result
    except ConcurrentModificationError:
        raise
    except Exception as error:
        def _record_val_error(latest: dict[str, Any]) -> None:
            if latest.get("validation_tag") != validation_tag:
                return
            latest["status"] = "validation_failed"
            latest["last_error"] = str(error)

        try:
            _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _record_val_error)
        except Exception:
            pass
        raise


def export_r2_job_outbound(user_id: str, job_id: str,
                           delivery_date: date, arrival_date: date,
                           week: int, pick_label: str,
                           load_date: date | None = None,
                           route: str = "", job_id_field: str = "",
                           resolutions: str | dict | None = None,
                           s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    run_tag = uuid.uuid4().hex[:12]

    # Mark ONLY `outputs["outbound"]` as processing via CAS without touching `outputs["review_report"]`
    def _start_outbound(latest: dict[str, Any]) -> None:
        _set_processing_context(latest, load_date, resolutions)
        latest.setdefault("outputs", {})["outbound"] = {
            "role": "outbound",
            "run_tag": run_tag,
            "status": "processing",
            "object_key": None,
            "started_at": datetime.now(timezone.utc).isoformat(),
        }
        latest["last_error"] = None

    manifest = _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _start_outbound)
    flow = manifest["flow"]

    try:
        loaded, input_snapshot = _load_job_inputs(s3, bkt, manifest)
        req_bytes, req_meta = loaded["request"]
        inv_bytes, inv_meta = loaded["inventory"]
        im_tuple = loaded.get("item_master")
        im_bytes = im_tuple[0] if im_tuple else None
        im_name = im_tuple[1]["filename"] if im_tuple else ""

        if flow == "sales_order":
            content = build_sales_order_outbound(
                req_bytes, inv_bytes,
                delivery_date=delivery_date, arrival_date=arrival_date,
                week=week, pick_label=pick_label,
                item_master_content=im_bytes, load_date=load_date,
                route_override=route, job_id_override=job_id_field,
                resolutions=resolutions,
                request_filename=req_meta["filename"],
                inventory_filename=inv_meta["filename"],
                item_master_filename=im_name,
            )
        else:
            content = build_outbound(
                req_bytes, inv_bytes, flow,
                delivery_date, arrival_date, week, pick_label,
            )

        out_key = _expected_output_key(user_id, job_id, "outbound", run_tag, flow)
        verify_key_belongs_to_job(user_id, job_id, out_key, "outputs")
        download_filename = f"SGL_{flow}_outbound.xlsx"

        s3.put_object(
            Bucket=bkt,
            Key=out_key,
            Body=content,
            ContentType=XLSX_CONTENT_TYPE,
            ContentDisposition=f'attachment; filename="{download_filename}"',
        )

        export_params = {
            "delivery_date": delivery_date.isoformat(),
            "arrival_date": arrival_date.isoformat(),
            "week": week,
            "pick_label": pick_label,
            "load_date": load_date.isoformat() if load_date else "",
            "route": route,
            "job_id": job_id_field,
        }

        def _commit_outbound(latest: dict[str, Any]) -> None:
            _assert_inputs_match_snapshot(latest.get("inputs") or {}, input_snapshot)
            _assert_active_output(latest, "outbound", run_tag)
            for role, snap in input_snapshot.items():
                latest["inputs"][role]["actual_size"] = snap["actual_size"]
                latest["inputs"][role]["etag"] = snap["etag"]
                latest["inputs"][role]["sha256"] = snap["sha256"]
                latest["inputs"][role]["verified"] = True
            latest.setdefault("outputs", {})["outbound"] = {
                "role": "outbound",
                "run_tag": run_tag,
                "status": "ready",
                "object_key": out_key,
                "filename": download_filename,
                "size": len(content),
                "sha256": sha256_hex(content),
                "input_snapshot": input_snapshot,
                "parameters": export_params,
                "completed_at": datetime.now(timezone.utc).isoformat(),
            }
            latest["status"] = "exported"

        _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _commit_outbound)
        return issue_download_url(user_id, job_id, "outbound", object_key=out_key, s3_client=s3, bucket=bkt)
    except ConcurrentModificationError:
        raise
    except Exception as error:
        def _fail_outbound(latest: dict[str, Any]) -> None:
            curr_out = (latest.get("outputs") or {}).get("outbound") or {}
            # Only overwrite if this run_tag is still the active outbound attempt
            if curr_out.get("run_tag") == run_tag:
                latest.setdefault("outputs", {})["outbound"] = {
                    "role": "outbound",
                    "run_tag": run_tag,
                    "status": "failed",
                    "object_key": None,
                    "error": str(error),
                    "failed_at": datetime.now(timezone.utc).isoformat(),
                }
                latest["status"] = "export_failed"
                latest["last_error"] = str(error)

        try:
            _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _fail_outbound)
        except Exception:
            pass
        raise


def export_r2_job_review_report(user_id: str, job_id: str,
                                load_date: date | None = None,
                                resolutions: str | dict | None = None,
                                s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    run_tag = uuid.uuid4().hex[:12]

    def _start_review(latest: dict[str, Any]) -> None:
        _set_processing_context(latest, load_date, resolutions)
        if latest.get("flow") != "sales_order":
            raise ValueError("Separate review report is only applicable to sales_order jobs")
        latest.setdefault("outputs", {})["review_report"] = {
            "role": "review_report",
            "run_tag": run_tag,
            "status": "processing",
            "object_key": None,
            "started_at": datetime.now(timezone.utc).isoformat(),
        }
        latest["last_error"] = None

    manifest = _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _start_review)
    flow = manifest["flow"]

    try:
        loaded, input_snapshot = _load_job_inputs(s3, bkt, manifest)
        req_bytes, req_meta = loaded["request"]
        inv_bytes, inv_meta = loaded["inventory"]
        im_tuple = loaded.get("item_master")
        im_bytes = im_tuple[0] if im_tuple else None
        im_name = im_tuple[1]["filename"] if im_tuple else ""

        content = build_sales_order_review_report(
            req_bytes, inv_bytes,
            item_master_content=im_bytes, load_date=load_date,
            resolutions=resolutions,
            request_filename=req_meta["filename"],
            inventory_filename=inv_meta["filename"],
            item_master_filename=im_name,
        )

        out_key = _expected_output_key(user_id, job_id, "review_report", run_tag, flow)
        verify_key_belongs_to_job(user_id, job_id, out_key, "outputs")
        download_filename = "SGL_sales_order_review_report.xlsx"

        s3.put_object(
            Bucket=bkt,
            Key=out_key,
            Body=content,
            ContentType=XLSX_CONTENT_TYPE,
            ContentDisposition=f'attachment; filename="{download_filename}"',
        )

        def _commit_review(latest: dict[str, Any]) -> None:
            _assert_inputs_match_snapshot(latest.get("inputs") or {}, input_snapshot)
            _assert_active_output(latest, "review_report", run_tag)
            for role, snap in input_snapshot.items():
                latest["inputs"][role]["actual_size"] = snap["actual_size"]
                latest["inputs"][role]["etag"] = snap["etag"]
                latest["inputs"][role]["sha256"] = snap["sha256"]
                latest["inputs"][role]["verified"] = True
            latest.setdefault("outputs", {})["review_report"] = {
                "role": "review_report",
                "run_tag": run_tag,
                "status": "ready",
                "object_key": out_key,
                "filename": download_filename,
                "size": len(content),
                "sha256": sha256_hex(content),
                "input_snapshot": input_snapshot,
                "parameters": {"load_date": load_date.isoformat() if load_date else ""},
                "completed_at": datetime.now(timezone.utc).isoformat(),
            }

        _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _commit_review)
        return issue_download_url(user_id, job_id, "review_report", object_key=out_key, s3_client=s3, bucket=bkt)
    except ConcurrentModificationError:
        raise
    except Exception as error:
        def _fail_review(latest: dict[str, Any]) -> None:
            curr_out = (latest.get("outputs") or {}).get("review_report") or {}
            if curr_out.get("run_tag") == run_tag:
                latest.setdefault("outputs", {})["review_report"] = {
                    "role": "review_report",
                    "run_tag": run_tag,
                    "status": "failed",
                    "object_key": None,
                    "error": str(error),
                    "failed_at": datetime.now(timezone.utc).isoformat(),
                }
                latest["last_error"] = str(error)

        try:
            _mutate_job_manifest_cas(s3, bkt, user_id, job_id, _fail_review)
        except Exception:
            pass
        raise


def issue_download_url(user_id: str, job_id: str, role: OutputRole,
                       object_key: str | None = None,
                       s3_client=None, bucket: str | None = None) -> dict[str, Any]:
    s3 = s3_client or build_s3_client()
    bkt = bucket or get_bucket_name()
    manifest = load_job_manifest(s3, bkt, user_id, job_id)
    outputs = manifest.get("outputs") or {}
    entry = outputs.get(role)
    if not entry or entry.get("status") != "ready" or not entry.get("object_key"):
        raise ValueError(f"Output '{role}' is not ready for download on job '{job_id}'")

    recorded_key = entry["object_key"]
    if object_key and object_key != recorded_key:
        raise PermissionError("Requested object_key does not match the job's recorded output key")
    verify_key_belongs_to_job(user_id, job_id, recorded_key, "outputs")

    # Verify that the output's recorded input_snapshot matches the job's current inputs
    # and that none of the input objects in R2 were modified or replaced after the output was built.
    recorded_snapshot = entry.get("input_snapshot") or {}
    current_inputs = manifest.get("inputs") or {}
    if not recorded_snapshot or set(recorded_snapshot.keys()) != set(current_inputs.keys()):
        raise StaleOutputError(f"Output '{role}' is stale because job inputs have changed; re-export required")

    for in_role, snap in recorded_snapshot.items():
        curr_in = current_inputs.get(in_role) or {}
        if (
            curr_in.get("upload_id") != snap.get("upload_id")
            or curr_in.get("object_key") != snap.get("object_key")
            or curr_in.get("sha256") != snap.get("sha256")
        ):
            raise StaleOutputError(
                f"Output '{role}' was generated from a prior version of '{in_role}'; revalidate and export again"
            )
        # Also verify the live R2 input object ETag and size still match the snapshot
        try:
            in_head = s3.head_object(Bucket=bkt, Key=snap["object_key"])
        except ClientError as error:
            code = error.response.get("Error", {}).get("Code", "")
            if code in ("NoSuchKey", "404", "NotFound"):
                raise ExpiredJobObjectError(
                    f"Input '{in_role}' for job '{job_id}' has expired from R2 storage"
                ) from error
            raise
        live_etag = str(in_head.get("ETag") or "").strip()
        if snap.get("etag") and live_etag and live_etag != snap.get("etag"):
            raise StaleOutputError(
                f"Input object '{in_role}' was overwritten in R2 after output '{role}' was generated; revalidate and export again"
            )

    # Verify that the output object itself still exists in R2 (has not expired)
    try:
        s3.head_object(Bucket=bkt, Key=recorded_key)
    except ClientError as error:
        code = error.response.get("Error", {}).get("Code", "")
        if code in ("NoSuchKey", "404", "NotFound"):
            raise ExpiredJobObjectError(
                f"Output '{role}' for job '{job_id}' has expired from R2 storage; please export again"
            ) from error
        raise

    ttl = get_presign_ttl_seconds()
    download_url = s3.generate_presigned_url(
        ClientMethod="get_object",
        Params={
            "Bucket": bkt,
            "Key": recorded_key,
            "ResponseContentDisposition": f'attachment; filename="{entry["filename"]}"',
            "ResponseContentType": XLSX_CONTENT_TYPE,
        },
        ExpiresIn=ttl,
    )
    return {
        "job_id": job_id,
        "role": role,
        "object_key": recorded_key,
        "filename": entry["filename"],
        "size": entry["size"],
        "sha256": entry["sha256"],
        "download_url": download_url,
        "expires_in": ttl,
    }
