#!/bin/sh
# Saves everything in your AnyList account to a file that Butterbean can
# import. AnyList has no export of its own, so this makes the same two requests
# as AnyList's own apps. It only reads, and your password goes nowhere else.
#
#   sh anylist-export.sh [file]
set -eu
umask 077 # the file has your private data, so only you may read it

out=${1:-anylist-export.pb}
url=${ANYLIST_URL:-https://www.anylist.com} # replaced in tests

printf 'AnyList email: ' >&2
read -r email
printf 'AnyList password (not shown): ' >&2
trap 'stty echo 2>/dev/null || true' EXIT
stty -echo 2>/dev/null || true
IFS= read -r password
stty echo 2>/dev/null || true
echo >&2

# The password and token go through stdin, as other programs can see arguments.
answer=$(printf %s "$password" | curl -sS -H 'X-AnyLeaf-API-Version: 3' \
  --form-string "email=$email" -F 'password=<-' "$url/auth/token") || {
  echo "Couldn't reach AnyList." >&2
  exit 1
}
token=$(printf %s "$answer" | sed -n 's/.*"access_token" *: *"\([^"]*\)".*/\1/p')
if [ -z "$token" ]; then
  echo "AnyList didn't accept that email and password." >&2
  exit 1
fi

printf 'Authorization: Bearer %s\n' "$token" | curl -sS --fail -X POST \
  -H @- -H 'X-AnyLeaf-API-Version: 3' -H "X-AnyLeaf-Client-Identifier: $(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')" \
  -H 'Content-Length: 0' -o "$out" "$url/data/user-data/get" || {
  echo "AnyList let you in, but didn't hand over the data." >&2
  exit 1
}
echo "Saved $(($(wc -c <"$out") / 1024)) KB to $out" >&2
