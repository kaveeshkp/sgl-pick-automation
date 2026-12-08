"""Local and Cloudflare R2 validation API with Clerk JWT authentication."""
from datetime import date
import os
from pathlib import Path
from typing import Literal
from zipfile import BadZipFile

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.auth import (
    AuthUser,
    get_auth_mode,
    is_auth_configured,
    is_local_unauthenticated_allowed,
    require_authenticated_user,
    require_user_or_local_dev,
)
from backend.excel import match_serials, validate_sales_order
from backend.allocation import build_final_pick, inspect_outbound_metadata
from backend.ai import ai_status, suggest_files, suggest_stock, suggest_columns, workbook_profile, AIUnavailable
from backend.review import preview_columns, review_allocation
from backend.export import (
    build_outbound,
    build_sales_order_outbound,
    build_sales_order_review_report,
)
from backend.r2 import (
    ConcurrentModificationError,
    ExpiredJobObjectError,
    FlowType,
    OutputRole,
    StaleOutputError,
    build_s3_client,
    create_job,
    export_r2_job_outbound,
    export_r2_job_review_report,
    get_bucket_name,
    get_max_upload_bytes,
    get_presign_ttl_seconds,
    get_retention_days,
    is_r2_configured,
    issue_download_url,
    issue_upload_url,
    load_job_manifest,
    validate_r2_job,
)

app = FastAPI(title="SGL Pick Validation", version="0.2.0")
from backend.native_auth import router as native_auth_router
app.include_router(native_auth_router)

cors_origins = [
    origin.strip()
    for origin in os.environ.get("FRONTEND_ALLOWED_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token"],
)


class CreateJobRequest(BaseModel):
    flow: FlowType


class UploadUrlRequest(BaseModel):
    role: Literal["request", "inventory", "item_master"]
    filename: str = Field(min_length=1, max_length=120)
    content_length: int = Field(gt=0)
    content_type: str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class ValidateJobRequest(BaseModel):
    load_date: date | None = None
    resolutions: dict | str | None = None


class ExportJobRequest(BaseModel):
    delivery_date: date
    arrival_date: date
    week: int = Field(ge=1, le=53)
    pick_label: str = Field(min_length=1, max_length=100)
    load_date: date | None = None
    route: str = ""
    job_id: str = ""
    resolutions: dict | str | None = None


class AIStockCandidate(BaseModel):
    tuple_key: str = Field(min_length=1, max_length=1800)
    attributes: list[str] = Field(min_length=11, max_length=11)
    eligible: bool


class AIStockRequest(BaseModel):
    item: str = Field(min_length=1, max_length=150)
    category: Literal["normal", "online", "other"]
    hint: str = Field(min_length=1, max_length=300)
    candidates: list[AIStockCandidate] = Field(min_length=1, max_length=20)


class AIColumnsRequest(BaseModel):
    headers: list[str] = Field(min_length=1,max_length=80)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "stage": "serial-and-sales-order-validation",
        "ai": ai_status(),
        "auth_mode": get_auth_mode(),
        "r2_configured": is_r2_configured(),
        "auth_configured": is_auth_configured(),
        "local_unauthenticated_allowed": is_local_unauthenticated_allowed(),
        "max_upload_bytes": get_max_upload_bytes(),
        "presign_ttl_seconds": get_presign_ttl_seconds(),
        "proposed_retention_days": get_retention_days(),
    }


# ---------------------------------------------------------------------------
# Cloud R2 Direct-Upload Job Workflow (Always requires verified Bearer JWT)
# ---------------------------------------------------------------------------

@app.post("/api/ai/stock-suggestion")
def ai_stock_suggestion(body: AIStockRequest, user: AuthUser | None = Depends(require_user_or_local_dev)):
    if not ai_status()["stock_suggestions_available"]:
        raise HTTPException(status_code=503, detail="Stock AI is experimental and disabled. Use manual stock selection.")
    try:
        return suggest_stock(body.item, body.category, [c.model_dump() for c in body.candidates], body.hint,
                             user.user_id if user else "local")
    except AIUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post('/api/request-columns/preview')
def request_columns_preview(request: UploadFile=File(), sheet_name:str=Form(''), header_row:int=Form(1),
                            user:AuthUser | None=Depends(require_user_or_local_dev)):
    try:
        content=request.file.read(25*1024*1024+1)
        if len(content)>25*1024*1024:raise ValueError('Request file must be under 25 MB')
        return preview_columns(content,sheet_name,header_row)
    except (ValueError,BadZipFile,KeyError) as error:
        raise HTTPException(status_code=422,detail=str(error)) from error


@app.post('/api/ai/map-columns')
def ai_map_columns(body:AIColumnsRequest,user:AuthUser | None=Depends(require_user_or_local_dev)):
    if any(not h.strip() or len(h)>150 for h in body.headers):
        raise HTTPException(status_code=422,detail='Use short column names only')
    try:return suggest_columns(body.headers,user.user_id if user else 'local')
    except AIUnavailable as error:raise HTTPException(status_code=503,detail=str(error)) from error
    except ValueError as error:raise HTTPException(status_code=422,detail=str(error)) from error


@app.post('/api/allocation-review')
def allocation_review(outbound:UploadFile=File(),allocation:UploadFile=File(),
                      user:AuthUser | None=Depends(require_user_or_local_dev)):
    try:return review_allocation(outbound.file.read(),allocation.file.read(),outbound.filename or '')
    except (ValueError,BadZipFile,KeyError,StopIteration) as error:
        raise HTTPException(status_code=422,detail=str(error)) from error


@app.post("/api/ai/identify-files")
def ai_identify_files(files: list[UploadFile] = File(), user: AuthUser | None = Depends(require_user_or_local_dev)):
    if not ai_status()["available"]:
        raise HTTPException(status_code=503, detail="Cloudflare AI is not connected. Manual file selection is available.")
    if not 1 <= len(files) <= 8:
        raise HTTPException(status_code=422, detail="Choose between 1 and 8 Excel files for this trial.")
    try:
        profiles, total = [], 0
        for index, file in enumerate(files):
            if Path(file.filename or "").suffix.lower() not in (".xlsx", ".xlsm"):
                raise ValueError("AI file identification accepts XLSX and XLSM files only")
            content = file.file.read(25 * 1024 * 1024 + 1)
            total += len(content)
            if len(content) > 25 * 1024 * 1024 or total > 60 * 1024 * 1024:
                raise ValueError("Use files under 25 MB each and 60 MB total")
            profiles.append(workbook_profile(content, Path(file.filename or "file.xlsx").name, str(index)))
        result = suggest_files(profiles, user.user_id if user else "local")
        result["profiles"] = profiles
        return result
    except AIUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except (ValueError, BadZipFile, KeyError, OSError) as error:
        raise HTTPException(status_code=422, detail="Cannot identify these workbooks. Use valid Excel files or select them manually.") from error

@app.post("/api/jobs")
def api_create_job(body: CreateJobRequest, user: AuthUser = Depends(require_authenticated_user)):
    try:
        return create_job(user.user_id, body.flow)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.get("/api/jobs/{job_id}")
def api_get_job(job_id: str, user: AuthUser = Depends(require_authenticated_user)):
    try:
        return load_job_manifest(build_s3_client(), get_bucket_name(), user.user_id, job_id)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ExpiredJobObjectError as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.post("/api/jobs/{job_id}/upload-url")
def api_issue_upload_url(job_id: str, body: UploadUrlRequest, user: AuthUser = Depends(require_authenticated_user)):
    try:
        return issue_upload_url(
            user.user_id, job_id, body.role, body.filename,
            body.content_length, body.content_type,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ConcurrentModificationError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.post("/api/jobs/{job_id}/validate")
def api_validate_job(job_id: str, body: ValidateJobRequest, user: AuthUser = Depends(require_authenticated_user)):
    try:
        return validate_r2_job(
            user.user_id, job_id,
            load_date=body.load_date, resolutions=body.resolutions,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ExpiredJobObjectError as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except ConcurrentModificationError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.post("/api/jobs/{job_id}/export")
def api_export_job(job_id: str, body: ExportJobRequest, user: AuthUser = Depends(require_authenticated_user)):
    try:
        return export_r2_job_outbound(
            user.user_id, job_id,
            delivery_date=body.delivery_date, arrival_date=body.arrival_date,
            week=body.week, pick_label=body.pick_label,
            load_date=body.load_date, route=body.route,
            job_id_field=body.job_id, resolutions=body.resolutions,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ExpiredJobObjectError as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except (ConcurrentModificationError, StaleOutputError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.post("/api/jobs/{job_id}/review-report")
def api_export_job_review_report(job_id: str, body: ValidateJobRequest,
                                 user: AuthUser = Depends(require_authenticated_user)):
    try:
        return export_r2_job_review_report(
            user.user_id, job_id,
            load_date=body.load_date, resolutions=body.resolutions,
        )
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ExpiredJobObjectError as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except (ConcurrentModificationError, StaleOutputError) as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


@app.get("/api/jobs/{job_id}/download-url/{role}")
def api_get_download_url(job_id: str, role: OutputRole,
                         object_key: str | None = Query(default=None),
                         user: AuthUser = Depends(require_authenticated_user)):
    try:
        return issue_download_url(user.user_id, job_id, role, object_key=object_key)
    except PermissionError as error:
        raise HTTPException(status_code=403, detail=str(error)) from error
    except ExpiredJobObjectError as error:
        raise HTTPException(status_code=410, detail=str(error)) from error
    except StaleOutputError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error


# ---------------------------------------------------------------------------
# Local Multipart Workflow (Fails closed unless SGL_AUTH_MODE=local_dev or authenticated)
# ---------------------------------------------------------------------------

@app.post("/api/validate/{flow}")
def validate(flow: Literal["barcode", "month_end", "sales_order"],
             request: UploadFile = File(),
             inventory: UploadFile = File(),
             item_master: UploadFile | None = File(default=None),
             load_date: date | None = Form(default=None),
             resolutions: str | None = Form(default=None),
             _user: AuthUser = Depends(require_user_or_local_dev)):
    try:
        if flow == "sales_order":
            im_bytes = item_master.file.read() if item_master else None
            return validate_sales_order(
                request.file.read(), inventory.file.read(),
                item_master_content=im_bytes, load_date=load_date,
                resolutions=resolutions,
                request_filename=request.filename or "request.xlsx",
                inventory_filename=inventory.filename or "inventory.xlsx",
                item_master_filename=(item_master.filename or "") if item_master else "",
            )
        return match_serials(request.file.read(), inventory.file.read(), flow)
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.post("/api/export/{flow}")
def export(flow: Literal["barcode", "month_end", "sales_order"],
           request: UploadFile = File(),
           inventory: UploadFile = File(),
           delivery_date: date = Form(),
           arrival_date: date = Form(),
           week: int = Form(ge=1, le=53),
           pick_label: str = Form(min_length=1, max_length=100),
           item_master: UploadFile | None = File(default=None),
           load_date: date | None = Form(default=None),
           route: str = Form(default=""),
           job_id: str = Form(default=""),
           resolutions: str | None = Form(default=None),
           _user: AuthUser = Depends(require_user_or_local_dev)):
    try:
        if flow == "sales_order":
            im_bytes = item_master.file.read() if item_master else None
            content = build_sales_order_outbound(
                request.file.read(), inventory.file.read(),
                delivery_date=delivery_date, arrival_date=arrival_date,
                week=week, pick_label=pick_label,
                item_master_content=im_bytes, load_date=load_date,
                route_override=route, job_id_override=job_id,
                resolutions=resolutions,
                request_filename=request.filename or "request.xlsx",
                inventory_filename=inventory.filename or "inventory.xlsx",
                item_master_filename=(item_master.filename or "") if item_master else "",
            )
        else:
            content = build_outbound(request.file.read(), inventory.file.read(), flow,
                                     delivery_date, arrival_date, week, pick_label)
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="SGL_{flow}_outbound.xlsx"'})


@app.post("/api/review-report/sales_order")
def export_sales_order_review_report(request: UploadFile = File(),
                                     inventory: UploadFile = File(),
                                     item_master: UploadFile | None = File(default=None),
                                     load_date: date | None = Form(None),
                                     resolutions: str | None = Form(default=None),
                                     _user: AuthUser = Depends(require_user_or_local_dev)):
    try:
        im_bytes = item_master.file.read() if item_master else None
        content = build_sales_order_review_report(
            request.file.read(), inventory.file.read(),
            item_master_content=im_bytes, load_date=load_date,
            resolutions=resolutions,
            request_filename=request.filename or "request.xlsx",
            inventory_filename=inventory.filename or "inventory.xlsx",
            item_master_filename=(item_master.filename or "") if item_master else "",
        )
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="SGL_sales_order_review_report.xlsx"'})


@app.post("/api/final-pick/sales_order")
def export_final_pick(outbound: UploadFile = File(), allocation: UploadFile = File(),
                      route_code: str = Form(""), report_complete: bool = Form(False),
                      outlet_sequence: str = Form(""), job_id_override: str = Form(""),
                      arrival_date_override: date | None = Form(None),
                      _user: AuthUser | None = Depends(require_user_or_local_dev)):
    try:
        content = build_final_pick(outbound.file.read(), allocation.file.read(), route_code, report_complete,
                                   outlet_sequence, job_id_override, arrival_date_override)
    except (ValueError, BadZipFile, KeyError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="SGL_final_pick.xlsx"'})


@app.post("/api/outbound-metadata")
def outbound_metadata(outbound: UploadFile = File(), _user: AuthUser | None = Depends(require_user_or_local_dev)):
    try:
        return inspect_outbound_metadata(outbound.file.read(), outbound.filename or "")
    except (ValueError, BadZipFile, KeyError, StopIteration) as error:
        raise HTTPException(status_code=422, detail="Cannot read saved outbound metadata") from error


frontend = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if frontend.is_dir():
    app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")
