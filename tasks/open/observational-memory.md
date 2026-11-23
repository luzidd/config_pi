# Evaluate observational memory for long sessions

Research only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

Evaluate [pi-observational-memory](https://github.com/elpapi42/pi-observational-memory)
as a candidate for long-session memory and compaction optimization. No behavior,
compatibility, or performance claims have been verified for this candidate.

- [ ] Review source at an exact version/revision, license, dependencies, Pi API
  compatibility, and observation/compaction/session lifecycle hooks.
- [ ] Determine where observations are stored, what data is captured, whether
  background model calls or external services are used, and the cost controls.
- [ ] Assess project/session isolation, secret handling, prompt-injection risks,
  retention, deletion, export, backup, and how stale observations are corrected.
- [ ] Compare against built-in compaction and the
  [persistent-memory candidates](persistent-memory.md); distinguish session
  compression from durable cross-session retrieval rather than assuming parity.
- [ ] Design a synthetic long-session evaluation for retained facts, mistakes,
  context tokens, latency, and model cost. Execute only after separate approval
  if it requires installation, model calls, or external data transfer.
- [ ] Record a recommendation and remaining uncertainties before selecting or
  enabling a backend. Do not stack memory systems by default.

Do not install, migrate existing memory, modify OMP/Mnemopi data, or send actual
conversation history to a service as part of creating this task.
