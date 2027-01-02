#!/bin/sh
# Publishes one packed npm package: scripts/publish-npm.sh <file.tgz>
#
# A version that npm already has is left alone when it is this very file, so that a run that
# stopped halfway can be run again; when it is another file, this fails.

set -e
MANIFEST=$(tar -xzOf "$1" package/package.json)
SPEC=$(printf '%s' "$MANIFEST" | node -p 'const m = JSON.parse(require("fs").readFileSync(0, "utf8")); `${m.name}@${m.version}`')
OURS="sha512-$(openssl dgst -sha512 -binary "$1" | openssl base64 -A)"
THEIRS=$(npm view "$SPEC" dist.integrity 2>/dev/null || true)

if [ -z "$THEIRS" ]; then
    # An absolute path: npm reads "folder/file.tgz" as a repository on GitHub
    npm publish "$(cd "$(dirname "$1")" && pwd)/$(basename "$1")" --access public
elif [ "$THEIRS" = "$OURS" ]; then
    echo "$SPEC is on npm already"
else
    echo "$SPEC is on npm already, with other contents: a changed package needs a next version" >&2
    exit 1
fi
