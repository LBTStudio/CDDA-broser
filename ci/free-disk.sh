#!/usr/bin/env bash
# Free disk space on GitHub Actions runners before large builds.
set -euo pipefail
sudo rm -rf \
  /usr/share/dotnet \
  /usr/local/lib/android \
  /opt/ghc \
  /usr/local/share/powershell \
  /usr/share/swift || true
df -h /
