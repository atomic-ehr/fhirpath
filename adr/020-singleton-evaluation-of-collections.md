# ADR-020: Singleton evaluation of collections

## Status

Proposed

## Date

2026-12

## Context

FHIRPath, "Singleton Evaluation of Collections" (same text in 2.0.0, 3.0.0 and the 3.1.0 ballot):

```
IF the collection contains a single node AND the node's value can be implicitly converted to the expected input type THEN
  The collection evaluates to the value of that single node
ELSE IF the collection contains a single node AND the expected input type is Boolean THEN
  The collection evaluates to true
ELSE IF the collection is empty THEN
  The collection evaluates to an empty collection
ELSE
  The evaluation will end and signal an error to the calling environment
```

The engine did three other things instead, depending on the place:

| Case | Before |
|---|---|
| several items as an operand of `+`, `>`, `<` … without type information | took the first item: `name.given + 'x'` gave `['Peterx']` |
| several items under unary `-`, `is`, `as` | mapped or answered for the first item: `-(1 | 2)` gave `[-1, -2]`, `(1 | 2) is Integer` gave `[true]` |
| one non-Boolean item as the criteria of `where()`, `all()`, `exists()` | counted as false: `name.where(family)` gave `[]` |
| an element typed 0..* where one item is expected, with a model provider | rejected before evaluation with an analysis error, also when the data held one item |

A validator that treats an empty result of an invariant as a violation gets false errors from the
first three, and cannot evaluate valid expressions because of the fourth.

## Decision

Follow the text.

1. **Several items where one is expected end the evaluation with an error**, `FHIRPathError` code
   `FP2003` (`SINGLETON_REQUIRED`).
   - Operators whose every signature takes one item on a side: `+ - * / div mod`, `> < >= <=`,
     the left side of `in`, the right side of `contains`, `&`, `is`, `as`, unary `+` and `-`.
     One check in `Interpreter.requireSingletonOperands`, driven by the operator signatures.
     Sources: Math, "If there is more than one item, or incompatible items, the evaluation of the
     expression will end and signal an error"; Comparison, "the evaluator will throw an error if either
     collection has more than one item"; `is` / `as`, "If the input collections contains more than one
     item, the evaluator will throw an error"; `in`, "If the left operand has multiple items, an
     exception is thrown".
   - Functions: `toDate`, `toDateTime`, `toTime`, `convertsToDate`, `convertsToDateTime`,
     `convertsToTime` and `is()` did not signal it and now do.
   - The 34 places that reported it as `FP6005` (invalid operation) now carry `FP2003`. Message texts
     are unchanged.
2. **An empty operand is checked first.** `{} + (1 | 2)` and `(1 | 2) > {}` are empty: "the math
   operators will return an empty collection if one or both of the operands are empty".
3. **One item where a Boolean is expected evaluates to true** unless it is a Boolean: operands of
   `and`, `or`, `xor`, `implies`, the criterion of `iif()`, and the criteria of `where()`, `all()`,
   `exists()` (`where`: "If the result of evaluating the condition is other than a single boolean
   value, the evaluation will end and signal an error ..., consistent with singleton evaluation of
   collections behavior"). Nothing converts to Boolean implicitly, so `0` and `'false'` are true too.
   One helper, `booleanOperand()`.
4. **The analyzer warns, it does not reject**, when an operand or a function input is typed as a
   collection where one item is expected: warning `FP7003` (`COLLECTION_AS_SINGLETON`). Wrong types
   stay errors. "Type safety and strict evaluation" makes compile-time strictness optional and says
   "the default run-time behavior of a compliant FHIRPath implementation SHOULD be weakly typed".

`=`, `!=`, `~`, `!~`, `|`, the right side of `in` and the left side of `contains` take collections
and are not affected. `allTrue()` / `anyTrue()` with non-Boolean items: the text says nothing, not
changed.

## Consequences

### Positive

- An expression never silently answers for the first of several items.
- `Patient.telecom.value + 'x'` evaluates with a model provider when there is one telecom.
- A caller can tell "several items" from other failures by one code, `FP2003`.

### Negative

- Behaviour changes for existing callers: expressions that relied on "first item" or on `where(x)`
  meaning `where(x = true)` now fail or answer differently. This needs a minor version, not a patch.
- Stricter than both reference engines in two places: `as` on a collection returns the items in HAPI
  and Firely (and in FHIRPath STU1), `is` on a collection answers `false` in HAPI. FHIR R4 invariants
  written for STU1 use `as()` on collections (`dom-3`); a validator has to rewrite `as(` to `ofType(`.
- `evaluate()` no longer throws for what is now a warning; a caller that wants strict compile-time
  checks reads `analyze().diagnostics` for `FP7003`.

### Existing test expectations changed

| File | Test | Before | After | Why |
|---|---|---|---|---|
| `test-cases/operations/utility/iif.json` | two tests with a non-Boolean criterion | `[]` | `['true-result']` | spec example `iif(0, 'true', 'false') // returns 'true'` |
| `test-cases/misc/from-zulip-xml.json` | `from-zulip-1`: `(true and 'foo').empty()` | `[true]` | `[false]` | `true and 'foo'` is `true`, not empty: one non-Boolean item is true |
| `test-cases/operations/utility/{dateOf,dayOf,hourOf,millisecondOf,minuteOf,monthOf,secondOf,timeOf,timezoneOffsetOf,yearOf}.json` | `… on multiple items throws error` | analysis error `FP3006` | evaluation error `FP2003` | same failure, reported where the text puts it |
| `test-cases/operations/string/{replace,contains}.json` | `multiple input items throws error` | phase `analyze` | phase `evaluate` | same |
| `test-cases/operations/type-operators/is.json`, `polymorphism.json`, `test/interpreter/type-operations.test.ts`, `test/analyzer/empty-propagation.test.ts` | `is` with an empty left operand (`(1 | 2).where(false) is String`, `Observation.issued is instant`, `{} is String`) | `[]` | `[false]` | text of the `is` operator: "In all other cases this operator returns `false`" (Jira FHIR-25189, Published). The official `testPolymorphismIsA3` and `testResultTypes77`–`79` still expect empty, as do HAPI and Firely. The `is()` function is left as it was (empty on empty input): its section does not say |
| `test-cases/operations/membership/in.json` | `testIn5` | analysis error by message | evaluation error `FP2003` | official suite: `invalid="execution"` |
| `test-cases/operations/existence/anyFalse.json` | two spec examples | `Observation.select(component.value.value > 90)` | `Observation.component.select(value.value > 90)` | the old form compared three values with one; the specification example is `component.select(value > 90 'mm[Hg]')` |
| `test-cases/operations/type-operators/as.json` | `as - multiple resources cast to supertype` | both resources | error `FP2003` | `as`: "If there is more than one item in the input collection, the evaluator will throw an error" |
| `test/analyzer.test.ts`, `test/analyzer/singleton-error.test.ts` | collection where a singleton is expected | analysis error | warning `FP7003` + evaluation error | decision 4 |
| `test-cases/operations/existence/hasValue.json`, `test/operations/hasValue.test.ts` | primitive with extensions only | `[]` | `[false]` | FHIR build `hasValue()` text (Jira FHIR-41458, FHIR-53811) |

## Alternatives Considered

- **Follow the reference engines where they are softer** (`as` returns the items, `where(x)` with
  several items is true in Firely). Rejected: the engines disagree with each other and with the text;
  the project rule is that the text decides and disagreements are reported.
- **Keep the analysis error and add an option to relax it.** Rejected: the default would still refuse
  expressions that are valid on the data, and the specification makes strictness the opt-in.
- **A check inside every operator.** Rejected: one check driven by the signatures cannot be forgotten
  when an operator is added.
