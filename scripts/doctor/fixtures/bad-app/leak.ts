/**
 * Fixture for Gorecore Doctor --self-test. Not part of the app.
 * Expected: CRITICAL GC-001, GC-002, GC-004, GC-005
 */
const YOOKASSA_SECRET_KEY = 'not-a-key';
const VITE_YOOKASSA_SECRET_KEY = 'live_fixture_secret_value';

void YOOKASSA_SECRET_KEY;

export async function badCheckout(client, functions, formAmount) {
  const amount = Number(formAmount);
  await client.from('organizations').update({ plan_id: 'team' }).eq('id', 'x');
  await functions.invoke('billing-yookassa-checkout', {
    body: { amount, amount_rub: amount },
  });
}
