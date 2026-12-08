# test-official — the engine on the official FHIRPath test suite

A baseline: what the engine does on every test of the official suite in `refs/fhirpath-tests`, kept so that
an engine change can be compared with it test by test. Nothing here runs in `./scripts/test.sh`; failing
official tests are a measurement, not a broken build.

```bash
bun tools/official-tests.ts                          # r5 suite, R5 model -> test-official/r5.r5.{json,md}
bun tools/official-tests.ts --model none             # the same without a model provider -> r5.none.*
bun tools/official-tests.ts --suite r4               # the R4 copy with the R4 model -> r4.r4.*
bun tools/official-tests/analyze.ts test-official/r5.r5.json   # -> r5.r5.analysis.{json,md}

# after an engine change: what moved, by test id (writes nothing in test-official/)
bun tools/official-tests.ts --out tmp/official --compare test-official/r5.r5.json
bun tools/official-tests.ts --only testIif6,testHasValue1    # a few tests, printed, no files written
```

A full run takes about 2.5 minutes. The first run downloads `hl7.fhir.r5.core` 5.0.0 into `tmp/.fhir-cache-r5`
(network to the FHIR package registry). Two runs give byte-identical reports.

## Files

| file | what |
|---|---|
| `r5.r5.json` | one row per test: `id` (name, or `name#2` for the second test with the same name), `group`, `expression`, `expected`, `got`, `gotError`, `errorStage`, `status` pass/fail/error/skip, `reason`; plus totals and the input-conversion issues |
| `r5.r5.md` | totals by group, skip reasons, inputs the JSON form does not carry faithfully |
| `r5.r5.analysis.{json,md}` | failures by cause; the Boolean-logic yardstick; the old copy (`spec/fhirpathlab-tests`) against the fresh suite; `test-expectation-differences.json` against the fresh suite |
| `r5.none.*` | the r5 suite without a model provider |
| `r4.r4.*`, `r4.r4.analysis.*` | the R4 copy of the suite with `hl7.fhir.r4.core` 4.0.1 |

`r5.r5` is the honest number: the suite's resources are R5 (the R5 copy is the source of truth), and without a
model `is`/`as`/`ofType`, choice elements and FHIR primitive types cannot work. With the R4 model the r5 suite
gives the same result except one test (`testContainedId`: `contained.id` is a FHIR `string` in R4 and an `id` in R5).

## How a test runs

1. **Input.** `inputfile` names a file in `refs/fhirpath-tests/<v>/input`. JSON is used as is. FHIR XML is converted
   by `tools/official-tests/fhir-xml.ts`, driven by the StructureDefinitions of the core package (R5 for r5, R4 for
   r4): cardinality decides arrays, the element type decides boolean/integer/decimal/string, primitive `id` and
   `extension` go to `_field` aligned with the values, `xhtml` stays a string, `contained`/`resource` are converted as
   resources, `contentReference` is followed. Tested on its own in `test/official-tests-converter.test.ts`, and compared
   with the JSON twins of fhirpath.js (`HL7/fhirpath.js test/resources/r5`): the same except whitespace inside xhtml
   and strings. Not converted: `ccda.xml` (a CDA document, its 3 tests are mode=cda and skipped anyway). Not faithful:
   decimals that JSON numbers cannot hold — `1e999999999` becomes Infinity, `1e-999999999` becomes 0, `9.5e2` loses its
   precision (both in XML and in JSON inputs); listed in the `.md` and counted as cause `converter-input`.
2. **context / contextType.** `context="Observation.effective"` is evaluated on the resource first and the test runs on its
   result, with `%context` and `$this` set to it. `contextType` (`Period`, `Period|Timing`) becomes the static input type
   of the analysis — a union for `A|B`.
3. **parse → analyze → evaluate**, as `Interpreter.evaluateExpression` does, but stage by stage so that the stage of an
   error is known, and with the result boxes kept so that the type of each item is known. In a child process, 20 s per
   test, 5 s for the `hacker` group; a timeout, out of memory, stack overflow or a too long string are one outcome
   ("resource exhaustion") because which comes first depends on the machine.

## How the result is judged

- `invalid="syntax|semantic|execution|true"`: any error passes; the row says if the engine failed at another stage
  than the suite names (parse = syntax, analyze = semantic, evaluate = execution). A result is a fail.
- `hacker` group: as its description says, an engine that answers within its limits passes too, so a result for
  `invalid="execution"` passes there (the answer is not given and not checked); resource exhaustion fails.
- Otherwise the outputs are compared item by item, in order (`ordered="false"`: as a bag). An error is status `error`.
- **Value**: integer and decimal by numeric value (`1.0` = `1`; the suite's trailing zeros are not checked — the engine
  keeps no decimal precision); Quantity by value and unit; date/dateTime/time by the `@…` literal text; everything else
  by text.
- **Type**: `boolean integer decimal string date dateTime time Quantity` must match the FHIRPath type the engine attaches
  (Boolean, Integer, …); `code` and `id` also check the FHIR type when the engine knows it. When the engine attaches no
  type (`Any`, e.g. after `defineVariable` or on a Quantity's `.unit`) only the value is compared — such rows can pass
  on value alone.
- `predicate="true"`: the result is turned into a Boolean first (empty → false, one Boolean → itself, otherwise true).
- **Skipped, with the reason in the row**: `mode="custom"` and every test in a custom group (functions of the HL7 Java
  engine), `mode="cda"`, `mode="tx"` (terminology server). `mode="strict"`, `element`, `lenient/polymorphics`, `html`,
  `semantic` are run: the engine has no mode switch, so it runs them as it is.
- Not checked: the static warnings of `tests-fhir-r5-warnings.xml`, `skipStaticCheck` (one test), `version`.

## Counts

The r5 file has 1921 live `<test>` elements and 1919 distinct names. Counting `<test name="` in the raw text gives
1920 (1918 distinct): it counts `testMatchesUnicodeCharacters`, which is inside a comment, and misses `testPolymorphicsC`
and `testPolymorphicsD`, whose first attribute is `mode`; 1920 − 1 + 2 = 1921. A second commented-out test (nameless,
in the `testDollarResource` comment) is not run either. `testDiv7` and
`testDiv8` appear twice in the group `testDiv` with different expressions; the second ones are
`testDiv7#2` and `testDiv8#2` in the report. 51 tests are in the `<hacker>` wrapper. The r4 file has 1757 tests.
