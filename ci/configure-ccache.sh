#!/usr/bin/env bash
# Configure ccache for CI build jobs.
set -euo pipefail
ccache --max-size="${CCACHE_MAX_SIZE:-2G}"
ccache --zero-stats
