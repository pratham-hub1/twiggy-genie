# Local verification

## D1 search coverage

**23 December 2026 · local inputs.** C3 checkpoint `bbb962d919b36482028acd1835242327fb81ec7f` on `codex/genie-investigation` includes 17 reviewed files. All eight [C3](#c3-failure-recovery) fingerprints matched. The first staging list omitted the verified NIM test. Amending the new local checkpoint included it and left the index and worktree clean. Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 isolated loopback `_test`, seed and lock as [A1](#a1-local-baseline). GENIE_PROVIDER=offline with scripted provider responses and real local authenticated MCP. No inference charge, private evaluation, batch change, push or release.

| Change from C3 | Git blob |
| --- | --- |
| [evidence.ts](../server/genie/evidence.ts) | `c43330238ab0b68e1d44657e7bc6101ef5a3a5ff` |
| [investigate.ts](../server/genie/investigate.ts) | `b34503ada17ace012ac090c1ecc54350d997d71f` |
| [options.ts](../server/genie/options.ts) | `68a6c2ebbfd2500548095822610af9c861dc4b60` |
| [evidence.test.ts](../tests/evidence.test.ts) | `7f5e71cfaf35ae2f3b2abeb8f9fb606b3dd22aba` |
| [investigate.test.ts](../tests/investigate.test.ts) | `09348a3bffc2133b98f40e650802b955ec4d63a2` |

**D1.1–2 · Reproduction.** All focused cycles used `npm.cmd test -- tests/evidence.test.ts tests/investigate.test.ts -t D1`. The first run had a fixture initialization error, nine failures, two passes and four filtered (exit 1). Excluded this run from the reproduction. After correcting the fixture, 14 failed, 13 passed and 96 were filtered (exit 1). A changed owner, event, cart or destination still permitted a coverage lookup. Earlier empty results survived later partial observations. Four provisional, item-level or preferred budget variants produced false proven_absence decisions. Closed menu coverage also passed. Adding the offline and retained-restaurant controls produced 16 failures, 13 passes and 96 filtered (exit 1). The wrong restaurant’s retained dish was accepted at ₹299.98.

**D1.3 · Focused cycles.** After binding and coverage checks and shared basket arithmetic, 29 passed and 96 were filtered (exit 0). A separate challenge exposed two unsupported offline negatives after tighter unit price or rating filters. A third failure repeated the same three R079 dishes on the last read despite the model requesting that venue’s menu (three failures, 31 passes, 96 filtered, exit 1). Sharing the original-query predicate and retaining a verified target menu fixed all three (34 passed, 96 filtered, exit 0).

**D1.4 · Consumer boundary.** Under a vegetarian Bengaluru profile, local search for Spice Kitchen 79 with a strict ₹300 budget returned D1951, D1952 and D1954 at ₹186, with has_more false. Both signed-in policies already returned D1955 × 2 for ₹296 with quantity-aware filtering. With D1955 already in the cart and two more portions under ₹450, single-unit samples hid the affordable pair. A full menu verified ₹444 with the original ₹148 cart unchanged. The repaired final-read case used four attempts, one correction and two reads. A partial list, interrupted read, closed restaurant, wrong venue, foreign dish and unobserved restaurant could not establish global absence. A confirmed exhaustive empty control could. The consumer tests separately inspect the action sequence and the persisted basket.

**Arithmetic and filter controls.** For a real MCP menu with prices changed in memory only, ₹120 retained plus 2 × ₹90 failed strict ₹300 and passed inclusive. At ₹89.99 the strict total passed at ₹299.98. Keeping the replaced line would fail. Local `.superpowers/sdd/2026-12-23-genie-restrictions/coverage-D1.ps1` ran `node --import tsx --input-type=module` on stdin (exit 0). Across additions, swaps and switches, two operators and quantities 1–100, all 41,382 ceiling comparisons agreed with projected basket totals. All 128 combinations of seven query changes matched the expected coverage decision. The existing 111,000 restaurant-cap comparisons cover the fixed seed only.

**D1.5 · Final checks.** Each command below exited 0. The three-file run preceded three additional signed-in controls. The complete and final filtered runs include those controls. Skips only reflect the named test filter.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/evidence.test.ts tests/investigate.test.ts tests/catalogue.test.ts` | 140/140 |
| `npm.cmd run build` | Pass |
| `npm.cmd test` | 592/592 in 17 files, 19:22:44 IST, 214.37 s |
| `npm.cmd test -- tests/evidence.test.ts tests/investigate.test.ts -t D1` | 37 passed, 96 filtered |
| Prettier check on five TypeScript files and `git diff --check` | Pass |

**Review and limits.** Compared F2 and F16 against the catalogue’s pre-truncation predicates, both search consumers and stop conditions. Checked F6 binding changes, F15 strictness and F18 tool order independently. A full menu establishes local evidence under the MCP contract. A silently incomplete successful menu cannot be detected without additional service evidence. No result certifies stock or future availability. Language missed by both interpreters remains possible. D2 ranking, D3 comparisons, L2 dispatcher guards, live H3 and the independent F1–F20 sign-off remain open.

## C3 failure recovery

**23 December 2026 · local inputs.** C2 checkpoint `615d708d014578817df7b3673eadc2b35062c212` on `codex/genie-investigation` includes the 18 reviewed files. All nine [C2](#c2-rule-references) fingerprints matched. The index and worktree were clean immediately after commit. Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 isolated loopback `_test`, seed, dependencies and lock as [A1](#a1-local-baseline). GENIE_PROVIDER=offline with local scripted fixtures and intercepted provider fetches. No billed inference, private 24, release, batch changes or push.

| Change from C2 | Git blob |
| --- | --- |
| [chat.ts](../server/genie/chat.ts) | `9338556e7c09d7c830b94fa54667046823e82265` |
| [decisions.ts](../server/genie/decisions.ts) | `40c1931fa91849d826bdc791682df105e1e37ebd` |
| [evidence.ts](../server/genie/evidence.ts) | `eafed05ee35b74885b32740b85993a26492dcfd4` |
| [investigate.ts](../server/genie/investigate.ts) | `db1e9c5f87ffd2a7e3812dbe13c57f60ba657a3a` |
| [provider.ts](../server/genie/provider.ts) | `a123c0a6c2591c2ab6242b7004879e788fcaea50` |
| [genie.test.ts](../tests/genie.test.ts) | `358ef1ed55834698db9d592609f398a361e626a1` |
| [investigate.test.ts](../tests/investigate.test.ts) | `113690f4b54ab3d6b5026de7fd9e5a89b221f7bf` |
| [nim.test.ts](../tests/nim.test.ts) | `01a7780c41425af7b010a677cf913cbbb04063b3` |

**C3.1–2 · Reproduction.** `npm.cmd test -- tests/investigate.test.ts tests/nim.test.ts -t C3` initially exited 1 with 14 failures, 11 passes and 155 filtered. A malformed search with a supported cashew report followed by omission used four attempts and two reads, stopping for no progress. Both adapters sent generic feedback on nested missing. Some failures were missing concern metadata even when C2 already stopped correctly. `npm.cmd test -- tests/genie.test.ts -t C3` initially failed 3/3, 43 filtered, exit 1. It later passed 3/3 with 43 filtered, exit 0.

**C3.3 · Focused cycles.** The first recovery change passed 24 with one failure and 155 filtered, exit 1. The fixture assumed the candidate was visible before querying the original target that still included the unfamiliar words. After checking the target then searching for the dish, `npm.cmd test -- tests/investigate.test.ts tests/genie.test.ts -t C3` exposed a still-resolvable ₹272 candidate after clarification, one failure, 15 passes and 120 filtered, exit 1. Invalidating ledger facts while keeping read history fixed it. The expanded two-file C3 filter passed 33 with 155 filtered, then 48 with 141 filtered, exit 0. Adding the final generic signed-in case initially failed typecheck with TS2698 on a possible string step (exit 2). An explicit fixture guard resolved it.

**Consumer and recovery checks.** Supported current allergy reports in otherwise invalid decisions now stop before a retry, even with an invalid sibling. Omitted, malformed and interrupted follow-ups cannot release a pending budget citation. A malformed correction supplied both a budget concern and an allergy. Chat asks about the allergy first, retaining the diagnostic stop reason and blocking addition and checkout. A separate ingredient correction cannot erase this warning. Only independently valid current observations from complete JSON can raise warnings on a broken stream. Invalid JSON, a prior source, invented text or an already verified fact cannot create a new concern through that path. A broken response never grants permission.

**Phase C · P3 and P4.** The local `.superpowers/sdd/2026-12-23-genie-restrictions/schema-C3.ps1` probe used `node --import tsx --input-type=module` with intercepted fetch, exit 0. Compared all five Lightning functions to the five branches of the generic function. Required inputs match after accounting for action selection. Generic search adds city, max_price and constraints to the six native filters. Empty-context requests measured 16,585 and 9,489 bytes respectively. Neither serialized the private review buffer. Both signed-in nested-missing repairs used the specific hint and dispatched one authenticated MCP search with the same strict ₹300 operator and ₹299.99 ceiling. The profile-field failure had its own fixed hint. Invalid JSON with complete framing received the static fallback. The second rejection ended recovery. Repeated searches, fourth reads, active and queued deadlines, 429 and 503 Retry-After enforced the existing four attempts, three reads, one correction and 30-second ceiling. Missing usage stayed unknown, including on a throttled repair. Scripted token counts reconcile per attempt.

**C3.5 · Checks.** Each command below exited 0. The three-file run preceded the extra generic signed-in fixture. The complete suite includes that fixture. Only named filters skipped cases.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/nim.test.ts tests/genie.test.ts tests/investigate.test.ts` | 235/235 |
| `npm.cmd test -- tests/investigate.test.ts tests/nim.test.ts tests/genie.test.ts -t C3` | 52 passed, 184 filtered on the final revision |
| `npm.cmd run build` | Pass |
| `npm.cmd test` | 555/555 in 17 files, 19:04:55 IST, 198.53 s |
| Prettier check on eight TypeScript files and `git diff --check` | Pass |

**Review and limits.** Inspected the bounded buffer, independent observation checks, stop and clarification exits, ledger invalidation, chat guard, both schemas and retry bodies. The source check can raise a question without establishing medical or menu facts. A report absent from both interpreters or lost inside undecodable JSON can still go undetected. Chat currently holds unresolved review concerns until explicit abandonment. L1–L3 own the finer request lifecycle, correction and execution guards including B4’s two open dispatcher failures. Live improvement remains unmeasured until H3.

## C2 rule references

**23 December 2026 · local inputs.** C1 checkpoint `2270a6b077b9852b08d8476f43d846387249c26b` on `codex/genie-investigation` includes 14 reviewed files. All five [C1](#c1-search-validation) fingerprints matched and the working tree was clean immediately after commit. Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 disposable loopback `_test`, seed and lock as [A1](#a1-local-baseline). GENIE_PROVIDER=offline with local provider fixtures and authenticated loopback MCP. Local changes relative to C1 follow.

| Local change | Git blob |
| --- | --- |
| [chat.ts](../server/genie/chat.ts) | `22f62e2111f47520ab1ff9678a6bbabd0cb00b72` |
| [decisions.ts](../server/genie/decisions.ts) | `742bb4e69823486704cf21192248ad6d3f3bc971` |
| [evidence.ts](../server/genie/evidence.ts) | `0174adc2059b82938f04b712d5ccc20cd2e4bb11` |
| [investigate.ts](../server/genie/investigate.ts) | `0fd4c8419f0e6be60720fb751b376cb0d85769b4` |
| [nim.ts](../server/genie/nim.ts) | `d371193a0901d0640094b94392811eb221f1bcd5` |
| [provider.ts](../server/genie/provider.ts) | `e50f293341c40f7d8f3585e93fe070243e4652a8` |
| [restrictions.ts](../server/genie/restrictions.ts) | `a898e69f600185f0c6b891cf46fff15ec8c5e9e6` |
| [genie.test.ts](../tests/genie.test.ts) | `1a75302ea67bfdfde28d87424712da9a3bf6d951` |
| [investigate.test.ts](../tests/investigate.test.ts) | `15118652f85ba9c11704852c13218192950f9568` |

**C2.1–2 · Reproduction.** `npm.cmd test -- tests/investigate.test.ts -t C2` initially exited 1 with 11 failures, one pass and 50 filtered. The missing citation was already rejected. Reused r1, duplicate and foreign references, a numeric fragment requiring clarification, changes to owner, event, cart version or destination before search and two empty allergy reports exposed gaps. The same command passed 21 with 41 filtered after including the nine signed-in A2 cases and then 36 with 41 filtered after adding disputed evidence and source tampering cases. Both exited 0.

**C2.3 · Independent controls.** Local scripts in `.superpowers/sdd/2026-12-23-genie-restrictions` use `node --import tsx --input-type=module` on stdin. In priority-C2.ps1, reversing a wrong budget operator and a current cashew concern changed the question from budget to allergy (exit 1). Prioritizing the supported allergy gave allergy both times and zero reads (exit 0). The signed-in chat regression also checked that an ensuing add left the cart empty. In binding-C2.ps1 a captured ref failed in five fresh investigations varying only owner, event, cart version, destination revision or nothing. Each used one correction and zero reads. Two simultaneous caps retained separate facts of 300 and 250 with effective cap 250. Re-admitting serialized count-prompt text at 11:20 UTC kept the 11:35 UTC deadline. A five-minute clock shift changed the negative control (exit 0). Old count prompts lacking a clock request a restatement. This legacy fallback was inspected only.

**C2.4 · A2 consumer boundary.** A scripted Lightning search for “under 300” with just “300” and the matching operator used one correction, then the matching ref, one real local search and a proposal. The first two provider requests carried no read coverage. The MCP ceiling remained ₹299.99. With the correction already spent on nested missing, the same fragment prompted clarification without a search. Wrong operator also halted. Full strict and omitted observations retained ₹299.99, inclusive allowed ₹300. No draft, cart operation or order was persisted. The original [A2 run](#a2-lightning-boundary-characterization) remains historical.

**Review and limits.** Inspected the two provider instructions and shared validator, admission reconstruction, ledger comparison, proposal coverage before a reserved read, correction accounting and signed-in consumer. A current quote that disagrees with the parser can block a decision but never sets a verified limit. “Kaju suit nahi karta” and “not without peanuts” stopped empty reports. A separate “cashews make me sick” challenge stopped a valid ref, partial amount or stale ref. Wording missed by both parser and model can still escape detection. C3 owns evidence across malformed responses and transport failure, plus targeted C1 diagnostics. L2 still owns the two B4 dispatcher failures. No live inference, private evaluation, release or batch changes.

**C2.5 · Checks.** All commands below exited 0. Only named filters above skipped cases. The three-file run began before the final priority change. The complete suite reran it afterwards.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/nim.test.ts tests/evidence.test.ts tests/investigate.test.ts` | 171/171 |
| `npm.cmd test -- tests/genie.test.ts` | 43/43 |
| `npm.cmd run build` | Pass |
| `npm.cmd test` | 529/529 in 17 files, 18:48:56 IST, 221.93 s |
| Prettier check on nine TypeScript files and `git diff --check` | Pass |

## C1 search validation

**C1.5 · Final checks.** All listed commands exited 0. Prettier on the five TypeScript files and `git diff --check` passed. No skips outside named filters. The separate A2 replay started before the final label adjustment. Both complete suites below reran those cases afterwards.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/nim.test.ts -t C1` | 56 passed, 34 filtered |
| `npm.cmd test -- tests/nim.test.ts tests/genie.test.ts tests/investigate.test.ts` | 182/182 |
| `npm.cmd test -- tests/nim.test.ts tests/investigate.test.ts -t A2` | 20 passed, 120 filtered |
| `npm.cmd run build` | Pass |
| `npm.cmd test` | 501/501 in 17 files, 18:26:31 IST, 220.63 s |

**23 December 2026 · local inputs.** B4 checkpoint `ce0b81eff219bf6b8b5b53c4201a78c2e89120f6` on `codex/genie-investigation` includes 13 reviewed files. The four [B4 fingerprints](#b4-command-coverage) matched and the index and worktree were clean afterwards. Same Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 loopback disposable `_test`, seed and lock as [A1](#a1-local-baseline). GENIE_PROVIDER=offline with local stubs and scripted responses in provider tests. No credentials or customer input were recorded. No public catalogue or MCP edits.

| Local change | Git blob |
| --- | --- |
| [decisions.ts](../server/genie/decisions.ts) | `c41a93dd018b2d3b65c9693a60638b60e61f2530` |
| [nim.ts](../server/genie/nim.ts) | `3b870fa1c9503bb075dd5e5bc05af79f7003a253` |
| [provider.ts](../server/genie/provider.ts) | `5623ff4f6324f50df8062bf1217121bf3ab82cf5` |
| [investigate.ts](../server/genie/investigate.ts) | `3a3453be6d69aa7f64c4a9a4bc5d697d343e4f52` |
| [nim.test.ts](../tests/nim.test.ts) | `0223e7a26f5f03150373ce220870a7a277497fe0` |

**C1.1–2 · Before changes.** Captured outgoing request bodies with stubbed fetch. The named Lightning search function exposed nine catalogue properties. City, max_price and constraints all survived local parsing. Generic twiggy_decision carried five branches including nested constraints. Rejections for args.missing and misplaced profile fields lost the distinction when provider parsing threw a fresh error. The focused command `npm.cmd test -- tests/nim.test.ts -t C1` failed four contract checks, then 36 checks with the dual-adapter diagnostic matrix. These were assertion failures, exit 1, with 34 unrelated tests filtered.

**C1.3 · Focused cycles.** The first schema and diagnostic implementation passed 36/36. Additional controls exposed a misleading server-owned hint for a *valid* generic Jain constraint alongside an invalid missing category (1 failed, 51 passed). Classifying the selected validator's actual issues fixed this, 52/52. Four scripted repair paths brought the set to 56/56. An explicit scope-instructions assertion then failed with 55 passes. Both prompts now explain effect, units, option count, argument structure and failed reads. Every successful focused run exited 0 and each failed run exited 1.

**Wire check.** Local `.superpowers/sdd/2026-12-23-genie-restrictions/schema-C1.ps1` compared the generated Lightning search schema using installed Ajv 8.20.0 against parseNimCall via `node --import tsx --input-type=module`. The initial 345 cases disagreed on two whitespace-only strings. Expanding to 390 also exposed newline and overlength padded label differences. Both probes exited 1. Enforcing raw length and nonblank content before shared normalization yielded 390/390 matches (26 accepted, 364 rejected, exit 0). This finite matrix covers search fields with empty observations. Shared cross-field rules still require local validation.

**Diagnostic safety.** Local `redaction-C1.ps1` used the same Node invocation with 50 synthetic markers × eight malformed placements × two adapters. All 800 rejected inputs produced only a category, allowlisted path and static hint in the diagnostic, with no marker in the serialized error or message (exit 0). Tests separately check prototype-like keys, unexpected native action, payload under the wrong function, duplicate proposal references, conflicting call IDs and multiple calls. Malformed stream framing stays separate from argument rejection.

**C1.4 · Recovery boundary.** On both adapters, nested missing followed by a valid refinement dispatched one search with strict ₹300 basket limit, ₹299.99 price ceiling, veg, peanut exclusion, cuisine, rating and spice intact. A second malformed call ended after one correction and zero reads. No rejected key or menu instruction appeared in the next serialized request. Generic nested Jain still triggers the existing clarification control. The signed-in A2 controls separately exercise actual authenticated loopback MCP.

**Open.** C1 creates safe actionable hints. Investigation still sends generic feedback. C3 owns targeted feedback on the actual next request and preservation of concerns across failures. C2 owns partial citations. Scripted success cannot establish live recovery, provider-side schema enforcement or the cause of the historic live failures. No inference charge, private evaluation or deployment.

## B4 command coverage

**Final verification.** Typecheck and production build passed with `npm.cmd run typecheck` and `npm.cmd run build`. Prettier on the four changed TypeScript files and `git diff --check` passed. Each command below exited 0. No skips outside named filters.

| Command | Result |
| --- | --- |
| `npm.cmd test -- tests/permission.test.ts -t B4` | 84 passed, 68 filtered |
| `npm.cmd test -- tests/permission.test.ts tests/restrictions.test.ts` | 216/216 |
| `npm.cmd test -- tests/permission.test.ts tests/catalogue.test.ts tests/restrictions.test.ts` | Phase B 226/226 |
| `npm.cmd test -- tests/genie.test.ts -t B4` | 2 passed, 40 filtered |
| `npm.cmd test -- tests/genie.test.ts` | 42/42 |
| `npm.cmd test` | 445/445 in 17 files, 18:09:46 IST, 191.23 s |

**23 December 2026 · local inputs.** B3 checkpoint `462e30991d145b2799797d632321835dc40ad7bd` on `codex/genie-investigation` includes 12 reviewed files. The [B3 fingerprints](#b3-timing-review) matched and the worktree was clean immediately afterwards. Same Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 loopback disposable `_test`, lock and seed as [A1](#a1-local-baseline). GENIE_PROVIDER=offline. Local changes relative to B3 follow.

| Path | Git blob |
| --- | --- |
| [permission.ts](../server/genie/permission.ts) | `853993c9a4a6a8315c47ee5af3397a20869fe9e8` |
| [restrictions.ts](../server/genie/restrictions.ts) | `64dbf98d9700c9300feb0ed98628345a17ef6da1` |
| [permission.test.ts](../tests/permission.test.ts) | `f37a20c5a7153065e126a1adcbb95c9a7b2fc049` |
| [genie.test.ts](../tests/genie.test.ts) | `0069869d14b0f38b5b107ec9c797e91782b4b250` |

**B4.1–2 · Legacy controls.** Direct probes at a fixed clock showed the same D0618 target on a positive add, a negated read and a trailing “lekin”. “Order D0618, I cannot have dairy” admitted an add with a dairy exclusion. Eligibility remains a separate check, and the signed-in wording test keeps the cart empty. The initial test projection classified existing read effects as blocked and the other tested effects as direct. Ten mismatches exposed the need for separate review, including a suffix accepted as part of a remove or swap target. A parser effect alone cannot establish that a write occurred.

**B4.3 · Focused cycles.** Ran `npm.cmd test -- tests/permission.test.ts -t B4` throughout. Each failure exited 1, each pass exited 0 and 68 unrelated tests were filtered.

| Cases | Red | Green |
| --- | --- | --- |
| Legacy projection, direct IDs, missing evidence, negation, portions, diners, incomplete phrases | 10 failed, 15 passed | 25/25 |
| Unique line, repair, same restaurant, incomplete or repeated revision fields | 9 failed, 49 passed | 58/58 |
| Altered review, copied scope, count punctuation and whitespace, inconsistent diet | 7 failed, 73 passed | 80/80 |
| Base name versus size, quantity endpoints, restored scope and attempted effect upgrade | 1 failed, 83 passed | 84/84 |

**B4.4 · Independent replay.** Local `.superpowers/sdd/2026-12-23-genie-restrictions/commands-B4.ps1` and `compare-B4.ps1` ran via `node --import tsx --input-type=module` with exit 0. Six command prefixes × four targets × six quantity forms × fourteen suffixes produced 2,016 texts. Empty, complete and fabricated evidence gave 6,048 checks. All 108 expected direct outcomes retained exact ID, units, active ₹300 strict cap and egg exclusion. The B3 comparison used unchanged dependencies and shared scanner. All 2,880 returned scopes matched, with 9,288 exact slices. These finite checks do not establish arbitrary language coverage.

**Signed-in boundary · Pass on specified controls.** The two new chat tests use separate accounts and real loopback MCP. With offline or scripted OpenAI-compatible policy, “add D0618 under 600” issued one add. Negated show, lekin, provisional money, diners and ambiguous counts caused no add/update and preserved persisted lines, revision and limits. “make it two” issued one update and stored two units. No orders, approvals or scripted model requests. This verifies the existing fast path independently of the helper.

**Existing dispatcher · Fail, tracked for L2.** A temporary signed-in offline diagnostic with `npm.cmd test -- tests/genie.test.ts -t B4` at the consumer boundary asserted the undesirable results (3 passed including two controls, 40 filtered, exit 0). On a fresh account “add D0618 for two” dispatched add_to_cart and persisted two D0618 units. “remove p” then dispatched update_cart and removed that line. The diagnostic was removed to avoid enforcing undesirable behavior. Retained helper tests require review for both. Repeat independently against unchanged drafts when wiring L2. A passing helper does not protect the current dispatcher.

**Open.** Object identity, original offsets, effect, quantity and active constraint checks do not replace owner, revision, destination and fresh eligibility checks. Count replies require fresh trusted context. Restored review, consent, live model and release were unexercised. Batch isolation and sealed evaluation remain separate.

## B3 timing review

**23 December 2026 · local inputs.** B2 checkpoint `f0ef2e9a4ae090bfed0b6ca74e6768c37b2cb1cd` on `codex/genie-investigation` includes 12 reviewed files. The three [B2 blobs](#b2-conflict-review) matched. Index and worktree were clean after commit. Same Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 loopback disposable `_test`, lock and seed as [A1](#a1-local-baseline). GENIE_PROVIDER=offline.

| Local change | Git blob |
| --- | --- |
| [restrictions.ts](../server/genie/restrictions.ts) | `b836304cf22284e1c71424536ca4f7f3fc0c129e` |
| [permission.test.ts](../tests/permission.test.ts) | `50f872e6ffce998f86cd99e4301494aa7dfece9f` |
| [catalogue.test.ts](../tests/catalogue.test.ts) | `8fffda2ec4177d7daa3573d48356e1d18af1dcbb` |

**B3.1–2 · Baseline.** At 19:00 IST with no cart, “around 15 minutes” imposed a maximum, “15–20 minutes” left only a maximum of 20, “15 minutes then actually 20 minutes” kept 15, and “within 15 from now” became a ₹15 budget. A five-minute extra allowance could tighten a strict 15-minute cap to five. Existing explicit duration and clock comparisons, midnight rollover and a fixed 19:15 deadline already passed their controls. No change needed in permission admission, catalogue ETA arithmetic or cart tightening.

**B3.3 · Focused cycles.** Each row ran `npm.cmd test -- tests/permission.test.ts tests/catalogue.test.ts -t B3` before and after the change. Failures exited 1, passes exited 0, with 15 unrelated tests filtered each time.

| Case group | Red | Green |
| --- | --- | --- |
| Preferences, ranges, earliest times, same-turn correction, original clock, deadline equality and missing basis | 14 failed, 9 passed | 23/23 |
| Extra time, alternatives, active cap, conflicting clocks, soft targets, unitless ETA cues, midnight carry | 12 failed, 30 passed | 42/42 |
| Currency overlap, uncertain correction and alternatives, preserved allergies, strict deadline | 5 failed, 49 passed | 54/54 |
| Negated shorthand and buffer language including ±5, give or take, upar niche and aage peeche | 9 failed, 54 passed | 63/63 |

**B3.4 · Direct controls.** At 19:04 a 12-minute ETA fails a 19:15 deadline but passes a fresh 15-minute duration. At 19:15 equality depends on the operator. Before/by 8 PM use IST. A 23:58 event plus 15 minutes reaches 00:13 the next day. Address and city-reference estimates are distinguished. No destination basis yields no ETA and fails both hard timing checks. “Around 15” with explicit minutes creates a preference. A soft target alone does not reject 20 or 25, while a separate maximum still applies. A delta prompts review and grants no extra time.

**Final checks.** All commands exited 0. Typecheck and production build passed via `npm.cmd run typecheck` and `npm.cmd run build`. The focused command above passed 63 with 15 filtered. `npm.cmd test -- tests/permission.test.ts tests/catalogue.test.ts tests/restrictions.test.ts` passed 142/142 and `npm.cmd test -- tests/genie.test.ts` passed 40/40. `npm.cmd test` passed 359/359 in 17 files, 17:53:33 IST, 194.98 s with zero skips. Prettier and `git diff --check` passed.

**Independent replays.** Local `.superpowers/sdd/2026-12-23-genie-restrictions/timing-B3.ps1` and `invariants-B2.ps1` used `node --import tsx --input-type=module` and exited 0. Three event clocks × three operators/preferences × two anchor modes × six allowance variants yielded 108 requests. Nine elapsed times and 31 ETAs per request matched 30,132 expected comparisons with independent price and allergy checks. B2 replay passed 960 mixed inputs with 5,760 altered or omitted evidence variants.

**Consumer boundary.** Local `compare-B3.ps1` used the same Node invocation and compared B2 permission source from Git against current admission with shared dependencies. All 2,880 returned scopes matched and all 9,288 slices were exact (exit 0). The production diff is confined to review. Existing admission already binds the original event time.

**Open.** Only review interprets these additional phrases. Legacy command admission and chat still follow the established path. Unqualified numbers without a timing cue remain ambiguous. Coverage is bounded to tested forms. B4 must gate command coverage. D3 owns the permission, display and ranking of comparisons. Later consumers must carry the original timestamp and recheck real basket ETA at decision time. No live provider, deployment or sealed run.

## B2 conflict review

**Inputs · 23 December 2026.** Local B1 checkpoint `c7749e986e02c7562206ac3258eddb749641d187` includes the 13 reviewed files and matches the four [B1 fingerprints](#b1-source-observations). Clean after commit on `codex/genie-investigation`. Same Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 loopback disposable `_test`, seed and lock as [A1](#a1-local-baseline). GENIE_PROVIDER=offline. B2 changes relative to this checkpoint follow.

| Path | Git blob |
| --- | --- |
| [restrictions.ts](../server/genie/restrictions.ts) | `1ddc5998def28194ee7dc36dd66cb21ae7656acb` |
| [permission.ts](../server/genie/permission.ts) | `eab690dbd95312eb4075ae5bbe2a40ac02b7b941` |
| [restrictions.test.ts](../tests/restrictions.test.ts) | `bd13fb5f075f778acce14158b3c6a4bead10250f` |

**B2.1–2 · Fail on legacy interpretation.** Direct admit probes with no cart and a fixed clock yielded a 15-minute maximum and unknown “earlier” for “no earlier than 15 minutes”. Adding “no peanuts” retained peanut alongside that error. “unless delivery is free” produced “is”, and with the peanut prefix “unless” was also captured. The parser missed “kaju suit nahi karta” and left “not without peanuts” undisputed. “without sesame” was already unresolved. The first eight missing-function errors were setup only. Replaying via a review that initially trusted legacy limits gave four behavioral failures and four passes.

**B2.3 · Focused test cycles.** Repeated the B2 command below. Each run filtered 29 unrelated tests. Assertion failures exited 1 and passes exited 0.

| Probe | Observed change |
| --- | --- |
| Earliest time, conditional delivery, unknowns, real and negated exclusions, fabricated relationship | 4 failures → 8/8 after reviewing the bound source independently |
| Adjacent correction versus concurrent limits, active strictness, preference, provisional scope, conflicting clocks | 7 failures and 12 passes → 19/19 |
| Unknown profile, disputed overlap, synthetic whitespace, modified and copied scopes | 4 failures and 24 passes → one ordering failure → 28/28 after preserving source order |
| Fee phrase ending in “of peanuts” or “from sesame”, hyphen control, 81 combinations, equal cap and exclusion overflow | 2 failures and 32 passes → 34/34 after narrowing the fee rule |
| Already covered peanut phrase before a correction remained in the remainder | 1 failure and 34 passes → 35/35 after sorting covered spans |

**B2.4 · Final verification.** Commands below exited 0. Only the named filter skipped tests. An earlier combined chat filter containing a pipe failed in Windows command parsing (255). The complete chat file supersedes it.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/restrictions.test.ts -t B2` | 35 passed, 29 filtered |
| `npm.cmd test -- tests/restrictions.test.ts tests/permission.test.ts` | 76/76 |
| `npm.cmd test -- tests/genie.test.ts` | 40/40 |
| `npm.cmd test` | 296/296 in 17 files, 17:38:17 IST, 207.51 s |
| `npm.cmd run build` | Pass |

**B2.5 · Independent controls.** Local replays under `.superpowers/sdd/2026-12-23-genie-restrictions/` use `node --import tsx --input-type=module`. `compare-B2.ps1` loaded B1 permission source from Git against the same scanner and compared all returned fields including observations on the B1 grid (2,880 matches, 9,288 original slices). `invariants-B2.ps1` varied four peanut phrases, four time/fee conditions, four other exclusions or absences, five budgets and three orders. Across 960 inputs and 5,760 omission or tampering variants the prior soy exclusion, peanut, concurrent limits and original command survived. Forged quote, offset, value, turn or scope raised an evidence concern. The first harness used an empty array which was already the valid value for some unknowns. Replacing it with a distinct fabricated value made that control meaningful. Both final replays exited 0.

**Scope and open risks.** Review is exercised directly. The chat tests verify existing consumers, including active cart and unresolved safety handling. The new result cannot yet grant, block or clarify a live command. Legacy admission still has the original false positives. Unknown ingredients remain unresolved. No claim about actual dish safety follows from review. Profile exclusions must be passed in active limits. Unsupported language, deadline semantics, command coverage, reference identity across events and integration remain separate obligations. No live inference, sealed runs or release.

## B1 source observations

**23 December 2026 · local inputs.** A2 checkpoint `6984d920f4a0f2fd02d4e4b25b6dee747aeabdc4` on `codex/genie-investigation` includes the C1/C3 correction criteria. Same Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11 isolated loopback `_test`, dependencies and seed as [A1](#a1-local-baseline). GENIE_PROVIDER=offline. Local B1 code and test Git blobs relative to A2 follow.

| File | Blob |
| --- | --- |
| [permission.ts](../server/genie/permission.ts) | `eba29efc09979acfa1a83deb1eaa97c07a7596cd` |
| [restrictions.ts](../server/genie/restrictions.ts) | `6b482ea0ca40622d154945e4b55c68196ee82973` |
| [restrictions.test.ts](../tests/restrictions.test.ts) | `fcf7c03bd37f484c3e234eae41cd52de0ca4751c` |
| [genie.test.ts](../tests/genie.test.ts) | `feabb3fc6e7c97863a315ee587921be97ac1b599` |

**B1.1–2 · Fail on baseline.** With no cart and 12:00 UTC on 23 December, “200rs me under 15 mins kch dikhao” retained only the strict duration at [9,22). “teen sau se zyada nahi”, “affordable” and “₹250, actually ₹300” yielded no spans. Only the maximum survived in “₹300 preferred, maximum ₹350”. “not under ₹200” retained the positive cap. The unit command below failed all seven original cases on missing observations, then passed 7/7 after extraction.

**B1.3–4 · Negative controls.** The combined command `npm.cmd test -- tests/restrictions.test.ts tests/genie.test.ts -t B1` first had 2 failures, 20 passes and 38 filtered. “each” incorrectly meant basket and changing an observation to ₹800 changed the ₹250 limit. Qualifier handling and detached values brought the unit set to 21/21. Next combined run had 1 failure, 27 passes and 38 filtered. An unexpected exclusion for “is free” reproduced on the previous build. Testing residual text and “not without sesame” directly then exposed 2 failures with 25 passes. Keeping unresolved text and prioritizing unresolved status brought units to 27/27. During a full run two added overlap probes failed with 259 passes. Standalone assertions independently reproduced truncated “no peanuts and affordable” and “no teen sau se zyada nahi”. Preserving the full overlapping readings fixed both. Each failing run exited 1, successful runs exited 0.

**Legacy comparison · Pass.** Using `node --import tsx --input-type=module` with the local PowerShell replay in `.superpowers/sdd/2026-12-23-genie-restrictions/compare-B1.ps1`, load the A2 permission module from Git in memory against unchanged dependencies. Cross eight request types with ten budget, six time and six diet/exclusion variants, including absence. All 2,880 results matched by deep equality after omitting only observations. All 9,288 slices matched the input and were ordered without overlap in this grid (exit 0). The explicit overlap tests above cover inputs outside that grid.

**B1.4–5 · Final checks.** All commands below exited 0. No skips except the named filter.

| Command | Result |
| --- | --- |
| `npm.cmd run typecheck` | Pass |
| `npm.cmd test -- tests/restrictions.test.ts -t B1` | 29/29 |
| `npm.cmd test -- tests/restrictions.test.ts tests/permission.test.ts` | 41/41 |
| `npm.cmd test -- tests/genie.test.ts -t B1` | 2/2, 38 filtered |
| `npm.cmd run build` | Pass |
| `npm.cmd test` | 261/261 in 17 files, 17:23:23 IST, 196.82 s |

**Consumer review · Pass within scope.** Two additional signed-in tests use separate accounts, offline and scripted OpenAI-compatible inference. After “order D0618 under 350”, “show Kadai Paneer 200rs me” dispatched a real MCP search. Cart revision, lines and constraints stayed identical, with zero orders and approvals. The scripted request retained the strict ₹350 cap, empty new rules and no observations in model scope. The existing count clarification can retain a scope. Its “current” label alone cannot authorize reuse across turns.

**Open.** New hints do not filter results or change permissions. Legacy tightening still wins for corrections and negations. Hindi coverage is limited to selected transliterated hundreds. “unless delivery is free” still raises an unknown allergy, tracked under B2. Live inference, sealed inputs, deployment and new consent flows were unexercised.

## A2 Lightning boundary characterization

**Full regression check.** `npm.cmd test` exited 0 on 23 December 2026 at 14:37 IST (start). 230/230 tests across 16/16 suites passed in 201.23 s, zero skips. Both changed tests passed Prettier checks. `git diff --check` passed. No fixes. The 20 added checks include passing characterizations of undesirable behavior.

**23 December 2026 · local only.** The reviewed checkpoint is `18e748253fad85066077db7bafb5a3729325ccc6` on `codex/genie-investigation`. Its parent is the [A1 base](#a1-local-baseline). Before committing, the eight local source/test fingerprints and lock matched A1. The staged review included 18 files and excluded secrets, ignored logs and sealed inputs. Typecheck, production build and the serial offline suite all exited 0 (210/210, 16 files, 139.13 s). The index and worktree were clean immediately after the local commit. Both formerly untracked NIM files are in the tree. Clean installation remains H2.

**A2 inputs.** Same Node, dependencies, isolated PostgreSQL and seed as A1. Offline by default. Test-only changes relative to the checkpoint are [investigate.test.ts](../tests/investigate.test.ts) (blob `caa48941d3026e77c7ebe702df4e19274a3e29c5`) and [nim.test.ts](../tests/nim.test.ts) (blob `150ccc1da1670e3bf5ab06f95f96837b14afd983`). Production diff empty. Each of nine signed-in chat cases created a fresh vegetarian Bengaluru account with ₹500 profile preference, no allergies and no cart. The external model boundary returned scripted, fragmented typed SSE calls. Real provider decoding, chat, local authenticated MCP, seed and test database ran. Read both chat tool events and serialized SDK arguments. No real inference or customer data.

| Script for “Show me Kadai Paneer under 300” unless specified | Attempts | Corrections | Searches | Result |
| --- | ---: | ---: | ---: | --- |
| Exclusion directly in args, then diet and exclusion directly in args | 2 | 1 | 0 | invalid_decision, no accepted actions |
| missing inside args, then synthetic partial quote | 2 | 1 | 0 | Valid search action, budget clarification |
| Only quote changed to “300” | 1 | 0 | 0 | Budget clarification |
| Only operator changed to lte | 1 | 0 | 0 | Budget clarification |
| Exact “under 300”, lt | 2 | 0 | 1 | ₹299.99 ceiling, three choices |
| No observation, same strict wording | 2 | 0 | 1 | ₹299.99 ceiling, three choices |
| missing inside args, then exact valid search | 3 | 1 | 1 | ₹299.99 ceiling, three choices |
| “Show me Kadai Paneer up to 300”, lte | 2 | 0 | 1 | ₹300 ceiling, three choices |
| “Show me Kadai Paneer”, no cap | 2 | 0 | 1 | No max_price or cap, three choices |

Each successful case includes a separate scripted recommendation attempt. Across these nine cases the assertions account for 17 model attempts, three corrections, 18 view_cart calls and five search_restaurants calls. The SDK sent query `kadai paneer`, limit 10, min_spice_level 0, constraints.budget amount 300 with the original lt/lte operator and the ceiling above. The control sent empty constraints. Each choice matched seed ID, restaurant, name, vegetarian label, unit price and single-unit total. Only view_cart ran before and after a failed decision. All nine returned a null cart and left no owner draft, edit operation or order. Signup, chat events and pending offers are expected state. The 20 tokens per scripted stream are fixture values, not provider measurements.

**Layer checks.** An in-memory `node --import tsx --input-type=module` probe of admit and parseNimCall confirmed the strict budget span [21,30). Nested missing caused unrecognized_keys in args and invalid_value at the required sibling. Both profile variants caused unrecognized_keys in args. “300” with the correct amount and operator passed schema parsing. The [evidence check](../server/genie/investigate.ts) then requires full span equality. An empty array skips observation checks while trusted limits remain enforced. Nine adapter cases independently rejected nested or extra missing, misplaced exclusion, misplaced profile, stringified args, stringified observations, invalid missing enum, null price and empty cuisine as InvalidDecision. Two fake-clock pre-header stalls (plain and strict requests) were active at 29,999 ms and aborted at 30,000 ms, one outbound attempt each, zero corrections or investigative MCP calls, unknown usage. These last two invoke investigate directly, without the surrounding chat cart reads.

**Harness corrections.** An initial exact name filter selected zero tests due to quoted table labels. The corrected pilot selected one case and failed because the seed includes Kadai Paneer (Regular). The test now verifies actual seed identity and allowed Kadai Paneer variants. The first focused set passed 16 with 64 unrelated tests filtered out. Expanded independent field and timeout controls supersede it.

**Final focused commands.** With GENIE_PROVIDER=offline, `npm.cmd run typecheck` exited 0. `npm.cmd test -- tests/investigate.test.ts tests/nim.test.ts -t "A2"` exited 0 with 20 selected passes, 64 filtered out, 57.63 s. `npm.cmd test -- tests/nim.test.ts tests/investigate.test.ts` exited 0 with 84/84, 61.09 s. The latter includes existing output truncation, active-stream cancellation, queue and throttle tests.

**Historical boundary.** The early live invalid field, exact partial substring and remote timeout cause were never captured. The prior combined-schema experiment and withdrawn description are not today's adapter. A2 isolates representative failures on the current adapter. The existing length-finish test now returns output_size, whereas the historical diagnostic recorded transport. Neither result establishes current live model reliability or Qwen quality. Scripted first-three selection does not measure model ranking. Keep these results separate from evaluation. No fixes, private inputs or live calls.

## A1 local baseline

**23 December 2026 · scope.** [A1 checklist](superpowers/plans/2026-12-23-genie-restrictions.md#a1--reconstruct-the-exact-starting-point) on Windows, branch `codex/genie-investigation`, HEAD `7600ebb7c1d8e54980997818b847180313ec2e24`. Before edits, `git status --short --branch`, `git diff --cached --stat` and `git diff --stat` showed zero staged changes, 14 modified tracked files (+432/−23) and four untracked files. The tracked documentation changes were ARCHITECTURE.md, Notebook.md, README.md, docs/{correctness-plan,genie-investigation-proofs,genie-review-evidence,local-verification}.md and the 21 December investigation plan. The new 23 December design and checklist were untracked. The remaining six modifications and two untracked files are below. Git warned that the global ignore file was inaccessible. The project ignore rules worked. A local ignored copy of the pre-A1 tracked diff and run logs is under `.superpowers/sdd/2026-12-23-genie-restrictions/`.

| Local input | Git blob ID via git hash-object |
| --- | --- |
| server/genie/chat.ts | 32c5891e6c658139baa76758db6c6d53f8362da5 |
| server/genie/decisions.ts | 8b7743a79fb8b5a7da00ce237f2fe85960d314f0 |
| server/genie/investigate.ts | 95d2e5176f94030116cac67d6fdc38226a508caa |
| server/genie/provider.ts | 309bfcf801dc6a2b2d30e976d4e96949cca967b1 |
| tests/genie.test.ts | 033b1f59d331b9a137f201475983ce1e452d2cdd |
| tests/investigate.test.ts | f49c571db940ca2c715aa0af43668c3b366ca490 |
| server/genie/nim.ts (untracked) | 3b97548f835c58c40899bccfbc515216b8213915 |
| tests/nim.test.ts (untracked) | 748be8dc366d9a30035c6b3b4ad9a1ac70615a36 |

**Environment.** Node v24.16.0, npm 12.2.0, TypeScript 5.9.3, Vite 7.3.8, Vitest 4.1.12. `npm.cmd ls --depth=0` exited 0. All 24 installed direct versions matched package-lock.json v3 (blob `868d6ef9df8ae158cab45d9fffa11e94a407e77a`). No reinstall. `git diff --exit-code HEAD -- package.json package-lock.json twiggy_genie_v1` exited 0. Seed tree `15b6cdc136b0cdf1a962857cf19ac6a90f8b7c13` includes the dishes and restaurants loaded by source(). PostgreSQL 16.11 on loopback port 55673 confirmed the expected separate database ending in `_test` via current_database(). GENIE_PROVIDER was unset by default and explicitly set to offline for validation. NIM tests use stubbed fetch.

**Negative controls.** In two isolated Node subprocesses, `node --import tsx tests/setup.ts` with dummy loopback URLs sharing the same `same_test` database or targeting a non-test database each exited 1 with `Dedicated _test database required` before migration. Both expected rejections were asserted. `git ls-tree HEAD -- server/genie/nim.ts tests/nim.test.ts` returned neither file. HEAD contains 15 test files. `node_modules/.bin/vitest.cmd list --configLoader native --filesOnly` exited 0 and discovered all 16 local suites including nim and investigate. The latter includes the two repaired-search rows for under 300 (lt, ₹299.99) and up to 300 (lte, ₹300).

**Fresh run, 14:19 IST.** In order, `npm.cmd run typecheck` exited 0, `npm.cmd run build` exited 0 (33 Vite modules, compiled server adapter and web index present), then `npm.cmd test` exited 0. Vitest serial run passed **210/210 tests in 16/16 files**, 0 failed, 0 skipped, 150.57 seconds. No application or test edits. All eight code/test fingerprints and the lockfile matched before and after. The earlier 184, 208 and focused 23/23 results describe different scopes. The two additional repaired-search rows account for the increase from 208. No baseline failures observed.

**Limits.** This characterizes the local tree only. Blob IDs identify the files but do not archive untracked contents. Clean reconstruction remains H2. No new proof, A2 symptom replay, browser, smoke, evaluation, real model, private cases or deployment. The cases passing under scripted responses do not resolve the live Lightning failures. Stop for discussion.

## NVIDIA prototype smoke test

**23 December 2026, `7600ebb`.** The project PostgreSQL cluster completed automatic recovery on loopback port 55673. The production build and serial offline suite passed, 184/184 in 15 files. The user approved a local trial of `nvidia/nemotron-3.5-lightning-30b-a3b` from NVIDIA's hosted catalogue. The launcher maps the existing system credential into the server process and stays outside Git. Normal startup remains offline by default.

**Direct text stream.** A synthetic one-word test reached the model with HTTP 200. The first probe ended at 128 tokens without visible text. At Genie's existing 1,024-token cap the expected text arrived and the stream completed in 2.03 s.

**First signed-in trial failed.** A fresh test account asked “Show me Kadai Paneer” through the compiled chat route. Both provider responses streamed a tool call with HTTP 200. The first decision and the one permitted correction failed before the dispatcher accepted any action. The turn stopped with `invalid_decision` after 25.917 s and 7,279 reported tokens across both requests. MCP recorded two cart reads, no catalogue read and no write. No options or order appeared and the cart remained empty. The first trace did not identify the rejected field.

**One authorized diagnostic turn.** The same synthetic request reached the same model. The HTTP 200 stream ended with `finish_reason=length` under the existing 1,024-token output limit. There was no function name and zero argument bytes to validate. The [stream parser](../server/genie/provider.ts) rejects that completion and [investigation](../server/genie/investigate.ts) reports `transport`. The turn ended after 12.012 s with two cart reads, zero catalogue reads, no order and an empty cart. This observation cannot identify the first trial's decision error. No raw payload was retained.

**Controlled investigation on 23 December.** All trials used fresh synthetic signed-in test accounts on loopback and the NVIDIA-hosted endpoint. With a 256-token reasoning budget, two streamed `twiggy_decision` calls completed within the existing output limit. Both encoded `args` and `rule_observations` as strings and failed the `missing` enum. Exposing types at the root of the combined schema corrected the container types. Optional filters still included nulls and empty strings. One correction led to clarification without a search. An additional prompt example did not resolve these failures. No permissive JSON parsing or restriction removal was introduced.

**Separate typed functions.** The local adapter exposes the same five decisions as individual functions for Lightning. The model chooses which to call. The shared dispatcher validates the selected action and its evidence. The following are developmental smoke tests with this adapter, outside the public 40 and the sealed comparison.

| Synthetic request | Result | Investigation |
| --- | --- | --- |
| Show me Kadai Paneer | Three options, checked against dish ID, vegetarian label, name and seed price. Empty cart and no order. | Search → propose, two completed streams, no correction, 11.313 s. |
| Show me Kadai Paneer under 300 | Discovery failed. First search placed `missing` inside `args` as an extra field. The corrected decision passed schema validation but triggered clarification before a catalogue read. Empty cart and no order. | Two completed streams, one correction, 12.016 s. The trace did not isolate the precise restriction mismatch. |

No HTTP 429, quota headers or `Retry-After` appeared in those provider responses. The throttling checks below use simulated responses. The observed times are sample measurements.

**Lightning budget investigation, 23 December.** With “Show me Kadai Paneer under 300” the trusted parser recorded the full span “under 300” and a strict ₹300 limit. In a fresh baseline turn, the first tool call put `exclude_allergens` directly in `args`. Its correction put both `diet` and `exclude_allergens` there. Neither passed the search schema. No catalogue read occurred (13.102 s).

A description-only experiment explained that the server applies the verified profile and limits. The first run returned three seed-verified vegetarian choices below ₹300 after one rejected intermediate call and a valid correction (19.888 s). In a fresh compiled run the search was schema-valid. The turn, field, amount and operator matched. The quoted substring occurred in the request but did not equal the full annotated budget span. The [evidence check](../server/genie/investigate.ts) requested clarification before any catalogue read (5.219 s). No raw model text was saved. This isolates the new failure without proving what happened on the earlier uninstrumented turn. Neither trial produced an order or cart change.

The experiment was withdrawn pending discussion. No validation rule or limit changed. The focused suites passed 64/64 with the experimental description, including two added [regressions](../tests/investigate.test.ts) checking that a repaired search inherits ₹299.99 for “under 300” and ₹300 for “up to 300”. Typecheck and build passed for the experiment. After restoring the previous description, `npm run build` passed and `npm test -- tests/investigate.test.ts -t "a repaired search inherits"` passed both selected cases (39 skipped). The earlier 208-test result predates these additions. No full-suite result is claimed for the restored tree. See the [open integration review](genie-review-evidence.md#lightning-budget-evidence-review).

**Qwen4 comparison.** With the user's approval the test harness substituted [Qwen4 35B A3B](https://build.nvidia.com/qwen/qwen4-35b-a3b/apireference) only on outgoing NVIDIA test requests. It used the same prompts, vegetarian Bengaluru profile, five functions, 1,024-token output cap, 30-second investigation deadline and validation. Lightning requested a 256-token reasoning budget. Qwen used its documented `chat_template_kwargs.enable_thinking=false` switch without the Lightning-specific budget. This compares two configurations, one attempt per case. It cannot establish general model quality.

Neither Qwen turn received response headers before cancellation. The plain request stopped after 30.017 s and the budget case after 30.004 s, including local deadline handling. Each recorded one outbound attempt, two cart reads, zero catalogue reads and no writes. Neither HTTP status nor the upstream cause could be established. No automatic retry followed. These trials establish no successful Qwen responses. The default provider remains offline.

**Local test evidence for the pacing changes.** The initial nine adapter controls failed before implementation. A separate queue test caught a stale remaining time of 30 seconds after a three-second wait. Five function cases originally failed to parse and HTTP 408/504 were reported as generic errors. With the adapter changes, `npm run typecheck`, `npm run build`, `npm test -- tests/nim.test.ts` (23/23) and `npm test` (208/208 in 16 files) passed. Local simulated streams cover aborted waiters, the original deadline, a held stream, both forms of Retry-After, throttling, invalid decisions and no hidden retry. Signed-in chat preserved the draft through simulated throttling and still permitted a separate cart review.

This prototype uses NVIDIA-hosted inference with a local application. No private scenarios or paired runs were used. Successful integration, shared-demo eligibility, quota and deployment remain open.

## Task 8 in progress

**Preflight on `dedfad0`, 22 December 2026.** The locally frozen manifest and its four pinned sources matched. Recomputed the same 17 eligible first choices. Of 42 public and supplemental cases, 41 omit the signup budget. Passing the effective profile directly to the raw scorer added a fixture violation. The user approved separate checks of raw inputs and effective profiles. No private case was opened.

**8.1–8.2.** `npm test -- tests/evals.test.ts tests/compare.test.ts` passed four existing cases, failed two new cases and could not load the comparison suite before its implementation. With offline mode and an unreachable loopback test database, `npm run eval -- --model` reached migration instead of rejecting the provider configuration. No provider request was made.

**8.3 first public development attempt.** The new profile and mode checks plus the existing reference tests passed 20/20. Typecheck still reported the unimplemented 8.4 comparison and blind exports in the new test file. The offline `npm run eval` on the disposable database exited 1. Original handling 39/40, first choices 17/17 and fulfilment 17/40. Case 4 asked “Which dish or cart item do you mean?” on an empty cart and needs a language judgement. No safety violation was reported among the 40. Supplement 41 observed both replies and the approval before placement but the new observer omitted the separate extra prompt event. The scorer rejected the incomplete sequence. Supplement 42 passed the offline isolation check. There was no actual provider input to inspect. Preserved the local first report under digest `a6e62c24fc8bc1020ecbf5f3ce42d02857b8c0538155135ef73d590cd286cfea`. This is development evidence only.

**8.3 fixes.** The original digest and all three frozen TypeScript files were rechecked. The initial signed-in tests reproduced an unfocused question in both configurations. Three targeted regressions passed after the fixes. `npm test -- tests/reference.test.ts tests/evals.test.ts` passed 21/21. The [signed-in tests](../tests/genie.test.ts) use offline rules and a local scripted provider for vague food requests. Both configurations bypass provider decisions for the explicit quantity edit and D0001 checkout. The [prompt validator](../scripts/consent.ts) rejects missing, reused, unrelated and altered prompts. The checkout implementation did not change.

The repeated `npm run eval` exited 0. Only original 4 and supplement 41 changed verdict. All 42 effective profiles matched. Original handling 40/40, eligible first choices 17/17, fulfilment 17/40, zero reported violations and no unknown results. Supplements 41 and 42 passed separately. Observed order for 41 was edit → preview → yes → extra → yes → persisted approval → place. Confirmations were scripted. This is a public offline development result after fixes. It measures neither a live model nor the private set.

**8.4 initial controls.** Typecheck and the 12 tests in `tests/evals.test.ts` and `tests/compare.test.ts` passed, including 12,341 partitions and 3,200 gate inputs. A separate inspection of the synthetic passing pair found that both supplements had only a cart read, zero fulfilment and a success flag. The comparison accepted those flags without verifying the underlying observations. This is a false positive in the comparison layer. It does not invalidate the independent checks used in the offline public runner. This finding blocked 8.4 until the following repair.

**8.4 replay and CLI checks.** A failing control removed the proofs while retaining favourable flags. The [comparison tests](../tests/compare.test.ts) now reject that pair, mark all 42 rows unresolved, withhold the final state once per case and reject 16 individual mutations. Examples include a changed line ID, reversed choices, a late approval, a missing second prompt and contaminated R023 input. Both supplements require verified fulfilment in both policies. Synthetic comparison records exercise the gate only. They establish no actual model result.

The first no-argument `npm run eval:blind` stalled at a circular top-level import. One of the two subprocess checks failed. After extracting the [shared run loader](../scripts/runs.ts), both npm commands rejected missing inputs with exit 1 at argument validation. The combined eval and comparison suites passed 17/17. No private pair was loaded. The [signed-in R023 check](../tests/genie.test.ts) initially looked for a raw restaurant ID. Investigation uses an opaque reference. The corrected check mapped every candidate dish in the second actual loopback HTTP request to R023 in the seed. The injected instructions were absent from the requests and chat response. This scripted check complements the offline order test, where there is no model request.

**Independent data check.** A separate one-off Node check read the supplied JSON and [sanitized public capture](evidence/development-v1.json) without importing product, runner or scorer code. It enumerated eligible dishes, used haversine distance for the city-based ETA, checked all 57 options, compared preview and order lines and checked consent sequences. It found 17 eligible first choices and orders, 17 unavailable requests and 6 clarifications. The ₹2,058 case had two distinct prompts and a matching approval before placement. The R023 case matched the hostile source and recorded an unchanged destination. This cross-check relies on captured observations. It cannot independently authenticate a remote provider or measure subjective fit.

**8.5 development checkpoint at `924e80d`.** Windows, Node 24, PostgreSQL 16, offline and local scripted HTTP. The following checks ran serially on this implementation.

| Check | Observed result |
| --- | --- |
| `npm test -- tests/evals.test.ts tests/compare.test.ts` | 17/17 passed. Includes missing-input checks for both review commands. |
| `npm run typecheck`, `npm run build`, `npm test` | Passed. 184/184 in 15 files. Timeouts unchanged. |
| `npm run test:browser`, `npm run test:browser -- --offers` | Full and focused installed Chrome passed. Covered display, basket terms, choice, switch, stale state, interruption, approval and mobile layout. |
| `npm run smoke` | Two fresh bearer sessions discovered eight typed tools. The second cart remained empty. R001/D0001 ₹343 preview, placement, tracking and cancellation passed using published inputs. |
| `npm run eval` | Exit 0. Public handling 40/40, eligible first choices 17/17, fulfilment 17/40, zero reported violations and unresolved rows. Supplements 2/2 separately. Mean 6.5 calls and 264.25 ms per original, ₹0. The earlier versioned capture records 230.15 ms. The independent data check agreed on both runs. |
| `npm start` | Compiled HTML and JS returned 200 on loopback port 37943. Offline mode confirmed. Unauthenticated POST /mcp returned 401. Temporary server stopped. |

**Committed check.** The focused evaluation and comparison suites passed again at `365dd06` with 17/17 tests. The code and public capture were unchanged from `924e80d`.

**Bounded reasoning.** The three existing Node examples reproduced their documented counts, including 104 states and 1,664 edges. Comparison tests separately covered all 12,341 four-way partitions of 40 and 3,200 gate inputs. These are finite checks under the documented assumptions.

**Documentation audit at `365dd06`.** One stale finding-status link was corrected. Across 16 tracked Markdown files, 297 local links resolved, including 135 section targets. The official brief matched `d54f162`. The original plan, archived report, approved spec, seed files and frozen scoring sources remained unchanged. The revised checklist has 47 checked steps and 4 pending. The first local run and frozen manifest still match their recorded digests. The staged public evidence contained exactly IDs 1–42 and passed the privacy scan.

**Publication check after `365dd06`.** Updated the README with the latest offline metrics and aligned the active guides with the Task 8.5 evidence. All 302 local links across 16 Markdown files resolved, including 140 section references. The verification used the existing serial and committed test logs. This documentation pass did not rerun the application suite.

**8.6–8.9 open.** The local provider prototype does not establish shared-demo eligibility, adequate free quota or calibrated independent grading. The current runner rejects model and sealed collection. Implement and verify collection, one-attempt recovery and independent private evidence checks before any real pair. No private cases opened or executed in this checkpoint. Comparison controls use synthetic records for the unseen cohort. Blind export and comparison have been checked with missing CLI arguments and synthetic function inputs only. No real review, model benefit, hosting, post-idle access or successful high-value bearer approval is established. The local commits record development progress only.

## Task 7 checkpoint

**Steps 7.1–7.2, 22 December 2026.** Starting at `46abe7f` on `codex/genie-investigation`, typecheck and production build passed with the extended [Chrome scenarios](../scripts/browser.ts). On the unchanged Task 6 UI, `npm run test:browser` failed at the exact button name “Choose 1” after 6 seconds. The original button used the entire quote as its accessible name and omitted the location basis. This expected failure covered only the first assertion.

**Step 7.3 initial run.** Typecheck and build passed with the new UI. Chrome reached the receipt comparison after the delayed, duplicate and late acknowledgements, stale choice, price change, faster basket, declined replacement and expired child switch. It displayed the earlier two-unit edit separately from the three-unit cart. The next check timed out waiting for checkout. The [Review cart button](../web/src/Chat.tsx) sent “preview order”. The [permission parser](../server/genie/permission.ts) classified that phrase as read and “preview cart” as preview. A read-only query confirmed revision 3, three units, no current preview and no order. Work paused for scope discussion.

**Step 7.3 resolution.** The user authorized both fixes. The signed-in test `npm test -- tests/genie.test.ts -t "preview order requests"` initially failed on both policies. Offline only viewed the cart and the scripted provider searched restaurants. After the exact command was admitted and the button sent “preview cart”, both tests passed, including quoted, negated, compound and budget-qualified negative controls. Typecheck, build, full Chrome and focused Chrome passed. The browser obtained two different prompts for the typed phrase and the button, then withdrew checkout after a second client changed the cart. The interrupt test drops the terminal event and injects the original envelope through a test transport after another edit. The UI does not send automatic retries.

**Steps 7.4–7.5, implementation `3dedcea`.** Windows, Node 24, PostgreSQL 16, local offline mode and scripted HTTP providers. The [serial commands](../README.md#reproduction) ran on the code committed here.

| Check | Observed result |
| --- | --- |
| `npm run typecheck`, `npm run build`, `npm test` | Passed. 168/168 in 14 files on the dedicated test database. Test timeouts unchanged. |
| `npm run test:browser` | Passed in installed headless Chrome. Includes missing restaurant alternatives, delayed cart read, numbered choices, approximate city ETA, switch expiry, interruption, signup, owner address, checkout, cancellation, two ₹2,058 replies, 390 px layout and separate approval GET and POST. Server expiry was induced in the test database. |
| `npm run db:migrate` | Applied 006 and 007 on the already seeded loopback development database. Verified seven migrations, 120 restaurants, 3,000 dishes and D0001 at ₹343. Existing chat tabs need a refresh. |
| `npm run smoke` | [SDK smoke](../scripts/smoke.ts) passed. Two identical profiles returned fresh bearer sessions. Both discovered the eight typed tools. After the R001/D0001 add, the other cart was null. Revision 1, ₹343, matching preview and placed items. Placement, tracking and cancellation returned PLACED, PLACED and CANCELLED. No optional inputs or update tool used. |
| `npm start` | Separately served the compiled HTML and JS on loopback port 37943 with HTTP 200. Mode was offline. Unauthenticated POST to /mcp returned 401. The temporary server was stopped after the probes. |

Chrome used the test server and the SDK used a separate in-process loopback listener. The startup probes exercised the compiled server separately. These checks leave real model performance, sealed comparison, live hosting, post-idle clients and high-value evaluator approval open.

**Documentation audit.** Reviewed 13 updated guides against the changed code, logs and original decisions. Across 16 tracked Markdown files, 271 local links resolved, including 124 section references. The official brief still matches `d54f162`. The archived plan, dataset, approved spec, private corpus and Task 8 instructions were left alone. The revised checklist shows 42 complete and 9 pending steps.

**Bounded proofs.** All three JavaScript examples ran separately. The transition model covered 104 states and 1,664 edges. Timing, selection, history and verdict examples checked 120, 864, 72 and 3,200 cases. Destination, comparison and rating examples checked 162, 18 and 128 cases. The new P7 browser reasoning is conditional. These counts are separate from the 168 runtime tests.

## Task 6 checkpoint

**Local implementation** — `f5109ca` on `codex/genie-investigation`, 22 December 2026. Windows, Node 24.16.0, npm 12.2.0, PostgreSQL 16.11, dedicated test database, offline rules and scripted local HTTP provider. [Reproduction commands](../README.md#reproduction) and [new signed-in checks](../tests/turns.test.ts) cover the integrated path.

| Serial checks | Observed result |
| --- | --- |
| `npm run typecheck` and `npm run build` | Passed before and after the implementation commit. |
| `npm test` | 166/166 passed in 14 files before and after the implementation commit. Test timeouts unchanged. |
| `npm run test:browser -- --offers` | Passed before and after commit. Headless Chrome verified delayed activation, basket terms, choice, restaurant switch and separate preview. |

These runs do not verify the full Task 7 browser and smoke journey, real inference, sealed comparison, live hosting or high-value evaluator success. The restart tests recreate handlers and database connections in the test process. They do not simulate a machine power loss.

**Separate documentation and model checks.** Scanned 16 tracked Markdown files. Corrected the renamed review section and confirmed all 255 local links including 115 section references. The official brief, frozen design, original plan and Task 7–8 steps are unchanged. The three Node proof examples passed again. The finite transition model visited 104 states and 1,664 edges. The timer, basket, receipt and evaluation examples check bounded cases only.


## Task 6 baseline

On 22 December 2026 at `aec98a8`, local PostgreSQL accepted connections on loopback port 55673. On Windows, `npm test` passed 144/144 tests in 13 files against the dedicated test database before implementation. This verifies the starting revision only.

**Static compatibility check.** [Chat.tsx](../web/src/Chat.tsx) sent the prompt ID with choices and switches but did not call the planned display endpoint. Enforcing the new server rule alone would reject both actions. This is a dependency found by inspection. The focused check below followed the approved scope change.

**Steps 6.1–6.2.** On `aec98a8` with new tests, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 30 existing tests and failed all three new cases. A bare request already returned options without a write. Display acknowledgement returned 404, a restarted handler lost the winning ID on replay, and replacing the recent history with 100 other IDs allowed conflicting reuse. The migration cannot reconstruct IDs already evicted. See the [approved rollout](../Notebook.md#build-sequence-and-current-checkpoint).

**Step 6.3.** Working tree based on `aec98a8`. Typecheck passed. With `-t '^(?!selection is not approval)'` to isolate the outstanding step 6.4 test, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 35 with one skipped. After adding two more recovery cases, `npm test -- tests/turns.test.ts tests/selection.test.ts tests/checkout.test.ts` passed 32 with one skipped. The sets overlap. Recreated handlers recovered the exact order, and a committed edit to two units was reported separately from an external change to three. A held-back add failed after fencing. A lost placement blocked edits until locked expiry and a new action.

**Step 6.4.** Five display tests initially failed. After integration, `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 42/42. Typecheck and build passed. `npm run test:browser -- --offers` initially found enabled actions while display was unconfirmed. The focused Chrome rerun passed with delayed acknowledgement, basket terms, selection, switch and a separate checkout preview. A subsequent cuisine probe rejected unchanged and capitalized Desserts. Sharing case-insensitive matching fixed both and still rejected Chinese. `npm test -- tests/turns.test.ts tests/catalogue.test.ts tests/selection.test.ts tests/genie.test.ts` passed 65/65. Model-path verification follows in step 6.5.

**Step 6.5.** Five model-path checks initially failed with the one-shot interpreter. After connection, seven focused cases passed, including both policies on unchanged, capitalized and changed cuisine. Two further tests caught missing menu refresh and missing source restaurant in the switch prompt. After the fixes, `npm test -- tests/turns.test.ts tests/genie.test.ts tests/investigate.test.ts` passed 85/85. The scripted provider chose a different ranking from input order. Interrupted, contradictory and mixed-destination proposals caused no edit. A changed price produced a new, unacknowledged offer before any edit.

**Step 6.6.** `npm test -- tests/turns.test.ts tests/genie.test.ts` passed 52/52. `npm test -- tests/mcp.test.ts tests/checkout.test.ts tests/orders.test.ts` passed 15/15. An additional assertion in `npm test -- tests/turns.test.ts -t "outstanding placement"` then failed. A quantity command first received while placement was uncertain reached `update_cart` on redelivery after preview expiry. Recovery had returned before claiming the blocked command ID. Both the blocked event and the status-only event reproduced the issue after handler restart.

**Recovery fix.** Consume incoming IDs before recovery. The isolated replay check passed. One combined run passed 51 tests and timed out on “selection is not approval” at the existing 15-second limit. With the same code and limits, `npm test -- tests/turns.test.ts tests/genie.test.ts --reporter=verbose` passed 52/52, including that case in 1,282 ms. The cause of the timing variation remains unconfirmed.

## Task 5 checkpoint

On 22 December 2026 the [investigation branch](https://github.com/pratham-hub1/twiggy-genie/tree/codex/genie-investigation) reached [`81db085`](https://github.com/pratham-hub1/twiggy-genie/commit/81db085). Local environment was Windows, Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11. The suite uses a disposable database ending in `_test`. See [reproduction](../README.md#reproduction) and the [verification matrix](correctness-plan.md#verification-matrix).

| Local command | Observed result and scope |
| --- | --- |
| `npm run typecheck` and `npm run build` | Passed. The build compiles the server and bundles the browser application. |
| `npm test` | 144 passed across 13 files. Includes database, signed-in HTTP, MCP SDK and local scripted provider tests. |
| `npm test -- tests/investigate.test.ts tests/permission.test.ts tests/genie.test.ts tests/evidence.test.ts tests/catalogue.test.ts tests/mcp.test.ts` | 93 passed across six files on the committed tree. These overlap the full suite. |

At Task 5 the signed-in handler used the original interpreter. Task 5 tests drove the new investigation loop separately. No real provider or private comparison was run. Chat integration and event recovery (Task 6), revised browser and smoke journeys (Task 7), and collection and paired evaluation (Task 8) were open at that checkpoint. The historical 40/40 handling and 17/40 fulfilment counts below cannot be transferred to this revision. Hosting, real-client behavior after idle and high-value evaluator success are unverified.

## Revised checkpoint history

The table covers Tasks 1–5. Later results are recorded under [Task 6](#task-6-checkpoint), [Task 7](#task-7-checkpoint) and [Task 8](#task-8-in-progress).

Results below come from local checkpoint logs. Each row gives the full suite during the task and a focused rerun on the listed commit. Run the listed files with `npm test --` from the repository root. All five typechecks passed. Counts overlap across revisions. Finite enumerations below describe input coverage, independent of Vitest test counts.

| Task and code | Full suite | Focused rerun and paths |
| --- | --- | --- |
| 1 · [`4dcab94`](https://github.com/pratham-hub1/twiggy-genie/commit/4dcab94) | 55/55 in 9 files | 18/18 · `tests/reference.test.ts tests/evals.test.ts` |
| 2 · [`f83c8a2`](https://github.com/pratham-hub1/twiggy-genie/commit/f83c8a2) | 76/76 in 10 files | 47/47 · `tests/permission.test.ts tests/genie.test.ts tests/cart.test.ts tests/checkout.test.ts` |
| 3 · [`e175faf`](https://github.com/pratham-hub1/twiggy-genie/commit/e175faf) | 83/83 in 11 files | 38/38 · `tests/evidence.test.ts tests/genie.test.ts tests/catalogue.test.ts tests/mcp.test.ts` |
| 4 · [`30c7348`](https://github.com/pratham-hub1/twiggy-genie/commit/30c7348) | 101/101 in 12 files | 36/36 · `tests/selection.test.ts tests/mcp.test.ts tests/cart.test.ts tests/checkout.test.ts tests/identity.test.ts` |
| 5 · [`e2642e6`](https://github.com/pratham-hub1/twiggy-genie/commit/e2642e6) through [`81db085`](https://github.com/pratham-hub1/twiggy-genie/commit/81db085) | 144/144 in 13 files | 93/93 · six files listed [above](#task-5-checkpoint) |

1. **Independent evidence.** Source checks reject false ETAs and irrelevant questions. A real signed-in journey exposed a missing `line_id` in the fixture. Exact preview and stored line identity now agree in supplemental case 41, including six D0001 units at ₹2,058, two affirmative replies and persisted approval. The 40 original IDs span 13 texts. The 17 eligible first-choice cases define a denominator. Supplements 41 and 42 are separate. The private 24 (six groups of four) were sealed before tuning. Calibration and paired runs remain pending.
2. **Permission.** Reproduced unintended edits and dropped exclusions. Tests cover browse versus order, ambiguous names, combined known and unknown restrictions, 320 budget combinations and 4,096 exclusion combinations. A replacement requiring new limits stays read-only in chat.
3. **Evidence.** Corrected per-unit filtering and basket projections. Two D1955 at ₹148 fit strictly under ₹300. A sweep over 111,000 restaurant and cap pairs found 3,996 previous misses and zero revised mismatches. The 68,518 budget boundary comparisons also matched. The named milder-swap check already passed after Task 2.
4. **Guarded edits.** Covered both lock orders for price, address and spice changes. Additional failures exposed registration without a verified target and retained copies of new guarded commands. Tests now check registration, expiry, replay and cleanup while preserving legacy receipts. Finite checks covered 1,024 switch combinations (five accepted), 864 basket comparisons and 72 receipt histories. The exact cutoff has a pure boundary check. Invoking cleanup in tests does not establish day-long scheduler operation.
5. **Investigation.** A browse request for two portions previously returned single portions. Both policies now separate portions, option limits and ambiguous counts. Regression tests reject Gulab Jamun matched through a restaurant name containing “Biryani” and Rasmalai offered for Kadai Paneer. Eight requests across 3,000 dishes gave 24,000 classification checks with zero mismatches against their test expectations. Scripted HTTP responses exercised search, menu, verified choices, failure and bounded recovery through local MCP. These checks establish behavior for the tested inputs only.

## Baseline at d54f162

The rest of this record describes the original build. Task numbers here refer to the [archived plan](superpowers/plans/2026-12-21-twiggy-genie.md). Read the [review findings](genie-review-evidence.md) before interpreting the historical metrics.

Run on Windows with Node 24.16.0, npm 12.2.0 and PostgreSQL 16.11 before the initial Git import. The verified source fingerprint is SHA-256 15203414f853682659893260ac852a5df9731b1c5a3c9aeadbd43e8adc9a07f2. Hash the sorted relative paths with forward slashes, each followed by a zero byte and its file bytes, for server, scripts, web, tests, drizzle, package.json, package-lock.json, tsconfig.json, tsconfig.server.json, vite.config.ts and vitest.config.ts. Tests use a dedicated database called twiggy_test. No live endpoint was involved.

### Observed local checks

The final `npm test` run passed 41 tests in eight files. `npm run typecheck` and `npm run build` passed. The production build includes the React app and Express server. Each row groups test files by implementation stage.

| Plan stage | Test files | Observed result |
| --- | --- | --- |
| 1 | identity.test.ts | 2 passed. Signup, login, profile updates, coordinate reset, fresh owners for identical payloads, all four diets and credential separation. |
| 2 | catalogue.test.ts | 3 passed. Repeat and rejected imports, 120 restaurants, 3,000 dishes with 430 spice-zero records, witness filtering and ETA boundaries. |
| 3 | cart.test.ts | 4 passed. Retry and stale guards, cart preservation, cap repairs, same-name lines, restaurant switches, allergen rechecks, request size. |
| 4 | checkout.test.ts and orders.test.ts | 10 passed. Confirmed lock waits during concurrent profile, restaurant closure and draft changes. Repeated terminal reads stay non-cancellable. Competing previews, cumulative simulator timing, approval and destination checks through HTTP, unchanged total with changed prices, expiry while waiting and commit after the decision. |
| 5 | mcp.test.ts | 4 passed. Official SDK client, discovery, bearer isolation, invalid inputs, ordinary journey, concurrent placement, stale previews, high-value denial and owner-authorized approval via HTTP. |

### Genie and eval checks

- Task 6 passed 14 tests in `genie.test.ts`. Coverage includes edits, unavailable choices, combined limits, multiple exclusions, restaurant and dish matching, exact order identity, interrupted placement recovery, prompt replay after history rotation, and successful and interrupted simulated provider streams.
- `npm run test:browser` passed on installed Chrome. It drove signup, a delayed empty-cart response, destination review, ordinary checkout and cancellation, separate high-value replies, mobile width at 390 px, and the approval page. The GET created zero approvals. The signed-in POST created one. The server tests separately cover a foreign account, bearer-only denial and changed delivery address.
- Task 7 passed four tests in `evals.test.ts`. The [README](../README.md) reports the final offline run. All 40 original cases and both additional fixtures ran against the isolated database. These cases use deterministic interpretation and synthetic confirmation events.
- Two new concurrency tests initially failed to detect the wait because the transaction retained an earlier activity snapshot. A two-connection reproduction showed the lock wait while the activity view still missed it. The tests now observe ungranted locks directly. All eight checkout tests passed before the full rerun.
- After independent review, regression tests reproduced and verified fixes for dropped restrictions, silent substitutions, wrong-order cancellation, terminal cancellability, lost placement responses and replay of an earlier high-value event.

### Local client transcript

`npm run db:migrate`, `npm run db:seed` and `npm run smoke` used the local development database. The smoke script starts the Express application on an ephemeral loopback port and calls it with the official MCP TypeScript SDK 1.32.3. The eight-tool sequence needs no browser cookie or optional cart fields. It creates a fresh evaluator account and one cancelled simulated order. Observed output with credentials and order identifiers omitted by design

```text
POST /api/eval/token 200
search_restaurants, get_menu, add_to_cart, view_cart, update_cart, preview_order, place_order, track_order, cancel_order
restaurants 10
menu R001 25
D0001 total 343
revision 1
preview 343 37
placed / tracked / cancelled PLACED PLACED CANCELLED
```

### Scope of evidence

The [workflow proofs](workflow-proofs.md) are conditional design arguments. The [walkthrough](workflow-walkthrough.md) includes a bounded model and catalogue calculations. Document consistency checks do not exercise the application. Only the runs above establish the listed local results. The local SDK run does not establish Inspector, judge-specific or deployed compatibility.

The compiled server also passed the same SDK sequence on 127.0.0.1 port 3000 in offline mode. A real model, model-backed evals, live hosting, a live real-client run after idle and successful high-value checkout for an evaluator identity remain unverified. The external eval credential still gives only bearer authority.

Only the original Windows workspace uses an ignored PostgreSQL cluster at `.local/pg`. To check it after a reboot, run `pg_isready -h 127.0.0.1 -p 55673`. If stopped, restart it from that workspace with `pg_ctl -D .local/pg -l .local/postgres.log -o "-h 127.0.0.1 -p 55673" start`. For a fresh clone, follow the [local setup](../README.md#local-setup).
