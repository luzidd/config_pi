#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

first_extension="$(find contents/extensions -type f -name '*.ts' -print -quit)"
if [[ -z "$first_extension" ]]; then
  echo "No TypeScript extensions to check."
  exit 0
fi

exec tsc --project tsconfig.json
