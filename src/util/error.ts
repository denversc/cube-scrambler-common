import type { AllUnknown } from "./all_unknown.ts";
import { narrow } from "./narrow.ts";
import { unreachable } from "./unreachable.ts";

export type MessageForErrorContext = "file" | "directory";

export function messageForError(
  error: unknown,
  context: MessageForErrorContext | undefined,
): string {
  if (typeof error === "string") {
    return error;
  }

  narrow<{ code?: string; message?: string }>(error);

  if (error.code === "ENOENT") {
    switch (context) {
      case "file":
        return "file not found";
      case "directory":
        return "directory not found";
      case undefined:
        return "file or directory not found";
      default:
        return unreachable(context, "invalid messageForError context");
    }
  }

  if (error.code === "EACCES") {
    switch (context) {
      case "file":
        return "insufficient permissions to read file";
      case "directory":
        return "insufficient permissions to read directory";
      case undefined:
        return "insufficient permissions to read file or directory";
      default:
        return unreachable(context, "invalid messageForError context");
    }
  }

  const message = error.message;
  return typeof message === "string" && message.trim().length > 0
    ? message.trim()
    : `unknown error (${Bun.inspect(error)})`;
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export function isErrorMessage(value: unknown): value is ErrorMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const { type, message } = value as AllUnknown<ErrorMessage>;
  return type === "error" && typeof message === "string";
}

export interface ErrorMessages {
  type: "errors";
  message?: string;
  messages: string[];
}

export function isErrorMessages(value: unknown): value is ErrorMessages {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const { type, message, messages } = value as AllUnknown<ErrorMessages>;
  return (
    type === "errors" &&
    (typeof message === "string" || message === undefined) &&
    Array.isArray(messages) &&
    messages.every(item => typeof item === "string")
  );
}

export function withMessagePrefixed(error: ErrorMessage, prefix: string): ErrorMessage;

export function withMessagePrefixed(error: ErrorMessages, prefix: string): ErrorMessages;

export function withMessagePrefixed(
  error: ErrorMessage | ErrorMessages,
  prefix: string,
): ErrorMessage | ErrorMessages;

export function withMessagePrefixed(
  error: ErrorMessage | ErrorMessages,
  prefix: string,
): ErrorMessage | ErrorMessages {
  const type = error.type;
  switch (type) {
    case "error":
      return {
        type: "error",
        message: prefixedMessage(error.message, prefix),
      };
    case "errors":
      return {
        type: "errors",
        message: prefixedMessage(error.message, prefix),
        messages: error.messages,
      };
    default:
      unreachable(type, "invalid error type");
  }
}

function prefixedMessage(message: string | undefined, prefix: string): string {
  return message !== undefined && message.length > 0 ? `${prefix}: ${message}` : prefix;
}
