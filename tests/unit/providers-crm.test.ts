import { afterEach, describe, expect, it, vi } from "vitest"

import {
  getCrmProvider,
  MockCrmProvider,
  HubSpotCrmProvider,
  type CrmProvider,
} from "@/lib/providers/crm"

describe.each(["true", "false"])("HubSpot live flag %s", (flag) => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it.each([undefined, "", "   ", "\t", "  placeholder\n"])(
    "only sends a lookup with an enabled nonblank token (%j)",
    async (token) => {
      vi.stubEnv("RESPONSEOS_LIVE_HUBSPOT_ENABLED", flag)
      vi.stubEnv("HUBSPOT_ACCESS_TOKEN", token)
      const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ results: [] }))
      vi.stubGlobal("fetch", request)

      const provider = getCrmProvider()
      await provider.findFollowUpTask("test-reference")
      if (flag === "true" && token === "  placeholder\n") {
        expect(provider).toBeInstanceOf(HubSpotCrmProvider)
        expect(request).toHaveBeenCalledOnce()
        const headers = new Headers(request.mock.calls[0][1]?.headers)
        expect(headers.get("authorization")).toBe("Bearer placeholder")
      } else {
        expect(provider).toBeInstanceOf(MockCrmProvider)
        expect(request).not.toHaveBeenCalled()
      }
    },
  )
})

describe("CrmProvider mock", () => {
  it("resolves to mock when HUBSPOT_ACCESS_TOKEN is absent", () => {
    delete process.env.HUBSPOT_ACCESS_TOKEN
    const provider = getCrmProvider()
    expect(provider).toBeInstanceOf(MockCrmProvider)
    expect(provider.providerId).toBe("mock")
  })

  it("does not activate HubSpot from token presence alone", () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "placeholder"
    delete process.env.RESPONSEOS_LIVE_HUBSPOT_ENABLED
    expect(getCrmProvider()).toBeInstanceOf(MockCrmProvider)
  })

  it("activates HubSpot only when the explicit flag and token are both present", () => {
    process.env.HUBSPOT_ACCESS_TOKEN = "placeholder"
    process.env.RESPONSEOS_LIVE_HUBSPOT_ENABLED = "true"
    expect(getCrmProvider()).toBeInstanceOf(HubSpotCrmProvider)
    delete process.env.RESPONSEOS_LIVE_HUBSPOT_ENABLED
    delete process.env.HUBSPOT_ACCESS_TOKEN
  })

  it("returns deterministic contact and event fixtures", async () => {
    const run = async () => {
      const provider: CrmProvider = new MockCrmProvider()
      const contact = await provider.upsertContact({
        accountId: "org-1",
        externalId: "lead-1",
        email: "lead@example.com",
        phone: "+15550101",
        firstName: "Alex",
        lastName: "Lee",
      })
      const event = await provider.recordEvent({
        accountId: "org-1",
        contactExternalId: "lead-1",
        eventType: "missed_call_recovered",
        payload: { callId: "call-1" },
      })
      return { contact, event }
    }

    const first = await run()
    const second = await run()

    expect(first).toEqual(second)
    expect(first.contact).toMatchObject({
      providerContactId: "mock-crm:org-1:lead-1",
      email: "lead@example.com",
      syncedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(first.event).toMatchObject({
      providerEventId: "mock-event:org-1:lead-1:missed_call_recovered",
      status: "accepted",
      recordedAt: "2026-01-01T00:00:01.000Z",
    })
  })
})
