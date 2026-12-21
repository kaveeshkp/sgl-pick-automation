import React, { useId } from "react";
import { FileXls } from '@phosphor-icons/react/dist/csr/FileXls';
import { ArrowsClockwise } from '@phosphor-icons/react/dist/csr/ArrowsClockwise';
import { UploadSimple } from '@phosphor-icons/react/dist/csr/UploadSimple';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { CaretRight } from '@phosphor-icons/react/dist/csr/CaretRight';
import { DownloadSimple } from '@phosphor-icons/react/dist/csr/DownloadSimple';

type Props = {
  salesOrder: boolean;
  request?: File;
  inventory?: File;
  master?: File;
  inventorySavedAt: string;
  stockCategory: string;
  loadDate: string;
  suggestManualLoad: boolean;
  customLoad: boolean;
  customLoadId: string;
  destination: string;
  outletSequence: string;
  onRequest: (file: File) => void;
  onInventory: (file?: File) => void;
  onMaster: (file: File) => void;
  onStock: (value: string) => void;
  onDate: (value: string) => void;
  onCustom: (value: boolean) => void;
  onLoadId: (value: string) => void;
  onDestination: (value: string) => void;
  onSequence: (value: string) => void;
};
function size(file: File) {
  return file.size >= 1048576
    ? `${(file.size / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(file.size / 1024))} KB`;
}
function FileTile({
  title,
  file,
  status,
  description,
  onFile,
  extra,
}: {
  title: string;
  file?: File;
  status: string;
  description: string;
  onFile: (file: File) => void;
  extra?: React.ReactNode;
}) {
  const id = useId();
  return (
    <div className={`source-file-tile ${file ? "is-ready" : "is-empty"}`}>
      <FileXls
        className="source-file-icon"
        size={42}
        weight="light"
        aria-hidden="true"
      />
      <div className="source-file-copy">
        <h3>{title}</h3>
        <p className="source-file-name" title={file?.name}>
          {file?.name || description}
        </p>
        <div className={`source-file-meta ${file ? "is-ready" : ""}`}>
          {file ? (
            <>
              <span>{size(file)}</span>
              <span className="file-ready">
                <CheckCircle size={13} aria-hidden="true" />
                {status}
              </span>
            </>
          ) : (
            <span>Excel · XLS / XLSX / XLSM</span>
          )}
        </div>
        <label className="file-pick-action" htmlFor={id}>
          {file ? (
            <ArrowsClockwise size={15} aria-hidden="true" />
          ) : (
            <UploadSimple size={15} aria-hidden="true" />
          )}
          {file ? "Replace" : "Add file"}
          <input
            id={id}
            aria-label={title}
            type="file"
            accept=".xls,.xlsx,.xlsm"
            required={!file}
            onChange={(event) => {
              const next = event.currentTarget.files?.[0];
              if (next) onFile(next);
              event.currentTarget.value = "";
            }}
          />
        </label>
        {file&&<button type="button" className="btn-secondary desk-file-download" aria-label={`Download ${title}`} onClick={()=>{const url=URL.createObjectURL(file),anchor=document.createElement('a');anchor.href=url;anchor.download=file.name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}><DownloadSimple size={15} aria-hidden="true"/>Download</button>}
        {extra}
      </div>
    </div>
  );
}
export function SourceFiles(p: Props) {
  const stale =
    !!p.inventory && Date.now() - p.inventory.lastModified > 86400000;
  return (
    <>
      <div className="desk-sources"><h3>Source files</h3><div className={`source-file-grid ${p.salesOrder ? "" : "two-files"}`}>
        <FileTile
          title="Customer request"
          file={p.request}
          status="Ready"
          description="Add the customer order file"
          onFile={p.onRequest}
        />
        <FileTile
          title="Inventory report"
          file={p.inventory}
          status={p.inventorySavedAt ? "Saved report" : "Ready"}
          description="Add the latest Körber report"
          onFile={p.onInventory}
          extra={
            p.inventory && (
              <details className="file-details">
                <summary>Report details</summary>
                <small>
                  File modified:{" "}
                  {new Date(p.inventory.lastModified).toLocaleString()}
                </small>
                {p.inventorySavedAt && (
                  <small>
                    Saved here: {new Date(p.inventorySavedAt).toLocaleString()}
                  </small>
                )}
                <button
                  type="button"
                  className="text-button danger-text"
                  onClick={() => p.onInventory()}
                >
                  Remove inventory report
                </button>
              </details>
            )
          }
        />
        {p.salesOrder && (
          <FileTile
            title="Item Master"
            file={p.master}
            status="Saved catalogue"
            description="Add once to identify AC components"
            onFile={p.onMaster}
          />
        )}
      </div>
      {stale && (
        <p className="inventory-age-note" role="status">
          Inventory file modified over 24 hours ago. Check whether a newer
          Körber export is available.
        </p>
      )}
      </div>
      {p.salesOrder && (
        <aside className="desk-setup"><h3>Job setup</h3>
          <div className="source-order-options">
            <div
              className="source-stock-control"
              role="group"
              aria-label="Stock source"
            >
              <span className="control-caption">Stock source</span>
              <div className="stock-choice-options">
                {[
                  ["auto", "Auto by Req Location", "Blank or missing → Normal (SGL) · Filled → Online"],
                  ["normal", "SGL Location", "Normal stock"],
                  ["online", "ONLINE Location", "Online orders"],
                ].map(([value, title, description]) => (
                  <label
                    style={value === "auto" ? {gridColumn:"1 / -1"} : undefined}
                    key={value}
                    className={`stock-choice ${p.stockCategory === value ? "is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="stock-source"
                      value={value}
                      checked={p.stockCategory === value}
                      onChange={() => p.onStock(value)}
                    />
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <label className="source-load-date">
              Load date
              <input
                aria-label="Load date"
                type="date"
                value={p.loadDate}
                onInput={(event) => p.onDate(event.currentTarget.value)}
              />
            </label>
            <p className="source-load-hint">Existing Load IDs are kept. Missing route numbers follow outlet order in your request.</p>
          </div>
          <details className="source-extra-stock">
            <summary>
              {p.stockCategory === "other"
                ? "Other stock category selected"
                : "Need another stock category?"}
            </summary>
            <p>
              Change the source for individual items during review, or choose
              all inventory stock here.
            </p>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => p.onStock("other")}
            >
              {p.stockCategory === "other"
                ? "Other category selected"
                : "Choose from all inventory stock"}
            </button>
          </details>
          <details
            className="special-order-settings"
            open={p.customLoad || p.suggestManualLoad || undefined}
          >
            <summary>
              <CaretRight size={15} weight="fill" aria-hidden="true" />
              Special customer order / custom Load ID
            </summary>
            <div className="special-order-content">
              {p.suggestManualLoad && <p>Load ID and destination are missing. Tick below to enter them before export. You can check stock first.</p>}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={p.customLoad}
                  onChange={(event) => p.onCustom(event.target.checked)}
                />
                Use one Load ID for every item in this request
              </label>
              {p.customLoad && (
                <>
                  <div className="custom-load-fields">
                    <label>
                      Load ID
                      <input
                        required
                        value={p.customLoadId}
                        placeholder="e.g. SGL-261204-4"
                        onChange={(event) => p.onLoadId(event.target.value)}
                      />
                    </label>
                    <label>
                      Destination / outlet
                      <input
                        required
                        value={p.destination}
                        placeholder="Outlet code, or NO-OUTLET"
                        onChange={(event) =>
                          p.onDestination(event.target.value)
                        }
                      />
                    </label>
                    <label>
                      Sticker outlet sequence
                      <input
                        required
                        type="number"
                        min="1"
                        step="1"
                        value={p.outletSequence}
                        placeholder="e.g. 1"
                        onChange={(event) => p.onSequence(event.target.value)}
                      />
                    </label>
                  </div>
                  <small>
                    This applies to the entire request. Sales Order No and
                    Picked Location remain available in item details.
                  </small>
                </>
              )}
            </div>
          </details>
        </aside>
      )}
    </>
  );
}
