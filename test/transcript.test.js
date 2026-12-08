import assert from "node:assert/strict";
import test from "node:test";
import { buildTranscript, extractSummaryText } from "../lib/transcript.js";

const failedMessage = {
  role: "assistant",
  content: [],
  stopReason: "error",
  errorMessage: "session_turn_limit_exceeded",
  timestamp: 42,
};

test("serializes useful session history but excludes the failed response", () => {
  const transcript = buildTranscript({
    contextEntries: [
      { sourceEntry: { id: "user-1" }, messages: [{ role: "user", content: "Implement src/example.js", timestamp: 1 }] },
      { sourceEntry: { id: "assistant-1" }, messages: [{
        role: "assistant",
        content: [
          { type: "thinking", thinking: "private reasoning" },
          { type: "toolCall", name: "read", arguments: { path: "src/example.js" } },
        ],
      }] },
      { sourceEntry: { id: "tool-1" }, messages: [{
        role: "toolResult",
        toolName: "read",
        content: [{ type: "text", text: "export const value = 1" }],
      }] },
      { sourceEntry: { id: "failed" }, messages: [failedMessage] },
    ],
  }, { entryId: "failed", message: failedMessage });

  assert.match(transcript, /Implement src\/example\.js/);
  assert.match(transcript, /tool call read/);
  assert.match(transcript, /export const value = 1/);
  assert.doesNotMatch(transcript, /session_turn_limit_exceeded/);
  assert.doesNotMatch(transcript, /private reasoning/);
});

test("extracts only text blocks from a summary response", () => {
  assert.equal(extractSummaryText({
    content: [
      { type: "thinking", thinking: "not surfaced" },
      { type: "text", text: "Task summary" },
      { type: "text", text: "Next step" },
    ],
  }), "Task summary\nNext step");
});
