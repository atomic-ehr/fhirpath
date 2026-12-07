# refs — upstream reference material

Copies of what the FHIRPath community publishes, kept next to the code so that a question
"what is the right behaviour?" can be answered from the repository. Nothing here is built, tested
or published: `package.json` ships only `dist` and `src`.

Do not edit these files. They are replaced as a whole by `scripts/update-refs.sh`.
`SOURCES.md` says which upstream commits the current copy comes from.

## What is here

| Path | What | Upstream |
|---|---|---|
| `fhirpath-spec/index.md` | The specification text, current editors' draft (the source of https://build.fhir.org/ig/HL7/FHIRPath/) | `HL7/FHIRPath`, `input/pages/` |
| `fhirpath-spec/changes.md`, `appendices.md`, `grammar.md`, `tests.md`, `conformance.md` | The other pages of the specification | same |
| `fhirpath-spec/fhirpath.g4` | The official ANTLR grammar | `input/images/fhirpath.g4` |
| `fhirpath-spec/modelinfo.xsd` | Schema of the model information | `input/images/modelinfo.xsd` |
| `fhirpath-spec/functions.json`, `operations.json` | Machine-readable list of functions and operators: arguments, return type, result on empty input, error on several items | repository root |
| `fhirpath-spec/functions-review.md`, `operations-review.md` | The editors' review of those lists against the normative N1 text | repository root |
| `fhirpath-tests/r5/tests-fhir-r5.xml` | The official test suite. The header of the file says this R5 copy is the source of truth | `FHIR/fhir-test-cases`, `r5/fhirpath/` |
| `fhirpath-tests/r4/tests-fhir-r4.xml` | The R4 copy of the suite | `r4/fhirpath/` |
| `fhirpath-tests/<v>/tests-fhir-<v>-warnings.xml` | Static type warnings each test is expected to produce | same |
| `fhirpath-tests/r5/testSchema.xsd` | Schema of the test files | same |
| `fhirpath-tests/<v>/input/` | Every resource the suite names in `inputfile="…"` | `r4/`, `r5/` |
| `fhirpath-tests/LICENSE.txt` | Apache License 2.0 of `FHIR/fhir-test-cases` | repository root |

## How to update

```bash
./scripts/update-refs.sh                         # latest master of both repositories
git status --short refs && git diff --stat refs  # see what moved
git add refs && git commit -m "refs: update FHIRPath spec and tests"
```

A published version instead of the editors' draft — any tag, branch or commit works:

```bash
SPEC_REF=STU3 ./scripts/update-refs.sh           # 3.0.0, the current published version
SPEC_REF=N1 ./scripts/update-refs.sh             # 2.0.0, the normative release
TESTS_REF=<commit> ./scripts/update-refs.sh      # pin the test suite
```

The script needs `git` and network access to github.com. It downloads one commit of each repository
with only the directories it copies, replaces `refs/fhirpath-spec` and `refs/fhirpath-tests`, and
rewrites `SOURCES.md`. It stops with an error if an expected upstream file is gone (upstream moved
it) instead of leaving a half-updated copy silently — but the old directory is already removed at
that point, so restore with `git checkout refs` and fix the path in the script.

## Relation to ./spec

`./spec` holds an older copy that the repository tools read (`tools/spec.ts` searches
`spec/sections`, `tools/compare-xml-expectations.ts` reads `spec/fhirpathlab-tests`). It is not
updated by this script. When the two disagree, `refs` is the newer one.

## Running the suite on the engine

`bun tools/official-tests.ts` runs `fhirpath-tests/r5/tests-fhir-r5.xml` directly on the engine (inputs converted from
FHIR XML with the R5 type model) and writes a report per test to `test-official/`. The committed reports are the
baseline to compare an engine change with: `bun tools/official-tests.ts --out tmp/official --compare test-official/r5.r5.json`.
How tests are run and judged: `test-official/README.md`. After `./scripts/update-refs.sh`, regenerate the baseline.
