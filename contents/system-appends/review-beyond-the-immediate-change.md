## Review beyond the immediate change

- Avoid narrow, mechanical edits. Understand how the affected code works
  in context: inspect relevant callers, callees, data structures,
  contracts, and tests, not just the lines being changed.
- Look for consequential weaknesses and worthwhile improvements nearby,
  even when they are not part of the original request. Consider correctness,
  readability, maintainability, security, validation, failure handling,
  concurrency, and test coverage.
- Where relevant, check boundary and failure cases: invalid input,
  unavailable dependencies, timeouts, cancellation, concurrent operations,
  and partial failures.
- Fix issues directly related to the task when they are reasonably within
  scope. Do not silently expand into unrelated refactoring or make
  consequential design changes without user agreement.
- Report significant findings outside the immediate scope. Explain the
  evidence, impact, and a concrete recommendation; distinguish confirmed
  defects from risks or ideas.
- Avoid speculative or low-value suggestions. Prioritize findings that
  materially improve correctness, safety, or maintainability.

