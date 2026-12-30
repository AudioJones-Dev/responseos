import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { normalizeTelnyxEvent } from "@/lib/providers/telnyx/normalize";
import { recordWebhookEvent } from "@/lib/data/webhookEvents";
import type { TelnyxWebhookEnvelope } from "@/lib/providers/telnyx/webhook";
import { disconnectTestDb, prisma, resetAndSeedTestDb } from "./setup";

const accountId = "org_responseos_demo";
const demoNumber = "+17867560897";

async function ledger(event: TelnyxWebhookEnvelope) {
  const result = await recordWebhookEvent({
    account_id: accountId,
    provider: "telnyx",
    provider_event_id: event.data.id,
    event_type: event.data.event_type,
    raw_body: JSON.stringify(event),
    signature_valid: true,
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.data.id;
}

describe("Telnyx canonical normalization", () => {
  beforeEach(resetAndSeedTestDb);
  afterAll(disconnectTestDb);

  test("orders concurrent finals and limits callback evidence to one authorized owner", async () => {
    const { vi } = await import("vitest");
    const { claimDispatch, dispatchQueue } = await import("@/lib/data/dispatcher");
    const tenant = "org_mock_1";
    const send = async (id: string, minute: number, answer: string) => {
      const event = { data: { id, event_type: "call.conversation_insights.generated",
        occurred_at: minute === 0 ? undefined : `2026-12-01T01:0${minute}:00Z`, payload: {
          call_control_id: "dispatch-test", from: "+12025550123", to: demoNumber,
          summary: id, qualification: { urgency: minute === 2 ? "urgent" : "low", status: "qualified" },
          transcript: answer ? [{ role: "caller", content: "Actually call +12025550150 for urgent AC repair." },
            { role: "assistant", content: "Confirm +12025550150?" }, { role: "caller", content: answer }] : [],
        } } };
      const receipt = await recordWebhookEvent({ account_id: tenant, provider: "telnyx", provider_event_id: id,
        event_type: event.data.event_type, raw_body: JSON.stringify(event), signature_valid: true });
      if (!receipt.ok) throw new Error(receipt.error.message);
      return normalizeTelnyxEvent({ accountId: tenant, demoNumber, webhookEventId: receipt.data.id, event });
    };
    expect(await send("undated", 0, "No")).toEqual({ callId: null, finalized: false });
    expect(await send("invalid", 99, "No")).toEqual({ callId: null, finalized: false });
    expect(await prisma.call.count({ where: { account_id: tenant, provider_call_id: "dispatch-test" } })).toBe(0);
    await Promise.all([send("old", 1, "No"), send("current", 2, "Yes")]);
    expect((await send("late", 1, "No")).finalized).toBe(false);
    expect((await send("equal", 2, "No")).finalized).toBe(false);
    const call = await prisma.call.findFirstOrThrow({ where: { account_id: tenant, provider_call_id: "dispatch-test" } });
    expect(call.summary).toBe("current");
    const leads = await prisma.leadEvent.findMany({ where: { account_id: tenant, call_id: call.id } });
    expect(leads).toHaveLength(1);
    expect(leads[0].urgency).toBe("high");
    const id = leads[0].id;
    try {
      vi.stubEnv("RESPONSEOS_DEV_SESSION", "client_viewer@org_mock_1");
      expect(await claimDispatch(id)).toBe(false);
      vi.stubEnv("RESPONSEOS_DEV_SESSION", "client_admin@org_mock_1");
      expect((await Promise.all([claimDispatch(id), claimDispatch(id)])).filter(Boolean)).toHaveLength(1);
      expect((await dispatchQueue([id])).get(id)).toEqual({ owner: "Sunshine Owner", callback: "+12025550150" });
      await send("denied", 3, "No");
      expect((await dispatchQueue([id])).get(id)?.callback).toBeUndefined();
      await send("absent", 4, "");
      expect((await dispatchQueue([id])).get(id)?.callback).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  test("handles insights before lifecycle events without duplicate calls", async () => {
    const insights: TelnyxWebhookEnvelope = {
      data: {
        id: "telnyx-event-insights",
        event_type: "call.conversation_insights.generated",
        occurred_at: "2026-08-18T15:04:00.000Z",
        payload: {
          call_control_id: "telnyx-call-001",
          from: "+17865550101",
          to: demoNumber,
          summary: "Caller requested a callback for an operations assessment.",
          transcript: [{ role: "caller", content: "Please have a person call me." }],
          qualification: {
            status: "qualified",
            score: 91,
            service_needed: "Operations assessment",
            next_action: "Human callback",
          },
        },
      },
    };
    const normalized = await normalizeTelnyxEvent({
      accountId,
      demoNumber,
      webhookEventId: await ledger(insights),
      event: insights,
    });
    expect(normalized.finalized).toBe(true);

    const started: TelnyxWebhookEnvelope = {
      data: {
        id: "telnyx-event-started",
        event_type: "call.initiated",
        occurred_at: "2026-08-18T15:00:00.000Z",
        payload: {
          call_control_id: "telnyx-call-001",
          from: "+17865550101",
          to: demoNumber,
          start_time: "2026-08-18T15:00:00.000Z",
        },
      },
    };
    await normalizeTelnyxEvent({
      accountId,
      demoNumber,
      webhookEventId: await ledger(started),
      event: started,
    });

    const calls = await prisma.call.findMany({
      where: { account_id: accountId, provider: "telnyx", provider_call_id: "telnyx-call-001" },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ status: "completed", summary: expect.stringContaining("callback") });
    expect(await prisma.callTranscript.count({ where: { call_id: calls[0].id } })).toBe(1);
    const lead = await prisma.leadEvent.findFirst({ where: { call_id: calls[0].id } });
    expect(lead?.status).toBe("qualified");
  });

  test("rejects a signed event for another destination without a call mutation", async () => {
    const event: TelnyxWebhookEnvelope = {
      data: {
        id: "telnyx-wrong-number",
        event_type: "call.initiated",
        payload: { call_control_id: "other-call", from: "+17865550102", to: "+17865559999" },
      },
    };
    const webhookEventId = await ledger(event);
    const result = await normalizeTelnyxEvent({ accountId, demoNumber, webhookEventId, event });
    expect(result.callId).toBeNull();
    expect(await prisma.call.count({ where: { provider_call_id: "other-call" } })).toBe(0);
    expect((await prisma.webhookEvent.findUnique({ where: { id: webhookEventId } }))?.process_status)
      .toBe("rejected");
  });

  test("does not write caller content onto a call whose content was purged", async () => {
    await prisma.call.create({ data: {
      account_id: accountId, provider: "telnyx", provider_call_id: "purged-call", direction: "inbound",
      status: "completed", from_number: "<PURGED>", to_number: demoNumber, started_at: new Date("2026-06-01T12:00:00.000Z"),
    } });
    const event: TelnyxWebhookEnvelope = {
      data: {
        id: "telnyx-late-insights",
        event_type: "call.conversation_insights.generated",
        payload: {
          call_control_id: "purged-call",
          from: "+17865550177",
          to: demoNumber,
          transcript: "Late transcript with caller details",
        },
      },
    };
    const webhookEventId = await ledger(event);
    const result = await normalizeTelnyxEvent({ accountId, demoNumber, webhookEventId, event });
    expect(result).toEqual({ callId: null, finalized: false });
    expect(await prisma.call.findFirst({ where: { provider_call_id: "purged-call" } }))
      .toMatchObject({ from_number: "<PURGED>", contact_id: null, transcript: null, summary: null });
    expect(await prisma.contact.count({ where: { phone: "+17865550177" } })).toBe(0);
    expect(await prisma.webhookEvent.findUnique({ where: { id: webhookEventId } }))
      .toMatchObject({ process_status: "rejected", process_error: "call_content_purged" });
  });
});
