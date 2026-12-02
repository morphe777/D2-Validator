#!/bin/bash
# Build the d2-validator-mcp image and push it to Docker Hub (morphe777/d2-validator-mcp),
# tagged with the version and latest. Same procedure as Mémento (install/build-and-push.sh):
# only from a clean commit tagged vVERSION, after the local checks, so every image matches one tagged commit.
#
# Usage: install/build-and-push.sh [--no-push]
set -e

DOCKER_USERNAME="morphe777"
REPO_NAME="d2-validator-mcp"
BUILD_DATE=$(date -u +"%Y-%m-%dT%H:%M:%SZ")

# Version read from the root package.json
VERSION=$(grep '"version"' "$(dirname "$0")/../package.json" | head -1 | sed 's/.*"version": *"\([^"]*\)".*/\1/')
echo "🐳 Build & Push d2-validator-mcp v${VERSION}"
echo "======================================="
echo "Image : $DOCKER_USERNAME/$REPO_NAME:$VERSION"
echo ""

if ! docker info &> /dev/null; then
    echo "❌ Docker non accessible"
    exit 1
fi

cd "$(dirname "$0")/.."

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "❌ Modifications non commitées : commiter d'abord"
    exit 1
fi
if [ "$(git describe --exact-match --tags HEAD 2>/dev/null)" != "v$VERSION" ]; then
    echo "❌ Le commit courant n'a pas le tag v$VERSION (git tag v$VERSION, après npm test et npm run check-plugin-version)"
    exit 1
fi

# Version of the D2 engine baked into the image (label only, for traceability).
D2_ENGINE_VERSION=$(node -p "require('./package-lock.json').packages['node_modules/@terrastruct/d2'].version")

echo "🔨 Build de l'image (moteur @terrastruct/d2 $D2_ENGINE_VERSION)..."
docker build \
    --build-arg VERSION="$VERSION" \
    --build-arg BUILD_DATE="$BUILD_DATE" \
    --build-arg D2_ENGINE_VERSION="$D2_ENGINE_VERSION" \
    -t $DOCKER_USERNAME/$REPO_NAME:$VERSION \
    -t $DOCKER_USERNAME/$REPO_NAME:latest \
    .

if [ "$1" = "--no-push" ]; then
    echo "✅ Image construite (sans push) : $DOCKER_USERNAME/$REPO_NAME:$VERSION"
    exit 0
fi

echo "🔑 Login Docker Hub..."
docker login

echo "📤 Push vers Docker Hub..."
docker push $DOCKER_USERNAME/$REPO_NAME:$VERSION
docker push $DOCKER_USERNAME/$REPO_NAME:latest

echo ""
echo "✅ Image disponible :"
echo "   $DOCKER_USERNAME/$REPO_NAME:$VERSION"
echo "   $DOCKER_USERNAME/$REPO_NAME:latest"
