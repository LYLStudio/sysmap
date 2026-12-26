#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ "$(uname -s)" != "Linux" ]]; then
  printf 'Build the portable bundle on Linux for the target architecture.\n' >&2
  exit 1
fi
web_dir="$root/services/topology-web"
api_dir="$root/services/collector-api"
output_dir="${OUTPUT_DIR:-$root/dist/portable}"
build_dir="$(mktemp -d)"
architecture="$(uname -m)"

cleanup() {
  rm -rf "$build_dir"
}
trap cleanup EXIT

npm --prefix "$web_dir" run build

uv --directory "$api_dir" run --extra dev pyinstaller \
  --noconfirm \
  --clean \
  --onedir \
  --name sysmap \
  --paths "$api_dir" \
  --distpath "$build_dir/dist" \
  --workpath "$build_dir/work" \
  --specpath "$build_dir/spec" \
  --add-data "$web_dir/dist:web" \
  --collect-all uvicorn \
  "$api_dir/app/__main__.py"

mkdir -p "$output_dir"
archive_name="sysmap-linux-$architecture.tar.gz"
bundle_name="sysmap-linux-$architecture"
mv "$build_dir/dist/sysmap" "$build_dir/dist/$bundle_name"
tar -C "$build_dir/dist" -czf "$build_dir/$archive_name" "$bundle_name"
mv -fT "$build_dir/$archive_name" "$output_dir/$archive_name"
printf 'Portable bundle created: %s\n' "$output_dir/$archive_name"
