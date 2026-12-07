#!/bin/bash
# Refresh ./refs: the FHIRPath specification source and the official test suite, copied from upstream.
#
#   ./scripts/update-refs.sh                         latest master of both repositories
#   SPEC_REF=3.1.0-ballot ./scripts/update-refs.sh   a tag, a branch or a commit of HL7/FHIRPath
#   TESTS_REF=<sha> ./scripts/update-refs.sh         the same for FHIR/fhir-test-cases
#
# Everything under refs/fhirpath-spec and refs/fhirpath-tests is replaced, refs/SOURCES.md is rewritten
# with the commits that were copied. refs/README.md is written by hand and is not touched.
# Then spec/sections and spec/sections-meta are rebuilt from the new index.md (scripts/build-spec-sections.ts).
# Review the result with `git diff --stat refs spec` and commit it.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REFS="$ROOT/refs"
SPEC_URL="https://github.com/HL7/FHIRPath.git"
TESTS_URL="https://github.com/FHIR/fhir-test-cases.git"
SPEC_REF="${SPEC_REF:-master}"
TESTS_REF="${TESTS_REF:-master}"
TEST_VERSIONS="r4 r5"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# fetch <url> <ref> <dir> <sparse dir>...   one commit, only the listed directories (and the files above them)
fetch() {
  local url="$1" ref="$2" dir="$3"
  shift 3
  git init -q "$dir"
  git -C "$dir" remote add origin "$url"
  git -C "$dir" sparse-checkout set "$@"
  git -C "$dir" fetch -q --depth 1 --filter=blob:none origin "$ref"
  git -C "$dir" checkout -q FETCH_HEAD
}

need() {
  if [ ! -f "$1" ]; then
    echo "update-refs: expected upstream file is missing: ${1#$TMP/}" >&2
    exit 1
  fi
}

echo "HL7/FHIRPath @ $SPEC_REF"
fetch "$SPEC_URL" "$SPEC_REF" "$TMP/spec" input

echo "FHIR/fhir-test-cases @ $TESTS_REF"
sparse=""
for v in $TEST_VERSIONS; do sparse="$sparse $v/fhirpath"; done
# shellcheck disable=SC2086
fetch "$TESTS_URL" "$TESTS_REF" "$TMP/tests" $sparse

# --- specification -----------------------------------------------------------------------------------
rm -rf "$REFS/fhirpath-spec"
mkdir -p "$REFS/fhirpath-spec"
need "$TMP/spec/input/pages/index.md"
cp "$TMP/spec"/input/pages/*.md "$REFS/fhirpath-spec/"
for f in input/images/fhirpath.g4 input/images/modelinfo.xsd functions.json operations.json functions-review.md operations-review.md; do
  need "$TMP/spec/$f"
  cp "$TMP/spec/$f" "$REFS/fhirpath-spec/"
done

# --- tests -------------------------------------------------------------------------------------------
rm -rf "$REFS/fhirpath-tests"
need "$TMP/tests/LICENSE.txt"
mkdir -p "$REFS/fhirpath-tests"
cp "$TMP/tests/LICENSE.txt" "$REFS/fhirpath-tests/LICENSE.txt"
counts=""
for v in $TEST_VERSIONS; do
  suite="$TMP/tests/$v/fhirpath/tests-fhir-$v.xml"
  need "$suite"
  mkdir -p "$REFS/fhirpath-tests/$v/input"
  cp "$TMP/tests/$v/fhirpath"/* "$REFS/fhirpath-tests/$v/"
  # the resources the suite evaluates against: every inputfile="…" it names
  for f in $(grep -o 'inputfile="[^"]*"' "$suite" | sed 's/^inputfile="//; s/"$//' | sort -u); do
    need "$TMP/tests/$v/$f"
    cp "$TMP/tests/$v/$f" "$REFS/fhirpath-tests/$v/input/"
  done
  tests="$(grep -c '<test ' "$suite" || true)"
  inputs="$(ls "$REFS/fhirpath-tests/$v/input" | wc -l | tr -d ' ')"
  counts="$counts| \`fhirpath-tests/$v/tests-fhir-$v.xml\` | $tests tests, $inputs input files |
"
done

# --- what was copied ---------------------------------------------------------------------------------
describe() { git -C "$1" log -1 --format='%H | %cd' --date=short; }
spec_version="$(sed -n 's/.*<version value="\([^"]*\)".*/\1/p' "$TMP/spec/input/resources/ig.xml" | head -1)"

cat > "$REFS/SOURCES.md" <<EOF
# Sources of ./refs

Written by \`scripts/update-refs.sh\`. Do not edit by hand.

| Directory | Repository | Asked for | Commit | Commit date |
|---|---|---|---|---|
| \`fhirpath-spec/\` | $SPEC_URL | \`$SPEC_REF\` | $(describe "$TMP/spec") |
| \`fhirpath-tests/\` | $TESTS_URL | \`$TESTS_REF\` | $(describe "$TMP/tests") |

Specification version in \`input/resources/ig.xml\`: \`${spec_version:-unknown}\`

| File | Size |
|---|---|
$counts
EOF

echo
cat "$REFS/SOURCES.md"

echo
bun "$ROOT/scripts/build-spec-sections.ts"
echo "Done. Review with: git status --short refs spec && git diff --stat refs spec"
