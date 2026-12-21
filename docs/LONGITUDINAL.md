# Digital evolution tracking (longitudinal model)

**Status: data model prepared in Phase 1.1; comparison and scheduled monitoring are NOT implemented.**

## What Phase 1.1 guarantees
* Every assessment is a new research run; earlier runs are never overwritten (`previousRunId` links them).
* Each run records: organization ID, run ID, research date, `methodologyVersion`, capability `taxonomy.version`
  (with hash), evidence, sources, hypotheses, verification status, coverage per category, query plan and limitations.
* Runs are sealed at completion: `integrity.researchOutput` (SHA-256) and a write-once snapshot under
  `snapshots/{orgId}/{runId}.json`. Historical 1.0 runs are read-only and keep their original format.
* Evidence and sources carry stable `fingerprint`s (canonical URL + normalized quote / canonical URL) so a
  future comparison can match the same observation across runs.

## Future comparison categories
A comparison of run B (later) with run A (earlier) of the same organization would classify items as:

| Category | Basis |
|---|---|
| Newly discovered information | Fingerprint in B, not in A, and the source was **not** covered by A |
| Newly documented capabilities | Admitted evidence in B for a capability with no admitted evidence in A, with a source dated after A |
| Confirmed organizational changes | Only after human review: evidence in both runs showing a change, confirmed by a reviewer |
| Changed organizational claims | Same source/topic, different quote content |
| Previously observed information no longer publicly accessible | Source in A whose retrieval in B failed or whose quote is gone |
| Unchanged evidence-supported findings | Same fingerprint admitted in both runs |
| Unresolved information gaps | Categories whose coverage is incomplete or without admitted evidence in both runs |

## Governance rules (binding for any future implementation)
1. New evidence does not automatically prove progress.
2. Missing evidence does not prove that a capability has disappeared.
3. Differences caused by coverage, source availability or methodology (different `methodologyVersion`,
   `taxonomy.hash`, query plan or coverage status) must not be presented as organizational changes; they are
   reported as comparability limitations.
4. An actual development is only stated with evidence **and** human review.
5. No scores, rankings or maturity trends are derived from the comparison.

## Comparability checks to run before any comparison
Same organization; both runs sealed; integrity hash re-verified against the snapshot; methodology and
taxonomy versions equal (or differences listed); per-category coverage of both runs reported side by side.
