# Saved jobs and reusable templates

The [Operations board](operations.md) provides a searchable overview, next actions and file downloads for these saved jobs. Job summaries include review quantities and allocation checks; local activity records meaningful changes without logging every automatic save.

Sales Order, Barcode and Month End share a browser workspace. The latest 10 working jobs are saved automatically for the signed-in operator in IndexedDB. Start new job clears files, job/load identifiers, dates, decisions and outputs after saving the current job. Continue a saved job restores its pick type, files, settings, review result, row decisions, route sequences, column mapping, dates and workflow step. Generated final workbooks can be reopened and downloaded unchanged after a refresh.

Export/date confirmation, allocation metadata confirmation and report-completeness approval are not restored as approvals. The operator confirms them again before generating another output. Replacing request/inventory or preparation settings continues to invalidate dependent review decisions. Export repeats the existing Excel engine checks; persistence does not relax workbook matching or reconciliation.

Saved work is local to this browser and account namespace, not synchronized to other devices. Clearing browser storage removes it. The UI displays pending/saving/saved states and an explicit failure message when persistence is unavailable. Starting or resuming another job first flushes the current snapshot; a failed save keeps the current work open instead of silently discarding it. Browser visibility/page-hide events attempt a final save, but users should wait for the saved status before closing during a pending write.

## Storage

Snapshots, job summaries and file content commit in one IndexedDB transaction. Files are addressed by SHA-256 within the operator namespace, with a WeakMap digest cache for immutable File objects. Jobs sharing inventory content reuse its stored bytes. On resume, file bytes are hashed and checked against the saved manifest before the review is restored. Missing, corrupt or cross-account file references are rejected. Source filenames, MIME types and modification dates are restored separately from the shared bytes.

Revisions prevent a delayed older write from replacing a newer snapshot. When the 10-job limit is reached, unreferenced workspace files and evicted snapshots are removed in the same transaction. File storage uses a separate namespace from the existing generated-files archive, so pruning the archive cannot delete working-job files. Existing legacy Sales Order workspace data is offered as a saved job when the new job list is empty. The original legacy storage is retained. Older archive entries without a pick type are treated as Sales Order; new archive entries retain their real flow.

## Templates

Name and save current settings under Reusable templates. Templates are scoped by operator and pick type. Saving the same name in the same flow updates that template. Up to 30 templates are retained.

Only stock category, Month End output template, pick label, route and custom column definitions are reusable. Dates, Job IDs, Load IDs, source files, stock/exclusion decisions, file hashes, leading-zero permission and first-table import permission are not template defaults. Existing dates and IDs on the current job are not overwritten by applying a template; a new job starts with them blank.

A saved custom column definition requires a request file. Before applying it, the application checks that the saved sheet/header and source column names exist and binds the mapping to the current file hash. A mismatch asks the operator to remap instead of reusing an old file binding. Source changes during template application are prevented by the busy state.

## Review and export

Review filters show All items, Needs attention, Missing, Duplicates, Attributes, Excluded and Ready, each with a count. Nonblocking attribute warnings can appear both under Attributes and Ready. Excluded rows stay separate and can be restored. Sales Order stock choices and serial/pallet inspection use the same selected filter.

The export screen summarizes requested, included and excluded row counts, load count, pick type and template. Job metadata and dates are confirmed before export for all three pick types. These are row counts, not unit totals when a request row contains more than one unit.

## Verification

`npm --prefix frontend test` covers template whitelisting and review classification alongside the existing Excel contract suite. Build with `npm --prefix frontend run build`.

With `npm run dev:local` running and the default local preview account available, run `npm --prefix frontend run test:workspace:browser`. This manual browser suite needs Microsoft Edge and uses synthetic workbooks only. It checks:

- Month End refresh/resume of source files, exclusions, dates, step and final workbook bytes, plus reset approvals.
- A new job and reusable template do not copy old dates, identifiers, files or row decisions.
- Barcode and Sales Order resume as their original pick types.
- A saved Sales Order column mapping is rebound to a different request file and does not copy its old Job ID.
- Real IndexedDB content deduplication, account separation, stale-write rejection, transaction rollback on a simulated quota failure and corrupt-file detection.

Browser test workbooks and screenshots are ignored under tmp/workspace-acceptance. No live Cloudflare records or customer workbooks are used by this suite.
