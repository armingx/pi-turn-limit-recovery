import { isTurnLimitError } from "./lib/errors.js";
import { buildTranscript, extractSummaryText } from "./lib/transcript.js";

const MAX_RECOVERIES_PER_TASK = 3;
const EXTENSION_VERSION = "0.1.1";
const SUMMARY_MAX_TOKENS = 2500;
const SUMMARY_CHAR_MULTIPLIER = 2;
const SUMMARY_CHAR_CAP = 500_000;

const SUMMARY_SYSTEM_PROMPT = `You are creating a compact continuation summary for a long-running software task. The conversation history follows. Return only the summary, in the same language as the user where practical.

Preserve the user's original goal, every correction and hard constraint, exact identifiers/paths/commands/values, completed work and evidence, current state, unresolved work, and the next safe action. Distinguish verified facts from assumptions. Keep tool-call outcomes and results as past events; do not ask to repeat completed actions. Do not claim the task is complete unless the history proves it. Omit transport/API error boilerplate; it is not part of the task. Be concise but do not discard information needed to continue correctly.`;

const CONTINUATION_MESSAGE = `Continue the original task using the compacted summary and current session state. Treat the user's original request and corrections as authoritative. Do not repeat completed tool calls or edits; inspect the current state if needed, then resume only the unfinished work. Do not ask the user to restate the task.`;

function modelIdentity(model) {
  if (!model) return undefined;
  let origin = "";
  try {
    origin = model.baseUrl ? new URL(model.baseUrl).origin : "";
  } catch {
    // Keep identity comparison useful for non-URL virtual models.
  }
  return [model.provider, model.id, model.api, origin].map((part) => String(part ?? "")).join("\u001f");
}

function sessionIdentity(ctx) {
  try {
    return ctx.sessionManager.getSessionId();
  } catch {
    return undefined;
  }
}

function notify(ctx, message, level = "info") {
  if (ctx.hasUI) ctx.ui.notify(message, level);
}

function reset(state) {
  state.generation++;
  state.candidate = undefined;
  state.recoveries = 0;
}

function currentTranscriptLimit(model) {
  const window = Number(model?.contextWindow);
  if (!Number.isFinite(window) || window <= 0) return 128_000;
  return Math.min(SUMMARY_CHAR_CAP, Math.max(20_000, Math.floor(window * SUMMARY_CHAR_MULTIPLIER)));
}

async function summarize(ctx, transcript) {
  const stream = ctx.modelRegistry.streamSimple(ctx.model, {
    systemPrompt: SUMMARY_SYSTEM_PROMPT,
    messages: [{ role: "user", content: transcript, timestamp: Date.now() }],
  }, {
    maxTokens: SUMMARY_MAX_TOKENS,
    signal: ctx.signal,
  });
  const message = await stream.result();
  if (message.stopReason !== "stop" && message.stopReason !== "toolUse") {
    throw new Error("summary model did not finish normally");
  }
  const summary = extractSummaryText(message);
  if (!summary) throw new Error("summary model returned no text");
  return { summary, usage: message.usage };
}

export default function register(pi) {
  const state = {
    candidate: undefined,
    generation: 0,
    recoveries: 0,
  };

  pi.registerCommand("turn-limit-status", {
    description: "Show turn-limit recovery status and the current session response count",
    handler: (_args, ctx) => {
      const branch = ctx.sessionManager.getBranch();
      const responses = branch
        .filter((entry) => entry?.type === "message" && entry.message?.role === "assistant" &&
          (entry.message.provider || entry.message.model))
        .map((entry) => entry.message);
      const errors = responses.filter((message) => message.stopReason === "error").length;
      const toolUses = responses.filter((message) => message.stopReason === "toolUse").length;
      const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "no model selected";
      notify(ctx,
        `pi-turn-limit-recovery v${EXTENSION_VERSION} loaded · ${model} · ${responses.length} recorded assistant responses (${toolUses} tool-call responses, ${errors} errors) · recovery budget ${state.recoveries}/${MAX_RECOVERIES_PER_TASK}. Provider-side retries may not appear in this count.`,
        "info");
    },
  });

  pi.on("session_start", () => reset(state));
  pi.on("session_tree", () => reset(state));
  pi.on("session_shutdown", () => reset(state));
  pi.on("model_select", () => {
    // Switching models invalidates an in-flight recovery candidate, but does not
    // create a new task or replenish its recovery budget.
    state.generation++;
    state.candidate = undefined;
  });
  pi.on("input", () => reset(state));

  pi.on("turn_end", (event, ctx) => {
    const message = event.message;
    state.candidate = undefined;
    if (message?.role !== "assistant" || message.stopReason !== "error" ||
        !isTurnLimitError(message.errorMessage) || !event.messageEntryId) return;

    state.candidate = {
      entryId: event.messageEntryId,
      message,
      model: modelIdentity(ctx.model),
      session: sessionIdentity(ctx),
      generation: state.generation,
    };
  });

  pi.on("agent_before_settle", async (event, ctx) => {
    const failed = state.candidate;
    state.candidate = undefined;
    if (!failed) {
      if (event.outcome === "completed" && !event.continue &&
          event.context.pendingMessages.length === 0 && !ctx.hasPendingMessages()) {
        state.recoveries = 0;
      }
      return;
    }

    if (event.outcome !== "error" || event.continue ||
        event.context.pendingMessages.length > 0 || ctx.hasPendingMessages() ||
        ctx.signal?.aborted || failed.generation !== state.generation ||
        failed.model !== modelIdentity(ctx.model) || failed.session !== sessionIdentity(ctx)) return;

    if (state.recoveries >= MAX_RECOVERIES_PER_TASK) {
      notify(ctx, `轮次限制自动恢复已达到 ${MAX_RECOVERIES_PER_TASK} 次上限，已停止自动续跑。`, "warning");
      return;
    }

    const transcript = buildTranscript(event.context, failed);
    if (!transcript.trim()) {
      notify(ctx, "检测到会话轮次限制，但没有可安全总结的任务历史；未自动重试。", "warning");
      return;
    }
    if (transcript.length > currentTranscriptLimit(ctx.model)) {
      notify(ctx, "检测到会话轮次限制，但历史过长，无法在不丢弃中间内容的情况下安全总结；未自动重试。", "warning");
      return;
    }

    const generation = state.generation;
    try {
      const { summary, usage } = await summarize(ctx, transcript);
      if (generation !== state.generation || failed.model !== modelIdentity(ctx.model) ||
          failed.session !== sessionIdentity(ctx) || ctx.signal?.aborted || ctx.hasPendingMessages()) return;

      state.recoveries++;
      const attempt = state.recoveries;
      notify(ctx, `检测到会话轮次限制，已压缩当前会话并自动续跑（${attempt}/${MAX_RECOVERIES_PER_TASK}）。`, "info");
      return {
        entries: [
          ...(event.entries ?? []),
          {
            type: "compaction",
            summary,
            firstKeptEntryId: null,
            details: { source: "pi-turn-limit-recovery", attempt },
            ...(usage ? { usage } : {}),
          },
          {
            type: "custom_message",
            customType: "pi-turn-limit-recovery",
            content: CONTINUATION_MESSAGE,
            display: false,
          },
        ],
        continue: true,
      };
    } catch {
      if (generation === state.generation) {
        notify(ctx, "检测到会话轮次限制，但摘要生成失败；已停止自动恢复，避免重放已完成的操作。", "warning");
      }
    }
  });
}

export { CONTINUATION_MESSAGE, MAX_RECOVERIES_PER_TASK };
