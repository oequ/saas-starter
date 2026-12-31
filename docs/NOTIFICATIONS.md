# Transactional inbox

Install the optional `notifications` module, then set `VITE_INBOX_ENABLED=true` for the workspace shell. The demo has its own in-memory inbox. No external transport is configured.

The inbox is personal within a workspace. Receipt creation and the notification intent share a transaction. Reading does not resolve an outstanding renewal. The preference only controls these optional copies. Auth, password recovery and any required receipts are separate.

Run `deliverNotice(rpc, send)` from `scripts/notice-delivery.mjs` on a trusted worker. The RPC callback must return unwrapped data and throw on error. Use a server-only client. The transport receives one recipient, a versioned subject and body, and a stable idempotency key. Return `accepted` for provider acceptance or `failed` only for confirmed rejection. Timeouts and lost responses are unknown. Never reset a sending or unknown record for blind replay. Do not log recipients or payloads. Queue processing is opt-in.

Run `npm run test:notice:runtime` with the same local images as the account runtime test. It uses isolated mail capture, a synthetic receipt, duplicate confirmation and a lost response. No outbound delivery is needed.
