# Clarify optional tool activation and permission documentation

Documentation planning only; see the [task index](TODO.md) for approval constraints.
Source: the 2026-11-23 extension review.

## Goal

Explain the difference between installed/registered and active tools without
mistaking optional integration code for dead code or duplicating policy across
the README, feature requirements, and task records.

## Acceptance criteria

- [ ] Check the pinned Pi activation rules and tracked `defaultTools` list.
  Explain that codemode and tool_search can be registered without being active,
  and distinguish tool activation from codemode presentation settings.
- [ ] Qualify README tool_search/codemode guidance with activation requirements
  and links to authoritative setup documentation. Do not enable either tool,
  change configuration, or remove optional support as part of this task.
- [ ] Identify a canonical home for approval and result-review policy; link to
  it from other documents rather than copying mutable policy statements.
- [ ] Reconcile current versus historical claims about adapter approval,
  non-interactive approval, and unsupported non-text result review. These
  behaviors already have partial documentation; do not report them as wholly
  undocumented or silently redefine their intended policy.
- [ ] Preserve intentional extension-loading shims such as the status-quota
  default export unless a supported loader change proves them unnecessary.
  Label historical evidence and unresolved hypotheses explicitly.
- [ ] Check changed links and ensure documentation edits do not imply broader
  security verification than the tests in the
  [permission integration review](mcp-permission-integration.md) establish.
