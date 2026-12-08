# Pi Turn Limit Recovery

A provider-agnostic Pi extension that compacts the current task and resumes it after an explicit conversation turn-limit error. Successful requests and unrelated failures are left unchanged.

## Install

```sh
pi install git:github.com/armingx/pi-turn-limit-recovery
```

Reload Pi after installation. Remove the extension with:

```sh
pi remove git:github.com/armingx/pi-turn-limit-recovery
```

## Usage

When a provider explicitly reports that the conversation has reached its turn or reply limit, the extension:

1. Waits for Pi's built-in retry handling to finish.
2. Uses the currently selected model to summarize the active conversation, excluding the failed response.
3. Adds the summary to the current session and asks Pi to continue the unfinished task.

Run `/turn-limit-status` to confirm the extension is active and inspect the current branch's recorded assistant responses. This is Pi's saved conversation count; provider retries that were not saved as assistant messages are not included.

Each task has a three-recovery budget. A new user task, session, or branch starts a fresh budget. Switching models does not reset the current task's budget. If summarization fails or the budget is exhausted, the extension stops and reports the reason.

## Limits

- Only explicit turn or round limit errors trigger recovery. Rate, token, context-window, authentication, billing, network, and generic request errors do not.
- If a provider enforces a lifetime counter independently of request history, summarizing the conversation cannot reset that provider-side counter.
- The current session history is sent to the currently selected model for summarization. Summaries can omit details; the original transcript remains in the Pi session file.
- A recovery uses one summary request and, if successful, one continuation request. Automatic recovery stops after three attempts per task.
- Recovery state is kept in memory and resets after Pi restarts or reloads.

## Development

The package has no additional runtime dependencies. The entry point is `index.js`; error matching and transcript formatting are in `lib/`. Run `npm test` for offline tests.
