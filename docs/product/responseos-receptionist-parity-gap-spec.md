# ResponseOS — Receptionist Parity and Offer Alignment Gap Spec

**Status:** Draft · Git Spec–ready · planning only
**Canonical status:** Draft. Not canonical until merged and the founder approves the open decisions in §8.
**Owner:** AJ Digital LLC / Audio Jones (accountable)
**Repository:** `AudioJones-Dev/responseos`
**Evidence base:** `master` @ `d9897a4` (2026-11-06)
**Authorization:** This document authorizes no live provider, secret, account, deploy, or schema change. Each work item ships under its own scoped PR and gate (ADR-0001, ADR-0019).

---

## 1. Objective

Close the gap between what ResponseOS sells and what ResponseOS can deliver. The gap was found by comparing ResponseOS with a typical single-vendor "AI receptionist" build: a Retell agent with live Cal.com booking, sold at a flat $1,500/month.

ResponseOS is stronger on architecture, compliance, and pricing discipline. The single-vendor build is stronger on one caller-facing capability: it books appointments during the call. ResponseOS also markets capabilities (text-back, booking, quotes, deposits, 9 verified KPIs) that the code does not yet implement.

**Outcome required:** a prospect can receive a live call that answers, qualifies, books or texts back, and is verified by an automated test call, at one approved price.

---

## 2. Scope

### In scope

| ID | Work item | Type |
|---|---|---|
| WI-1 | Readiness re-audit against current `master` | Documentation |
| WI-2 | Pricing and claims resolution (founder decision D1) | Decision + documentation |
| WI-3 | Scripted test-call QA harness | Code (mock first) |
| WI-4 | Missed-call text-back | Code (mock first, then gated live) |
| WI-5 | Live Calendly scheduling during the call | Code (mock first, then gated live) |

### Out of scope

- Outbound AI campaigns (comms stack §7 non-goal).
- Quote, deposit, and Stripe billing (v0.5).
- Per-tenant knowledge / RAG (v0.4 gate, ADR-0016/0029/0034).
- Retell as a runtime. It stays a Phase-2 secondary (ADR-0032).
- Any change to the FRL supervised pilot without an ADR-0047 amendment.
- A multi-architecture or multi-vendor voice bake-off (for example OpenAI Realtime vs Grok vs a modular STT → LLM → TTS pipeline). The WI-3 harness stays provider-agnostic so a challenger can be added later, but a challenger is evaluated only when a measured WI-3 failure is traced to the voice runtime (doctrine §21, "required now").

---

## 3. Validation — repository evidence

Each claim below was checked against `master` @ `d9897a4`.

| Claim | Evidence | Result |
|---|---|---|
| Scheduling contract exists, mock only | `lib/providers/scheduling/types.ts` (`listAvailableSlots`, `bookSlot`, `cancelBooking`); `index.ts` omits `createLive` | Verified |
| Calendly is the v0.3 scheduling baseline | `docs/DECISIONS.md` ADR-0037 | Verified |
| Cal.com sync route is a stub | `app/api/appointments/sync/calcom/route.ts` returns `mock: true` | Verified |
| SMS contract exists, mock only | `lib/providers/sms/types.ts` (`send`, `getDeliveryStatus`; ids `mock`, `telnyx`, `twilio`) | Verified |
| No automation engine | `lib/automations/` is empty | Verified |
| No notification engine | `lib/notifications/` is empty | Verified |
| Telnyx webhook ingest with signature check | `lib/providers/telnyx/webhook.ts` (Ed25519 `verify`); `app/api/webhooks/telnyx/calls/route.ts` | Verified (added after the 2026-08-08 audit) |
| Prospect bootstrap exists | `lib/prospectBootstrap/*` (website acquisition, fact extraction, attestation, promotion) | Verified; activation gated (ADR-0048) |
| No automated test-call harness | No test-call scenario suite under `tests/` | Verified |
| Readiness audit is stale | `docs/readiness/PILOT_READINESS.md` dated 2026-08-08; blocker #1 ("no Telnyx") is now partly false | Verified |
| Assessment price is $1,500 flat | ADR-0083 (accepted 2026-10-26); `/pricing` shows $1,500 | Verified |
| Older docs still quote $1,000 | `docs/client-facing-offer.md`, `docs/pricing-and-onboarding.md` (ADR-0083 Consequences) | Verified |
| Pricing taxonomy unresolved | `docs/readiness/CRITICAL_PATH.md` C13, founder decision D1 | Verified |
| Tool allowlists exist and fail closed | `lib/agentExecution/policy.ts`: `SUPERVISED_PILOT` allows `hangup`, `transfer`; the production-supervised and managed-autonomy policies add `schedule` | Verified |
| No bilingual (English/Spanish) requirement | No match for `spanish`, `bilingual` or `español` in `lib/` or any receptionist or FRL delivery doc | Verified |
| Highest ADR on `master` | ADR-0085; ADR-0071–0082 reserved on open branches | Verified |

**Correction to prior review:** the earlier comparison quoted the Founding Pilot assessment at $1,000. ADR-0083 governs: the assessment is **$1,500**.

---

## 4. Framework alignment

| Framework / rule | Alignment requirement |
|---|---|
| ADR-0001 mock-first | Every work item ships a deterministic mock path before any `createLive`. |
| ADR-0009 signature first | Every new inbound webhook validates the signature before any mutation. |
| ADR-0002 event ledger | Text-back, booking, and test-call results write ledger events. |
| ADR-0020 credential encryption | Calendly and Telnyx credentials live only in `ProviderConnection.credentials_encrypted`. |
| ADR-0055 consent evidence | Text-back and recording use the immutable consent event, not a per-contact flag. |
| ADR-0017 orchestration placement | Transactional, latency-sensitive actions stay in typed code. n8n is limited to asynchronous follow-up. |
| ADR-0051 execution modes | New tools are added to an execution mode's `allowedTools`; no tool is reachable outside its mode. |
| ADR-0058 capability contract (proposed) | Action contracts in WI-5 are recorded against the receptionist capability version. |
| ADR-0047 FRL pilot boundary | Booking and text-back do not reach the FRL tenant without an ADR-0047 amendment. |
| Doctrine §20 claims policy | Public copy claims only capabilities proven by an accepted test. |
| RECOVER framework | WI-4 = Engagement Automation; WI-5 = Outcome-Based Booking; WI-3 = Verification + Qualification. |
| OFFER framework | WI-2 = Outcomes First / ROI-Aligned: price only what is verified. |
| `DEFINITION_OF_DONE.md` | Every work item meets Universal, Code, and Merge-Ready Done. |

---

## 5. Gap analysis

| Capability | Marketed in | Implemented | Gap | Closed by |
|---|---|---|---|---|
| Missed-call text-back < 60 s | `client-facing-offer.md` (all tiers) | No | Full | WI-4 |
| AI answers and books 24/7 | Recovery Pro | Answer: gated demo only. Book: no | Booking | WI-5 |
| Self-schedule | Pro / Performance | No | Full | WI-5 |
| Quotes and deposits | Pro / Performance | No | Full | Out of scope (v0.5) |
| Verified ROI / 9 KPIs | All tiers | Math helpers only (`lib/revenue/*`) | Evidence chain | Follow-up spec |
| QA call scoring | Pro | `qa_logs` model only | Harness | WI-3 |
| One canonical price | `/pricing`, offer docs | Assessment only (ADR-0083) | Tiers and pilot | WI-2 |
| Agent claims only verified outcomes | Doctrine §20 (copy) | No runtime rule ties spoken confirmation to a backend result | Full | WI-5 action contracts; WI-3 false-success metric |
| English/Spanish calls | Not marketed | No | Full (South Florida client base) | WI-3 bilingual scenarios; D5 |
| Natural turn-taking (corrections, backchannels, interruptions) | Implied by "AI answers" | Not measured | Full | WI-3 conversation scenarios |
| Current readiness truth | `docs/readiness/` | Dated 2026-08-08 | Stale | WI-1 |

---

## 6. Work items

Execution order: WI-1 and WI-2 have no code and start first. WI-3 lands before WI-4 and WI-5, so both features ship with automated test calls. WI-4 and WI-5 can run in parallel in separate worktrees, with one worker per task.

### WI-1 — Readiness re-audit

**Objective:** Make `docs/readiness/` match current `master`.

**Inputs:** `master` HEAD; `docs/readiness/*.md`; `docs/readiness/CRITICAL_PATH.md` gate IDs.

**Actions:**
1. Re-score each of the 12 pilot blockers in `PILOT_READINESS.md` with file evidence.
2. Mark each blocker `CLOSED`, `PARTIAL`, or `OPEN`.
3. Update `CURRENT_STATE_AUDIT.md` headline and date.
4. Add a dated re-audit entry to `docs/CHANGELOG.md`.

**Acceptance criteria:**
- [ ] Every blocker cites a file path or states `UNVERIFIED` for external consoles.
- [ ] Blocker #1 (Telnyx) reflects `lib/providers/telnyx/*` and the webhook route.
- [ ] The "Can we onboard one paying pilot tomorrow?" verdict is restated with evidence.
- [ ] No capability is upgraded to `IMPLEMENTED` from documentation alone.

**Stop condition:** If a dashboard (Vercel, Neon, Telnyx) is needed to decide a blocker, mark it `UNVERIFIED` and list it for the founder.

---

### WI-2 — Pricing and claims resolution (D1)

**Objective:** One price structure, and public claims that match tested capability.

**Inputs:** ADR-0028 (tier model), ADR-0083 ($1,500 assessment), `docs/client-facing-offer.md`, `docs/pricing-and-onboarding.md`, `app/(marketing)/pricing/page.tsx`, `docs/ops/client-delivery/RESPONSEOS_COST_MODEL_STANDARD.md`.

**Actions:**
1. Founder decides D1 (see §8). Recommended structure: Assessment $1,500 → Founding Pilot (90 days) as the only purchasable package until WI-3, WI-4, and WI-5 pass acceptance.
2. Record the decision as a new ADR (next free number at merge time; ADR-0086 if no branch claims it).
3. Update all docs that still quote $1,000 to $1,500, or mark them superseded.
4. Remove or label as "planned" every `/pricing` and offer-doc feature that fails the §5 gap table.
5. Keep variable usage as client-direct or pass-through plus admin fee (Cost Model Standard, ratified posture).

**Acceptance criteria:**
- [ ] One ADR names the canonical package structure and supersedes the conflicting taxonomies.
- [ ] `grep -rn "\$1,000" docs app` returns no live assessment price.
- [ ] Every public feature claim maps to a passing WI-3 scenario or is labelled "planned".
- [ ] C13 in `CRITICAL_PATH.md` moves from `BLOCKED` to `DONE`.

**Stop condition:** Implementation and monthly amounts are founder decisions. Do not publish them without written approval.

---

### WI-3 — Scripted test-call QA harness

**Objective:** Every agent configuration passes automated test calls before activation. The harness measures completed business outcomes and caller effort, not only whether the voice sounds natural.

**Design rule:** The harness is provider-agnostic. Scenarios, business rules, tool backend, and assertions are fixed; the voice runtime behind the carrier/voice-agent abstraction is the only variable. Run it first against the current canon (Telnyx AI Assistant per ADR-0047; Vapi per ADR-0032).

**Inputs:** Telnyx normalizer (`lib/providers/telnyx/normalize.ts`); prospect bootstrap reviewed facts (`lib/prospectBootstrap/*`); `qa_logs` model; demo transcript fixtures (`docs/product/demo-assets/mock-transcript.md`).

**Actions:**
1. Define a scenario contract: caller script, expected assertions, tenant id, mode (`mock` | `live-nonprod`).
2. Implement mock mode: replay fixture transcripts through the normalizer and assert on the persisted records.
3. Implement assertions:
   - Greeting contains the exact business name from reviewed facts.
   - AI disclosure and consent prompt occur before any recording or transcription.
   - Services offered match reviewed facts. No unlisted service is offered.
   - Escalation / transfer triggers for the configured red-flag intents.
   - Booking (WI-5) and text-back (WI-4) produce the expected ledger events.
   - The agent never states an action succeeded unless the tool result recorded success (false-success check).
4. Define the initial scenario set (30 scenarios; each run at least 3 times to expose inconsistency):

   | Category | Count | Examples |
   |---|---:|---|
   | Straightforward intake and booking | 6 | New caller books an available slot |
   | Corrections and interruptions | 6 | "Friday — actually Thursday afternoon"; "uh-huh" must not stop the agent; "wait, wrong address" must |
   | Names, addresses, and noisy audio | 6 | Spelled names, unit numbers, background noise |
   | Tool failures and unavailable slots | 6 | Calendar timeout; requested slot taken; booking API error |
   | English/Spanish, escalation, and policy boundaries | 6 | Caller switches language mid-call; name spoken in one language during the other; out-of-area request; urgent safety issue |

5. Record this scorecard per run:

   | Metric | Measurement |
   |---|---|
   | Task success | Intended outcome completed correctly |
   | False success | Agent claimed success the backend did not record |
   | Field accuracy | Names, addresses, dates, services correct |
   | Turn-taking | Caller cut off, or unnecessary wait |
   | Response latency | End of caller turn → first audible response (median and p95) |
   | Action latency | Tool request → verified result (median and p95) |
   | Recovery | Continued correctly after correction, timeout, or failure |
   | Handoff quality | Transfer or callback record carries the captured context |
   | Caller effort | Count of repeated or re-asked fields |
   | Cost per outcome | Total provider cost ÷ successful outcomes |

   Set pass thresholds from the first measured baseline. Do not adopt vendor best-case latency as a target.
6. Write results to `qa_logs` and the event ledger.
7. Run mock mode in CI on every PR.
8. Implement `live-nonprod` mode as a manual, operator-triggered command against a dedicated non-production number only.

**Acceptance criteria:**
- [ ] A fixture with a wrong business name fails the run.
- [ ] A fixture with no disclosure before transcription fails the run.
- [ ] A fixture where the agent says "confirmed" after a failed tool result fails the run.
- [ ] A fixture that switches from English to Spanish keeps every field already captured.
- [ ] A backchannel fixture ("uh-huh") does not end the agent's turn; a correction fixture does.
- [ ] The scorecard reports median and p95 for both latency metrics.
- [ ] CI runs mock scenarios and blocks merge on failure.
- [ ] `live-nonprod` cannot target a production or client number (guard plus test).
- [ ] Results are tenant-scoped and covered by the tenant-isolation matrix.

---

### WI-4 — Missed-call text-back

**Objective:** A caller who does not reach a person or agent receives an SMS within 60 seconds.

**Inputs:** `SmsProvider` contract; Telnyx call webhook; consent evidence (ADR-0055); tenant operating configuration (`lib/agentExecution/operatingConfiguration.ts`).

**Actions:**
1. Create the minimal automation runner in `lib/automations/`: event → rule → action, idempotent on the source event id.
2. Define trigger: a signed Telnyx call event that ends unanswered or abandoned.
3. Define action: send a tenant-templated SMS through `SmsProvider`.
4. Enforce tenant quiet hours, a per-number rate limit, and STOP / HELP handling.
5. Write `SmsMessage` and ledger events for send, delivery, and opt-out.
6. Implement the Telnyx `createLive` for `SmsProvider` behind the flag, non-prod first.

**Gates before live:**
- A2P 10DLC registration ownership decided (comms stack §10 item 5).
- Consent and opt-out language approved per state.
- ADR-0047 amendment if the FRL tenant is included.

**Acceptance criteria:**
- [ ] Mock: an unanswered-call fixture produces exactly one SMS event, also when the webhook is replayed.
- [ ] A STOP reply blocks all later sends to that number for that tenant.
- [ ] No send occurs inside configured quiet hours.
- [ ] Unsigned or invalid webhooks cause no mutation (ADR-0009).
- [ ] WI-3 scenario "missed call → text-back" passes.
- [ ] Live non-prod: p95 time from call end to SMS `sent` is ≤ 60 s over 20 test calls.

---

### WI-5 — Live Calendly scheduling during the call

**Objective:** The voice agent offers real open times and books a confirmed appointment during the call.

**Inputs:** `SchedulingProvider` contract; ADR-0037 (Calendly); `Appointment` model; `ProviderConnection` encrypted credentials.

**Action contract (applies to every consequential tool):**

| Field | Requirement |
|---|---|
| Inputs | Typed and validated at the boundary |
| Authorization | Tenant derived from the session or signed call context, never from caller input |
| Confirmation | Caller confirms consequential details (date, time, address) before execution |
| Idempotency | Keyed on call id + tool call id; a retry never creates a second booking |
| Timeout / retry | Bounded; on timeout the agent offers a callback, not a guess |
| Success evidence | Provider booking id persisted as `Appointment` + ledger event |
| Safe failure | Agent states the action did not complete and offers a concrete alternative |
| Spoken confirmation | Allowed only after the success evidence exists |

**Actions:**
1. Implement the Calendly `createLive` for `listAvailableSlots`, `bookSlot`, and `cancelBooking`.
2. Expose two agent tools to the voice runtime, `check_availability` and `book_appointment`, under the existing `schedule` entry in the execution-mode allowlists. They stay unreachable in `PROSPECT_DEMO` and `SUPERVISED_PILOT`.
3. Persist each booking as `Appointment` plus a ledger event; link it to the call and contact.
4. Ingest Calendly cancel / reschedule webhooks with signature validation first.
5. Confirm the booking to the caller by SMS through WI-4's `SmsProvider`.
6. Write the new ADR (or ADR-0047 amendment) that authorizes in-call booking for non-FRL tenants.

**Gates before live:**
- Confirm the Calendly plan tier supports API booking for each client account.
- Tenant booking rules configured: durations, buffers, blocked slots, service-to-event-type map.

**Acceptance criteria:**
- [ ] Mock: an "unavailable time requested" scenario offers ≥ 2 alternatives and books one.
- [ ] A double-booking attempt on the same slot fails without a duplicate `Appointment`.
- [ ] A replayed tool call with the same idempotency key returns the original booking.
- [ ] A forced booking failure produces a spoken failure and alternative, never "confirmed".
- [ ] Cancel webhook updates the `Appointment` status and writes a ledger event.
- [ ] Credentials never appear in logs, responses, or the repo.
- [ ] WI-3 scenario "book appointment" passes in mock and `live-nonprod`.

---

## 7. End-to-end confirmation

The spec is complete when one non-production test tenant passes this sequence with no manual data entry:

1. The test caller dials the tenant's non-prod number.
2. The agent greets with the correct business name, discloses AI, and asks consent.
3. The caller requests an unavailable time. The agent offers alternatives and books one in Calendly.
4. The caller receives an SMS confirmation.
5. A second call is left unanswered. A text-back arrives within 60 s.
6. A STOP reply is honoured.
7. A third call switches to Spanish mid-intake and completes with the same captured fields.
8. The ledger, `Appointment`, `SmsMessage`, and `qa_logs` records match, scoped to the tenant.
9. The WI-3 scorecard for the run shows zero false successes.
10. `/pricing` and offer docs claim only what steps 1–9 prove.

---

## 8. Open decisions (founder)

| ID | Decision | Blocks |
|---|---|---|
| D1 | Canonical package structure and the implementation and monthly amounts | WI-2 |
| D2 | A2P 10DLC ownership: platform-owned or per-client | WI-4 live |
| D3 | Whether in-call booking and text-back extend to the FRL pilot (ADR-0047 amendment) | WI-4/WI-5 for FRL |
| D4 | Calendly as the only scheduler for the first paid clients, or per-client choice | WI-5 scope |
| D5 | Whether English/Spanish support is required for the first paid clients | WI-3 scenario pass gate; agent configuration |

---

## 9. Risks

| Risk | Effect | Control |
|---|---|---|
| Marketed features exceed built features | Trust and refund exposure | WI-2 claims gating |
| SMS sent without valid consent or after STOP | Regulatory exposure | ADR-0055 events; WI-4 opt-out tests |
| Wrong business facts spoken | Lost caller trust | WI-3 business-name and services assertions |
| Calendly plan does not allow API booking | WI-5 blocked per client | Plan check in onboarding checklist |
| Voice runtime fails turn-taking or bilingual scenarios | Caller effort and drop-off | Trace failure to runtime via WI-3 before evaluating a challenger |
| Vendor capability claims taken as fact | Wrong stack decision | Only WI-3 measured results inform runtime decisions |
| ADR number collision with open branches | Duplicate decision ids | Take the next free number at merge time |

---

## 10. Definition of Done (applies to every work item)

- [ ] Meets `docs/governance/DEFINITION_OF_DONE.md` Universal, Code, and Merge-Ready sections.
- [ ] `npm run lint`, `typecheck`, `test`, `build`, and `test:integration` pass.
- [ ] `docs/CHANGELOG.md` and `dashboard/dashboard-data.json` updated.
- [ ] No secrets committed; `.env.example` holds placeholders only.
- [ ] Live behaviour remains off until its gate is approved in writing.
