#!/bin/bash
# Deploys infra/stack. On staging it pushes the images graph-<service>:build and a release image that names their
# digests. On production it takes the release that ran on staging with exactly the files of this commit, or the one in
# RELEASE (sha256:…). Needs OUTPOST_ENV, AWS_REGION and AWS_ACCOUNT_ID.
set -euo pipefail
cd "$(dirname "$0")/../../infra/stack"
: "${AWS_REGION:?}" "${AWS_ACCOUNT_ID:?}"
declare -A servers=([staging]=all [production]=app)
server=outpost-${OUTPOST_ENV:?}-${servers[$OUTPOST_ENV]}
registry=$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/outpost/graph

# Swaps the job's GitHub identity for an hour with the deploy role. No action from someone else sees the token.
export AWS_ROLE_ARN=arn:aws:iam::$AWS_ACCOUNT_ID:role/outpost-$OUTPOST_ENV-graph-deploy
AWS_WEB_IDENTITY_TOKEN_FILE=$(mktemp)
export AWS_WEB_IDENTITY_TOKEN_FILE
sign_in() {
  rm -rf ~/.aws/cli/cache # or it goes on with the hour that has already begun
  curl --fail --silent --show-error --retry 5 --retry-all-errors --header "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq --raw-output --exit-status .value > "$AWS_WEB_IDENTITY_TOKEN_FILE" &&
    signed_in=$SECONDS
}
sign_in
aws ecr get-login-password | docker login --username AWS --password-stdin "${registry%%/*}" > /dev/null

files=files-$(git rev-parse 'HEAD^{tree}') # the same for a merge that changes nothing
in_store() { # in_store <tag>: the release with this mark, or nothing
  local answer
  if answer=$(aws ecr describe-images --repository-name outpost/graph/release --image-ids "imageTag=$1" \
    --query 'imageDetails[0].imageDigest' --output text 2>&1); then
    echo "$answer"
  elif [[ $answer != *ImageNotFoundException* ]]; then
    echo "$answer" >&2
    return 1
  fi
}

if [[ $OUTPOST_ENV == staging ]]; then
  tag=${GITHUB_SHA::12}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT # a tag cannot be used twice
  push() { # push <local image> <name>: prints the pushed image with its digest
    docker tag "$1" "$registry/$2:$tag"
    docker push --quiet "$registry/$2:$tag" > /dev/null
    docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" | grep "^$registry/$2@"
  }
  services=(graph-node postgres gateway kubo kubo-proxy)
  pushed=$(mktemp -d) pushes=()
  for service in "${services[@]}"; do
    push "graph-$service:build" "$service" > "$pushed/$service" &
    pushes+=($!)
  done
  for push in "${pushes[@]}"; do wait "$push"; done # one by one: a plain wait overlooks a failure
  : > images.env
  for service in "${services[@]}"; do
    image=$(< "$pushed/$service")
    echo "$(tr a-z- A-Z_ <<< "$service")_IMAGE=${image:?}" >> images.env
  done
  docker build --quiet --platform linux/amd64 --file release.Dockerfile --tag graph-release:build . > /dev/null
  RELEASE=$(push graph-release:build release)
  RELEASE=${RELEASE#*@}
else
  if [[ -z ${RELEASE:-} ]]; then
    for _ in {1..40}; do # its deploy to staging may still be running
      RELEASE=$(in_store "$files")
      [[ -z $RELEASE ]] || break
      sleep 30
    done
    [[ -n $RELEASE ]] || {
      echo 'No release with exactly these files ran on staging. When its deploy is green there: Actions > Run workflow, on main.' >&2
      exit 1
    }
  fi
  [[ $RELEASE =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'A release looks like sha256:…' >&2; exit 2; }
  [[ $(in_store "on-staging-${RELEASE#sha256:}") == "$RELEASE" ]] || { echo 'This release never ran on staging.' >&2; exit 1; }
fi

read -r id state < <(aws ec2 describe-instances --query 'Reservations[].Instances[].[InstanceId, State.Name]' --output text \
  --filters "Name=tag:Name,Values=$server" 'Name=instance-state-name,Values=pending,running,stopping,stopped') ||
  { echo "There is no server $server" >&2; exit 1; }
if [[ $OUTPOST_ENV == staging && $state != running ]]; then # it sleeps when nobody needs it
  [[ $state != stopping ]] || aws ec2 wait instance-stopped --instance-ids "$id"
  aws ec2 start-instances --instance-ids "$id" > /dev/null
fi
for _ in {1..60}; do
  online=$(aws ssm describe-instance-information --filters "Key=InstanceIds,Values=$id" --query 'InstanceInformationList[0].PingStatus' --output text)
  [[ $online != Online ]] || break
  sleep 5
done
[[ $online == Online ]] || { echo "The server $server does not answer" >&2; exit 1; }

command=$(aws ssm send-command --document-name "outpost-$OUTPOST_ENV-graph-deploy" --instance-ids "$id" --timeout-seconds 300 \
  --parameters "release=$RELEASE" --query Command.CommandId --output text)
status=Pending failures=0 error=$(mktemp)
end=$((SECONDS + 85 * 60)) # the server itself gives up before that
while ((SECONDS < end)); do
  sleep 5
  ((SECONDS - signed_in < 45 * 60)) || sign_in || true
  if answer=$(aws ssm get-command-invocation --command-id "$command" --instance-id "$id" --query Status --output text 2> "$error"); then
    status=$answer failures=0
    [[ $status =~ ^(Pending|InProgress|Delayed|Cancelling)$ ]] || break
  elif ((++failures == 10)); then
    sign_in || true
  elif ((failures > 12)); then
    sed "s/$id/the server/g" "$error" >&2
    echo 'AWS does not say how the deploy goes. It may still be running: see Run Command in AWS.' >&2
    exit 1
  fi
done
# Anyone can read this log, so it shows only the last line of the server's answer.
aws ssm get-command-invocation --command-id "$command" --instance-id "$id" \
  --query '[StandardOutputContent, StandardErrorContent]' --output json | jq -r '.[] | rtrimstr("\n") | split("\n") | last // empty'
[[ $status == Success ]] || { echo "Deploy ended with: $status. The full answer is in AWS, under Run Command." >&2; exit 1; }

# Marks in the image store: "live-…" keeps the images from being tidied away, "on-staging-…" allows them on production,
# "files-…" finds the release for a push to main.
mark() { docker buildx imagetools create --prefer-index=false --tag "${1%@*}:$2" "$1" > /dev/null 2>&1 || { echo "Could not mark $1" >&2; exit 1; }; }
box=$(docker create --quiet "$registry/release@$RELEASE" none)
for image in $(docker cp "$box:/images.env" - | tar --extract --to-stdout | cut -d= -f2) "$registry/release@$RELEASE"; do
  mark "$image" "live-$OUTPOST_ENV"
done
if [[ $OUTPOST_ENV == staging ]]; then
  mark "$registry/release@$RELEASE" "on-staging-${RELEASE#sha256:}"
  # A mark cannot move. A second run with the same files keeps the first release, which ran on staging too.
  [[ -n $(in_store "$files") ]] || mark "$registry/release@$RELEASE" "$files"
fi
echo "On $OUTPOST_ENV: \`$RELEASE\`" >> "$GITHUB_STEP_SUMMARY"
