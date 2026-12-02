#!/usr/bin/env bash
# Licence scan: every production dependency (the packages that can ship in dist/), name, version, licence.
# Usage: bash dev/licence-scan.sh   (run after npm install; prints a TSV and fails on a non-permissive licence)
set -euo pipefail
cd "$(dirname "$0")/.."
npm ls --omit=dev --all --parseable 2>/dev/null | tail -n +2 | while read -r d; do
  node -e "const p=require('$d/package.json');const l=typeof p.license==='object'?p.license.type:p.license;console.log([p.name,p.version,l||'UNKNOWN'].join('\t'))"
done | sort -u > "${TMPDIR:-/tmp}/turncoat-licences.tsv"
cat "${TMPDIR:-/tmp}/turncoat-licences.tsv"
if grep -vP '\t(MIT|ISC|0BSD|BSD-2-Clause|BSD-3-Clause|Apache-2\.0|\(Apache-2\.0 AND BSD-3-Clause\))$' "${TMPDIR:-/tmp}/turncoat-licences.tsv"; then
  echo "non-permissive or unknown licence above" >&2; exit 1
fi
