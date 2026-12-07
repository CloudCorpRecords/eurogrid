/**
 * eurogrid core: a forwarding client for the hosted
 * MCP server at https://entsoemcp.com/mcp.
 *
 * No data of the upstream service lives on this machine.
 * tools/list is answered from the literal definitions
 * below, which reproduce a live capture of the upstream
 * server word for word (name, title where captured,
 * description and inputSchema exactly as captured). A
 * tools/call travels upstream over a streamable-HTTP
 * JSON-RPC session: an initialize POST, a
 * notifications/initialized POST, then the tools/call
 * POST, carrying the Mcp-Session-Id response header on
 * later requests when the upstream issues one. The
 * session opens lazily on the first forwarded call and
 * is reused for the client's lifetime.
 *
 * The endpoint is pinned to https://entsoemcp.com/mcp
 * and may be replaced with the EUROGRID_MCP_URL
 * environment variable (that override is a labelled
 * reconstruction). The registry record declares NO
 * headers on the remote: no auth header is ever sent,
 * under any environment.
 *
 * A successful upstream result is returned exactly as
 * received, isError flag and extra fields included.
 * Failures — an upstream JSON-RPC error, a non-2xx
 * status, a body that cannot be parsed, or a fetch
 * that throws or times out — become an isError result
 * whose text begins with `eurogrid error:` (that
 * rendering is a labelled reconstruction). Replies may
 * be plain JSON or SSE (`data:` lines); the JSON-RPC
 * message whose id matches the request wins.
 */
import type {
  FetchFn,
  FetchResponseLike,
  ForwardDeps,
  ToolArgs,
  ToolDef,
  ToolResult,
} from "./types.js";

export const VERSION = "0.1.0";

export const DEFAULT_ENDPOINT_URL = "https://entsoemcp.com/mcp";

export const DEFAULT_TIMEOUT_MS = 30000;

export const PROTOCOL_VERSION = "2025-03-26";

/* ------------------------------------------------------------------ */
/* Tool definitions (tools/list literals, verbatim from the live       */
/* capture in harness/fixtures/entsoemcp-tools.json;        */
/* generated programmatically by parsing and re-serialising the        */
/* fixture JSON, never retyped)                                        */
/* ------------------------------------------------------------------ */

export const TOOL_DEFS: ToolDef[] = [
  {
    "description": "List registered ENTSO-E bidding zones.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "active_only": {
          "default": true,
          "type": "boolean",
          "description": "The active only argument for list_zones. Type: boolean. Default: True."
        },
        "cluster": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The cluster argument for list_zones. Default: None."
        }
      },
      "type": "object"
    },
    "name": "list_zones",
    "title": "List bidding zones"
  },
  {
    "description": "List supported ENTSO-E endpoint families.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "family": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The family argument for list_endpoints. Default: None."
        }
      },
      "type": "object"
    },
    "name": "list_endpoints",
    "title": "List data endpoints"
  },
  {
    "description": "List production-type (psr_type) codes. Pass zone= to scope the answer.\n\nMost codes are ENTSO-E's B01..B25 and mean the same thing in every\nENTSO-E zone. A few are source-native (source != \"entsoe\") and exist only\nwhere that source publishes — they express concepts the B-codes cannot,\nso they are NOT interchangeable with a similar-looking B-code. Check\n`source` and read `description` before comparing a code across zones.\n\nPassing zone= also returns `taxonomy_note` for zones that mix taxonomies\n(e.g. GB), and per-code `endpoints` showing where each code comes from.\n\nEach code carries `counts_as_generation`: when False the figure is a net\nflow or net storage number, not production — do not sum it into a\ngeneration total.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The zone argument for list_psr_types. Default: None."
        }
      },
      "type": "object"
    },
    "name": "list_psr_types",
    "title": "List production types"
  },
  {
    "description": "Generic time-series query for ANY registered series endpoint.\n\nOne tool covers every (non-outage) endpoint in the registry, so adding\na new dataset (call `list_endpoints()` to see the current 14) gets an\nMCP surface automatically — no new tool to learn.\n\nArgument shape adapts to the endpoint:\n  • single-zone (day_ahead_price, actual_load, generation_per_type, …)\n    → pass `zone=\"DE_LU\"`\n  • cross-zone  (crossborder_flow, scheduled_exchanges,\n                 net_transfer_capacity_dayahead)\n    → pass `from_zone=\"DE_LU\"` AND `to_zone=\"FR\"`\n  • psr-dependent (generation_per_type, wind_solar_forecast,\n                   installed_generation_capacity)\n    → optionally filter via `psr_types=[\"solar\",\"wind_onshore\"]`\n\n`start`/`end`: UTC by default; `start` inclusive, `end` EXCLUSIVE\n(for \"all of April 2026\" use end=2026-05-01). Pass `tz=\"local\"` or an\nIANA name to interpret as wall-clock in that timezone.\n\n`aggregation`: 'raw' (default — native PT15M/PT60M per endpoint),\n'hourly' (AVG over quarters → one row per hour, useful for the\ngrowing list of PT15M-stored endpoints like DE_LU day_ahead_price),\n'daily', or 'monthly'. For day-ahead prices specifically the auction\nstill clears hourly even where stored at PT15M, so AVG=any-quarter;\nSUM would 4× over-count.\n\nCurrency: price columns keep `_eur_` in their names for stability. An\nendpoint whose rows carry a `currency` column (day-ahead and intraday\nprices, the A81/A15 capacity prices, activated_balancing_price,\nimbalance_prices) labels each row (PLN, HUF, RON, CZK, GBP, …) and the\nresponse `unit` follows it; `unit` is null when the window mixes\ncurrencies (`mixed_currency`) or, for activated_balancing_price and\nimbalance_prices, holds rows of unknown currency\n(`currency_unknown_rows`). Never average a price across rows with\ndifferent `currency`.\n\nSplit periods: when a response carries `split_periods`, some periods hold\nmore than one row — different published series told apart by the listed\ncolumns (activated_balancing_price: `product`, e.g. CZ/SK mFRR standard\nA01 vs specific A02; or `currency`). Never average across them. Keep one\nwith `filters={\"product\": [\"A01\"]}` — `filters` takes any categorical\ncolumn of the endpoint (`{column: [values]}`).\n\nProcess types: activated balancing prices are one endpoint per ENTSO-E\nprocessType (activated_balancing_price = A16 realised; _mfrr_scheduled =\nA60, _mfrr_direct = A61, _afrr_local = A68) — different prices for the\nsame period, never to be merged. `related_series` names the siblings\nholding data for the zone.\n\nEnded series: a window reaching past the day a series stopped upstream\n(a zone that left ENTSO-E, a frozen archive, a series that ended) carries\n`series_ended` — the last day, why, and `successors`: the endpoints that\ncarry it on, each with a ready `call` and a `note` on how it differs. GB\nday-ahead after 2020-12-31 → day_ahead_price_imrp (GBP/MWh); GB\ngeneration after 2021-06-15 → generation_mix (NESO).\n\nOutage-family endpoints (different schema) stay on `get_outages()`.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "endpoint": {
          "type": "string",
          "description": "The endpoint argument for get_series. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_series. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_series. Type: string."
        },
        "zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The zone argument for get_series. Default: None."
        },
        "from_zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The from zone argument for get_series. Default: None."
        },
        "to_zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The to zone argument for get_series. Default: None."
        },
        "aggregation": {
          "default": "raw",
          "type": "string",
          "description": "The aggregation argument for get_series. Type: string. Default: raw."
        },
        "psr_types": {
          "anyOf": [
            {
              "items": {
                "type": "string"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The psr types argument for get_series. Default: None."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_series. Default: None."
        },
        "filters": {
          "anyOf": [
            {
              "additionalProperties": {
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "type": "object"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The filters argument for get_series. Default: None."
        }
      },
      "required": [
        "endpoint",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_series",
    "title": "Get a time series"
  },
  {
    "description": "Day-ahead clearing price for a bidding zone, in the zone's trading\ncurrency (EUR for euro zones; the per-row `currency` column and the\nresponse `unit` say which — GB=GBP, PL/RO/BG carry local-currency eras).\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE.\nFor 'all of April 2026' use start=2026-04-01, end=2026-05-01\n(end=2026-04-30 silently drops the final UTC day — and 1–2 local-time\nhours of April for European zones in CET/CEST). The response's\n`period` block shows the resolved window so you can verify\n(a 30-day month is 720 hours).\n\n`tz`: pass \"local\" to interpret start/end as wall-clock in the zone's\ntimezone, or an explicit IANA name like \"Europe/Berlin\". The server\nconverts to UTC at the boundary.\n\nGB/UK: ENTSO-E's GB day-ahead price ended 2020-12-31, when GB left\nEuropean market coupling. For later windows use\n`get_series(endpoint=\"day_ahead_price_imrp\", zone=\"GB\", …)` — the same\nGB day-ahead auction, GBP/MWh, published ~D-2; a window past a series'\nend answers with `series_ended`, naming the endpoint that carries it on.\n\nIf you're computing a **generation-weighted** price metric — capture\nprice, capture rate, value factor, merchant-PPA achieved price — use\n`get_derivation(slug=\"capture_price\", …)` instead. It runs server-side\nover the full window and returns monthly rows; no row cap, no pagination.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "type": "string",
          "description": "The zone argument for get_day_ahead_prices. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_day_ahead_prices. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_day_ahead_prices. Type: string."
        },
        "aggregation": {
          "default": "raw",
          "type": "string",
          "description": "The aggregation argument for get_day_ahead_prices. Type: string. Default: raw."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_day_ahead_prices. Default: None."
        }
      },
      "required": [
        "zone",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_day_ahead_prices",
    "title": "Get day-ahead prices"
  },
  {
    "description": "Top-Bottom (TBx) spread — daily battery-arbitrage benchmark.\nTBx = sum(top X priced hours) − sum(bottom X priced hours) over the\nday-ahead clearing prices for `zone` on `date`. The day is the SDAC\nmarket day (23/25 hours on DST-transition days). `date` must be a\nbare YYYY-MM-DD — time-bearing strings are rejected.\nReturns both `spread` (<currency>/MW/day) and `mean_spread`\n(<currency>/MWh = spread/X) in the zone's trading currency — see the\nresponse `currency`/`unit` (EUR for euro zones; GB=GBP).\nCommon X: 1, 2, 4. A day past the zone's day-ahead series end (GB after\n2020-12-31) answers with `series_ended`, naming the endpoint that carries\nthe prices on.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "type": "string",
          "description": "The zone argument for get_tb_spread. Type: string."
        },
        "date": {
          "type": "string",
          "description": "The date argument for get_tb_spread. Type: string."
        },
        "x": {
          "default": 2,
          "type": "integer",
          "description": "The x argument for get_tb_spread. Type: integer. Default: 2."
        }
      },
      "required": [
        "zone",
        "date"
      ],
      "type": "object"
    },
    "name": "get_tb_spread",
    "title": "Get top-bottom spread"
  },
  {
    "description": "Actual or forecast load (MW). kind = actual | forecast | both.\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE.\nFor a full calendar month set `end` to the first day of the next\nmonth. Pass `tz=\"local\"` or an IANA name to interpret start/end as\nwall-clock in that timezone.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "type": "string",
          "description": "The zone argument for get_load. Type: string."
        },
        "kind": {
          "type": "string",
          "description": "The kind argument for get_load. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_load. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_load. Type: string."
        },
        "aggregation": {
          "default": "raw",
          "type": "string",
          "description": "The aggregation argument for get_load. Type: string. Default: raw."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_load. Default: None."
        }
      },
      "required": [
        "zone",
        "kind",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_load",
    "title": "Get load (actual or forecast)"
  },
  {
    "description": "Aggregated generation (MW) per production type.\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE.\nFor a full calendar month set `end` to the first day of the next\nmonth. Pass `tz=\"local\"` or an IANA name to interpret start/end as\nwall-clock in that timezone.\n\nGB/UK: ENTSO-E's GB generation ended 2021-06-15. For later windows use\n`get_series(endpoint=\"generation_mix\", zone=\"GB\", …)` (NESO, 2009→now,\nits own wind codes — `list_psr_types(zone=\"GB\")` first); a window past\na series' end answers with `series_ended`, naming that endpoint.\n\nIf you're computing a **generation-weighted** price metric — capture\nprice, capture rate, value factor, merchant-PPA achieved price — use\n`get_derivation(slug=\"capture_price\", …)` instead. It runs server-side\nover the full window and returns monthly rows; no row cap, no pagination.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "type": "string",
          "description": "The zone argument for get_generation. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_generation. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_generation. Type: string."
        },
        "psr_types": {
          "anyOf": [
            {
              "items": {
                "type": "string"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The psr types argument for get_generation. Default: None."
        },
        "aggregation": {
          "default": "raw",
          "type": "string",
          "description": "The aggregation argument for get_generation. Type: string. Default: raw."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_generation. Default: None."
        }
      },
      "required": [
        "zone",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_generation",
    "title": "Get generation by fuel"
  },
  {
    "description": "Cross-border physical flow (MW) between two adjacent zones.\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE.\n`tz=\"local\"` uses the FROM-zone's timezone; or pass an IANA name.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "from_zone": {
          "type": "string",
          "description": "The from zone argument for get_crossborder_flow. Type: string."
        },
        "to_zone": {
          "type": "string",
          "description": "The to zone argument for get_crossborder_flow. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_crossborder_flow. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_crossborder_flow. Type: string."
        },
        "aggregation": {
          "default": "raw",
          "type": "string",
          "description": "The aggregation argument for get_crossborder_flow. Type: string. Default: raw."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_crossborder_flow. Default: None."
        }
      },
      "required": [
        "from_zone",
        "to_zone",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_crossborder_flow",
    "title": "Get cross-border flow"
  },
  {
    "description": "Generation-unit unavailability events (UMM).\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE. An\noutage is returned if it overlaps the window. Pass `tz=\"local\"` or an\nIANA name to interpret start/end as wall-clock in that timezone.\nA zone whose outage feed stopped upstream (GB, 2021-06-15) carries\n`series_ended`: outages announced since then are missing, though older\ndocuments may still schedule events into the window.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "type": "string",
          "description": "The zone argument for get_outages. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_outages. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_outages. Type: string."
        },
        "kind": {
          "default": "generation",
          "type": "string",
          "description": "The kind argument for get_outages. Type: string. Default: generation."
        },
        "min_mw": {
          "anyOf": [
            {
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The min mw argument for get_outages. Default: None."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for get_outages. Default: None."
        }
      },
      "required": [
        "zone",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_outages",
    "title": "Get generation outages"
  },
  {
    "description": "Compare one endpoint across multiple zones.\n\n`start`/`end` default to UTC; `start` inclusive, `end` EXCLUSIVE.\n`tz=\"local\"` is rejected (zones may differ); pass an explicit IANA\ntz like \"Europe/Berlin\" if you need wall-clock alignment.\n`filters={column: [values]}` keeps only rows whose categorical column\nholds one of the values, in every zone (see get_series); zones whose\nperiods hold several rows are listed under `split_periods_by_zone`.\nA zone whose series stopped upstream before the window's end (GB\nday-ahead after 2020-12-31) is listed under `series_ended_by_zone`, with\nthe endpoint that carries it on — an empty `[]` there is not \"no data\nyet\".",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "endpoint": {
          "type": "string",
          "description": "The endpoint argument for compare_zones. Type: string."
        },
        "zones": {
          "items": {
            "type": "string"
          },
          "type": "array",
          "description": "The zones argument for compare_zones. Type: array."
        },
        "start": {
          "type": "string",
          "description": "The start argument for compare_zones. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for compare_zones. Type: string."
        },
        "aggregation": {
          "default": "daily",
          "type": "string",
          "description": "The aggregation argument for compare_zones. Type: string. Default: daily."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The tz argument for compare_zones. Default: None."
        },
        "filters": {
          "anyOf": [
            {
              "additionalProperties": {
                "items": {
                  "type": "string"
                },
                "type": "array"
              },
              "type": "object"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The filters argument for compare_zones. Default: None."
        }
      },
      "required": [
        "endpoint",
        "zones",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "compare_zones",
    "title": "Compare zones"
  },
  {
    "description": "Show ingest coverage and lag for (endpoint × zone) — call before queries\nif you're not sure whether the data is landed yet.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The zone argument for data_coverage. Default: None."
        },
        "endpoint": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The endpoint argument for data_coverage. Default: None."
        }
      },
      "type": "object"
    },
    "name": "data_coverage",
    "title": "Check data coverage"
  },
  {
    "description": "List computed-metric derivations available via get_derivation().\n\nEach derivation is a metric computed on-the-fly from one or more\nlanded endpoints (Tier-2 Parquet). Today: capture_price (monthly\nVWAP capture price + baseload + capture rate per technology;\n\"capture rate\" is the industry-standard name for what the JSON\nresponse calls `quality_factor`), negative_price_hours, residual_load,\nres_share, emissions (monthly CO2 emissions per fuel using IPCC\nAR5 lifecycle factors, production-based), and tb_spread (monthly or\nannual Top-Bottom battery-arbitrage spread TB1/TB2/TB4/TB6 per zone\non SDAC market days; accepts zone='all' for every zone in one call).",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {},
      "type": "object"
    },
    "name": "list_derivations",
    "title": "List derived metrics"
  },
  {
    "description": "Compute **capture price**, **capture rate** (a.k.a. value factor /\nquality factor / Marktwertfaktor), **TBx battery-arbitrage spreads**,\nand other generation-weighted market metrics server-side from landed\nParquet. Use this instead of fetching hourly prices + hourly generation\nyourself and weighting them client-side — server-side aggregation has\nno row cap and no pagination.\n\n`slug`: a key from list_derivations() — today: `\"capture_price\"`,\n`\"negative_price_hours\"`, `\"residual_load\"`, `\"res_share\"`,\n`\"emissions\"`, `\"tb_spread\"`.\n\n`tb_spread` returns monthly (default) or annual (aggregation='annual')\nTop-Bottom spreads TB1/TB2/TB4/TB6 in <currency>/MW per period — the sum\nof daily (top-x minus bottom-x hourly prices) over SDAC market days. The\nonly slug accepting `aggregation`, and the only one accepting\nmulti-zone `zone` ('all', a list, or CSV). Example — annual TB2 across\nevery European market in ONE call:\n  get_derivation(\"tb_spread\", \"2025-01-01\", \"2026-01-01\",\n                 zone=\"all\", aggregation=\"annual\")\nFor a single day's top/bottom hour TIMESTAMPS use get_tb_spread.\n\n`capture_price` returns monthly rows per (zone, psr_type, currency) with\ncolumns: currency, capture_price_eur_per_mwh, baseload_price_eur_per_mwh,\nquality_factor (the capture rate = capture/baseload), total_gen_mwh,\nn_hours. Months are bucketed by local time using the zone's IANA\ntimezone.\n\nENDED INPUTS: when an input series stopped upstream before the window's\nend, the answer carries `series_ended` (per zone for a multi-zone\ntb_spread): which inputs, why, what carries each on, and any metric that\ncarries this one on. GB: ENTSO-E's day-ahead price ended 2020-12-31, so\nGB capture_price, negative_price_hours and tb_spread stop there;\n`capture_price_mid` covers GB 2016-09 → now against the Market Index\nPrice (a traded index, not the auction — read its note).\n\nCURRENCY (capture_price and tb_spread alike): the `*_eur_per_mwh` /\n`tb*_eur_per_mw` key names are FIXED for API stability and do NOT track\nthe actual unit — read the row's `currency` column, which is\nauthoritative (EUR for euro zones, GBP for GB, PLN/RON/BGN for the\nPL/RO/BG local-currency eras). The response echoes it top-level as\n`currency`; a window spanning two currencies instead sets `unit` to null\nwith `mixed_currency: true` and a `currencies` list. A month (or period)\nspanning a redenomination splits into one row PER CURRENCY, each computed\nonly from that currency's hours — so never average or sum a price column\nacross rows with different `currency` values. Summing `total_gen_mwh`\nacross them IS correct: the split rows partition the month's hours rather\nthan duplicating them. `quality_factor` is a ratio and stays comparable\nacross currencies.\n\n`emissions` returns monthly rows per (zone, psr_type) with columns:\ngeneration_mwh, n_hours, emission_factor_kg_per_mwh, emissions_t_co2.\nProduction-based; IPCC AR5 lifecycle factors. Zero-emission rows\n(nuclear, wind, solar, hydro, geothermal, marine) appear with\nemissions_t_co2 = 0 — useful for stacked charts.\n\nFilter via `psr_types=[\"solar\",\"wind_onshore\",\"wind_offshore\"]` (or\nraw B-codes like \"B16\") to get only the technologies you care about.\nDefaults to all psr_types that have generation data.\n\nExample — Spain solar capture price, last 12 months:\n  get_derivation(\"capture_price\", \"2025-05-01\", \"2026-05-01\",\n                 zone=\"ES\", psr_types=[\"B16\"], tz=\"Europe/Madrid\")\nExample — Germany 2024 emissions by fuel:\n  get_derivation(\"emissions\", \"2024-01-01\", \"2025-01-01\",\n                 zone=\"DE_LU\", tz=\"Europe/Berlin\")\nReturns 12 monthly rows in one call; no pagination.",
    "inputSchema": {
      "additionalProperties": false,
      "properties": {
        "slug": {
          "type": "string",
          "description": "The slug argument for get_derivation. Type: string."
        },
        "start": {
          "type": "string",
          "description": "The start argument for get_derivation. Type: string."
        },
        "end": {
          "type": "string",
          "description": "The end argument for get_derivation. Type: string."
        },
        "zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "items": {
                "type": "string"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The zone argument for get_derivation. Default: None."
        },
        "from_zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The from zone argument for get_derivation. Default: None."
        },
        "to_zone": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The to zone argument for get_derivation. Default: None."
        },
        "psr_types": {
          "anyOf": [
            {
              "items": {
                "type": "string"
              },
              "type": "array"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The psr types argument for get_derivation. Default: None."
        },
        "aggregation": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "The aggregation argument for get_derivation. Default: None."
        },
        "tz": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": "local",
          "description": "The tz argument for get_derivation. Default: local."
        }
      },
      "required": [
        "slug",
        "start",
        "end"
      ],
      "type": "object"
    },
    "name": "get_derivation",
    "title": "Get a derived metric"
  }
];

export const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);

/** Whether `name` belongs to the captured surface. */
export function isKnownTool(name: string): boolean {
  return TOOL_NAMES.includes(name);
}

/* ------------------------------------------------------------------ */
/* Forwarding client                                                   */
/* ------------------------------------------------------------------ */

function errorResult(detail: string): ToolResult {
  return {
    content: [{ type: "text", text: `eurogrid error: ${detail}` }],
    isError: true,
  };
}

function rpcErrorMessage(error: unknown): string {
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
    return JSON.stringify(error);
  }
  return String(error);
}

/**
 * Read a JSON-RPC response body, tolerating SSE framing.
 * Returns the message whose id matches `expectedId` when
 * present, otherwise the last parseable message, otherwise
 * null when nothing in the body parses.
 */
export function parseRpcBody(
  text: string,
  expectedId?: number,
): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const candidates: Record<string, unknown>[] = [];
  const tryPush = (payload: string): void => {
    try {
      const parsed: unknown = JSON.parse(payload);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        candidates.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Not a JSON payload; skip this candidate.
    }
  };
  if (trimmed.includes("data:")) {
    for (const line of trimmed.split("\n")) {
      const t = line.trim();
      if (!t.startsWith("data:")) continue;
      const payload = t.slice("data:".length).trim();
      if (payload !== "" && payload !== "[DONE]") tryPush(payload);
    }
  } else {
    tryPush(trimmed);
  }
  if (candidates.length === 0) return null;
  if (expectedId !== undefined) {
    const match = candidates.find((c) => c.id === expectedId);
    if (match !== undefined) return match;
  }
  return candidates[candidates.length - 1];
}

async function defaultFetch(
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
): Promise<FetchResponseLike> {
  return fetch(url, init) as unknown as FetchResponseLike;
}

/**
 * A forwarding client holding a single upstream session,
 * opened lazily on first use and reused from then on
 * (for the process lifetime in the MCP server, or for a
 * single invocation in the CLI).
 */
export class EurogridClient {
  private readonly deps: ForwardDeps;
  private sessionId: string | null = null;
  private ready = false;
  private sessionPromise: Promise<void> | null = null;
  private idCounter = 0;

  constructor(deps: ForwardDeps = {}) {
    this.deps = deps;
  }

  private fetchFn(): FetchFn {
    return this.deps.fetchFn ?? defaultFetch;
  }

  private endpointUrl(): string {
    if (this.deps.url && this.deps.url.trim() !== "") return this.deps.url.trim();
    const raw = (this.deps.env ?? process.env).EUROGRID_MCP_URL;
    if (raw && raw.trim() !== "") return raw.trim();
    return DEFAULT_ENDPOINT_URL;
  }

  private timeoutMs(): number {
    if (typeof this.deps.timeoutMs === "number" && this.deps.timeoutMs > 0) {
      return this.deps.timeoutMs;
    }
    return DEFAULT_TIMEOUT_MS;
  }

  private nextId(): number {
    this.idCounter += 1;
    return this.idCounter;
  }

  private async post(
    body: unknown,
    withSession: boolean,
  ): Promise<FetchResponseLike> {
    // The registry record declares NO headers on the remote:
    // no Authorization (or any other auth) header is ever sent.
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };
    if (withSession && this.sessionId !== null) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs());
    try {
      return await this.fetchFn()(this.endpointUrl(), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async ensureSession(): Promise<void> {
    if (this.ready) return;
    if (this.sessionPromise === null) {
      this.sessionPromise = (async () => {
        const initId = this.nextId();
        const initRes = await this.post(
          {
            jsonrpc: "2.0",
            id: initId,
            method: "initialize",
            params: {
              protocolVersion: PROTOCOL_VERSION,
              capabilities: {},
              clientInfo: { name: "eurogrid", version: VERSION },
            },
          },
          false,
        );
        const sessionId = initRes.headers.get("mcp-session-id");
        if (sessionId) this.sessionId = sessionId;
        const initText = await initRes.text();
        const initParsed = parseRpcBody(initText, initId);
        if (initParsed !== null && initParsed.error) {
          throw new Error(rpcErrorMessage(initParsed.error));
        }
        if (initRes.status < 200 || initRes.status >= 300) {
          throw new Error(`HTTP ${initRes.status}`);
        }
        if (initParsed === null && initText.trim() !== "") {
          throw new Error("malformed response");
        }
        const initializedRes = await this.post(
          { jsonrpc: "2.0", method: "notifications/initialized" },
          true,
        );
        try {
          await initializedRes.text();
        } catch {
          // Nothing needed from the notification response body.
        }
        this.ready = true;
      })();
    }
    try {
      await this.sessionPromise;
    } catch (err) {
      this.sessionPromise = null;
      this.sessionId = null;
      throw err;
    }
  }

  /** Forward one tool call; upstream failures come back as isError results. */
  async callTool(name: string, args: ToolArgs): Promise<ToolResult> {
    try {
      await this.ensureSession();
    } catch (err) {
      return errorResult(err instanceof Error ? err.message : String(err));
    }

    const callId = this.nextId();
    let callRes: FetchResponseLike;
    try {
      callRes = await this.post(
        {
          jsonrpc: "2.0",
          id: callId,
          method: "tools/call",
          params: { name, arguments: args ?? {} },
        },
        true,
      );
    } catch (err) {
      return errorResult(
        `request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const parsed = parseRpcBody(await callRes.text(), callId);
    if (parsed !== null && parsed.error) {
      return errorResult(rpcErrorMessage(parsed.error));
    }
    if (callRes.status < 200 || callRes.status >= 300) {
      return errorResult(`HTTP ${callRes.status}`);
    }
    if (parsed === null) return errorResult("malformed response");
    const result = parsed.result as ToolResult | undefined;
    if (result === undefined || result === null || typeof result !== "object") {
      return errorResult("malformed response");
    }
    // Hand the upstream result back exactly as received.
    return result;
  }
}

/** Build a forwarding client; tests inject a fake fetch and env through deps. */
export function createClient(deps: ForwardDeps = {}): EurogridClient {
  return new EurogridClient(deps);
}

/** One-shot helper: a fresh client for a single call (the CLI path). */
export async function callTool(
  name: string,
  args: ToolArgs,
  deps: ForwardDeps = {},
): Promise<ToolResult> {
  return new EurogridClient(deps).callTool(name, args);
}
