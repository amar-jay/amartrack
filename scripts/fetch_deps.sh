#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p third_party/include

if [ ! -d "third_party/tracktion_engine/.git" ]; then
  echo "Cloning Tracktion Engine v3.2.0 (with JUCE submodule)..."
  git clone --depth 1 --branch v3.2.0 \
    https://github.com/Tracktion/tracktion_engine.git third_party/tracktion_engine
  git -C third_party/tracktion_engine config submodule.modules/juce.url https://github.com/juce-framework/JUCE.git
  git -C third_party/tracktion_engine submodule update --init --depth 1
else
  echo "Tracktion Engine already present."
fi

if [ ! -f "third_party/include/httplib.h" ]; then
  echo "Downloading cpp-httplib v0.18.3..."
  curl -sSL https://raw.githubusercontent.com/yhirose/cpp-httplib/v0.18.3/httplib.h \
    -o third_party/include/httplib.h
fi

if [ ! -f "third_party/include/json.hpp" ]; then
  echo "Downloading nlohmann/json v3.11.3..."
  curl -sSL https://raw.githubusercontent.com/nlohmann/json/v3.11.3/single_include/nlohmann/json.hpp \
    -o third_party/include/json.hpp
fi

echo "All C++ third_party dependencies are ready."
