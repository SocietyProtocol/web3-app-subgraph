#!/bin/bash
# Deploys infra/stack. On staging it pushes the images graph-<service>:build and a release image that names their
# digests. On production it takes a release that ran on staging. Needs OUTPOST_ENV, AWS_REGION, AWS_ACCOUNT_ID and, for
# production, RELEASE (sha256:…).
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
curl --fail --silent --show-error --header "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=sts.amazonaws.com" | jq --raw-output --exit-status .value > "$AWS_WEB_IDENTITY_TOKEN_FILE"
aws ecr get-login-password | docker login --username AWS --password-stdin "${registry%%/*}" > /dev/null

if [[ $OUTPOST_ENV == staging ]]; then
  tag=${GITHUB_SHA::12}-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT # a tag cannot be used twice
  push() { # push <local image> <name>: prints the pushed image with its digest
    docker tag "$1" "$registry/$2:$tag"
    docker push --quiet "$registry/$2:$tag" > /dev/null
    docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$1" | grep "^$registry/$2@"
  }
  : > images.env
  for service in graph-node postgres gateway kubo kubo-proxy; do
    image=$(push "graph-$service:build" "$service")
    echo "$(tr a-z- A-Z_ <<< "$service")_IMAGE=$image" >> images.env
  done
  docker build --quiet --platform linux/amd64 --file release.Dockerfile --tag graph-release:build . > /dev/null
  RELEASE=$(push graph-release:build release)
  RELEASE=${RELEASE#*@}
else
  [[ ${RELEASE:-} =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Give a release from a green staging run (sha256:…).' >&2; exit 2; }
  found=$(aws ecr describe-images --repository-name outpost/graph/release --image-ids "imageTag=on-staging-${RELEASE#sha256:}" \
    --query 'imageDetails[0].imageDigest' --output text) || true
  [[ $found == "$RELEASE" ]] || { echo 'This release never ran on staging.' >&2; exit 1; }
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

command=$(aws ssm send-command --document-name "outpost-$OUTPOST_ENV-graph-deploy" --instance-ids "$id" \
  --parameters "release=$RELEASE" --query Command.CommandId --output text)
status=Pending
for _ in {1..360}; do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$command" --instance-id "$id" --query Status --output text 2> /dev/null || echo Pending)
  [[ $status =~ ^(Pending|InProgress|Delayed)$ ]] || break
done
# Anyone can read this log, so it shows only the last line of the server's answer.
aws ssm get-command-invocation --command-id "$command" --instance-id "$id" \
  --query '[StandardOutputContent, StandardErrorContent]' --output json | jq -r '.[] | rtrimstr("\n") | split("\n") | last // empty'
[[ $status == Success ]] || { echo "Deploy ended with: $status. The full answer is in AWS, under Run Command." >&2; exit 1; }

# Marks in the image store: "live-…" keeps the images from being tidied away, "on-staging-…" allows them on production.
mark() { docker buildx imagetools create --prefer-index=false --tag "${1%@*}:$2" "$1" > /dev/null 2>&1 || { echo "Could not mark $1" >&2; exit 1; }; }
box=$(docker create --quiet "$registry/release@$RELEASE" none)
for image in $(docker cp "$box:/images.env" - | tar --extract --to-stdout | cut -d= -f2) "$registry/release@$RELEASE"; do
  mark "$image" "live-$OUTPOST_ENV"
done
[[ $OUTPOST_ENV != staging ]] || mark "$registry/release@$RELEASE" "on-staging-${RELEASE#sha256:}"
echo "On $OUTPOST_ENV: \`$RELEASE\`" >> "$GITHUB_STEP_SUMMARY"
