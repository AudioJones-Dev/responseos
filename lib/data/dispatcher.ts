import "@/lib/serverOnlyGuard";
import { getCurrentSession } from "@/lib/auth/session";
import { db } from "@/lib/db/client";
import { PURGED_CALLER_NUMBER } from "@/lib/retention/periods";

function readback(body: string): string | undefined {
  try {
    const turns = JSON.parse(body)?.data?.payload?.transcript;
    if (!Array.isArray(turns)) return;
    const [request, question, reply] = turns.slice(-3);
    if (request?.role !== "caller" || question?.role !== "assistant" || reply?.role !== "caller") return;
    if (typeof question.content !== "string" || typeof reply.content !== "string" || typeof request.content !== "string") return;
    const number = /^Confirm (\+[1-9]\d{7,14})\?$/i.exec(question.content)?.[1];
    if (!number || !/^yes[.!]?$/i.test(reply.content.trim())) return;
    const requested = /^(?:actually )?call (\+[1-9]\d{7,14})(?: for [a-z ]+)?[.]?$/i.exec(request.content)?.[1];
    if (requested === number) return number;
  } catch {
    return;
  }
}

export async function claimDispatch(id: string) {
  const session = await getCurrentSession();
  if (!db || !session?.account || session.user.role !== "client_admin") return false;
  const account_id = session.account.id;
  const lead = await db.leadEvent.findFirst({ where: { account_id, id, source: "phone" }, select: { id: true } });
  if (!lead) return false;
  const result = await db.workflowRun.createMany({
    data: [{ account_id, workflow_run_id: `dispatch:${lead.id}`, workflow_id: "lead_dispatch",
      provider: "internal", status: "started", started_at: new Date(),
      payload_json: { ownerId: session.user.id, ownerName: session.user.name } }],
    skipDuplicates: true,
  });
  return result.count === 1;
}

type Handoff = { owner?: string; callback?: string };

export async function dispatchQueue(ids: string[]) {
  const queue = new Map<string, Handoff>();
  const session = await getCurrentSession();
  if (!db || !session?.account || session.user.role !== "client_admin" || !ids.length) return queue;
  const account_id = session.account.id;
  const leads = await db.leadEvent.findMany({
    where: { account_id, id: { in: ids }, source: "phone" }, select: { id: true, call_id: true },
  });
  const calls = await db.call.findMany({
    where: { account_id, id: { in: leads.flatMap(l => l.call_id ?? []) }, from_number: { not: PURGED_CALLER_NUMBER } },
    select: { id: true },
  });
  const runs = await db.workflowRun.findMany({
    where: { account_id, provider: "internal", workflow_run_id: { in: [
      ...leads.map(l => `dispatch:${l.id}`), ...calls.map(c => `telnyx-insights:${c.id}`),
    ] } }, select: { workflow_run_id: true, trigger_event_id: true, payload_json: true },
  });
  const byKey = new Map(runs.map(run => [run.workflow_run_id, run]));
  const pending = new Map<string, Handoff>();
  for (const lead of leads) {
    const owner = byKey.get(`dispatch:${lead.id}`)?.payload_json as { ownerName?: string; ownerId?: string } | undefined;
    const entry = { owner: owner?.ownerName };
    queue.set(lead.id, entry);
    const event = byKey.get(`telnyx-insights:${lead.call_id}`)?.trigger_event_id;
    if (event && owner?.ownerId === session.user.id) pending.set(event, entry);
  }
  if (!pending.size) return queue;
  const events = await db.webhookEvent.findMany({
    where: { account_id, id: { in: [...pending.keys()] }, provider: "telnyx", signature_valid: true,
      process_status: "processed", payload_purged_at: null,
      OR: [{ payload_expires_at: null }, { payload_expires_at: { gt: new Date() } }] },
    select: { id: true, raw_body: true },
  });
  for (const event of events) {
    const entry = pending.get(event.id);
    if (entry) entry.callback = readback(event.raw_body);
  }
  return queue;
}
