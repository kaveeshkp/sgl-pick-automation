# Operations board

Open **Operations board** in the sidebar to find and continue Sales Order, Barcode and Month End jobs. The board uses the signed-in account's latest 10 saved jobs on this browser. It shares the existing automatic workspace storage and does not synchronize jobs between devices or team members.

Search by Job ID, route or filename. Filter by pick type, status, route and updated date; sort by last update or Job ID. Summary cards filter jobs needing attention, awaiting allocation, allocation ready and final ready. Counts describe saved jobs, not dispatched orders.

Select a Job ID to see quantities, preparation dates, current files, exclusion reasons, review issues and local activity. **Next action** opens the saved workspace at the relevant step and verifies its file hashes. Approval checkboxes must be confirmed again. Download buttons retrieve the saved source or generated file unchanged.

Statuses come from actual saved reviews, files and allocation checks. Unknown quantities display **Not calculated**. A saved HighJump workbook means **Awaiting allocation**; it does not establish that HighJump upload or load release happened. A saved final workbook means **Final ready**, not dispatched. Upload, release and dispatch still happen through the company process.

Activity records file changes, review decisions, preparation settings and allocation checks, with a maximum of 100 events per job. It is local operational history, not a centralized audit log. Older jobs can have no recorded activity. Clearing browser storage removes saved jobs and activity.

## Verification

Run `npm --prefix frontend test` and `npm --prefix frontend run build`. With `npm run dev:local` running and the default local preview credentials available, run `npm --prefix frontend run test:operations:browser`. The Microsoft Edge acceptance suite uses synthetic workbooks to check filters, account separation, review and exclusion details, status transitions, next actions, approval reset and byte-identical source/final downloads. Generated files and screenshots stay under ignored `tmp/operations-acceptance`.

Shared job storage, team assignments, supervisor approvals and notifications remain future work.
