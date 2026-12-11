# ADR-021: Seven gaps against the official suite, closed by the text of the specification

## Status

Accepted

## Context

The baseline of 0.2.2 on the official suite (R5 with the model) was 1441 pass / 265 fail / 67 error /
148 skip. Seven groups of failures had one small cause each and a direct sentence in the specification.
The rule of ADR-020 applies: the text decides; where a test or a reference engine disagrees, the
difference is listed here.

## Decision

1. **`type()`** returns the reflection structure `{namespace, name, baseType}`: `System.X` /
   `System.Any` for system values, `FHIR.x` with the base type from the model. Without a model a value
   of unknown type gives empty ("If the input collection is empty, or access to type information is
   unavailable, the result is empty"); a resource is named by `resourceType`.
2. **`comparable(other)`**: "both have values, and the units are the same …, or the codes are comparable
   within that system. If either or both inputs are empty, or either input is not a single Quantity
   value, the result is empty". A number converts to a Quantity with unit `'1'`.
3. **Qualified type names**: `as()`, `ofType()` and the `as` operator accept `FHIR.string` and
   `System.String`, with the rules of `is`. Type names are case sensitive: `is(FHIR.String)` on a FHIR
   string is false. An unknown qualified name is an error (FP6005 `Unknown type: …`): "If the identifier
   cannot be resolved to a valid type identifier, the evaluator will throw an error".
4. **Result type of arithmetic**: `*` — "the same as the input datatype (after any implicit
   conversions)"; `/` — "always either Decimal or Quantity"; `+` and `-` no longer turn `1.5 + 1.5`
   into an Integer.
5. **`lowBoundary()` / `highBoundary()` of a number** return a Decimal (the function is defined for
   Decimal, an Integer converts implicitly).
6. **Equality of values of different types**: `=` is false and `!=` is true when no implicit conversion
   joins the two types (`1 = 'a'`, `true = 'true'`, `1 = @2020`): "they must be of the same type (or be
   implicitly convertible to the same type)". Left as before (empty): number against Quantity, string
   against a date/time value (without a model a FHIR date is read as a string), a Quantity or number
   against a complex value, incommensurable units, partial dates.
7. **`%resource` and `%rootResource`** are accepted by the analyzer when the caller passes no such
   variable: the runtime always defines them.

## Consequences

### Positive

- Official suite R5 with the model: 1441 → 1489 pass; 52 tests started to pass.
- No expectation in the project's own tests was changed.

### Negative

- Behaviour changes for callers: `=` / `!=` across types (false / true instead of empty);
  `is(FHIR.String)` false; an error on an unknown qualified type name; `4 / 2` is a Decimal (same value).
- Four official tests that expect an error went from pass to fail. They used to pass for a wrong reason
  (the analyzer rejected `%resource`): `isGuardOrOtherImpliesBad`, `isGuardOrOtherImpliesNoParensBad`,
  `isGuardOrInnerImpliesBad` (need a static narrowing check) and `testHackerCollectionDescendants`
  (needs an execution limit).

### Differences from tests and reference engines

- `testResultTypes19` expects `(5.5 div 2) is Integer` to be true; the text says the result type follows
  the input; Java and .NET answer false. Not changed.
- `true = 'true'`: Java true, .NET false; the text gives false.
- `(2 * 3) is Integer`, `(5 / 2) is Decimal`: Java false, .NET true; the text gives true.

## Alternatives Considered

- Keep empty for equality across types: contradicts the text and both reference engines on `1 = 'a'`.
- Accept any casing of type names (`FHIR.String`): the specification names are case sensitive.
