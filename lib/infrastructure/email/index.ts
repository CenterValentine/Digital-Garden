export { sendEmail, classifySendError, normalizeAddress } from "./service";
export { readEmailConfig } from "./config";
export { notifyOwners, notifyOwnersInBackground, runCronJob, type OwnerAlert } from "./owner-alerts";
export { appBaseUrl, appUrl, unsubscribeUrl, verifyUnsubscribe, type UnsubscribeTarget } from "./links";
export type { EmailContent } from "./template";
export type {
  EmailCategory,
  EmailConfig,
  EmailFailureKind,
  EmailMessage,
  EmailSendOutcome,
} from "./types";
