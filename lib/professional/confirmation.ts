import { getSchedulingProvider } from "@/lib/providers/scheduling";

export type Readback = Readonly<{ prompt: string }>;

// Mock conversations stay in one process. A serialized prompt cannot authorize a write.
const pending = new WeakMap<Readback, { key: string; expires: number; accepted: boolean }>();

function issue(prompt: string, key: string): Readback {
  const readback = Object.freeze({ prompt });
  pending.set(readback, { key, expires: Date.now() + 300_000, accepted: false });
  return readback;
}

export function answerReadback(readback: Readback, answer: "yes" | "correct" | "cancel" | "no") {
  const state = pending.get(readback);
  if (state && answer === "yes" && state.expires > Date.now()) state.accepted = true;
  else pending.delete(readback);
}

function consume(readback: Readback | undefined, key: string) {
  if (!readback) return false;
  const state = pending.get(readback);
  pending.delete(readback);
  return state?.accepted && state.expires > Date.now() && state.key === key;
}

type Callback = {
  accountId: string;
  contactId?: string;
  sourceCallId?: string;
  sourceConversationId?: string;
  recruiterPhone?: string;
};

function callbackKey(input: Callback) {
  return JSON.stringify(["callback", input.accountId, input.contactId, input.sourceCallId,
    input.sourceConversationId, input.recruiterPhone]);
}

export function prepareCallback(input: Callback) {
  const phone = input.recruiterPhone;
  if (!phone || !/^\+(?:1\d{10}|[2-9]\d{7,14})$/.test(phone)) return null;
  if (!input.contactId && !input.sourceCallId && !input.sourceConversationId) return null;
  return issue(`Is ${phone.split("").join(" ")} the correct callback number?`, callbackKey(input));
}

export function consumeCallback(input: Callback & { confirmation?: Readback }) {
  return consume(input.confirmation, callbackKey(input));
}

type Meeting = {
  accountId: string;
  contactId: string;
  opportunityId: string;
  appointmentType: string;
  slotId: string;
  inviteeName: string;
  inviteeEmail: string;
  title: string;
};

async function findOffer(input: Meeting, startsAfter: string, startsBefore: string) {
  const from = Date.parse(startsAfter);
  const to = Date.parse(startsBefore);
  if (!(from < to)) return null;
  const slots = await getSchedulingProvider().listAvailableSlots({
    accountId: input.accountId, eventTypeId: input.appointmentType, startsAfter, startsBefore,
  });
  const slot = slots.find(s => s.slotId === input.slotId && s.eventTypeId === input.appointmentType &&
    Date.parse(s.startsAt) >= from && Date.parse(s.endsAt) <= to && Date.parse(s.startsAt) < Date.parse(s.endsAt));
  if (!slot) return null;
  const key = JSON.stringify(["meeting", input.accountId, input.contactId, input.opportunityId,
    input.appointmentType, input.slotId, input.inviteeName, input.inviteeEmail, input.title, slot.startsAt, slot.endsAt]);
  return { key, slot };
}

const windows = new WeakMap<Readback, [string, string]>();

export async function prepareMeeting(input: Meeting, startsAfter: string, startsBefore: string) {
  const offer = await findOffer(input, startsAfter, startsBefore);
  if (!offer) return null;
  const { startsAt, endsAt } = offer.slot;
  const readback = issue(`Book ${input.title} for ${input.inviteeName} from ${startsAt} to ${endsAt}?`, offer.key);
  windows.set(readback, [startsAfter, startsBefore]);
  return readback;
}

export async function consumeMeeting(input: Meeting & { confirmation?: Readback }) {
  const readback = input.confirmation;
  const window = readback && windows.get(readback);
  if (!window) return null;
  const offer = await findOffer(input, ...window);
  return consume(readback, offer?.key ?? "") ? offer?.slot : null;
}
