#!/usr/bin/env bash
#
# One-shot setup for the tracker's local speech-to-text dependency.
# Clones whisper.cpp into vendor/, builds it with CMake, and downloads
# a model file (default: ggml-base.en.bin — ~140MB, ~5% WER, fast on Apple Silicon).
#
# Override the model with: WHISPER_MODEL=small.en bash scripts/setup-whisper.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WHISPER_DIR="$REPO_ROOT/vendor/whisper.cpp"
MODEL="${WHISPER_MODEL:-base.en}"

echo "→ Setting up whisper.cpp under vendor/whisper.cpp"

# Required build tools.
for tool in git cmake; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "✘ Missing required tool: $tool"
    echo "  On macOS: brew install $tool"
    exit 1
  fi
done

# Also recommended: sox, used by tracker/src/record.ts for mic capture.
if ! command -v sox >/dev/null 2>&1; then
  echo "⚠️  sox not installed — needed for voice recording (not whisper itself)."
  echo "    Install with: brew install sox"
  echo "    (Continuing.)"
fi

mkdir -p "$REPO_ROOT/vendor"

if [ -d "$WHISPER_DIR/.git" ]; then
  echo "→ whisper.cpp already cloned; pulling latest"
  git -C "$WHISPER_DIR" pull --ff-only
else
  echo "→ Cloning whisper.cpp"
  git clone https://github.com/ggml-org/whisper.cpp "$WHISPER_DIR"
fi

echo "→ Building (this takes ~1 minute on Apple Silicon)"
cd "$WHISPER_DIR"
cmake -B build -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build build -j --config Release

echo "→ Downloading model: ggml-${MODEL}.bin"
bash ./models/download-ggml-model.sh "$MODEL"

echo ""
echo "✓ whisper.cpp ready."
echo "  Binary:  $WHISPER_DIR/build/bin/whisper-cli"
echo "  Model:   $WHISPER_DIR/models/ggml-${MODEL}.bin"
echo ""
echo "Test the tracker (requires ANTHROPIC_API_KEY + FDC_API_KEY in .env):"
echo "  pnpm log --dry-run --text \"two eggs and toast for breakfast\""
