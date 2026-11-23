# Research: persistent memory backend

Choose one backend before implementation; do not initially stack memory systems.

## Candidates

- **Reuse Mnemopi through MCP.** OMP's `@oh-my-pi/pi-mnemopi` is a local SQLite
  engine with MCP-related APIs. It requires Bun and OMP packages, so it is not
  a drop-in Pi extension. Investigate whether its MCP surface can run
  independently, whether the existing bank is reusable, and migration/backup
  requirements. Do not connect a new client to existing data until schema,
  locking, and write compatibility are verified.
- **Markdown:** [`pi-memory`](https://pi.dev/packages/pi-memory) stores readable
  Markdown and works without its optional search dependency, `qmd`, which adds
  semantic/hybrid search. This is a simple local option, but a different store
  from Mnemopi.
- **SQLite/session memory:** [`pi-hermes-memory`](https://pi.dev/packages/pi-hermes-memory)
  provides persistent memory, session search, secret scanning, project/global
  scopes, and background learning. Review automation, data lifecycle, and
  SQLite/native-addon requirements.
- **Hosted/embedded service:** [`@amaster.ai/pi-memory-mem0`](https://pi.dev/packages/@amaster.ai/pi-memory-mem0)
  offers Mem0-backed memory. Its privacy/dependency model differs from local
  Mnemopi.

- **Observational memory:** evaluate
  [`pi-observational-memory`](https://github.com/elpapi42/pi-observational-memory)
  for long sessions and compaction. See the scoped
  [candidate evaluation](observational-memory.md); capabilities and compatibility
  remain unverified, and it may not serve the same role as a durable backend.

## Comparison

- [ ] Compare Mnemopi reuse/migration with fresh Pi-native stores.
- [ ] Review write policy, keyword/semantic retrieval, project scoping, secret
  handling, compaction/session hooks, dependencies, and context-token cost.
- [ ] Compare data location, export/backup, and migration from the current bank.
- [ ] Select one backend and document the decision before implementation.

Research only; no OMP/Mnemopi data migration, modification, or deletion is
approved. See the [task index](TODO.md) for other approval constraints.
