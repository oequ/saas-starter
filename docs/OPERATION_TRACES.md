# Read-only payment diagnostics

Install `operation-traces` with its dependencies. Use the existing staff session and an explicit billing grant for one workspace. Enable `VITE_OPERATION_TRACES_ENABLED=true` with the operations screen to inspect payment and review records. An exact link looks like `/operations?kind=payment&org=<workspace UUID>&id=<operations UUID>`. Treat identifiers as private. Never pass a provider token or a user email in the URL.

The inspector reads case facts and evidence in a single transaction. A different viewer or a revoked session must be authorized again. Coverage describes the recorded period and buyer membership. Check the exact feature and quota independently before promising access. A queued invoice, transport acceptance, actual mailbox delivery and a refund are distinct outcomes. A manual handoff remains outstanding until someone checks it. An acknowledgment does not prove a refund.

For a payment or order, look for unfinished reviews of that exact payment in the same workspace. A pending handoff takes priority over an open case. A second payment for the same order has separate evidence. Open a review directly to see its own history.

## Read-only commands

Use the [operations CLI](OPERATIONS.md) with a separate scoped session per actor. Pass JSON on standard input.

- `trace` accepts only `org`, `kind` and `id`. Use the operations UUID for `payment` and `review`, or the order UUID for `order`. The output is limited to the trace projection, with up to 50 recent events. Each read has a new request UUID.
- `health` accepts only `org`. It counts unresolved mail outcomes, stopped invoice jobs, reviews including unverified handoffs, and orders without a receipt. The last category can include abandoned orders. It does not measure unknown provider charges. The oldest timestamp excludes orders without a receipt.

Use `verify_payment` to investigate the original operation, `verify_access` to investigate the recorded period, and `verify_delivery` to check mail transport evidence. A `mail_only` finding permits no financial action. These commands do not execute or approve changes. Raw payment references, addresses, tokens and provider payloads are excluded from the trace. No trace collector is required.

A stopped worker cannot update the ledger. An expired reservation counts as an outstanding item and calls for worker inspection. After dispatch, expiration means delivery is unknown. The trace reports that uncertainty immediately, without changing queue state or authorizing another delivery.
