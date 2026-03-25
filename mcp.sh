#!/usr/bin/env bash
# Start the renderlens-local MCP server (stdio)
cd "$(dirname "$0")"
exec node src/mcp.js "$@"
