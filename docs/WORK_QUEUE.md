# External work queue

The optional `work-queue` module adds leases to `notifications`. Stop consumers while upgrading. Existing pending deliveries become ready, and in-flight deliveries retain their token and original start time. Local invoice and period-expiration jobs still use the transactional billing runner.

Run `runNoticeTask(rpc, send)` on a trusted host for each message. Use one transaction per call. The original `deliverNotice` entry point also works. No timer is installed automatically. A scheduler must keep polling, including after an empty result. Never expose a service client in a browser.

1. Reserve one available job with a 60-second lease. No recipient is returned. A competing worker skips this row.
2. Dispatch once with that token. Recheck membership, confirmation and preferences. Only a response containing a current job authorizes a send. Pass the stable event key to the provider.
3. Acknowledge within five minutes. Report positive acceptance, confirmed rejection or an unknown outcome. Do not retry on a timeout. Provider acceptance alone does not establish mailbox delivery.

A poll sweeps up to 20 expired leases. Before dispatch, requeue after 5 seconds, 30 seconds or 5 minutes. Four expired reservations stop at `dead`. After dispatch, an expired lease becomes `unknown` and cannot be claimed. Check provider evidence and record an explicit outcome with `private.resolve_work`. Only confirmed rejection allows a separate `private.retry_work` request within the attempt limit. Both operations require the original token, trusted actor and evidence references. They are restricted to database maintenance. Authorization of the human decision belongs to the maintenance system. Neither is a public RPC.

For another external effect insert one work item in the originating transaction with an opaque target and unique kind. Implement a dedicated worker wrapper using the private reservation, start and finish functions. Look up payload and permissions immediately before dispatch. Never put payloads or credentials in the event stream.

## Optional Node worker

Use the Node-only package export on a trusted host. Supplying a single lane is supported. Importing the module starts no tasks. Use one supervisor per process and give each database and transport adapter a finite timeout. Keep the transport deadline shorter than the acknowledgement lease.

```js
import { createWorker } from '@gorecore/core/worker';

const worker = createWorker({
  runBilling: limit => runLocalBillingBatch(limit),
  notices: { rpc, send },
  onEvent: event => metrics.observe(event),
});
for (const name of ['SIGINT', 'SIGTERM']) {
  process.once(name, () => { void worker.stop(); });
}
await worker.start();
```

- Bind `runLocalBillingBatch` to a trusted, parameterized operator call to `select private.run_billing_jobs($1)`. Return the integer number processed in one short transaction. This batch handles local invoices and expirations only. It cannot initiate a provider charge. Do not grant the maintenance function to application roles.
- For notices, install the work queue and supply the unwrapped RPC and [transport adapters](NOTIFICATIONS.md). A timeout or lost receipt is unknown. A failed poll never calls the transport again directly.
- Each lane runs serially and independently. The defaults are 20 billing jobs or one notice, a 100 ms delay after work and a 5 second delay on empty. Polling exceptions trigger exponential backoff with jitter capped at 60 seconds. Confirmed rejection and unknown delivery are job outcomes, separate from polling errors.
- `start()` returns the lifetime promise. `stop()` interrupts idle waits, stops new claims and waits for active operations including their acknowledgement. Use a fresh instance after stopping. An unbounded adapter can delay shutdown. After forced termination, rely on database leases and review ambiguous sends.
- `status()` is process-local. Monitor active duration, consecutive poll errors, unknown results and failed jobs. Counts describe attempts. Event callbacks receive no addresses, payloads, tokens or exception messages. Events are best-effort. The database is the durable record.

Verify with `npm run test:core:db` and `npm run test:notice:runtime`. These cover upgrade with a live token, contention, rollback, stale acknowledgment, pre-dispatch loss, accepted mail followed by a crash and explicit reconciliation.
