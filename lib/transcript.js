function json(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function blockText(block) {
  if (!block || typeof block !== "object") return String(block ?? "");
  if (block.type === "text") return block.text ?? "";
  if (block.type === "toolCall") {
    return `[tool call ${block.name ?? "unknown"}] arguments=${json(block.arguments ?? {})}`;
  }
  if (block.type === "thinking") return "[reasoning omitted from continuation summary]";
  if (block.type === "image") return "[image omitted from summary; preserve any described visual facts]";
  return `[${block.type ?? "content"} omitted]`;
}

function messageText(message) {
  const role = message?.role ?? "message";
  const pieces = typeof message?.content === "string"
    ? [message.content]
    : Array.isArray(message?.content)
      ? message.content.map(blockText)
      : [];
  const header = role === "toolResult"
    ? `tool result${message.toolName ? ` (${message.toolName})` : ""}${message.isError ? " [error]" : ""}`
    : role;
  return `[${header}]\n${pieces.join("\n")}`;
}

function isSameFailedMessage(message, failed) {
  return message === failed.message || (
    message?.role === "assistant" &&
    message.stopReason === "error" &&
    message.timestamp === failed.message?.timestamp &&
    message.errorMessage === failed.message?.errorMessage
  );
}

export function buildTranscript(context, failed) {
  const entries = context?.contextEntries;
  let messages;
  if (Array.isArray(entries)) {
    messages = entries.flatMap((entry) => {
      if (entry?.sourceEntry?.id === failed.entryId) return [];
      return Array.isArray(entry?.messages) ? entry.messages : [];
    });
  } else {
    messages = Array.isArray(context?.contextMessages) ? context.contextMessages : [];
  }

  return messages
    .filter((message) => !isSameFailedMessage(message, failed))
    .map(messageText)
    .filter((text) => text !== "[message]\n")
    .join("\n\n");
}

export function extractSummaryText(message) {
  if (!Array.isArray(message?.content)) return "";
  return message.content
    .filter((block) => block?.type === "text")
    .map((block) => block.text ?? "")
    .join("\n")
    .trim();
}
