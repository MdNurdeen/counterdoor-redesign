// CounterDoor member-refund: manager/owner refund execution, plus
// execute_pending for already-recorded pending system refunds
// (reject / manager-cancel / customer-cancel).
// POST { order_id, amount_cents, reason } with the member's Bearer JWT.
// POST { order_id, execute_pending: true } with the member's Bearer JWT
//   (manager+ membership + manager PIN session enforced by the SQL 19
//   member_pending_refunds RPC), or
// POST { order_id, tracking_token, execute_pending: true } for a
//   customer-cancelled order (token hash validated server-side; only
//   refunds already recorded pending execute, never new amounts).
// Deploy with --no-verify-jwt; the handler itself enforces the above.
import { handleMemberRefund, withCors } from "../_shared/counterdoor.ts";

Deno.serve(async (req) => {
  const env = Deno.env.toObject();
  return withCors(req, await handleMemberRefund(req, { env, fetchFn: fetch }), env);
});
