#!/usr/bin/env bash
# Deploys one commit of main to Northflank and waits until it is the version answering. Run by
# the `deploy` job in .github/workflows/ci.yml (decision 0016); a red job says which step failed.
#
# The repository is public, so this log is too. It prints only fields picked out of Northflank's
# answers, never a whole answer (the service's holds its settings), never the app's address,
# build logs or container logs (those can hold students' data): it names the command to read
# them instead.
#
# Steps: start a build of DEPLOY_SHA, wait for it to succeed, wait until the active deployment is
# that commit and its rollout is complete (Northflank's readiness probe on /health must pass
# first), then ask /health ourselves.
set -euo pipefail

: "${NORTHFLANK_API_TOKEN:?NORTHFLANK_API_TOKEN is not set (an environment secret of production)}"
: "${NORTHFLANK_PROJECT:?}" "${NORTHFLANK_SERVICE:?}" "${DEPLOY_SHA:?}"
: "${APP_URL:?APP_URL is not set (an environment secret of production)}"
APP_URL=${APP_URL%/}

API="${NORTHFLANK_API:-https://api.northflank.com}/v1/projects/$NORTHFLANK_PROJECT/services/$NORTHFLANK_SERVICE"
POLL_SECONDS="${POLL_SECONDS:-10}"
BUILD_TIMEOUT_SECONDS="${BUILD_TIMEOUT_SECONDS:-1200}"
LIVE_TIMEOUT_SECONDS="${LIVE_TIMEOUT_SECONDS:-600}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-6}"
SHORT="${DEPLOY_SHA:0:7}"
NF_ARGS="--project $NORTHFLANK_PROJECT --service $NORTHFLANK_SERVICE"

# To stderr: api and field run inside $(…), where stdout would swallow the message.
fail() {
  echo "::error::$*" >&2
  exit 1
}

# api METHOD PATH [JSON]: prints the answer's body. Anything but a 2xx stops the deploy with
# Northflank's own message, so a wrong token fails at once instead of polling until a timeout.
api() {
  local method=$1 path=$2 body=${3:-} out code msg
  out=$(mktemp)
  local args=(-sS -o "$out" -w '%{http_code}' -X "$method" --max-time 30
    -H "Authorization: Bearer $NORTHFLANK_API_TOKEN" -H "Content-Type: application/json")
  if [[ -n $body ]]; then args+=(--data "$body"); fi
  code=$(curl "${args[@]}" "$API$path") || {
    rm -f "$out"
    fail "Northflank could not be reached ($method ${path:-/})."
  }
  if [[ $code != 2* ]]; then
    msg=$(jq -r '.error.message // empty' "$out" 2>/dev/null || true)
    rm -f "$out"
    case $code in
      401 | 403) fail "Northflank refused the token ($code${msg:+: $msg}). Check the NORTHFLANK_API_TOKEN secret and that its API role has Project > Services > General > Read and Update." ;;
      *) fail "Northflank answered $code to $method ${path:-/}${msg:+: $msg}" ;;
    esac
  fi
  cat "$out"
  rm -f "$out"
}

# field JSON FILTER WHAT: one value out of an answer; a missing one is an error, not a wait.
field() {
  local value
  value=$(jq -r "$2 // empty" <<<"$1" 2>/dev/null) || fail "Northflank's answer for $3 isn't JSON."
  [[ -n $value ]] || fail "Northflank's answer has no $3 ($2): its API may have changed."
  printf '%s' "$value"
}

# --- 1. Build ----------------------------------------------------------------------------------
echo "Starting a Northflank build of ${SHORT}…"
started=$(api POST /build "{\"sha\": \"$DEPLOY_SHA\"}")
build_id=$(field "$started" '.data.id' "build id")
echo "Build $build_id started."

deadline=$((SECONDS + BUILD_TIMEOUT_SECONDS))
last=""
while :; do
  build=$(api GET "/build/$build_id")
  status=$(field "$build" '.data.status' "build status")
  [[ $status != "$last" ]] && echo "Build $build_id: $status" && last=$status
  if [[ $(jq -r '.data.concluded' <<<"$build") == true ]]; then
    if [[ $(jq -r '.data.success' <<<"$build") == true ]]; then
      built_sha=$(field "$build" '.data.sha' "build commit")
      [[ $built_sha == "$DEPLOY_SHA" ]] || fail "Build $build_id built ${built_sha:0:7}, not $SHORT."
      break
    fi
    message=$(jq -r '.data.message // "no message"' <<<"$build")
    fail "Build $build_id ended $status: $message. Its log: northflank get service build-logs $NF_ARGS --buildId $build_id"
  fi
  ((SECONDS < deadline)) || fail "Build $build_id is still $status after $((BUILD_TIMEOUT_SECONDS / 60)) min. Look at it with: northflank get service build $NF_ARGS --buildId $build_id"
  sleep "$POLL_SECONDS"
done

# --- 2. Rollout --------------------------------------------------------------------------------
# "Live" is the active deployment being this commit with its rollout complete. Until the new
# container passes Northflank's readiness probe the old one keeps serving, so /health alone
# would answer for the old version. "Complete" must also be dated after this deployment was
# created: a COMPLETED left over from the previous rollout says nothing about this one.
echo "Waiting for $SHORT to be the live deployment…"
deadline=$((SECONDS + LIVE_TIMEOUT_SECONDS))
last=""
while :; do
  deployments=$(api GET /deployments)
  active=$(jq -c '[.data.deployments[]? | select(.active == true)][0] // {}' <<<"$deployments")
  active_sha=$(jq -r '.commit.sha // empty' <<<"$active")
  created=$(jq -r '.createdAt // empty' <<<"$active")
  service=$(api GET "")
  state=$(field "$service" '.data.status.deployment.status' "deployment status")
  changed=$(field "$service" '.data.status.deployment.lastTransitionTime' "deployment status time")
  # Both are ISO 8601 in UTC, so they compare as strings.
  if [[ $state == COMPLETED && ! $changed > $created ]]; then state="COMPLETED (the previous rollout)"; fi
  now="active ${active_sha:0:7}, rollout $state"
  [[ $now != "$last" ]] && echo "Deployment: $now" && last=$now
  [[ $active_sha == "$DEPLOY_SHA" && $state == COMPLETED ]] && break
  [[ $state == FAILED ]] && fail "The rollout of $SHORT failed. The container's log: northflank get service logs $NF_ARGS"
  ((SECONDS < deadline)) || fail "$SHORT isn't live after $((LIVE_TIMEOUT_SECONDS / 60)) min ($now). The old version is still serving. The container's log: northflank get service logs $NF_ARGS"
  sleep "$POLL_SECONDS"
done

# --- 3. The app answers ------------------------------------------------------------------------
for ((i = 1; i <= HEALTH_ATTEMPTS; i++)); do
  health=$(curl -s --max-time 15 "$APP_URL/health" || true)
  if [[ $(jq -r '.status // empty' <<<"$health" 2>/dev/null) == ok ]]; then
    echo "$SHORT is live and healthy."
    exit 0
  fi
  ((i < HEALTH_ATTEMPTS)) && sleep "$POLL_SECONDS"
done
fail "$SHORT is deployed but /health doesn't answer ok. The container's log: northflank get service logs $NF_ARGS"
