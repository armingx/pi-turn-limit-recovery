import assert from "node:assert/strict";
import test from "node:test";
import register, { MAX_RECOVERIES_PER_TASK } from "../index.js";

const model = {
  provider: "xingchi",
  id: "gpt-6.1-sol",
  api: "openai-responses",
  baseUrl: "https://api.example.invalid/v1",
  contextWindow: 128_000,
};

function createHarness({ pending = [], summaryStopReason = "stop", changeModelDuringSummary = false } = {}) {
  const handlers = new Map();
  const commands = new Map();
  const notifications = [];
  const requests = [];
  const branch = [];
  const ctx = {
    model,
    hasUI: true,
    ui: { notify: (...args) => notifications.push(args) },
    sessionManager: {
      getSessionId: () => "session-1",
      getBranch: () => branch,
    },
    hasPendingMessages: () => pending.length > 0,
    modelRegistry: {
      streamSimple: (selectedModel, context, options) => {
        requests.push({ selectedModel, context, options });
        if (changeModelDuringSummary) {
          ctx.model = { ...model, id: "different-model" };
        }
        return {
          result: async () => ({
            role: "assistant",
            content: [{ type: "text", text: "Original objective: implement the feature. Completed: inspect source. Next: finish implementation." }],
            stopReason: summaryStopReason,
            usage: { input: 100, output: 50 },
          }),
        };
      },
    },
  };
  const pi = {
    on: (name, handler) => handlers.set(name, handler),
    registerCommand: (name, command) => commands.set(name, command),
  };
  register(pi);
  return { handlers, commands, notifications, requests, branch, ctx };
}

function errorFixture() {
  const errorMessage = {
    role: "assistant",
    content: [],
    stopReason: "error",
    errorMessage: "session_turn_limit_exceeded",
    provider: model.provider,
    model: model.id,
    api: model.api,
    timestamp: 9,
  };
  const contextEntries = [
    { sourceEntry: { id: "user-1" }, messages: [{ role: "user", content: "Implement the requested feature", timestamp: 1 }] },
    { sourceEntry: { id: "assistant-1" }, messages: [{ role: "assistant", content: [{ type: "text", text: "Inspected the code." }] }] },
    { sourceEntry: { id: "tool-1" }, messages: [{ role: "toolResult", toolName: "read", content: [{ type: "text", text: "Current source state" }] }] },
    { sourceEntry: { id: "failed-1" }, messages: [errorMessage] },
  ];
  return {
    errorMessage,
    turn: { message: errorMessage, messageEntryId: "failed-1" },
    settle: {
      outcome: "error",
      continue: false,
      entries: [],
      context: { pendingMessages: [], contextEntries, contextMessages: contextEntries.flatMap((entry) => entry.messages), canContinue: false },
    },
  };
}

async function recoverOnce(harness, fixture = errorFixture()) {
  await harness.handlers.get("turn_end")(fixture.turn, harness.ctx);
  return harness.handlers.get("agent_before_settle")(fixture.settle, harness.ctx);
}

test("recovers only after an explicit error and continues with a self-retaining compaction", async () => {
  const harness = createHarness();
  const result = await recoverOnce(harness);

  assert.equal(harness.requests.length, 1);
  assert.equal(harness.requests[0].selectedModel, model);
  assert.equal(harness.requests[0].context.messages.length, 1);
  assert.match(harness.requests[0].context.messages[0].content, /Implement the requested feature/);
  assert.doesNotMatch(harness.requests[0].context.messages[0].content, /session_turn_limit_exceeded/);
  assert.equal(result.continue, true);
  assert.equal(result.entries[0].type, "compaction");
  assert.equal(result.entries[0].firstKeptEntryId, null);
  assert.match(result.entries[0].summary, /Original objective/);
  assert.equal(result.entries[1].type, "custom_message");
  assert.equal(result.entries[1].display, false);
  assert.equal(result.entries[1].customType, "pi-turn-limit-recovery");
});

test("does nothing for other errors or queued user work", async () => {
  const unrelated = createHarness();
  const fixture = errorFixture();
  fixture.errorMessage.errorMessage = "rate limit exceeded";
  await unrelated.handlers.get("turn_end")(fixture.turn, unrelated.ctx);
  const ignored = await unrelated.handlers.get("agent_before_settle")(fixture.settle, unrelated.ctx);
  assert.equal(ignored, undefined);
  assert.equal(unrelated.requests.length, 0);

  const queued = createHarness({ pending: [{ role: "user", content: "New request" }] });
  const pendingFixture = errorFixture();
  await queued.handlers.get("turn_end")(pendingFixture.turn, queued.ctx);
  const skipped = await queued.handlers.get("agent_before_settle")(pendingFixture.settle, queued.ctx);
  assert.equal(skipped, undefined);
  assert.equal(queued.requests.length, 0);
});

test("stops when summary generation fails or the selected model changes", async () => {
  const failure = createHarness({ summaryStopReason: "error" });
  const failureResult = await recoverOnce(failure);
  assert.equal(failureResult, undefined);
  assert.equal(failure.notifications.at(-1)[1], "warning");

  const changed = createHarness({ changeModelDuringSummary: true });
  const changedResult = await recoverOnce(changed);
  assert.equal(changedResult, undefined);
});

test("keeps the per-task recovery budget when the selected model changes", async () => {
  const harness = createHarness();
  const first = await recoverOnce(harness);
  assert.equal(first.continue, true);

  harness.ctx.model = { ...model, id: "gpt-6.2-sol" };
  harness.handlers.get("model_select")({ model: harness.ctx.model }, harness.ctx);

  assert.equal((await recoverOnce(harness)).continue, true);
  assert.equal((await recoverOnce(harness)).continue, true);
  assert.equal(await recoverOnce(harness), undefined);
});

test("status command proves runtime loading and reports saved assistant responses", async () => {
  const harness = createHarness();
  harness.branch.push(
    { type: "message", message: { role: "assistant", provider: "xingchi", model: "gpt", stopReason: "toolUse" } },
    { type: "message", message: { role: "assistant", provider: "xingchi", model: "gpt", stopReason: "error" } },
    { type: "message", message: { role: "user", content: "task" } },
  );
  const command = harness.commands.get("turn-limit-status");
  assert.ok(command);
  await command.handler("", harness.ctx);
  assert.match(harness.notifications.at(-1)[0], /v0\.1\.1 loaded/);
  assert.match(harness.notifications.at(-1)[0], /2 recorded assistant responses/);
  assert.match(harness.notifications.at(-1)[0], /1 tool-call responses, 1 errors/);
});

test("bounds retries per task and resets the budget on fresh user input", async () => {
  const harness = createHarness();
  for (let i = 0; i < MAX_RECOVERIES_PER_TASK; i++) {
    const result = await recoverOnce(harness);
    assert.equal(result.continue, true);
  }
  const exhausted = await recoverOnce(harness);
  assert.equal(exhausted, undefined);
  assert.ok(harness.notifications.some(([text]) => text.includes("达到 3 次上限")));

  harness.handlers.get("input")({ source: "interactive", text: "A new task" }, harness.ctx);
  const afterReset = await recoverOnce(harness);
  assert.equal(afterReset.continue, true);
});
