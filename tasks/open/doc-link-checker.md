# Documentation link checker refinements

Follow-up for `scripts/check-doc-links.py`; no implementation or dependency
changes are authorized by this task.

- [ ] **Match underscore-formatted heading anchors.** Strip Markdown emphasis
  delimiters when computing GitHub-style anchors, but preserve underscores in
  inline code and identifiers. For example, `# _Heading_` should yield
  `heading`, while ``# `tool_name` `` should yield `tool_name`. Cover emphasis,
  code spans, reference links in headings, and duplicate/colliding anchors.
- [ ] **Count reference links once.** `[label][target]` can be counted twice:
  the second bracket is also scanned as a shortcut reference. Skip that label
  span after resolving the link; report each broken occurrence once. Test full,
  collapsed, shortcut, and image references, repeated uses, and undefined labels.

Keep checks local-only. Run `npm run check:docs` and `npm test`; retain tests
for code/comment masking, encoded paths, images, and reporting all errors.
