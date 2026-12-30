import "@/lib/serverOnlyGuard";
import { recordAuditLog } from "@/lib/data/auditLogs";
import { createAppointment } from "@/lib/data/appointments";
import {
  attachAppointmentToOpportunity,
  createProfessionalOpportunity,
  getProfessionalOpportunityById,
} from "@/lib/data/professionalOpportunities";
import { consumeCallback, consumeMeeting, type Readback } from "./confirmation";
import { err, ok, type Result } from "@/lib/data/result";
import { withTenantScope } from "@/lib/data/session-helpers";
import { getProfessionalHandoffProvider } from "@/lib/providers/professionalHandoff";
import type { ProfessionalHandoffReceipt } from "@/lib/providers/professionalHandoff";
import { getProfessionalKnowledgeProvider } from "@/lib/providers/professionalKnowledge";
import { getSchedulingProvider } from "@/lib/providers/scheduling";
import type { Appointment } from "@/types/appointment";
import type {
  ProfessionalInterestLevel,
  ProfessionalOpportunity,
  ProfessionalOpportunityType,
} from "@/types/professionalOpportunity";
import {
  DEFAULT_AGENT_PROFILE_POLICY,
  type AgentProfilePolicy,
  type ProfessionalAppointmentType,
} from "./policy";

/**
 * Files the structured record a professional interaction produced,
 * records it in the audit trail, and emits the Career OS handoff event.
 *
 * The handoff is fire-and-return: the no-op adapter reports
 * `delivered: false`, and a failed handoff never invalidates the stored
 * opportunity — ResponseOS owns the record, whatever consumes the event
 * does not.
 */
export async function captureProfessionalOpportunity(input: {
  accountId: string;
  opportunityType: ProfessionalOpportunityType;
  contactId?: string;
  agentProfileId?: string;
  company?: string;
  roleTitle?: string;
  recruiterName?: string;
  recruiterEmail?: string;
  recruiterPhone?: string;
  confirmation?: Readback;
  interestLevel?: ProfessionalInterestLevel;
  sourceCallId?: string;
  sourceConversationId?: string;
  questionsAsked?: string[];
  summary?: string;
  recommendedPreparation?: string[];
  nextAction?: string;
}): Promise<
  Result<{
    opportunity: ProfessionalOpportunity;
    handoff: ProfessionalHandoffReceipt;
  }>
> {
  const { confirmation, ...record } = input;
  if ((record.recruiterPhone !== undefined || confirmation) && !consumeCallback(input)) {
    return err("confirmation_required", "Confirm the callback number before saving it.");
  }
  const created = await createProfessionalOpportunity(record);
  if (!created.ok) return created;

  const opportunity = created.data;

  await recordAuditLog({
    account_id: opportunity.account_id,
    actor_type: "system",
    action: "professional.opportunity.created",
    category: "workflow",
    target_type: "ProfessionalOpportunity",
    target_id: opportunity.id,
    metadata_json: {
      agent_profile_id: opportunity.agent_profile_id,
      opportunity_type: opportunity.opportunity_type,
    },
  });

  const handoff = await getProfessionalHandoffProvider().emit({
    name: "professional.opportunity.created",
    payload: {
      accountId: opportunity.account_id,
      opportunityId: opportunity.id,
      contactId: opportunity.contact_id,
      company: opportunity.company,
      roleTitle: opportunity.role_title,
      opportunityType: opportunity.opportunity_type,
      summary: opportunity.summary,
      appointmentId: opportunity.appointment_id,
      nextAction: opportunity.next_action,
    },
  });

  return ok({ opportunity, handoff });
}

/**
 * Routes a question the receptionist may not answer to the account
 * owner. Recorded in the audit trail and emitted across the Career OS
 * boundary; nothing about the caller's question is answered here.
 *
 * The account is resolved from the session rather than trusted from the
 * caller — `recordAuditLog` performs no tenant authorization of its
 * own, so an unscoped call would let a tenant user write an audit row
 * (and emit an event) attributed to another tenant.
 */
export async function requestProfessionalEscalation(input: {
  accountId: string;
  reason: string;
  category: string;
  contactId?: string;
  opportunityId?: string;
  question?: string;
}): Promise<Result<ProfessionalHandoffReceipt>> {
  const scope = await withTenantScope(input.accountId);
  if (!scope.ok) return err(scope.error.code, scope.error.message);
  if (!scope.effectiveAccountId) {
    return err("invalid_input", "An account id is required.");
  }
  const accountId = scope.effectiveAccountId;

  await recordAuditLog({
    account_id: accountId,
    actor_type: "system",
    action: "professional.escalation.requested",
    category: "workflow",
    target_type: "ProfessionalOpportunity",
    target_id: input.opportunityId,
    reason: input.reason,
  });

  // Only a compensation escalation carries the floor. Rates and
  // references escalate too, and an annual salary minimum answers
  // neither — attaching it there would put the figure in a payload that
  // has no use for it.
  const compensationFloor =
    input.category === "compensation"
      ? (await getProfessionalKnowledgeProvider().getAvailabilityPolicy(
          accountId,
        ))?.compensationFloor
      : undefined;

  const receipt = await getProfessionalHandoffProvider().emit({
    name: "professional.escalation.requested",
    payload: {
      accountId,
      reason: input.reason,
      category: input.category,
      contactId: input.contactId,
      opportunityId: input.opportunityId,
      question: input.question,
      // Spread rather than assign: `compensationFloor: undefined` still
      // creates the key, which `Object.hasOwn` and anything serialising
      // the payload would see. The contract says absent, so make it
      // absent.
      ...(compensationFloor ? { compensationFloor } : {}),
    },
  });
  return ok(receipt);
}

/**
 * Books an offered window through the scheduling provider, stores it as
 * an ordinary `Appointment`, and links it back to the opportunity.
 *
 * The appointment type must be one the answering profile allows —
 * a demo-mode profile cannot book a hiring-manager interview.
 *
 * Every check that can reject the request runs *before* the first side
 * effect. Validating the opportunity afterwards would leave an orphan
 * appointment — and, once a non-mock scheduler is wired, an orphan
 * provider booking — behind a returned error.
 */
export async function bookProfessionalAppointment(input: MeetingRequest): Promise<Result<{ appointment: Appointment }>> {
  const key = JSON.stringify([input.accountId, input.opportunityId]);
  if (bookingInProgress.has(key)) return err("booking_pending", "Booking already in progress.");
  bookingInProgress.add(key);
  try {
    return await bookOnce(input);
  } finally {
    bookingInProgress.delete(key);
  }
}

const bookingInProgress = new Set<string>();

type MeetingRequest = {
  confirmation?: Readback;
  accountId: string;
  contactId: string;
  opportunityId: string;
  appointmentType: ProfessionalAppointmentType;
  slotId: string;
  inviteeName: string;
  inviteeEmail: string;
  title: string;
  policy?: AgentProfilePolicy;
};

async function bookOnce(input: MeetingRequest): Promise<Result<{ appointment: Appointment }>> {
  const policy = input.policy ?? DEFAULT_AGENT_PROFILE_POLICY;
  if (!policy.allowedAppointmentTypes.includes(input.appointmentType)) {
    return err(
      "policy_denied",
      `Appointment type ${input.appointmentType} is not allowed for this agent profile.`,
    );
  }

  const opportunity = await getProfessionalOpportunityById(input.opportunityId);
  if (!opportunity.ok) return opportunity;
  if (opportunity.data.account_id !== input.accountId) {
    return err(
      "tenant_scope_denied",
      "Opportunity does not belong to the account being booked against.",
    );
  }

  if (opportunity.data.contact_id && opportunity.data.contact_id !== input.contactId) {
    return err("contact_mismatch", "Contact does not match this opportunity.");
  }
  if (opportunity.data.appointment_id || opportunity.data.status === "scheduled") {
    return err("already_booked", "This opportunity already has an appointment.");
  }
  if (opportunity.data.status === "closed") return err("closed", "Opportunity closed.");
  const slot = await consumeMeeting(input);
  if (!slot) return err("confirmation_required", "Confirm an available appointment slot.");

  const booking = await getSchedulingProvider().bookSlot({
    accountId: input.accountId,
    eventTypeId: input.appointmentType,
    slotId: input.slotId,
    inviteeEmail: input.inviteeEmail,
    inviteeName: input.inviteeName,
    bookingId: input.opportunityId,
  });

  if (booking.status !== "confirmed" || booking.accountId !== input.accountId ||
      booking.bookingId !== input.opportunityId || booking.eventTypeId !== input.appointmentType ||
      booking.startsAt !== slot.startsAt || booking.endsAt !== slot.endsAt ||
      booking.inviteeEmail !== input.inviteeEmail || booking.inviteeName !== input.inviteeName) {
    return err("booking_mismatch", "Scheduler did not confirm the requested appointment.");
  }

  const appointment = await createAppointment({
    accountId: input.accountId,
    contactId: input.contactId,
    calendarProvider: "manual",
    externalEventId: booking.providerBookingId,
    title: input.title,
    startTime: new Date(booking.startsAt),
    endTime: new Date(booking.endsAt),
    status: "scheduled",
    notes: `Booked by the ResponseOS professional receptionist (${input.appointmentType}).`,
  });
  if (!appointment.ok) return appointment;

  const linked = await attachAppointmentToOpportunity({
    opportunityId: input.opportunityId,
    appointmentId: appointment.data.id,
  });
  if (!linked.ok) return linked;

  return ok({ appointment: appointment.data });
}
