# Ardee prototype: deliverables and production readiness

This page lists what the Ardee prototype delivers. For each deliverable it says whether ROQIT's production platform can already support it:

- **roqit-api-internal** (the backend);
- **roqit-web-internal** (the web app).

The prototype runs on sample data in the browser only. This page answers the next question: if Ardee signs, what can go live on today's ROQIT platform, and what has to be built?

> **Source.** A read-only code survey on **2 December 2026**. Both internal repos were on branch `bug-fix/dn-01-stale-alerts`. Neither repo mentions Ardee. Re-check before quoting dates or effort to the client.

## How to read the verdicts

| Verdict | Meaning |
|---|---|
| ✅ **Ready** | The API and the screen both exist. Mostly configuration and onboarding. |
| 🟡 **Extend** | Part of it exists. It needs new fields, endpoints, screens or detectors. |
| ❌ **New build** | Nothing exists today. It needs a new module in the API and the web app. |

## 1. What the prototype delivers

Built against [docs/prototype-requirements-v1.0.pdf](docs/prototype-requirements-v1.0.pdf). PRs #1–#3 are merged into `main`.

| # | Deliverable | What's in the prototype |
|---|---|---|
| D1 | **App shell** | Left navigation, top bar (tenant, site filter, date range Today / Yesterday / 7 / 30 / 90 days / Custom), SAMPLE DATA banner, 5 demo roles, each with its own menu (Plant Manager locked to Unit 2), ROQIT theme |
| D2 | **Overview** | KPI rows. **Fleet:** total, online, moving, stopped, offline. **Fleet attendance:** total, fixed drivers, contractual drivers. **Trips, fuel & weighbridge:** trips, distance, fuel consumed, fuel alerts, total weight dispatched / completed trips. Also charts, "Needs your action" and a recent activity feed. Every number links to its module. |
| D3 | **Live Map** | Markers by status, filters, search by registration number, vehicle panel (driver, speed, ignition, fuel), route playback. Vendor vehicles appear only as "last seen at gate". |
| D4 | **Vehicles** | Fitted and not-fitted fleet, GPS / fuel-sensor status, add / edit / delete, export, detail page with trips, fuel, signals and weighbridge history |
| D5 | **Drivers** | KPIs, list, profile with attendance, assigned vehicle and trips |
| D6 | **Trips** | Summary, filters, trip count and km per vehicle, trip detail with route map, loaded / empty tag |
| D7 | **Hubs** | 7 hubs, hub cards, hub detail (attendance, vehicles, check-ins, site activity) |
| D8 | **Attendance** | Employees and third-party staff. KPI panel: Total = Rostered + On leave + Weekly off, with own / contract split and utilisation, definitions on hover. Exceptions, Hub → Department / Company grouping, add / edit people. |
| D9 | **People / org tree** | Head office → hub → department → people. "Viewing as" picker with role-based visibility: you see your managers and everyone under you, and a role can narrow its view but never widen it. Profiles. |
| D10 | **Signals** | Unified inbox, filters by category / severity / site / date, Open / Acknowledge / Resolve with status history |
| D11 | **Fuel & Energy** | Sensor counts, levels, refuels, drops ("review needed", never "theft"), consumption, vehicle fuel history |
| D12 | **Fuel storage** | Unit fuel tanks and barrels: stock ledger, receive fuel, issues matched to refuels, reorder alerts |
| D13 | **Workshop stores and Inventory** | Spare-parts stock book and catalogue; plant supplies (PPE, consumables …) |
| D14 | **ANPR and Weighbridge** | Plate detections, tare / gross / net weighments, ANPR ↔ weighment matching, manual plate correction, unmatched exceptions, simulated live feed |
| D15 | **Reports** | All 9 requirement reports plus stock reports, with filters and CSV export |
| D16 | **Configuration** | Sites, thresholds (fuel drop, low fuel, ANPR window, tare tolerance, reorder levels), demo reset |
| D17 | **Data rules and tests** | One shared sample-data source; the requirement counts reconcile (50 vehicles, 35 fitted, 115 people …). 156 unit tests and a 45-step browser smoke test. |

**Acceptance criteria (requirements §8):** all 13 are built, and the smoke test exercises them. Formal sign-off against each criterion (Status step 6 in the README) is still open.

## 2. Can the internal platform deliver it?

| # | Deliverable | roqit-api-internal | roqit-web-internal | Verdict |
|---|---|---|---|---|
| D1 | App shell | Tenants and hubs exist. Roles are FleetManager, Dispatcher, Driver and viewers, and can be scoped by operator, not by site. | Nav, tenant switcher and per-page date picker exist. No global site filter, no 90-day preset. (The role switcher is demo-only, so it isn't needed.) | 🟡 Extend |
| D2 | Overview | `/analytics/snapshot`, widgets, vehicle / trip / device stats | Dashboard with signals, trips, action queue and analytics. No online / offline / moving / stopped cards, no fitted split, no attendance or weighbridge KPIs. | 🟡 Extend |
| D3 | Live Map | `/tracking/live`, live states, flespi ingest (Teltonika, Ruptela), dash-cam adapters (Howen, LightMetrics) | MapLibre live map, status chips, fuel in popup. No search by reg no; no fleet playback (mining only); no vendor-visits layer. Fleet route points exist only per trip, with no date-range endpoint. | 🟡 Extend |
| D4 | Vehicles | CRUD, bulk import, own / vendor via operator, device attach / status | List, detail, create / edit / delete, bulk upload. No vehicle category, no stored assigned driver, no per-vehicle sensor-status flag, no list export, no weighbridge history. | 🟡 Extend |
| D5 | Drivers | Driver CRUD, score, trips. Attendance only from the AlcoBrake (AAMS) device. | People list with driver profile (details, trips, alcohol test). No general vehicle ↔ driver assignment. | 🟡 Extend |
| D6 | Trips | Trip detection from telemetry; filters by vehicle / driver / date; stats; CSV; trip detail | Trips list, stats, CSV, trip route map, distance report. Loaded / empty is set by a classifier or by hand, not from load data; no vehicle-wise count view. | ✅ Ready (small gaps) |
| D7 | Hubs | Hubs as assets, with address, location and parent hub | Hub list with create / edit / delete. **No hub detail page.** | 🟡 Extend |
| D8 | Attendance (employees + third party) | Only AAMS driver attendance and mobile driver check-in. No employee / third-party people, no biometric hub device, no roster, leave or weekly off, no missed-punch exceptions. | None | ❌ New build |
| D9 | People / org tree, role-based visibility | No manager, reports-to or department fields | Flat people list; permissions are per module, not per reporting line | ❌ New build |
| D10 | Signals | Signals with severity, status journal, acknowledge / escalate / resolve / suppress, summary, trend | Strong inbox with detail sheet and history. No site filter; no ANPR or attendance categories (those depend on D8 and D14). | ✅ Ready (small gaps) |
| D11 | Fuel & Energy | Fuel level, refuel signal, consumption report. **No fleet drain / drop detector** (mining has one). | No fuel page: fuel tile, trip fuel KPIs, consumption report. Fuel history chart is mining-only. | 🟡 Extend (sizeable) |
| D12 | Fuel storage (tanks, barrels) | None (the infrastructure "fuel-tank low" pack is an empty stub) | None | ❌ New build |
| D13 | Workshop stores / Inventory | None (maintenance records have no parts stock) | None | ❌ New build |
| D14 | ANPR and Weighbridge | None ("weighbridge" exists only as a mining geofence zone; marked post-POC in the docs) | None | ❌ New build |
| D15 | Reports + CSV | 11 fleet reports with CSV (distance, trips, utilisation, consumption …) | Reports panel with filters; CSV / PDF / XLSX | 🟡 Extend: add attendance, fuel events, signals, ANPR / weighbridge and hub summary reports |
| D16 | Configuration | Per-tenant signal thresholds, devices, members. Offline / stale thresholds are hard-coded (30 min / 24 h). | Devices, geofences, signal rules, shifts, members, integrations. No "Sites" entity; no reorder levels. | 🟡 Extend |
| D17 | Data rules | Postgres with tenant isolation (RLS), Timescale telemetry | N/A | ✅ Ready (platform), production data replaces the sample data |

### Summary

| Verdict | Count | Deliverables |
|---|---|---|
| ✅ Ready | 3 | Trips, Signals, platform data (D6, D10, D17) |
| 🟡 Extend | 9 | Shell, Overview, Live Map, Vehicles, Drivers, Hubs, Fuel & Energy, Reports, Configuration |
| ❌ New build | 5 | Attendance, Org tree, Fuel storage, Workshop / Inventory, ANPR & Weighbridge |

## 3. What this means

- **Can go live first, on today's platform:** vehicle tracking, the live map, trips and distance, signals and the fleet reports. This is ROQIT's core, and the devices Ardee needs are already supported (GPS trackers through flespi, fuel sensors).
- **Biggest gaps:** the modules that make Ardee different from a standard fleet customer.
  1. **ANPR + weighbridge.** New hardware integration (cameras and weighbridge indicators), plate ↔ weighment matching, and correction workflow.
  2. **Workforce attendance.** Biometric device integration per hub, employees and third-party people, roster, leave and exceptions.
  3. **Org hierarchy and site-scoped access.** Reporting lines, departments, and roles limited to a site (Plant Manager, Security, HR).
  4. **Fuel storage and stores inventory.** Stock ledgers, receipts, issues and reorder levels.
  5. **Fleet fuel-drop detection.** It can reuse the mining detector.
- **Suggested phasing:**
  - **Phase 1:** fleet, trips, signals and reports on the existing platform.
  - **Phase 2:** fuel drops, fuel storage, hub detail and site-scoped roles.
  - **Phase 3:** ANPR / weighbridge, workforce attendance and the org tree.
- **Before committing dates:** confirm the attendance-device and weighbridge / ANPR vendors with Ardee. Both integrations depend on what hardware they buy.
