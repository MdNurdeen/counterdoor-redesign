// CounterDoor stripe-webhook: signature-verified Stripe events.
// payment_intent.succeeded flips awaiting_payment -> new.
// Deploy with --no-verify-jwt (Stripe sends no Supabase JWT;
// the Stripe signature is the authentication).
import { handleStripeWebhook, withCors } from "../_shared/counterdoor.ts";

Deno.serve(async (req) => {
  const env = Deno.env.toObject();
  return withCors(req, await handleStripeWebhook(req, { env, fetchFn: fetch }), env);
});
