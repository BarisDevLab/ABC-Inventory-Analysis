#!/usr/bin/env bash
# Regenerate the local browser-source archive from the pinned upstream npm release.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
tmp="$(mktemp -d)"
trap 'rm -rf -- "$tmp"' EXIT
url=https://registry.npmjs.org/exceljs/-/exceljs-4.4.0.tgz
integrity='XctvKaEMaj1Ii9oDOqbW/6e1gXknSY4g/aLCDicOXqBE4M0nRWkUu0PTp++UPNzoFY12BNHMfs/VadKIS6llvg=='
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
  --max-time 60 --output "$tmp/upstream.tgz" "$url"
EXCEL_ARCHIVE="$tmp/upstream.tgz" EXCEL_INTEGRITY="$integrity" node --input-type=module <<'NODE'
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
if (createHash('sha512').update(readFileSync(process.env.EXCEL_ARCHIVE)).digest('base64') !== process.env.EXCEL_INTEGRITY) {
  throw new Error('Upstream ExcelJS archive integrity mismatch');
}
NODE
tar -xzf "$tmp/upstream.tgz" -C "$tmp" package/lib package/LICENSE package/index.d.ts
rm -rf -- "$tmp/package/lib/stream" "$tmp/package/lib/exceljs.nodejs.js"
cat > "$tmp/package/package.json" <<'JSON'
{
  "name": "exceljs",
  "version": "4.4.0",
  "private": true,
  "license": "MIT",
  "types": "./index.d.ts",
  "dependencies": {
    "dayjs": "1.11.23",
    "fast-csv": "4.3.6",
    "jszip": "3.10.2",
    "readable-stream": "3.6.2",
    "saxes": "5.0.1",
    "uuid": "11.1.1"
  }
}
JSON
mkdir -p vendor
LC_ALL=C tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner --mode='u=rwX,go=rX' \
  -C "$tmp" -cf - package | gzip -n > vendor/exceljs-browser-source-4.4.0.tgz
