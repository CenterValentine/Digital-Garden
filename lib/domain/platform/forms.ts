/**
 * Validation for the thinketh.is contact and waitlist forms. Pure and
 * client-safe: the form and its API route call the SAME rules, so a message
 * the form accepts is never refused by the server for a different reason.
 */

export const CONTACT_TOPICS = [
  { id: "general", label: "General", placeholder: "What’s on your mind?" },
  { id: "support", label: "Support", placeholder: "What happened, and what did you expect? A link to the note or site helps." },
  { id: "teams", label: "Teams & pricing", placeholder: "How many people, and what would you use it for?" },
  { id: "press", label: "Press", placeholder: "Your publication and deadline." },
] as const;

export type ContactTopicId = (typeof CONTACT_TOPICS)[number]["id"];

export function contactTopic(id: string | null | undefined) {
  return CONTACT_TOPICS.find((t) => t.id === id) ?? CONTACT_TOPICS[0];
}

export const PLANTING_FOR = ["Myself", "A team", "Research"] as const;
export type PlantingFor = (typeof PLANTING_FOR)[number];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_NAME = 120;
export const MAX_EMAIL = 254;
export const MAX_MESSAGE = 5000;
export const MAX_NOTE = 1000;
export const MIN_MESSAGE = 10;

export interface ContactInput {
  topic: string;
  name: string;
  email: string;
  message: string;
}

export interface FieldErrors {
  email?: string;
  message?: string;
  name?: string;
}

export function validateContact(input: ContactInput): FieldErrors {
  const errors: FieldErrors = {};
  const email = input.email.trim();
  if (!EMAIL.test(email) || email.length > MAX_EMAIL) errors.email = "Add an email we can reply to.";
  const message = input.message.trim();
  if (message.length < MIN_MESSAGE) errors.message = "Write a little more so we can help.";
  else if (message.length > MAX_MESSAGE) errors.message = `Keep it under ${MAX_MESSAGE} characters.`;
  if (input.name.trim().length > MAX_NAME) errors.name = "That name is too long.";
  return errors;
}

export interface WaitlistInput {
  name: string;
  email: string;
  plantingFor: string;
  note: string;
}

export function validateWaitlist(input: WaitlistInput): FieldErrors & { note?: string } {
  const errors: FieldErrors & { note?: string } = {};
  const email = input.email.trim();
  if (!EMAIL.test(email) || email.length > MAX_EMAIL) errors.email = "Add an email so we can tell you when it opens.";
  if (input.name.trim().length > MAX_NAME) errors.name = "That name is too long.";
  if (input.note.trim().length > MAX_NOTE) errors.note = `Keep the note under ${MAX_NOTE} characters.`;
  return errors;
}

export function hasErrors(errors: object): boolean {
  return Object.values(errors).some(Boolean);
}

/** Read a string field from an untrusted JSON body. */
export function stringField(body: unknown, key: string): string {
  if (!body || typeof body !== "object") return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}
