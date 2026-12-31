// Run on a trusted host. Supply an authenticated RPC client and one transport.
// Acceptance by the transport does not establish delivery to the mailbox.
const templates = new Map([
  ['payment_confirmed', ['Платёж подтверждён', 'Срок действия тарифа обновлён. Подробности доступны в разделе оплаты.']],
  ['renewal_failed', ['Не удалось продлить подписку', 'Откройте раздел оплаты и проверьте статус подписки и способ оплаты.']],
]);

export async function deliverNotice(rpc, send) {
  return sendNotice(rpc, send, await rpc('claim_notice', {}));
}

// Requires the optional work queue. The reservation contains no recipient or payload.
export async function runNoticeTask(rpc, send) {
  const token = await rpc('reserve_notice', {});
  if (!token) return 'empty';
  return sendNotice(rpc, send, await rpc('dispatch_notice', { p_token: token }));
}

async function sendNotice(rpc, send, job) {
  if (!job) return 'empty';
  if (job.skipped === true) return 'skipped';
  const template = job.revision === 1 && templates.get(job.kind);
  let result = 'failed';
  if (template && job.id && job.token && typeof job.recipient === 'string'
      && /^[^\s<>,;@]+@[^\s<>,;@]+$/.test(job.recipient)) {
    const [subject, text] = template;
    try {
      const outcome = await send({ to: job.recipient, subject, text, idempotencyKey: job.id });
      result = ['accepted', 'failed'].includes(outcome) ? outcome : 'unknown';
    } catch { result = 'unknown'; }
  }
  if (await rpc('finish_notice', { p_token: job.token, p_result: result }) !== true)
    throw new Error('Unconfirmed delivery record');
  return result;
}
