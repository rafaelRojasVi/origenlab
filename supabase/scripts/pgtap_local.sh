#!/usr/bin/env bash
# Run supabase/tests/*.sql with plain psql against a DISPOSABLE cluster, before pushing.
# Same files CI runs through `supabase test db --local`; each is begin; ... rollback;.
#
#   supabase/scripts/pgtap_local.sh [test-file ...]
#
# Target: the cluster in .test-db.env (`make db-up`); if there is none, this starts one with
# apps/api/scripts/disposable_test_cluster.sh and removes it at the end. It refuses any DSN that
# is not an origenlab_apitest_* container, so the persistent dev database (54332) and the
# Supabase CLI stack (54322) are never touched.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
ENV_FILE="$ROOT/.test-db.env"
CLUSTER="$ROOT/apps/api/scripts/disposable_test_cluster.sh"
own_env=""
cleanup() { [[ -n "$own_env" ]] && { "$CLUSTER" down "$(grep ^OL_TEST_CLUSTER= "$own_env" | cut -d= -f2-)" || true; rm -f "$own_env"; }; return 0; }
trap cleanup EXIT

if [[ ! -f "$ENV_FILE" ]]; then
  own_env="$(mktemp)"; rm -f "$own_env"
  "$CLUSTER" up "$own_env" >/dev/null
  ENV_FILE="$own_env"
fi
set -a; . "$ENV_FILE"; set +a
[[ "${OL_TEST_CLUSTER:-}" =~ ^origenlab_apitest_[0-9a-f]{8}$ ]] || { echo "FAIL: no disposable cluster in $ENV_FILE" >&2; exit 1; }
# A persistent Supabase port in any form psql accepts: a URI with or without a path, or `port=`.
if [[ "$ORIGENLAB_V2_TEST_DSN ${PGPORT:+port=$PGPORT}" =~ (:|port=)(54322|54332)([^0-9]|$) ]]; then
  echo "FAIL: refusing a persistent database" >&2; exit 1
fi

files=("$@")
[[ ${#files[@]} -gt 0 ]] || files=("$ROOT"/supabase/tests/*.sql)
failed=0
for f in "${files[@]}"; do
  # CI's roles carry no password; this cluster's do (the API tests log in). The file's own
  # `rollback;` also undoes the preamble, so the passwords survive.
  out="$({ echo "begin; alter role origenlab_api password null; alter role origenlab_worker password null;"; cat "$f"; } \
    | psql "$ORIGENLAB_V2_TEST_DSN" -X -At -v ON_ERROR_STOP=1 -f - 2>&1)" && rc=0 || rc=$?
  if [[ $rc -ne 0 ]] || grep -qE '^(not ok|# Looks like)' <<<"$out" || ! grep -q '^ok ' <<<"$out"; then
    echo "FAIL $(basename "$f") (psql exit $rc)"
    grep -E '^(not ok|# |psql:|ERROR)' <<<"$out" | head -12
    failed=$((failed + 1))
  else
    echo "ok   $(basename "$f") ($(grep -c '^ok ' <<<"$out") assertions)"
  fi
done
echo "== pgTAP: $((${#files[@]} - failed)) of ${#files[@]} files passed =="
[[ $failed -eq 0 ]]
