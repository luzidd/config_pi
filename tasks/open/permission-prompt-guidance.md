# Permission and credential-use prompt guidance

Planning only; see the [task index](TODO.md) for approval constraints.
This task does not authorize implementation or permission-policy changes.

- [ ] Add system-prompt guidance in
  `contents/extensions/permission-bridge.ts` explaining the difference between
  exposing credentials to the model and using them inside an approved tool.
- [ ] Verify the wording against the underlying permission system and current
  Pi prompt-section API before implementation.
- [ ] Test prompt injection and confirm existing approval and result-review
  behavior is unchanged.

## Motivation

An agent treated a denied direct access to a `*.secret` path as a blanket ban
on a user-vetted script using that credential for authentication. The user
intended to prevent secrets from entering model context, while allowing
explicitly approved credential-backed operations.

A script that reads a PAT internally and returns only an issue URL can keep
that credential outside model context, much like an MCP server that uses a
PAT internally. Neither mechanism is inherently safe: permissions, requested
operations, implementation, and output handling still matter.

## Proposed addition

Use the existing `before_agent_start` system-prompt section mechanism, alongside
`tool_result_review`, to explain this boundary. Keep the addition concise and
specific to this setup; do not claim the bridge sandboxes subprocesses or
inspects all runtime filesystem access.

### Draft prompt text

> Credential exposure and credential use are different. Never read or print
> secret values into model context. A user-approved, vetted script or service
> may use credentials internally to authenticate an authorized operation
> without revealing them to you, as an MCP server may do. A denied direct
> secret-file access does not by itself establish that all credential-backed
> operations are forbidden. Respect the applicable policy and user-approved
> workflow; do not hide targets, rewrite commands to evade a denial, or assume
> approval of a script overrides explicit policy restrictions. If the intended
> boundary is unclear, ask for clarification before proceeding. Tool output
> can leak secrets: avoid requesting them in output and preserve the existing
> result-review gate. Approval authorizes only the approved operation, not
> arbitrary credential use or future actions.

## Scope and safeguards

- Explain policy intent without weakening protected-path rules or introducing
  an automatic exception for scripts or MCP tools.
- Distinguish a denial of direct model-facing access from a denial of the
  underlying operation. Do not turn either into permission to circumvent
  safeguards.
- Treat explicit user clarification as clarification of intent, not as a
  silent change to enforced permission rules.
- Explain that this bridge handles interactive authorization and result review;
  the underlying permission system implements protected-path rules.
- Do not imply that result review always occurs: the exact-call **Approve
  without result review** option and existing exemptions remain in effect.
- Do not include tokens, secret-file contents, or sensitive logs in prompt text,
  tests, or audit records.
- Limit implementation to prompt guidance and focused tests. No changes to
  approval choices, session rules, runtime access, or result filtering.

## Acceptance criteria

- The new guidance appears in the effective system prompt without replacing
  existing result-review guidance or duplicating itself across turns.
- Tests assert both the credential-use distinction and the prohibition on
  evading denials; no real credentials or external API requests are used.
- Tests confirm existing approval and result-review paths are unchanged.
- Manually review these scenarios: direct secret disclosure is forbidden;
  an explicitly approved credential-backed operation can proceed when policy
  permits it; an explicitly denied operation cannot proceed indirectly;
  ambiguity requires clarification rather than a categorical claim.
- Read the current Pi extension and prompt API documentation before coding and
  validate assumptions about protected-path enforcement against its source.
