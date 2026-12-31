// CounterDoor create-payment-intent: Stripe PaymentIntent for an
// awaiting_payment order, amount from orders.total_cents, caller must
// hold the order tracking token. Deploy with --no-verify-jwt.
import { handleCreatePaymentIntent, withCors } from "../_shared/counterdoor.ts";

Deno.serve(async (req) => {
  const env = Deno.env.toObject();
  return withCors(req, await handleCreatePaymentIntent(req, { env, fetchFn: fetch }), env);
});
