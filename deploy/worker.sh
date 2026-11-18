#!/bin/sh
set -eu

if [ "$#" -ne 5 ]; then
  echo 'Usage: worker.sh APP_DIR IMAGE SERVICE PROJECT CONTAINER' >&2
  exit 1
fi

app_dir=$1
image=$2
service=$3
project=$4
container=$5

case "$service" in
  worker) compose_file=docker-compose.worker.yaml ;;
  worker-rag) compose_file=docker-compose.rag.yaml ;;
  *) echo 'Unknown worker service' >&2; exit 1 ;;
esac

cd "$app_dir"
if [ ! -f .env ]; then
  echo "Missing $app_dir/.env; configure this LXC before deploying" >&2
  exit 1
fi

export WORKER_IMAGE="$image"
export WORKER_CONTAINER_NAME="$container"

# Pull and validate before touching the running service.
docker compose --env-file .env -p "$project" -f "$compose_file" config --quiet
docker compose --env-file .env -p "$project" -f "$compose_file" pull "$service"

# Migrate only the matching legacy docker-run container to Compose ownership.
if docker container inspect "$container" >/dev/null 2>&1; then
  owner=$(docker inspect --format '{{if .Config.Labels}}{{index .Config.Labels "com.docker.compose.project"}}{{end}}' "$container")
  case "$owner" in
    ''|'<no value>')
      previous_image=$(docker inspect --format '{{.Config.Image}}' "$container")
      case "$previous_image" in
        "${image%:*}:"*)
          docker stop --time 300 "$container"
          docker rm "$container"
          ;;
        *) echo "Refusing to replace unrelated container: $container" >&2; exit 1 ;;
      esac
      ;;
    "$project") ;;
    *) echo "Container belongs to another Compose project: $owner" >&2; exit 1 ;;
  esac
fi

docker compose --env-file .env -p "$project" -f "$compose_file" up -d --wait --wait-timeout 90 "$service"

# Persist release metadata without changing application secrets in .env.
release_file=".release-$service.env"
printf 'WORKER_IMAGE=%s\nWORKER_CONTAINER_NAME=%s\n' "$image" "$container" > "$release_file.tmp"
mv "$release_file.tmp" "$release_file"
docker compose --env-file .env -p "$project" -f "$compose_file" ps "$service"
