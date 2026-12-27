#!/usr/bin/env bash
# Starts OpenLMIS 3.18.0 with its demo data on http://127.0.0.1:8088. Needs Docker with 6 GB of memory.
#   ./start.sh          start, or continue
#   ./start.sh stop     remove it, with its data
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
distro="$here/.distro"
export LOOM_OPENLMIS="$here" OL_DHIS2_INTEGRATION=none
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-loom-openlmis}
case $(uname -m) in arm64 | aarch64) export LOOM_NATIVE=linux/arm64 ;; *) export LOOM_NATIVE=linux/amd64 ;; esac

if [ ! -d "$distro" ]; then
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch v3.18.0 https://github.com/OpenLMIS/openlmis-ref-distro.git "$distro"
fi
# "nginx" is the gateway inside the network. SMS go nowhere.
sed -e 's|^BASE_URL=.*|BASE_URL=http://nginx|' \
  -e 's|^VIRTUAL_HOST=.*|VIRTUAL_HOST=nginx|' \
  -e 's|^PUBLIC_URL=.*|PUBLIC_URL=http://127.0.0.1:8088|' \
  -e 's|^SMS_SEND_API_URL=.*|SMS_SEND_API_URL=http://localhost:1/|' \
  -e 's|^spring_profiles_active=.*|spring_profiles_active=demo-data,refresh-db|' \
  "$distro/settings-sample.env" > "$distro/settings.env"

cd "$distro"
compose() { docker compose -f docker-compose.yml -f "$here/small.yml" "$@"; }
if [ "${1:-}" = stop ]; then
  compose down --volumes --remove-orphans
  exit
fi

compose build --quiet nginx referencedata auth notification stockmanagement fulfillment requisition
compose up --detach --quiet-pull service-configuration consul db redis log nginx
# One after the other: all at once need more memory while they start.
for service in referencedata auth notification stockmanagement fulfillment requisition; do
  compose up --detach --no-deps --quiet-pull "$service"
  for _ in $(seq 100); do
    curl --silent --max-time 3 "http://127.0.0.1:8500/v1/catalog/service/$service" | grep -q ServiceAddress && continue 2
    sleep 3
  done
  echo "$service did not start" >&2
  docker logs --tail 40 "$COMPOSE_PROJECT_NAME-$service-1" >&2
  exit 1
done

# Being listed is not being ready: the demo data comes last.
for _ in $(seq 100); do
  count=$(docker exec "$COMPOSE_PROJECT_NAME-db-1" psql -U postgres open_lmis -qAt \
    -c 'select (select count(*) from requisition.requisitions) * (select count(*) from fulfillment.orders)' 2> /dev/null || true)
  # A login is good for the services that "auth" has heard of, and it hears of them only now and then.
  known=$(docker exec "$COMPOSE_PROJECT_NAME-db-1" psql -U postgres open_lmis -qAt \
    -c "select count(*) from auth.oauth_client_details where clientid = 'user-client' and string_to_array(resourceids, ',') @> '{referencedata,auth,notification,stockmanagement,fulfillment,requisition}'" 2> /dev/null || true)
  if [ "${count:-0}" -gt 0 ] && [ "${known:-0}" -gt 0 ] && curl --silent --fail --output /dev/null --user user-client:changeme --request POST \
    'http://127.0.0.1:8088/api/oauth/token?grant_type=password&username=administrator&password=password'; then
    echo 'OpenLMIS is ready on http://127.0.0.1:8088'
    exit
  fi
  sleep 3
done
echo 'OpenLMIS did not get ready' >&2
exit 1
