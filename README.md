# eurogrid

European power-market data: day-ahead prices, load, generation, flows, outages, zone compares. eurogrid is a local forwarding client for the hosted MCP service at entsoemcp.com: it answers `tools/list` on your own machine from the captured tool definitions and forwards every call to the service, returning the answers exactly as they come back.

## The tools

- **`list_zones`** — List registered ENTSO-E bidding zones.
- **`list_endpoints`** — List supported ENTSO-E endpoint families.
- **`list_psr_types`** — List production-type (psr_type) codes.
- **`get_series`** — Generic time-series query for ANY registered series endpoint. Required: `endpoint`, `start`, `end`.
- **`get_day_ahead_prices`** — Day-ahead clearing price for a bidding zone, in the zone's trading currency (EUR for euro zones; the per-row `currency` column and the response `unit` say which — GB=GBP, PL/RO/BG carry local-currency eras). Required: `zone`, `start`, `end`.
- **`get_tb_spread`** — Top-Bottom (TBx) spread — daily battery-arbitrage benchmark. Required: `zone`, `date`.
- **`get_load`** — Actual or forecast load (MW). Required: `zone`, `kind`, `start`, `end`.
- **`get_generation`** — Aggregated generation (MW) per production type. Required: `zone`, `start`, `end`.
- **`get_crossborder_flow`** — Cross-border physical flow (MW) between two adjacent zones. Required: `from_zone`, `to_zone`, `start`, `end`.
- **`get_outages`** — Generation-unit unavailability events (UMM). Required: `zone`, `start`, `end`.
- **`compare_zones`** — Compare one endpoint across multiple zones. Required: `endpoint`, `zones`, `start`, `end`.
- **`data_coverage`** — Show ingest coverage and lag for (endpoint × zone) — call before queries if you're not sure whether the data is landed yet.
- **`list_derivations`** — List computed-metric derivations available via get_derivation().
- **`get_derivation`** — Compute **capture price**, **capture rate** (a.k.a. Required: `slug`, `start`, `end`.

## Install and run

As an MCP server via npm:

```bash
npx -y @reneturcios/eurogrid mcp
```

MCP client configuration:

```json
{
  "mcpServers": {
    "eurogrid": {
      "command": "npx",
      "args": ["-y", "@reneturcios/eurogrid", "mcp"]
    }
  }
}
```

As a container:

```bash
docker run -i ghcr.io/cloudcorprecords/eurogrid
docker run --rm ghcr.io/cloudcorprecords/eurogrid list_zones '<json-args>'
```

## CLI

One binary serves both the command line and the MCP server. Each tool is a subcommand taking a single JSON string with that tool's arguments:

```bash
eurogrid list_zones '{}'
eurogrid list_endpoints '{}'
eurogrid --version
```

Exit codes: `0` when the forwarded call succeeds, `1` when the upstream result is an error, and `2` for usage problems such as an unknown subcommand or a malformed JSON argument.

## Configuration

- `EUROGRID_MCP_URL` — Overrides the upstream endpoint. The default is the pinned hosted endpoint, `https://entsoemcp.com/mcp`. (The override variable is a reconstruction added by this rebuild.)

The upstream registry record declares no headers on its remote, so eurogrid sends no authentication header of any kind — the calls are keyless.

Upstream failures — a JSON-RPC error from the service, a non-2xx response, an unreadable body, or a request that fails outright — are reported to the caller as an error result whose text starts with `eurogrid error:`.

## How forwarding works

The first forwarded call opens a session: an `initialize` request (protocol version `2025-03-26`), followed by a `notifications/initialized` notification, then the `tools/call` itself. If the service answers the initialize request with an `Mcp-Session-Id` header, that value is carried on every later request, and the open session is reused for the rest of the process. Replies are accepted either as plain JSON or as server-sent events. Successful results pass through verbatim, including any `isError` flag and any extra fields the service includes. The full captured surface is 14 tools.

## Development

```bash
npm install
npm run build   # tsc -> dist/ (dist/cli.js is the bin)
npm test        # tsx --test test/*.test.ts — stubbed upstream, no network
npm run dev     # run the CLI from source
```

The test suite checks the served tool list against the captured fixture, exercises the session handshake and its reuse, asserts that no `Authorization` header is sent under any environment, and verifies that arguments go upstream untouched and results come back untouched.

## License

MIT — see `LICENSE`. Copyright (c) 2026 Rene Turcios.
