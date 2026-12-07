# Changelog

## 0.1.0 (2026-12-06)

- First release: a forwarding client for the hosted com.entsoemcp/entsoe-mcp MCP server (v1.0.0). All captured tools are answered locally for tools/list, and every tools/call is forwarded upstream over a streamable-HTTP JSON-RPC session (initialize, notifications/initialized, tools/call, honouring the Mcp-Session-Id header when the upstream issues one).
- Tools: `list_zones`, `list_endpoints`, `list_psr_types`, `get_series`, `get_day_ahead_prices`, `get_tb_spread`, `get_load`, `get_generation`, `get_crossborder_flow`, `get_outages`, `compare_zones`, `data_coverage`, `list_derivations`, `get_derivation` — the full captured surface, 14 of 14 tools.
- Upstream results pass through verbatim, including the isError flag; upstream failures surface as `eurogrid error:` text results.
- One bin serves the CLI (one subcommand per tool, plus `--version`) and the stdio MCP server (`mcp` subcommand). The registry record declares no headers on the remote, so no auth header is ever sent.
