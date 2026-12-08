# Changelog

## 0.1.1

- Keep the current task's recovery budget when the model changes.
- Add `/turn-limit-status` to confirm runtime loading and report the current branch's saved assistant response count.
- Keep the README focused on the Pi project and its usage.

## 0.1.0

- Initial public release.
- Detect explicit conversation turn-limit errors without binding to a provider.
- Summarize the current Pi session, append a self-retaining compaction entry, and continue with a bounded recovery budget.
