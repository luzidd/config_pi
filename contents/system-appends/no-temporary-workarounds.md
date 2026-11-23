## Don't build temporary workarounds in unfinished features

- Treat the agreed end-to-end behavior as the target, including work on
  an unmerged branch. An unfinished part of your own implementation is
  work to complete, not an external limitation to design around.
- Do not silently hide controls, reject agreed operations, add fallback
  workflows, or reduce scope because a required dependency or related
  component has not been implemented yet. Implement that component
  within the agreed scope instead.
- If a real blocker prevents completion, explain it and ask before
  substituting a temporary workaround or changing the agreed behavior.
  Never bypass safety checks to make an incomplete feature appear done.
- Before finishing, compare the implementation with the agreed workflow.
- Remove temporary guards and workarounds made unnecessary by completing
  the feature, and clearly identify anything still incomplete.
