import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "@/app/api/admin/crm-sync-operations/[id]/retry/route";
import { prepareCrmSyncRetry } from "@/lib/crm/syncFinalizedCall";

const { lookup, role, schedule } = vi.hoisted(() => ({
  lookup: vi.fn(), role: vi.fn(), schedule: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ db: { crmSyncOperation: { findFirst: lookup } } }));
vi.mock("@/lib/auth/session", () => ({ requireRole: role }));
vi.mock("next/server", async (original) => ({ ...await original(), after: schedule }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("RESPONSEOS_DEMO_ACCOUNT_ID", "demo");
});
afterEach(() => { vi.unstubAllEnvs(); });

function retry() {
  return POST(new Request("http://localhost/api/admin/crm-sync-operations/op/retry?accountId=other", {
    method: "POST", body: JSON.stringify({ accountId: "other" }),
  }), { params: Promise.resolve({ id: "op" }) });
}

test("missing demo configuration stops before lookup", async () => {
  vi.stubEnv("RESPONSEOS_DEMO_ACCOUNT_ID", undefined);
  expect((await retry()).status).toBe(503);
  expect(lookup).not.toHaveBeenCalled();
  expect(schedule).not.toHaveBeenCalled();
});

test("only admins and operators can prepare retries", async () => {
  role.mockRejectedValue(Object.assign(new Error("Denied"), { code: "role_denied" }));
  expect((await retry()).status).toBe(403);
  expect(role).toHaveBeenCalledWith(["aj_admin", "operator"]);
  expect(lookup).not.toHaveBeenCalled();
  expect(schedule).not.toHaveBeenCalled();
});

test("the server scopes the operation despite a different account in the request", async () => {
  lookup.mockResolvedValue(null);
  expect((await retry()).status).toBe(404);
  expect(lookup).toHaveBeenCalledWith({ where: { id: "op", account_id: "demo" } });
  expect(schedule).not.toHaveBeenCalled();
});

test.each(["pending", "processing", "succeeded", "review_required", "cancelled"])(
  "%s operations cannot be retried", async (status) => {
    lookup.mockResolvedValue({ status });
    expect((await retry()).status).toBe(422);
    expect(schedule).not.toHaveBeenCalled();
  },
);

test("a retryable failure retains its call and original event and schedules once", async () => {
  lookup.mockResolvedValue({ status: "retryable_failed", call_id: "call", source_webhook_id: "event" });
  expect(await prepareCrmSyncRetry({ id: "op", accountId: "demo" })).toMatchObject({
    ok: true, data: { callId: "call", sourceWebhookId: "event" },
  });
  expect((await retry()).status).toBe(202);
  expect(schedule).toHaveBeenCalledTimes(1);
});
