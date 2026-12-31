/**
 * One plain sentence for a failed context generation (#224): what went wrong
 * and what to do about it. Never a JSON body or a stack — provider errors
 * often carry both.
 */

import { APICallError, NoObjectGeneratedError, RetryError } from "ai";
import { parseChatError } from "@/lib/domain/ai/chat-errors";

const FEATURE_ROUTING = "Settings → AI → Feature Routing";
const CONNECTIONS = "Settings → AI → Connections";

/** A provider's own message is quoted only when it reads as a sentence. */
const QUOTABLE_MAX_CHARS = 200;

export function describeGenerationError(error: unknown): string {
  // The SDK retries transient failures and wraps the last one.
  const cause = RetryError.isInstance(error) ? error.lastError : error;

  if (NoObjectGeneratedError.isInstance(cause)) {
    return cause.finishReason === "length"
      ? `The model's reply was cut off before it finished. Pick a model with a larger output limit under ${FEATURE_ROUTING}.`
      : `The model replied, but not in the shape context needs. Try again, or pick another model under ${FEATURE_ROUTING}.`;
  }
  if (cause instanceof Error && cause.name === "BYOKRequiredError") {
    return `The connection for context has no API key. Add one under ${CONNECTIONS}.`;
  }

  const message = cause instanceof Error ? cause.message : String(cause);
  const status = APICallError.isInstance(cause) ? cause.statusCode : undefined;
  const code = parseChatError(message).code;

  // Quota before rate limit: providers report an empty balance as a 429 too.
  if (status === 402 || code === "QUOTA_EXCEEDED") {
    return "The connection is out of credit or quota. Check the provider's billing page, or route context to another connection.";
  }
  if (status === 401 || status === 403 || code === "INVALID_API_KEY") {
    return `The provider rejected the API key. Update it under ${CONNECTIONS}.`;
  }
  if (status === 429 || code === "RATE_LIMITED") {
    return "The provider is rate-limiting requests. Wait a minute and try again.";
  }
  if (status === 404 || code === "MODEL_NOT_FOUND" || code === "MODEL_RETIRED") {
    return `The provider doesn't recognise this model. Pick another under ${FEATURE_ROUTING}.`;
  }
  if (code === "CONTEXT_OVERFLOW") {
    return "This content is too long for the model. Route context to one with a larger context window.";
  }
  if (code === "CONTENT_FILTERED") {
    return "The provider's safety filter blocked this content.";
  }
  if (code === "TIMEOUT" || status === 408) {
    return "The provider didn't answer in time. Try again.";
  }
  if (status !== undefined && status >= 500) {
    return `The provider is having trouble (HTTP ${status}). Try again shortly.`;
  }
  if (APICallError.isInstance(cause)) {
    if (status === undefined) {
      return `Couldn't reach the provider. Check the connection's address under ${CONNECTIONS}.`;
    }
    const quotable =
      message.length <= QUOTABLE_MAX_CHARS && !/[{}[\]<>]/.test(message);
    return quotable
      ? `The provider refused the request: ${message}`
      : `The provider refused the request (HTTP ${status}). The details are in the server log.`;
  }
  return "Generation failed. The details are in the server log.";
}
