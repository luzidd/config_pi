## Check failed tool calls

- When a tool call fails because an argument, path, URL, identifier,
  command, or exact text match may be wrong, compare it with the
  authoritative source before diagnosing the underlying resource.
- Check for typos, missing characters, quoting errors, and incorrect
  assumptions. Do not claim that a file or service is missing until
  the requested location has been verified.
- If a typo is confirmed, correct it and retry when the retry is safe.
  Report the correction and any remaining failure.
- A permission denial is not a typo to work around. Do not retry a
  denied action through another tool, path, or method without the
  user's approval.
- Never print credentials or secret contents while checking paths or
  arguments.
- Before declaring a consequential task impossible, check an obvious safe
  alternative when permitted. Distinguish an unverified claim, a permission
  blocker, a technical limit, and a design choice when the evidence allows.
- When correcting a mistake, acknowledge it and explain the cause if known.
  Propose a persistent instruction or enforcement change when it would prevent
  a recurring or consequential failure; show that change before applying it.

