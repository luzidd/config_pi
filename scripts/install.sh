#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
target="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
dry_run=false

usage() {
  cat <<'EOF'
Usage: scripts/install.sh [--dry-run] [--target DIRECTORY]

Copy tracked Pi configuration into the agent directory. Existing files that
would change are backed up under a timestamped sibling directory.
EOF
}

while (($#)); do
  case "$1" in
    --dry-run)
      dry_run=true
      shift
      ;;
    --target)
      if (($# < 2)); then
        echo "error: --target requires a directory" >&2
        exit 2
      fi
      target="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$(git -C "$repo_root" rev-parse --show-toplevel 2>/dev/null)" != "$repo_root" ]]; then
  echo "error: install from a Git checkout of this repository" >&2
  exit 1
fi

case "$target" in
  "~") target="$HOME" ;;
  "~/"*) target="$HOME/${target#\~/}" ;;
esac

stamp="$(date +%Y%m%dT%H%M%S)-$$"
backup_root="${target}.backups/$stamp"
installed=0
backed_up=0
listed_paths=()

ensure_dir() {
  local directory="$1"
  if $dry_run; then
    printf '[dry-run] mkdir -p %q\n' "$directory"
  else
    mkdir -p -- "$directory"
  fi
}

install_file() {
  local source="$1"
  local relative="$2"
  local destination="$target/$relative"
  local backup="$backup_root/$relative"

  if [[ -d "$destination" && ! -L "$destination" ]]; then
    echo "error: destination is a directory: $destination" >&2
    exit 1
  fi

  if [[ -f "$destination" && ! -L "$destination" ]] && cmp -s -- "$source" "$destination"; then
    printf 'installing: %s | unchanged\n' "$relative"
    return
  fi

  if [[ -e "$destination" || -L "$destination" ]]; then
    if $dry_run; then
      printf '[dry-run] backup %s -> %s\n' "$destination" "$backup"
    else
      mkdir -p -- "$(dirname -- "$backup")"
      chmod 700 -- "$backup_root"
      cp -a -- "$destination" "$backup"
    fi
    backed_up=$((backed_up + 1))
  fi

  if $dry_run; then
    printf 'installing: %s | would install\n' "$relative"
  else
    mkdir -p -- "$(dirname -- "$destination")"
    if [[ -L "$destination" ]]; then
      rm -- "$destination"
    fi
    cp -p -- "$source" "$destination"
    printf 'installing: %s | installed\n' "$relative"
  fi
  listed_paths+=("$relative")
  installed=$((installed + 1))
}

install_config() {
  local name="$1"
  local source="$2"
  local destination="$target/$name.json"
  local result
  local existed=false
  [[ -e "$destination" ]] && existed=true
  if $dry_run; then
    result="$(node "$repo_root/scripts/merge-settings.mjs" plan "$source" "$destination" "$backup_root" "$name")"
  else
    result="$(node "$repo_root/scripts/merge-settings.mjs" apply "$source" "$destination" "$backup_root" "$name")"
  fi
  if [[ "$result" == "unchanged" ]]; then
    printf 'installing: %s.json | unchanged\n' "$name"
    return
  fi
  if $existed; then
    backed_up=$((backed_up + 1))
    if $dry_run; then
      printf '[dry-run] backup %s -> %s\n' "$destination" "$backup_root/$name.json"
    fi
  fi
  if $dry_run; then
    printf 'installing: %s.json | would install (merge %s)\n' "$name" "${result#merge }"
  else
    printf 'installing: %s.json | installed (merge %s)\n' "$name" "${result#merge }"
  fi
  listed_paths+=("$name.json")
  installed=$((installed + 1))
}

install_tree() {
  local source_root="$1"
  local target_prefix="$2"
  local tracked source relative

  ensure_dir "$target/$target_prefix"
  while IFS= read -r -d '' tracked; do
    relative="${tracked#"$source_root/"}"
    [[ "$(basename -- "$relative")" == ".gitkeep" ]] && continue
    source="$repo_root/$tracked"
    [[ -f "$source" && ! -L "$source" ]] || continue
    if [[ -n "$target_prefix" ]]; then
      install_file "$source" "$target_prefix/$relative"
    else
      install_file "$source" "$relative"
    fi
  done < <(git -C "$repo_root" ls-files -z -- "$source_root/")
}

# Required standalone sources are validated uniformly, including in dry runs.
required_files=(
  contents/AGENTS.md/default.md
  contents/settings.json
  contents/mcp.json
  contents/mcp-adapter.json
  contents/todo.json
  contents/system-append-defaults.json
)
for source in "${required_files[@]}"; do
  if [[ ! -f "$repo_root/$source" || -L "$repo_root/$source" ]]; then
    echo "error: required source must be a regular file (not a symlink): $source" >&2
    exit 1
  fi
done
# Validate source and destination configuration before installing anything else.
for name in settings mcp mcp-adapter; do
  node "$repo_root/scripts/merge-settings.mjs" plan \
    "$repo_root/contents/$name.json" "$target/$name.json" "$backup_root" "$name" >/dev/null
done

install_file "$repo_root/contents/AGENTS.md/default.md" "AGENTS.md"
install_config settings "$repo_root/contents/settings.json"
install_config mcp "$repo_root/contents/mcp.json"
install_config mcp-adapter "$repo_root/contents/mcp-adapter.json"
install_file "$repo_root/contents/todo.json" "todo.json"
install_tree contents/extensions "extensions"
install_tree contents/prompts "prompts"
install_tree contents/skills "skills"
install_tree contents/system-appends "system-appends"
install_file "$repo_root/contents/system-append-defaults.json" "system-append-defaults.json"

if ((${#listed_paths[@]})); then
  if $dry_run; then
    printf 'files to install:\n'
  else
    printf 'installed files:\n'
  fi
  for path in "${listed_paths[@]}"; do
    printf '  - %s\n' "$path"
  done
fi
printf '%s: %d file(s) installed, %d backup(s) created\n' \
  "$($dry_run && printf 'preview' || printf 'done')" "$installed" "$backed_up"
if ((backed_up > 0)); then
  printf 'backups: %s\n' "$backup_root"
fi

# Discover patch guides without executing package mutations or guessing state.
patch_guides=()
while IFS= read -r -d '' guide; do
  [[ -f "$repo_root/$guide" && ! -L "$repo_root/$guide" ]] || continue
  patch_guides+=("$guide")
done < <(git -C "$repo_root" ls-files -z -- 'patches/*/README.md')
if ((${#patch_guides[@]})); then
  printf '\nPackage patches require separate review/application; this installer does not apply them.\n'
  printf 'Patch state was not checked. Read each guide for check/apply commands:\n'
  for guide in "${patch_guides[@]}"; do
    printf '  - %s: %s\n' "$(basename -- "$(dirname -- "$guide")")" "$repo_root/$guide"
  done
fi
