#!/usr/bin/env bash
# Start the renderlens-local REST server
cd "$(dirname "$0")"
exec node src/server.js "$@"
