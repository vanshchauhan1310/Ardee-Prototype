# Data contract

This is how the prototype's data works and who owns which files, so two people can build pages at the same time without breaking each other's numbers.

## The one rule

**Pages never make up data.** Every number on every page comes from the hooks in `src/store/selectors.ts`, filtered by `useFilters()` (role, site, date range). That is what makes the Overview agree with each module, as the requirements ask (section 7: "All counts shown on the Overview page must reconcile with records in the relevant module").

## Who owns what

| Area | Files | Owner |
|---|---|---|
| Data layer | `src/data/*`, `src/store/demo.ts`, `src/store/selectors.ts`, `src/store/clock.ts`, `src/config/thresholds.ts` | Vansh |
| Signals, Fuel & Energy, Weighbridge, Reports, Configuration (steps 4–5) | `src/pages/signals/`, `src/pages/fuel/`, `src/pages/weighbridge/`, `src/pages/reports/`, `src/pages/configuration/` | Vansh |
| Map geometry: GPS tracks, live positions, route playback | `src/map/` (new) | Teammate |
| Overview, Live Map, Vehicles, Drivers, Trips, Hubs, Attendance (steps 2–3) | `src/pages/overview/`, `src/pages/live-map/`, … | Teammate |
| Shared, change with care | `src/pages/registry.tsx` (one line per page), `src/components/`, `src/config/` | Both |

You need something new from the data layer, like a field or a helper? Ask, or add it in a small separate commit, so it doesn't get mixed into page work.

## What's in the data (`src/data/`)

Everything is generated in the browser when the app loads, from fixed seeds. The same day always gives the same data. **Configuration → Reset demo data** makes it again for "now".

| Data | Hook | Notes |
|---|---|---|
| Vehicles (50) | `useVehicles()` | 35 Ardee GPS-fitted (28 online: 18 `moving`, 6 `stopped`, 4 `idle`; 7 `offline`), 3 Ardee not fitted, 12 vendor. `status` is the status right now. Includes vehicles added during the demo. |
| People (115) | `usePeople()` | 80 employees (30 drivers) + 35 third-party (15 vendor drivers). `isDriver`, `vehicleId`, `hubId`, `shift`. Mobile numbers are masked on purpose. Includes people added during the demo (they get one attendance record for today: yet to check in). |
| Devices | `useDevices()` (vehicles have a GPS tracker and, on 20, a fuel sensor) | 35 GPS trackers, 20 fuel sensors, 7 attendance devices (Unit 4's is offline), 3 ANPR cameras, 3 weighbridge indicators |
| Vendors, contractors | `useVendors()`, `useContractors()` | Siddhi Vinayaka Transport is real; the other names are made up. |
| Trips | `useTrips()` | 90 days for the 35 fitted vehicles: `start`, `end`, `from`/`to` places with coordinates, `km`, `maxSpeedKmh`, `status`. Moving vehicles have exactly one `in_progress` trip, which spans now. Use `kmSoFar(trip, now)` for a trip in progress. `km` is the straight line between `from` and `to` × a road factor (1.25–1.45, at least 2 km); the duration is km ÷ speed. A vehicle with a driver runs only while the driver is on duty (Ardee drivers: shift `D`, 06:00–18:00), from 15–45 min after check-in to check-out, never on their weekly off, leave or absent days, and each day ends back at the hub. A moving vehicle outside its driver's duty (early morning, night) has an in-progress trip with no `driverId`. |
| Attendance | `useAttendance()` | One record per person per day. Today: `checked_in` / `checked_out` / `yet_to_check_in` / `absent` / `leave` / `weekly_off`. Past days: `present` / `missed_check_in` / `missed_check_out` / `absent` / `leave` / `weekly_off`. `pendingSync` marks Unit 4's records, because its device is offline. |
| Fuel | `useFuelData()`, `useFuelEvents()`, `useFuelDays()` | 20 sensor vehicles. The level follows each vehicle's own trips. `levelAt(points, t)` gives the level at any time. |
| Weighbridge | `useWeighbridge()` | `detections` and `weighments`, with class, links, tare/gross/net and exceptions already worked out |
| Signals | `useSignals()` | Every alert and event, with its current status |
| Thresholds | `useThresholds()` | Editable in Configuration. Fuel drop, low fuel and the weighbridge exceptions are worked out with them. |

### The requirements' "today" counts

These are built in, and tested in `src/data/data.test.ts`:

| Count | Value |
|---|---|
| Vehicles | 50 (35 fitted / 15 without GPS) |
| Online / offline | 28 / 7 |
| Moving / stopped-idle | 18 / 10 |
| People | 115 |
| Drivers | 45 |
| Hubs | 7 |
| Fuel events today | 12: 6 refuels, 3 drops, 3 low fuel |
| Weighbridge transactions today | 42: Unit 2 20, Unit 1 14, Unit 5 8 |

The 3 low-fuel events need the vehicles to have driven a little, so the 12 is complete from about **08:30**. Earlier in the day there are fewer low-fuel events.

TS 12 UE 0199 and TS 09 UC 5336 are kept off today's generated weighments. That way, in the live weighbridge demo they always start with a first weight. They still appear in earlier days.

### Definitions for the Overview cards (requirements 4.2)

The cards sit in three rows, each with a heading that says which time it covers (2026-11-30):

**Row 1: Fleet · Right now**

| Card | Computed from |
|---|---|
| Total Fleet | All vehicles in the site filter; sub line splits `ownership` (Ardee / vendor) |
| Vehicles Online | `useVehicles()` with `fitment === "fitted"` and `status !== "offline"`; sub line: of the GPS-fitted, with % |
| Moving | `status === "moving"` |
| Stopped | `status` is `"stopped"` or `"idle"`; sub line splits them (idle = engine on) |
| Vehicles Offline | Fitted vehicles with `status === "offline"`; sub line: the longest, from `offlineForMin` + time since `generatedAt` |

**Row 2: Fleet Attendance · Today** (drivers only; value = present / scheduled)

| Card | Computed from |
|---|---|
| Fixed Drivers | Today's `useAttendance()` records of people with `isDriver` and `category === "employee"`. Present = `checked_in` + `checked_out`; scheduled = `isRostered` (not leave, not weekly off). Present + yet to check in + absent = scheduled. |
| Contractual Drivers | The same, for drivers with `category === "third_party"` |
| Total Attendance | Fixed Drivers + Contractual Drivers, field by field |

Everyone's attendance (employees and third-party staff too) stays on the Attendance page and in the "Sites / hubs" table.

**Row 3: Trips, fuel & weighbridge · the date range**

| Card | Computed from |
|---|---|
| Trips | `useTrips()` with `start` in the range: completed + in progress. Cancelled aren't counted, as on the Trips page ("Trips run"). |
| Distance Travelled | Sum of `kmSoFar(trip, now)` over the same trips. It must equal the Trips page total. |
| Fuel Consumed | `useFuelDays()` for fuel-sensor vehicles, whole days from `startOfDay(range.from)`: the Fuel & Energy page's "Consumed" card. Sub line: km / L from the same days. |
| Fuel Alerts | `useSignals()` with `type` in `fuel.refuel`, `fuel.drop`, `fuel.low`, `status === "open"`, time in range: the requirements' "open fuel drain/drop, refuelling and low-fuel alerts" (12 today). Litres come from the matching fuel events. Sensor health (`fuel.sensor_offline`) and `fuel.abnormal` aren't counted; sensors offline are shown in the sub line. |
| Weighbridge Transactions | `useWeighbridge().weighments` with `first.time` in range. Value = the ticket count (42 today), as the Weighbridge page's "Weighbridge transactions". Sub line: completed / open, then the net tonnes out (completed `outward`, with the load count) and in (completed `inward`), all trucks including vendors. Tonnes match the Weighbridge page's "Material out / in (net)" cards. |

**Row 4: charts** (`src/pages/overview/overview-charts.tsx`)

The trends cover the date range when it spans 7 days or more; otherwise (Today, Yesterday) the last 14 days up to today.

| Chart | Computed from |
|---|---|
| Vehicle status · right now | Donut of the fleet: moving / stopped / idle / offline (GPS-fitted) and No GPS (not fitted + vendor). Adds up to Total Fleet. |
| Fleet attendance trend | Per day, % present of scheduled for fixed and for contractual drivers. Present = `isPresent()` in `pages/attendance/attendance-meta.ts`, the same function as the Attendance and Drivers panels: today checked in / out, a past day a full day or a missed punch. Today's point equals the row 2 cards. |
| Fuel trend | Per day, `consumedL` of `useFuelDays()` for fuel-sensor vehicles; today's bar is lighter (so far). Today's bar equals Fuel Consumed when the range is today. |

Hubs (7) are no longer a card; they are the rows of the "Sites / hubs" table on the same page.

Filter with `inRange(t, range)` and `inSite(siteId, site)` from `selectors.ts`, and `range` / `site` from `useFilters()`.

## Map geometry (teammate)

Trips carry `from` and `to` places with coordinates. Draw each route between them; a gently curved or waypointed polyline is fine, since there's no routing API locally. Place each vehicle on its route:

| Status | Where it is |
|---|---|
| `moving` | Along its `in_progress` trip, at share `(now − start) / (end − start)` |
| `stopped` / `idle` | At the `to` of its last trip, or its home hub if it has none today |
| `offline` | Where it was at `now − offlineForMin` |
| No GPS (`fitment !== "fitted"`) | Never on the live map. Vendor vehicles appear only in the "Recent site visits" layer, from `useWeighbridge().detections`, labelled "last detected at gate". |

Keep `status` as it is: the requirements' counts depend on it. Positions can move every tick; statuses don't.

## Links other pages use

Signals and other pages link to these. Please keep them working:

- `/vehicles/:vehicleId`: vehicle detail (`vehicleId` is the normalised plate, e.g. `TS09UC5336`)
- `/trips?trip=:tripId`
- `/attendance?person=:personId`, `/attendance?hub=:siteId`
- `/fuel-energy?vehicle=:vehicleId`
- `/weighbridge?ticket=:ticketId`, `/weighbridge?tab=detections&detection=:id`

## Changing data from a page

Use the actions on `useDemo()` (in `store/demo.ts`):

- `addVehicle`, `editVehicle`
- `addPerson`, `editPerson` (employees, third party, drivers; Add/Edit on Attendance and Drivers)
- `deleteVehicle`, `deletePerson`, `deleteTrip`, `deleteWeighment`, `deleteSignal` (Delete is shown to Management only). The rules, in `store/overlay.ts`:
  - A deleted vehicle takes its trips, fuel events and devices (GPS tracker, fuel sensor) with it, so totals still reconcile. Its driver is unassigned. Its past weighments read as "Unregistered vehicle".
  - A deleted person takes their attendance records with it; a vehicle they drove is left without a driver.
  - A record added during the demo is simply removed. A generated record is hidden until Reset, so its plate or person ID can't be reused until then.
- `setSignalStatus`
- `correctDetectionPlate`, `correctTicketPlate`, `tagPlate`
- `setThresholds`
- `resetDemo`

They are saved in localStorage, and everything that depends on them updates.
