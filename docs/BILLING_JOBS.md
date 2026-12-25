# Billing job operations

Apply the billing migration before replacing the payment handlers. Deploy the handlers that share the billing RPC together. An existing handler that still calls the lower-level settlement functions will not enqueue invoices.

After verifying a successful manual payment, the server calls `commit_billing_payment`. That transaction stores the period and a single RUB invoice task per payment. An interrupted HTTP response can be retried with the same verified data. A review does not grant access or create an invoice task. The handler then calls `finish_billing_invoice` for immediate display. A failed or deferred confirmation still returns an error to the caller. Check the queue before intervening. Never request another payment to repair this mirror.

Each active prepaid end time has an expiry task, including existing active periods at upgrade. An old deadline cannot cancel a later period. Paid feature checks use the effective time even if the worker is down. Existing missing invoices require a verified payment replay. The migration does not infer a price from a plan.

## Start a worker

Choose one scheduler as database owner. The migration installs no extension and starts no scheduler. With pg_cron available in the target database, run once and check execution history.

```sql
select cron.schedule('billing-maintenance', '* * * * *',
                     'select private.run_billing_jobs(20)');
select status, start_time, end_time from cron.job_run_details
 where jobid=(select jobid from cron.job where jobname='billing-maintenance')
 order by start_time desc limit 5;
```

Alternatively run `select private.run_billing_jobs(20)` periodically from an existing trusted database runner. Use one short transaction per batch of 1–100 tasks. Each call returns the number of tasks attempted. Size the batch and interval for the observed backlog. Retries wait at least 5 seconds, 30 seconds and 5 minutes, then stop after the fourth failed attempt. Actual timing depends on the schedule. A conflicting invoice stops immediately.

Tasks locked by another worker are skipped. The database commits the local effects and acknowledgements together. A lost connection before commit rolls back the batch, including any attempt counters. Watch for scheduler failures as well as job errors. This guarantee only covers local database writes. Do not put network calls into these handlers.

## Inspect and recover

Use a database owner session. Scheduler controls and failure history are private.

```sql
select count(*) as overdue, min(due_at) as oldest_due
  from private.billing_jobs where state='ready' and due_at<=now();
select j.id, j.kind, j.state, j.attempts, j.due_at, e.error_code, e.happened_at
  from private.billing_jobs j left join lateral (
    select error_code,happened_at from private.billing_job_events
     where job_id=j.id order by id desc limit 1
  ) e on true
 where j.state='dead' or (j.state='ready' and j.attempts>0)
 order by j.due_at;
```

Check the error code against the operation. `55P03` indicates lock contention. For `P4101`, reconcile the invoice owner, status, currency and amounts with verified records. Never overwrite an existing invoice just to clear a job. Other database errors are recorded by SQLSTATE. Raw exceptions are excluded. After resolving the cause, use a bound job UUID.

```sql
select private.retry_billing_job($1);
```

Only a stopped job can be requeued. The first call resets its attempt budget and appends an event. Repeating the request returns false until the job stops again. Monitor the next batch and confirm that the invoice or expiry matches the expected outcome. Keep completed keys and event history for reconciliation. Define retention before scaling.

Stop the example schedule with `select cron.unschedule('billing-maintenance')`. Allow any running batch to finish. Pending tasks stay in the database. Restart the schedule to catch up.
