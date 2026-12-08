import assert from "node:assert/strict";
import test from "node:test";
import { isTurnLimitError } from "../lib/errors.js";

test("recognizes explicit turn-limit codes and messages", () => {
  for (const error of [
    "session_turn_limit_exceeded",
    "Session turn limit exceeded (100)",
    "Too many turns in this conversation",
    "The session has reached 100 turns (limit 100)",
    "当前会话已超过100轮上限",
    "当前会话模型已回复105轮",
    { error: { code: "session_turn_limit_exceeded" } },
  ]) {
    assert.equal(isTurnLimitError(error), true, String(error));
  }
});

test("does not classify unrelated errors or an explicitly negated limit", () => {
  for (const error of [
    "rate limit exceeded after turn 2",
    "token limit reached",
    "maximum context length exceeded",
    "HTTP 400: invalid request body",
    "The turn limit has not been reached",
    "network connection reset",
  ]) {
    assert.equal(isTurnLimitError(error), false, error);
  }
});
