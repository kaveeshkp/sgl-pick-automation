from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
import hashlib
from io import BytesIO
import json
import threading

from botocore.exceptions import ClientError
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import jwt
from openpyxl import Workbook, load_workbook
import pytest

from backend.main import app
import backend.main as main_module
import backend.r2 as r2_module
from backend.r2 import (
    build_bucket_cors_configuration,
    build_bucket_lifecycle_configuration,
)


def make_excel_bytes(sheets: dict[str, list[list]]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for title, rows in sheets.items():
        ws = wb.create_sheet(title)
        for row in rows:
            ws.append(row)
    out = BytesIO()
    wb.save(out)
    return out.getvalue()


class FakeS3Body:
    def __init__(self, data: bytes):
        self._stream = BytesIO(data)

    def read(self, amt: int | None = None) -> bytes:
        return self._stream.read() if amt is None else self._stream.read(amt)


class FakeS3Client:
    """In-memory S3-compatible mock for Cloudflare R2 bucket testing with ETag & If-Match / If-None-Match CAS."""

    def __init__(self):
        self.objects: dict[tuple[str, str], dict] = {}
        self._lock = threading.Lock()
        self._version_counter = 0
        self.cas_precondition_failures = 0
        self.on_before_put_manifest = None

    def put_object(
        self,
        Bucket: str,
        Key: str,
        Body: bytes,
        ContentType: str = "",
        ContentDisposition: str = "",
        IfMatch: str | None = None,
        IfNoneMatch: str | None = None,
    ):
        if Key.endswith("/job.json") and self.on_before_put_manifest is not None:
            hook = self.on_before_put_manifest
            self.on_before_put_manifest = None
            hook(Bucket, Key, IfMatch)

        data = Body if isinstance(Body, (bytes, bytearray)) else Body.encode("utf-8")
        with self._lock:
            existing = self.objects.get((Bucket, Key))
            if IfNoneMatch == "*" and existing is not None:
                self.cas_precondition_failures += 1
                raise ClientError(
                    {
                        "Error": {"Code": "PreconditionFailed", "Message": "At least one of the pre-conditions you specified did not hold"},
                        "ResponseMetadata": {"HTTPStatusCode": 412},
                    },
                    "PutObject",
                )
            if IfMatch is not None:
                if existing is None or existing["ETag"] != IfMatch:
                    self.cas_precondition_failures += 1
                    raise ClientError(
                        {
                            "Error": {"Code": "PreconditionFailed", "Message": "At least one of the pre-conditions you specified did not hold"},
                            "ResponseMetadata": {"HTTPStatusCode": 412},
                        },
                        "PutObject",
                    )

            self._version_counter += 1
            etag = f'"{hashlib.md5(data).hexdigest()}-v{self._version_counter}"'
            self.objects[(Bucket, Key)] = {
                "Body": bytes(data),
                "ContentLength": len(data),
                "ContentType": ContentType,
                "ContentDisposition": ContentDisposition,
                "ETag": etag,
            }
            return {"ETag": etag}

    def head_object(self, Bucket: str, Key: str):
        with self._lock:
            entry = self.objects.get((Bucket, Key))
            if not entry:
                raise ClientError({"Error": {"Code": "404", "Message": "Not Found"}}, "HeadObject")
            return {
                "ContentLength": entry["ContentLength"],
                "ContentType": entry["ContentType"],
                "ETag": entry["ETag"],
            }

    def get_object(self, Bucket: str, Key: str):
        with self._lock:
            entry = self.objects.get((Bucket, Key))
            if not entry:
                raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "The specified key does not exist."}}, "GetObject")
            return {
                "Body": FakeS3Body(entry["Body"]),
                "ContentLength": entry["ContentLength"],
                "ContentType": entry["ContentType"],
                "ETag": entry["ETag"],
            }

    def generate_presigned_url(self, ClientMethod: str, Params: dict, ExpiresIn: int = 300) -> str:
        if ClientMethod == "put_object":
            assert Params["IfNoneMatch"] == "*"
        bucket = Params.get("Bucket")
        key = Params.get("Key")
        return f"https://fake-r2.cloudflarestorage.com/{bucket}/{key}?method={ClientMethod}&expires={ExpiresIn}"


@pytest.fixture()
def rsa_keypair():
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public_pem = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return private_key, public_pem


@pytest.fixture()
def cloud_env(monkeypatch, rsa_keypair):
    private_key, public_pem = rsa_keypair
    fake_s3 = FakeS3Client()
    bucket_name = "sgl-pick-test-bucket"

    monkeypatch.setenv("SGL_AUTH_MODE", "required")
    monkeypatch.setenv("CLERK_PEM_PUBLIC_KEY", public_pem)
    monkeypatch.setenv("CLERK_ISSUER", "https://clerk.sgl-test.example.com")
    monkeypatch.setenv("CLERK_AUTHORIZED_PARTIES", "https://sgl-pick.vercel.app")
    monkeypatch.setenv("R2_ACCOUNT_ID", "testaccount1234567890")
    monkeypatch.setenv("R2_ACCESS_KEY_ID", "test_access_key")
    monkeypatch.setenv("R2_SECRET_ACCESS_KEY", "test_secret_key")
    monkeypatch.setenv("R2_BUCKET_NAME", bucket_name)
    monkeypatch.setenv("R2_MAX_UPLOAD_BYTES", str(5 * 1024 * 1024))
    monkeypatch.setenv("R2_PRESIGN_TTL_SECONDS", "300")
    monkeypatch.setenv("R2_RETENTION_DAYS", "7")

    monkeypatch.setattr(r2_module, "build_s3_client", lambda: fake_s3)
    monkeypatch.setattr(main_module, "build_s3_client", lambda: fake_s3)

    def make_token(user_id: str = "user_alpha", exp_offset_sec: int = 300,
                   issuer: str = "https://clerk.sgl-test.example.com",
                   azp: str = "https://sgl-pick.vercel.app",
                   sign_key=private_key):
        now = datetime.now(timezone.utc)
        payload = {
            "sub": user_id,
            "iss": issuer,
            "azp": azp,
            "iat": int((now - timedelta(seconds=10)).timestamp()),
            "exp": int((now + timedelta(seconds=exp_offset_sec)).timestamp()),
            "email": f"{user_id}@example.com",
        }
        return jwt.encode(payload, sign_key, algorithm="RS256")

    return {
        "client": TestClient(app),
        "s3": fake_s3,
        "bucket": bucket_name,
        "make_token": make_token,
    }


def test_unauthenticated_and_expired_or_invalid_tokens_are_rejected(cloud_env):
    client = cloud_env["client"]
    make_token = cloud_env["make_token"]

    # 1. Missing Authorization header on /api/jobs and /api/validate/barcode when SGL_AUTH_MODE=required
    r_no_auth = client.post("/api/jobs", json={"flow": "barcode"})
    assert r_no_auth.status_code == 401

    r_local_no_auth = client.post("/api/validate/barcode")
    assert r_local_no_auth.status_code == 401

    # 2. Expired JWT token is rejected with 401
    expired_token = make_token("user_alpha", exp_offset_sec=-120)
    r_expired = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert r_expired.status_code == 401
    assert "expired" in r_expired.json()["detail"].lower()

    # 3. Wrong issuer is rejected with 401
    wrong_iss_token = make_token("user_alpha", issuer="https://evil.example.com")
    r_wrong_iss = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {wrong_iss_token}"},
    )
    assert r_wrong_iss.status_code == 401

    # 4. Wrong authorized party (azp) origin is rejected with 403
    wrong_azp_token = make_token("user_alpha", azp="https://unauthorized-site.example.com")
    r_wrong_azp = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {wrong_azp_token}"},
    )
    assert r_wrong_azp.status_code == 403

    # 5. Token signed by a different RSA private key is rejected with 401
    other_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    forged_token = make_token("user_alpha", sign_key=other_priv)
    r_forged = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {forged_token}"},
    )
    assert r_forged.status_code == 401


def test_cross_user_isolation_and_arbitrary_object_keys_rejected(cloud_env):
    client = cloud_env["client"]
    make_token = cloud_env["make_token"]

    token_a = make_token("user_alpha")
    token_b = make_token("user_bravo")

    # User A creates a job
    create_resp = client.post(
        "/api/jobs",
        json={"flow": "sales_order"},
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert create_resp.status_code == 200
    job_id = create_resp.json()["job_id"]
    assert create_resp.json()["owner_id"] == "user_alpha"

    # User B cannot view User A's job, request upload URLs, validate, export, or get download URLs
    assert client.get(
        f"/api/jobs/{job_id}",
        headers={"Authorization": f"Bearer {token_b}"},
    ).status_code == 403

    assert client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": 1024},
        headers={"Authorization": f"Bearer {token_b}"},
    ).status_code == 403

    assert client.post(
        f"/api/jobs/{job_id}/validate",
        json={},
        headers={"Authorization": f"Bearer {token_b}"},
    ).status_code == 403

    assert client.post(
        f"/api/jobs/{job_id}/export",
        json={"delivery_date": "2026-11-17", "arrival_date": "2025-09-17", "week": 47, "pick_label": "ROUTE PICK"},
        headers={"Authorization": f"Bearer {token_b}"},
    ).status_code == 403

    assert client.get(
        f"/api/jobs/{job_id}/download-url/outbound",
        headers={"Authorization": f"Bearer {token_b}"},
    ).status_code == 403

    # Arbitrary or path-traversal job_id / role / filename / object_key are rejected
    assert client.get(
        "/api/jobs/../../etc/passwd",
        headers={"Authorization": f"Bearer {token_a}"},
    ).status_code in (404, 422)

    assert client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "malicious.exe", "content_length": 1024},
        headers={"Authorization": f"Bearer {token_a}"},
    ).status_code == 422

    # Disallowed role (e.g. item_master on barcode flow) is rejected
    bc_job = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {token_a}"},
    ).json()["job_id"]
    assert client.post(
        f"/api/jobs/{bc_job}/upload-url",
        json={"role": "item_master", "filename": "im.xlsx", "content_length": 1024},
        headers={"Authorization": f"Bearer {token_a}"},
    ).status_code == 422


def test_oversized_and_malformed_workbooks_are_rejected(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")

    job_id = client.post(
        "/api/jobs",
        json={"flow": "barcode"},
        headers={"Authorization": f"Bearer {token_a}"},
    ).json()["job_id"]

    # 1. Requesting an upload URL for a file exceeding R2_MAX_UPLOAD_BYTES (5 MB in fixture) is rejected upfront
    r_oversize_presign = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "huge.xlsx", "content_length": 6 * 1024 * 1024},
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert r_oversize_presign.status_code == 422
    assert "exceeds maximum" in r_oversize_presign.json()["detail"].lower()

    # 2. If a client declares a small size during presign but uploads > max_bytes or a non-Excel payload to R2,
    #    server-side verification before processing rejects it.
    up_req = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": 500},
        headers={"Authorization": f"Bearer {token_a}"},
    ).json()
    up_inv = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": 500},
        headers={"Authorization": f"Bearer {token_a}"},
    ).json()

    # Put malformed non-zip bytes into R2
    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=b"NOT_A_VALID_ZIP_OR_XLSX")
    s3.put_object(Bucket=bucket, Key=up_inv["object_key"], Body=b"ALSO_NOT_A_ZIP")

    r_malformed = client.post(
        f"/api/jobs/{job_id}/validate",
        json={},
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert r_malformed.status_code == 422
    assert "not a valid zip/excel file" in r_malformed.json()["detail"].lower()

    # Put oversized bytes (> 5 MB) directly into R2 object key
    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=b"X" * (5 * 1024 * 1024 + 10))
    r_actual_oversize = client.post(
        f"/api/jobs/{job_id}/validate",
        json={},
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert r_actual_oversize.status_code == 422
    assert "exceeds maximum" in r_actual_oversize.json()["detail"].lower()


def test_r2_end_to_end_workflow_invalidation_and_failed_export_protection(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")
    headers = {"Authorization": f"Bearer {token_a}"}

    job_id = client.post("/api/jobs", json={"flow": "sales_order"}, headers=headers).json()["job_id"]

    req_bytes = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 2, 1],
            ["SGPSL-261113-1", "SGPSL", "ITEM_UNSTOCKED-IN", 2, 1],
        ]
    })
    inv_bytes = make_excel_bytes({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["ITEM_OK", 5, 0, "Available", 0, "",
             "1", "SZ-OK", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    up_req = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_bytes)},
        headers=headers,
    ).json()
    up_inv = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": len(inv_bytes)},
        headers=headers,
    ).json()

    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=req_bytes)
    s3.put_object(Bucket=bucket, Key=up_inv["object_key"], Body=inv_bytes)

    # 1. Initial R2 validation reports 1 unresolved row (ITEM_UNSTOCKED-IN)
    val1 = client.post(f"/api/jobs/{job_id}/validate", json={}, headers=headers)
    assert val1.status_code == 200
    val1_body = val1.json()
    assert val1_body["unresolved"] == 1
    unstocked_key = val1_body["rows"][1]["row_key"]

    # 2. Attempting export while unresolved row exists fails (422) and does NOT produce a completed download
    failed_exp = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "ROUTE PICK",
            "route": "KANDY",
            "job_id": "17248",
        },
        headers=headers,
    )
    assert failed_exp.status_code == 422
    dl_after_fail = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_after_fail.status_code == 422
    assert "not ready" in dl_after_fail.json()["detail"].lower()

    # 3. Resolve by excluding ITEM_UNSTOCKED-IN with a reason, then export outbound & review report
    resolutions = {
        "file_hashes": val1_body["file_hashes"],
        "decisions": {
            unstocked_key: {"action": "exclude", "reason": "Unstocked variant excluded in R2 test"}
        },
    }
    val2 = client.post(
        f"/api/jobs/{job_id}/validate",
        json={"resolutions": resolutions},
        headers=headers,
    )
    assert val2.status_code == 200
    assert val2.json()["unresolved"] == 0

    exp_ok = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "ROUTE PICK",
            "route": "KANDY",
            "job_id": "17248",
            "resolutions": resolutions,
        },
        headers=headers,
    )
    assert exp_ok.status_code == 200
    exp_body = exp_ok.json()
    assert "download_url" in exp_body

    rev_ok = client.post(
        f"/api/jobs/{job_id}/review-report",
        json={"resolutions": resolutions},
        headers=headers,
    )
    assert rev_ok.status_code == 200
    rev_body = rev_ok.json()
    # Outbound and review workbooks have separate object keys in R2
    assert exp_body["object_key"] != rev_body["object_key"]
    assert exp_body["object_key"].endswith("_SGL_sales_order_outbound.xlsx")
    assert rev_body["object_key"].endswith("_SGL_sales_order_review_report.xlsx")

    # Requesting a download URL with an arbitrary object_key that doesn't match the job's output key is rejected (403)
    bad_key_dl = client.get(
        f"/api/jobs/{job_id}/download-url/outbound",
        params={"object_key": f"users/user_alpha/jobs/{job_id}/outputs/arbitrary_file.xlsx"},
        headers=headers,
    )
    assert bad_key_dl.status_code == 403

    # Verify stored outbound workbook in R2
    stored_outbound = s3.get_object(Bucket=bucket, Key=exp_body["object_key"])["Body"].read()
    wb_out = load_workbook(BytesIO(stored_outbound), read_only=True, data_only=True)
    assert wb_out.sheetnames == ["OutBound MASTER", "OutBound Detail"]
    wb_out.close()

    # 4. If a subsequent retry/export fails, the previous completed output is cleared and NOT exposed as ready
    failed_retry = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "ROUTE PICK",
            "route": "KANDY",
            "job_id": "17248",
            # Omitting resolutions causes validation failure on ITEM_UNSTOCKED-IN
        },
        headers=headers,
    )
    assert failed_retry.status_code == 422
    dl_after_failed_retry = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_after_failed_retry.status_code == 422

    # 5. Uploading a modified request file to R2 invalidates old review decisions
    modified_req_bytes = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 4, 1],
            ["SGPSL-261113-1", "SGPSL", "ITEM_UNSTOCKED-IN", 2, 1],
        ]
    })
    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=modified_req_bytes)
    stale_val = client.post(
        f"/api/jobs/{job_id}/validate",
        json={"resolutions": resolutions},
        headers=headers,
    )
    assert stale_val.status_code == 422
    assert "input 'request' has changed" in stale_val.json()["detail"].lower()


def test_cors_and_lifecycle_builders():
    cors = build_bucket_cors_configuration(["https://sgl-pick.vercel.app"])
    assert cors["CORSRules"][0]["AllowedOrigins"] == ["https://sgl-pick.vercel.app"]
    assert "PUT" in cors["CORSRules"][0]["AllowedMethods"]
    assert "GET" in cors["CORSRules"][0]["AllowedMethods"]

    lifecycle = build_bucket_lifecycle_configuration(7)
    assert lifecycle["Rules"][0]["Expiration"]["Days"] == 7
    assert lifecycle["Rules"][0]["Filter"]["Prefix"] == "users/"


def test_immutable_upload_keys_and_stale_download_rejection(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")
    headers = {"Authorization": f"Bearer {token_a}"}

    job_id = client.post("/api/jobs", json={"flow": "sales_order"}, headers=headers).json()["job_id"]

    req_v1 = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 2, 1],
        ]
    })
    inv_v1 = make_excel_bytes({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["ITEM_OK", 5, 0, "Available", 0, "",
             "1", "SZ-OK", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    up_req1 = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_v1)},
        headers=headers,
    ).json()
    up_inv1 = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": len(inv_v1)},
        headers=headers,
    ).json()

    assert "upload_id" in up_req1
    assert up_req1["upload_id"].startswith("up_")

    s3.put_object(Bucket=bucket, Key=up_req1["object_key"], Body=req_v1)
    s3.put_object(Bucket=bucket, Key=up_inv1["object_key"], Body=inv_v1)

    # Validate & export outbound
    val = client.post(f"/api/jobs/{job_id}/validate", json={}, headers=headers)
    assert val.status_code == 200

    exp = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "ROUTE PICK",
            "route": "KANDY",
            "job_id": "17248",
        },
        headers=headers,
    )
    assert exp.status_code == 200

    # Download URL works when inputs match the snapshot
    dl_ok = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_ok.status_code == 200

    # Case A: Client overwrites the SAME input object key in-place (reusing an unexpired presigned PUT URL)
    req_v1_modified = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 3, 1],
        ]
    })
    s3.put_object(Bucket=bucket, Key=up_req1["object_key"], Body=req_v1_modified)

    # Download URL rejects the output as stale (409 Conflict) because live ETag of input no longer matches snapshot
    dl_stale_inplace = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_stale_inplace.status_code == 409
    assert "overwritten" in dl_stale_inplace.json()["detail"].lower()

    # Case B: Client requests a NEW upload URL for 'request' -> gets a new unique immutable object_key
    up_req2 = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_v1_modified)},
        headers=headers,
    ).json()
    assert up_req2["object_key"] != up_req1["object_key"]
    assert up_req2["upload_id"] != up_req1["upload_id"]
    # Previous v1 object remains intact in R2 at its immutable key
    assert (bucket, up_req1["object_key"]) in s3.objects

    # Download URL rejects prior output because job outputs were invalidated when the new upload URL was issued
    dl_after_new_upload = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_after_new_upload.status_code == 422


def test_simultaneous_outbound_export_and_review_report_preserve_both_outputs(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")
    headers = {"Authorization": f"Bearer {token_a}"}

    job_id = client.post("/api/jobs", json={"flow": "sales_order"}, headers=headers).json()["job_id"]

    req_bytes = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 2, 1],
        ]
    })
    inv_bytes = make_excel_bytes({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["ITEM_OK", 5, 0, "Available", 0, "",
             "1", "SZ-OK", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    up_req = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_bytes)},
        headers=headers,
    ).json()
    up_inv = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": len(inv_bytes)},
        headers=headers,
    ).json()

    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=req_bytes)
    s3.put_object(Bucket=bucket, Key=up_inv["object_key"], Body=inv_bytes)

    # Run outbound export and review-report generation concurrently across 2 worker threads
    def run_export():
        return client.post(
            f"/api/jobs/{job_id}/export",
            json={
                "delivery_date": "2026-11-17",
                "arrival_date": "2025-09-17",
                "week": 47,
                "pick_label": "ROUTE PICK",
                "route": "KANDY",
                "job_id": "17248",
            },
            headers=headers,
        )

    def run_review():
        return client.post(
            f"/api/jobs/{job_id}/review-report",
            json={},
            headers=headers,
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        fut_exp = pool.submit(run_export)
        fut_rev = pool.submit(run_review)
        resp_exp = fut_exp.result()
        resp_rev = fut_rev.result()

    assert resp_exp.status_code == 200
    assert resp_rev.status_code == 200

    # Verify the final manifest in R2 preserves BOTH outputs without lost updates
    job_state = client.get(f"/api/jobs/{job_id}", headers=headers).json()
    assert job_state["outputs"]["outbound"]["status"] == "ready"
    assert job_state["outputs"]["review_report"]["status"] == "ready"

    # Both download endpoints succeed
    assert client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers).status_code == 200
    assert client.get(f"/api/jobs/{job_id}/download-url/review_report", headers=headers).status_code == 200


def test_input_replacement_during_inflight_export_aborts_stale_publish(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")
    headers = {"Authorization": f"Bearer {token_a}"}

    job_id = client.post("/api/jobs", json={"flow": "sales_order"}, headers=headers).json()["job_id"]

    req_bytes = make_excel_bytes({
        "OB_REQUEST": [
            ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty", "Route Seq"],
            ["SGPSL-261113-1", "SGPSL", "ITEM_OK", 2, 1],
        ]
    })
    inv_bytes = make_excel_bytes({
        "Sheet1": [
            ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
            ["ITEM_OK", 5, 0, "Available", 0, "",
             "1", "SZ-OK", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
        ]
    })

    up_req = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_bytes)},
        headers=headers,
    ).json()
    up_inv = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": len(inv_bytes)},
        headers=headers,
    ).json()

    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=req_bytes)
    s3.put_object(Bucket=bucket, Key=up_inv["object_key"], Body=inv_bytes)

    # Install a hook on FakeS3Client: right before export commits its final manifest update,
    # simulate a concurrent input replacement (issue_upload_url for 'request').
    # First put_manifest during export is _mark_in_progress; second put_manifest is _commit_outbound.
    put_count = {"n": 0}

    def on_before_put_manifest(bkt, key, if_match):
        put_count["n"] += 1
        if put_count["n"] == 2:
            # Another request replaces 'request' input while export is finishing
            r2_module.issue_upload_url(
                user_id="user_alpha",
                job_id=job_id,
                role="request",
                filename="newer_req.xlsx",
                content_length=len(req_bytes),
            )
            # Re-arm is not needed

    def arm_hook(bkt, key, if_match):
        put_count["n"] += 1
        # Rearm for the 2nd manifest write (_commit_outbound)
        s3.on_before_put_manifest = on_before_put_manifest

    s3.on_before_put_manifest = arm_hook

    stale_exp = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "ROUTE PICK",
            "route": "KANDY",
            "job_id": "17248",
        },
        headers=headers,
    )
    # The older export run must fail with 409 Conflict after CAS retry sees the newer upload_id
    assert stale_exp.status_code == 409
    assert "replaced while processing" in stale_exp.json()["detail"].lower()
    assert s3.cas_precondition_failures >= 1

    # Verify the older export run did NOT publish its output to job.json
    job_state = client.get(f"/api/jobs/{job_id}", headers=headers).json()
    assert "outbound" not in job_state["outputs"]
    assert job_state["inputs"]["request"]["filename"] == "newer_req.xlsx"


def test_expired_r2_objects_return_410_gone(cloud_env):
    client = cloud_env["client"]
    s3 = cloud_env["s3"]
    bucket = cloud_env["bucket"]
    token_a = cloud_env["make_token"]("user_alpha")
    headers = {"Authorization": f"Bearer {token_a}"}

    job_id = client.post("/api/jobs", json={"flow": "barcode"}, headers=headers).json()["job_id"]

    req_bytes = make_excel_bytes({
        "Sheet1": [
            ["Approved No", "Item Code", "Serial", "Req Qty", "Job Id"],
            ["ORD-1", "ITM-1", "SER001", 1, "123"],
        ]
    })
    inv_bytes = make_excel_bytes({
        "Sheet1": [
            ["Display Item Number", "Supplier Hu", "Actual Qty", "Unavailable Qty", "Status",
             "Color", "Size", "Style", "Supplier", "Plant", "Client So",
             "Client So Line", "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1", "Pallet"],
            ["ITM-1", "SER001", 1, 0, "Available",
             "1", "NA", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA", "LOT1"],
        ]
    })

    up_req = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "request", "filename": "req.xlsx", "content_length": len(req_bytes)},
        headers=headers,
    ).json()
    up_inv = client.post(
        f"/api/jobs/{job_id}/upload-url",
        json={"role": "inventory", "filename": "inv.xlsx", "content_length": len(inv_bytes)},
        headers=headers,
    ).json()

    s3.put_object(Bucket=bucket, Key=up_req["object_key"], Body=req_bytes)
    s3.put_object(Bucket=bucket, Key=up_inv["object_key"], Body=inv_bytes)

    exp = client.post(
        f"/api/jobs/{job_id}/export",
        json={
            "delivery_date": "2026-11-17",
            "arrival_date": "2025-09-17",
            "week": 47,
            "pick_label": "BARCODE PICK",
        },
        headers=headers,
    )
    assert exp.status_code == 200
    out_key = exp.json()["object_key"]

    # Simulate R2 lifecycle expiration of the output object while job.json still exists
    del s3.objects[(bucket, out_key)]
    dl_expired_out = client.get(f"/api/jobs/{job_id}/download-url/outbound", headers=headers)
    assert dl_expired_out.status_code == 410
    assert "expired" in dl_expired_out.json()["detail"].lower()

    # Simulate R2 lifecycle expiration of an input object while job.json still exists
    del s3.objects[(bucket, up_req["object_key"])]
    val_expired_in = client.post(f"/api/jobs/{job_id}/validate", json={}, headers=headers)
    assert val_expired_in.status_code == 410
    assert "expired" in val_expired_in.json()["detail"].lower()


def test_fail_closed_default_auth_vs_explicit_local_dev(monkeypatch):
    client = TestClient(app)

    # Clear all Clerk and R2 variables
    for var in [
        "SGL_AUTH_MODE",
        "CLERK_PEM_PUBLIC_KEY",
        "CLERK_JWKS_URL",
        "CLERK_ISSUER",
        "CLERK_AUTHORIZED_PARTIES",
        "R2_ACCOUNT_ID",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
        "R2_BUCKET_NAME",
    ]:
        monkeypatch.delenv(var, raising=False)

    # 1. Default (SGL_AUTH_MODE unset -> "required"): fails closed with 503 when Clerk is unconfigured
    health_default = client.get("/api/health").json()
    assert health_default["auth_mode"] == "required"
    assert health_default["local_unauthenticated_allowed"] is False

    r_validate_default = client.post("/api/validate/barcode")
    assert r_validate_default.status_code == 503

    r_jobs_default = client.post("/api/jobs", json={"flow": "barcode"})
    assert r_jobs_default.status_code == 503

    # 2. Explicit SGL_AUTH_MODE=local_dev (with Clerk & R2 unconfigured):
    #    allows local multipart endpoints (/api/validate/*) but still blocks /api/jobs
    monkeypatch.setenv("SGL_AUTH_MODE", "local_dev")
    health_local = client.get("/api/health").json()
    assert health_local["auth_mode"] == "local_dev"
    assert health_local["local_unauthenticated_allowed"] is True

    # Local validate endpoint passes auth gate and reaches FastAPI form validation (422 for missing files, not 401/503)
    r_validate_local = client.post("/api/validate/barcode")
    assert r_validate_local.status_code == 422

    # R2 job endpoints NEVER allow unauthenticated access even in local_dev mode
    r_jobs_local = client.post("/api/jobs", json={"flow": "barcode"})
    assert r_jobs_local.status_code == 503




@pytest.fixture()
def prepared_cloud_job(cloud_env):
    s3, bucket = cloud_env["s3"], cloud_env["bucket"]
    job = r2_module.create_job("user_alpha", "sales_order")["job_id"]
    request = make_excel_bytes({"Request": [
        ["Request No", "Requested Location", "Item Code", "Sum of Approved Qty"],
        ["LOAD-1", "OUTLET", "ITEM", 1],
    ]})
    inventory = make_excel_bytes({"Inventory": [
        ["Display Item Number", "Actual Qty", "Unavailable Qty", "Status", "Pick Id", "Order Number",
         "Color", "Size", "Style", "Supplier", "Plant", "Client So", "Client So Line",
         "Po Cust Dec", "Customer Ref Number", "Item Id", "Invoice Number 1"],
        ["ITEM", 5, 0, "Available", 0, "", "1", "SIZE", "NA", "NA", "GOD", "NA", "NA", "NA", "NA", "NA", "NA"],
    ]})
    for role, content in [("request", request), ("inventory", inventory)]:
        upload = r2_module.issue_upload_url("user_alpha", job, role, role + ".xlsx", len(content))
        assert upload["required_headers"]["If-None-Match"] == "*"
        s3.put_object(Bucket=bucket, Key=upload["object_key"], Body=content, IfNoneMatch="*")
        with pytest.raises(ClientError):
            s3.put_object(Bucket=bucket, Key=upload["object_key"], Body=content, IfNoneMatch="*")
    return job


def run_cloud_output(job, role):
    if role == "review_report":
        return r2_module.export_r2_job_review_report("user_alpha", job)
    return r2_module.export_r2_job_outbound(
        "user_alpha", job, date(2026, 11, 17), date(2026, 11, 17), 47, "PICK",
        route="KANDY", job_id_field="123")


@pytest.mark.parametrize("role,builder", [
    ("outbound", "build_sales_order_outbound"),
    ("review_report", "build_sales_order_review_report"),
])
def test_older_same_role_export_cannot_replace_newer_result(prepared_cloud_job, monkeypatch, role, builder):
    job = prepared_cloud_job
    original = getattr(r2_module, builder)
    newer = {}
    def overlap(*args, **kwargs):
        monkeypatch.setattr(r2_module, builder, original)
        newer.update(run_cloud_output(job, role))
        return original(*args, **kwargs)
    monkeypatch.setattr(r2_module, builder, overlap)
    with pytest.raises(r2_module.ConcurrentModificationError):
        run_cloud_output(job, role)
    assert r2_module.issue_download_url("user_alpha", job, role)["object_key"] == newer["object_key"]


def test_revalidation_invalidates_ready_and_inflight_outputs(prepared_cloud_job, monkeypatch):
    job = prepared_cloud_job
    run_cloud_output(job, "outbound")
    r2_module.validate_r2_job("user_alpha", job, load_date=date(2026, 11, 18))
    with pytest.raises(ValueError, match="not ready"):
        r2_module.issue_download_url("user_alpha", job, "outbound")
    original = r2_module.build_sales_order_outbound
    def overlap(*args, **kwargs):
        r2_module.validate_r2_job("user_alpha", job, load_date=date(2026, 11, 19))
        return original(*args, **kwargs)
    monkeypatch.setattr(r2_module, "build_sales_order_outbound", overlap)
    with pytest.raises(r2_module.ConcurrentModificationError):
        run_cloud_output(job, "outbound")
    with pytest.raises(ValueError, match="not ready"):
        r2_module.issue_download_url("user_alpha", job, "outbound")


def test_operator_decision_change_requires_new_export(prepared_cloud_job):
    job = prepared_cloud_job
    validation = r2_module.validate_r2_job("user_alpha", job)
    run_cloud_output(job, "outbound")
    resolutions = {"file_hashes": validation["file_hashes"], "decisions": {
        validation["rows"][0]["row_key"]: {"action": "exclude", "reason": "Order cancelled by operator"}
    }}
    result = r2_module.validate_r2_job("user_alpha", job, resolutions=resolutions)
    assert result["excluded"] == 1
    with pytest.raises(ValueError, match="not ready"):
        r2_module.issue_download_url("user_alpha", job, "outbound")
