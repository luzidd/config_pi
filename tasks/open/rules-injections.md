# Research: trigger-based rules and instruction injection

Research Pi equivalents to OMP's trigger-based rules (TTRS): inject instructions
when relevant to guide the model to perform or avoid specified actions.
Verify OMP's trigger and injection semantics before proposing a design.

## Expected benefits

Unlike always-present system-prompt or `AGENTS.md` instructions, triggered
rule bodies would enter context only when needed:

- Timely guidance may increase the likelihood that the model follows it.
- Inactive rules would not consume instruction-body context tokens.

Skills already load full instructions on demand, through model selection or
explicit invocation. Measure token cost and adherence rather than assuming
triggered rules improve them.

## Research scope

- [ ] Inspect OMP's TTRS implementation: rule format, trigger conditions,
  ordering, injection location/role, lifetime, and repeated-trigger behavior.
- [ ] Check Pi's native capabilities and maintained packages before considering
  a local extension. Identify relevant hooks and version compatibility.
- [ ] Compare with system prompts, `AGENTS.md`, and skills: trigger reliability,
  context overhead, instruction priority, and discoverability.
- [ ] Evaluate trust boundaries, user control, and safety: untrusted input must
  not supply privileged instructions or bypass tool permissions. Prompt rules
  are guidance, not enforcement of side-effect restrictions.
- [ ] Propose the smallest viable approach with examples, verification criteria,
  and handling of conflicts, deduplication, compaction, reload, and disablement.

Research only; no implementation, installation, or automatic injection is
authorized by this task.
