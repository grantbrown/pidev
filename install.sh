#!/usr/bin/env bash
#
# install.sh — update and install all pi extensions in this meta-repository.
#
# 1. Initializes any uninitialized git submodules.
# 2. Pulls the latest changes for every submodule from its remote tracking
#    branch (equivalent to `git submodule update --remote --merge`).
# 3. Installs each submodule as a pi package via `pi install <path>`.
#    `pi install` is idempotent: re-running this script updates the source
#    in place rather than duplicating the settings entry.
#
# Usage:
#   ./install.sh          # install globally (user settings)
#   ./install.sh --local  # install project-locally (.pi/settings.json)

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

# Optional flags forwarded to `pi install` (e.g. --local).
PI_INSTALL_ARGS=()
for arg in "$@"; do
	case "$arg" in
		-l|--local) PI_INSTALL_ARGS+=(--local) ;;
		*)
			echo "install.sh: unknown option '$arg' (supported: -l, --local)" >&2
			exit 2
			;;
	esac
done

command -v git >/dev/null 2>&1 || { echo "install.sh: git is required but not found in PATH" >&2; exit 1; }
command -v pi >/dev/null 2>&1 || { echo "install.sh: pi is required but not found in PATH" >&2; exit 1; }

# Collect submodule paths from .gitmodules (order-stable, skips nothing).
if [[ ! -f .gitmodules ]]; then
	echo "install.sh: no .gitmodules found; nothing to do" >&2
	exit 1
fi

mapfile -t SUBMODULE_PATHS < <(git config --file .gitmodules --get-regexp '\.path$' | awk '{print $2}')

if [[ ${#SUBMODULE_PATHS[@]} -eq 0 ]]; then
	echo "install.sh: no submodules defined in .gitmodules; nothing to do" >&2
	exit 1
fi

echo "==> Initializing submodules"
git submodule update --init --recursive

echo "==> Pulling latest changes for all submodules"
git submodule update --remote --merge --recursive

for path in "${SUBMODULE_PATHS[@]}"; do
	if [[ ! -d "$path" ]]; then
		echo "install.sh: submodule path '$path' does not exist; skipping" >&2
		continue
	fi
	if [[ ! -f "$path/package.json" ]]; then
		echo "install.sh: '$path' has no package.json; skipping (not a pi package?)" >&2
		continue
	fi

	echo "==> Installing $path"
	pi install "./$path" "${PI_INSTALL_ARGS[@]}"
done

echo "==> Done. Installed extensions:"
pi list
