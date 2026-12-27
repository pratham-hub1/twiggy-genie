# Regression fixtures

- `discovery-inputs.json` contains four small tool-validation inputs. The invalid clarification context is synthetic.
- `pilot-replay.json` keeps the measurements and replay fields needed to check four public cases and two controls, including failed cases.
- `reference-rows.json` contains sanitized public-case observations used by the comparison and checkout tests. Identifiers are local aliases.

These inputs test the scorer and tool contracts. They do not supply decisions to Genie. Private evaluation material and full diagnostic logs are excluded.
