import type { SiteId } from "@/config/sites";
import { SITES } from "@/config/sites";
import {
  FIRST_NAMES_F,
  FIRST_NAMES_M,
  SURNAMES_ANDHRA,
  SURNAMES_MAHARASHTRA,
  SURNAMES_TELANGANA,
} from "./names";
import { normalizePlate } from "./plates";
import { chance, int, pick, rng, type Rng } from "./random";
import type {
  Contractor,
  Device,
  LiveStatus,
  Person,
  Shift,
  Vehicle,
  VehicleCategory,
  Vendor,
} from "./types";

/*
 * Master data: vendors, contractors, 50 vehicles, 115 people, devices.
 * Counts follow the requirements doc section 7 and plan section 3.3:
 *   50 vehicles = 35 Ardee GPS-fitted (28 online: 18 moving, 6 stopped, 4 idle; 7 offline)
 *               + 3 Ardee not fitted + 12 vendor (no GPS)
 *   115 people  = 80 employees (30 drivers) + 35 third-party (15 vendor drivers)
 * Real details from the site visit report: TS 09 UC 5336, TS 09 FB 5714,
 * TS 12 UE 0199 (Siddhi Vinayaka Transport), AP 23 AD 1555, 8 trailers
 * (6 at JSW Dolvi), 4 Bolero, 2 DCM. Everything else is made up.
 */

export const ARDEE_COMPANY = "Ardee Engineering Ltd";

export const VENDORS: readonly Vendor[] = [
  { id: "V-SVT", name: "Siddhi Vinayaka Transport", kind: "transport", dummy: false },
  { id: "V-SBR", name: "Sri Balaji Roadlines", kind: "transport", dummy: true },
  { id: "V-DFC", name: "Deccan Freight Carriers", kind: "transport", dummy: true },
  { id: "V-KCS", name: "Krishna Crane Services", kind: "crane", dummy: true },
];

export const CONTRACTORS: readonly Contractor[] = [
  { id: "C-SFS", name: "Shield Force Security Services", service: "Security" },
  { id: "C-CPF", name: "CleanPro Facility Services", service: "Housekeeping" },
  { id: "C-SRM", name: "Sai Ram Manpower Services", service: "Labour" },
];

// ------------------------------------------------------------- vehicles --

interface Spec {
  tareKg: number;
  capacityKg: number;
  /** Set only for categories that get a fuel sensor (plan 3.3: trailers, trucks, DCMs). */
  tankL?: number;
}

const SPECS: Record<VehicleCategory, Spec> = {
  Trailer: { tareKg: 14_500, capacityKg: 30_000, tankL: 400 },
  Truck: { tareKg: 9_400, capacityKg: 16_500, tankL: 350 },
  Tipper: { tareKg: 11_600, capacityKg: 16_000 },
  DCM: { tareKg: 4_300, capacityKg: 4_500, tankL: 160 },
  Bolero: { tareKg: 1_650, capacityKg: 600 },
  Pickup: { tareKg: 1_900, capacityKg: 1_700 },
  Crane: { tareKg: 14_200, capacityKg: 0 },
};

type Row = [plate: string, category: VehicleCategory, model: string, site: SiteId, status: LiveStatus, offlineForMin?: number];

/** Ardee's 35 GPS-fitted vehicles. Fuel sensors on trailers, trucks and DCMs (20). */
const ARDEE_FITTED: readonly Row[] = [
  ["TS 15 UB 4401", "Trailer", "Tata Signa 4825.T tractor-trailer", "unit-7", "moving"],
  ["TS 15 UB 4402", "Trailer", "Tata Signa 4825.T tractor-trailer", "unit-7", "moving"],
  ["TS 15 UB 4417", "Trailer", "Tata Signa 4825.T tractor-trailer", "unit-7", "stopped"],
  ["TS 15 UC 2286", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-7", "moving"],
  ["TS 15 UC 2290", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-7", "idle"],
  ["TS 15 UC 2291", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-7", "offline", 35],
  ["TS 09 UD 7712", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-2", "moving"],
  ["TS 09 UD 7719", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-2", "moving"],
  ["TS 09 UC 5336", "Truck", "Ashok Leyland 2820", "unit-2", "stopped"],
  ["TS 15 UA 6120", "Truck", "Tata LPT 2518", "unit-2", "moving"],
  ["TS 15 UA 6125", "Truck", "Tata LPT 2518", "unit-3", "idle"],
  ["TS 08 UF 3314", "Truck", "Eicher Pro 6028", "unit-1", "moving"],
  ["TS 08 UF 3320", "Truck", "Eicher Pro 6028", "unit-1", "offline", 180],
  ["TS 07 UG 9015", "Truck", "BharatBenz 2823R", "unit-4", "stopped"],
  ["TS 15 UB 1187", "Truck", "Tata LPT 2518", "unit-3", "moving"],
  ["AP 39 TF 4821", "Truck", "Tata LPT 1918", "unit-5", "moving"],
  ["AP 39 TF 4836", "Truck", "Tata LPT 1918", "unit-6", "offline", 1_560],
  ["AP 39 TG 1102", "Truck", "Ashok Leyland 2820", "unit-5", "moving"],
  ["TS 15 UC 8810", "Tipper", "Tata Signa 2823.K", "unit-2", "moving"],
  ["TS 15 UC 8814", "Tipper", "Tata Signa 2823.K", "unit-3", "offline", 300],
  ["TS 08 UG 2241", "Tipper", "BharatBenz 2828C", "unit-1", "idle"],
  ["AP 39 TH 3390", "Tipper", "Tata Signa 2823.K", "unit-5", "moving"],
  ["AP 39 TH 3395", "Tipper", "Tata Signa 2823.K", "unit-6", "stopped"],
  ["TS 09 UE 4120", "DCM", "Eicher Pro 2059 container", "unit-2", "moving"],
  ["TS 09 UE 4126", "DCM", "Eicher Pro 2059 container", "unit-3", "offline", 52],
  ["TS 09 EZ 7781", "Bolero", "Mahindra Bolero", "unit-1", "stopped"],
  ["TS 09 FA 1209", "Bolero", "Mahindra Bolero", "unit-2", "moving"],
  ["TS 15 FC 3347", "Bolero", "Mahindra Bolero", "unit-3", "offline", 2_880],
  ["AP 39 CQ 6612", "Bolero", "Mahindra Bolero", "unit-5", "idle"],
  ["TS 15 UD 5503", "Pickup", "Mahindra Bolero Pik-Up", "unit-2", "moving"],
  ["TS 15 UD 5510", "Pickup", "Mahindra Bolero Pik-Up", "unit-4", "stopped"],
  ["TS 08 UH 7720", "Pickup", "Tata Yodha", "unit-1", "moving"],
  ["TS 07 UJ 1145", "Pickup", "Tata Yodha", "unit-4", "moving"],
  ["AP 39 TJ 2208", "Pickup", "Mahindra Bolero Pik-Up", "unit-5", "moving"],
  ["AP 39 TJ 2215", "Pickup", "Mahindra Bolero Pik-Up", "unit-6", "offline", 540],
];

const ARDEE_NOT_FITTED: readonly Row[] = [
  ["TS 09 FB 5714", "Crane", "ACE 12XW pick-and-carry crane", "unit-2", "no_gps"],
  ["TS 15 FD 2290", "Crane", "ACE 14XW pick-and-carry crane", "unit-1", "no_gps"],
  ["TS 07 UK 3318", "Pickup", "Tata Ace Gold", "unit-3", "no_gps"],
];

type VendorRow = [plate: string, category: VehicleCategory, model: string, site: SiteId, vendorId: string, rental: "monthly" | "per_trip"];

const VENDOR_VEHICLES: readonly VendorRow[] = [
  ["TS 12 UE 0199", "Truck", "Ashok Leyland 2518", "unit-2", "V-SVT", "monthly"],
  ["AP 23 AD 1555", "Crane", "ACE 12XW pick-and-carry crane", "unit-2", "V-KCS", "monthly"],
  ["TS 12 UF 3371", "Truck", "Tata LPT 2518", "unit-2", "V-SVT", "per_trip"],
  ["TS 12 UF 3388", "Truck", "Tata LPT 2518", "unit-1", "V-SVT", "per_trip"],
  ["TS 12 UG 0042", "Trailer", "Tata Signa 4825.T tractor-trailer", "unit-2", "V-SVT", "per_trip"],
  ["TS 08 UL 6610", "Truck", "Eicher Pro 6028", "unit-1", "V-SBR", "per_trip"],
  ["TS 08 UL 6625", "Tipper", "BharatBenz 2828C", "unit-1", "V-SBR", "per_trip"],
  ["TS 08 UM 1093", "Trailer", "Ashok Leyland 4220 tractor-trailer", "unit-2", "V-SBR", "per_trip"],
  ["AP 31 TU 5521", "Truck", "Tata LPT 2518", "unit-5", "V-DFC", "per_trip"],
  ["AP 31 TU 5530", "Tipper", "Tata Signa 2823.K", "unit-5", "V-DFC", "per_trip"],
  ["AP 31 TV 0874", "Truck", "Ashok Leyland 2518", "unit-5", "V-DFC", "per_trip"],
  ["TS 15 UL 4409", "Truck", "Tata LPT 2518", "unit-2", "V-DFC", "per_trip"],
];

/** Fitted vehicles without an assigned driver (pool vehicles). */
const NO_DRIVER = new Set(["TS 15 UC 2290", "TS 15 UB 4417", "TS 09 EZ 7781", "TS 15 UD 5510", "AP 39 TJ 2215"]);

function specFor(category: VehicleCategory, r: Rng): Spec {
  const s = SPECS[category];
  // A little spread so not every truck weighs the same.
  const tareKg = Math.round((s.tareKg * (1 + (r() - 0.5) * 0.06)) / 10) * 10;
  return { ...s, tareKg };
}

function buildVehicles(): Vehicle[] {
  const r = rng("ardee:master:vehicles");
  const out: Vehicle[] = [];
  let gps = 0;
  let fs = 0;
  for (const [plate, category, model, site, status, offlineForMin] of ARDEE_FITTED) {
    const spec = specFor(category, r);
    const hasSensor = spec.tankL !== undefined;
    out.push({
      id: normalizePlate(plate),
      plate,
      category,
      model,
      ownership: "ardee",
      homeSiteId: site,
      fitment: "fitted",
      gpsDeviceId: `GPS-${String(++gps).padStart(3, "0")}`,
      fuelSensorId: hasSensor ? `FS-${String(++fs).padStart(3, "0")}` : undefined,
      tankL: hasSensor ? spec.tankL : undefined,
      tareKg: spec.tareKg,
      capacityKg: spec.capacityKg,
      status,
      offlineForMin,
    });
  }
  for (const [plate, category, model, site, status] of ARDEE_NOT_FITTED) {
    const spec = specFor(category, r);
    out.push({
      id: normalizePlate(plate),
      plate,
      category,
      model,
      ownership: "ardee",
      homeSiteId: site,
      fitment: "not_fitted",
      tareKg: spec.tareKg,
      capacityKg: spec.capacityKg,
      status,
    });
  }
  for (const [plate, category, model, site, vendorId, rental] of VENDOR_VEHICLES) {
    const spec = specFor(category, r);
    out.push({
      id: normalizePlate(plate),
      plate,
      category,
      model,
      ownership: "vendor",
      vendorId,
      rental,
      homeSiteId: site,
      fitment: "not_applicable",
      tareKg: spec.tareKg,
      capacityKg: spec.capacityKg,
      status: "no_gps",
    });
  }
  return out;
}

// --------------------------------------------------------------- people --

const STAFF_PER_HUB: Record<SiteId, number> = {
  "unit-1": 8,
  "unit-2": 20,
  "unit-3": 6,
  "unit-4": 5,
  "unit-5": 5,
  "unit-6": 3,
  "unit-7": 3,
};

const DEPARTMENTS: readonly { name: string; roles: string[]; shifts: Shift[] }[] = [
  { name: "Production", roles: ["Production Supervisor", "Machine Operator", "CNC Operator"], shifts: ["A", "A", "B"] },
  { name: "Fabrication", roles: ["Welder", "Fitter", "Fabrication Supervisor"], shifts: ["A", "B", "A"] },
  { name: "Quality", roles: ["QC Inspector", "NDT Technician"], shifts: ["general"] },
  { name: "Stores", roles: ["Storekeeper", "Stores Assistant"], shifts: ["general"] },
  { name: "Maintenance", roles: ["Electrician", "Maintenance Fitter"], shifts: ["general", "A"] },
  { name: "Admin & HR", roles: ["Site Admin", "HR Executive", "Accounts Assistant"], shifts: ["general"] },
];

/** Third-party headcount per hub (contractor id → hub → count). */
const CONTRACT_STAFF: Record<string, Partial<Record<SiteId, number>>> = {
  "C-SFS": { "unit-1": 2, "unit-2": 3, "unit-3": 1, "unit-4": 1, "unit-5": 2, "unit-7": 1 },
  "C-CPF": { "unit-1": 1, "unit-2": 2, "unit-3": 1, "unit-5": 1, "unit-6": 1 },
  "C-SRM": { "unit-2": 2, "unit-3": 1, "unit-4": 1 },
};

const SPARE_VENDOR_DRIVERS: readonly [vendorId: string, site: SiteId][] = [
  ["V-SVT", "unit-2"],
  ["V-SBR", "unit-1"],
  ["V-DFC", "unit-5"],
];

function surnamesFor(site: SiteId): readonly string[] {
  const region = SITES.find((s) => s.id === site)?.region;
  if (region === "Visakhapatnam") return SURNAMES_ANDHRA;
  if (region === "Raigad") return SURNAMES_MAHARASHTRA;
  return SURNAMES_TELANGANA;
}

function maskedMobile(r: Rng): string {
  return `+91 ${pick(r, ["98", "99", "94", "70", "81", "63"])}xxx x${int(r, 1000, 9999)}`;
}

function licenceFor(r: Rng, site: SiteId): string {
  const region = SITES.find((s) => s.id === site)?.region;
  const prefix = region === "Visakhapatnam" ? "AP39" : region === "Raigad" ? "MH06" : pick(r, ["TS15", "TS09", "TS08"]);
  return `${prefix} ${int(r, 2008, 2021)}00${int(r, 10000, 99999)}`;
}

function buildPeople(vehicles: readonly Vehicle[]): Person[] {
  const r = rng("ardee:master:people");
  const used = new Set<string>();
  const nameFor = (site: SiteId, female: boolean) => {
    for (;;) {
      const first = female ? pick(r, FIRST_NAMES_F) : pick(r, FIRST_NAMES_M);
      const name = `${first} ${pick(r, surnamesFor(site))}`;
      if (!used.has(name)) {
        used.add(name);
        return name;
      }
    }
  };
  const people: Person[] = [];
  let emp = 0;
  let tp = 0;
  const nextEmp = () => `EMP-${String(++emp).padStart(4, "0")}`;
  const nextTp = () => `TP-${String(++tp).padStart(4, "0")}`;

  // 30 Ardee drivers, one per fitted vehicle that has a driver.
  for (const v of vehicles) {
    if (v.ownership !== "ardee" || v.fitment !== "fitted" || NO_DRIVER.has(v.plate)) continue;
    people.push({
      id: nextEmp(),
      name: nameFor(v.homeSiteId, false),
      category: "employee",
      company: ARDEE_COMPANY,
      department: "Logistics",
      role: "Driver",
      hubId: v.homeSiteId,
      shift: "D",
      weeklyOff: 0,
      mobile: maskedMobile(r),
      isDriver: true,
      licenceNo: licenceFor(r, v.homeSiteId),
      vehicleId: v.id,
    });
  }

  // 50 staff across the hubs and 6 departments.
  for (const site of SITES) {
    for (let i = 0; i < STAFF_PER_HUB[site.id]; i++) {
      const dept = DEPARTMENTS[(i + site.name.length) % DEPARTMENTS.length];
      const female = dept.name === "Admin & HR" || dept.name === "Quality" ? chance(r, 0.5) : chance(r, 0.08);
      people.push({
        id: nextEmp(),
        name: nameFor(site.id, female),
        category: "employee",
        company: ARDEE_COMPANY,
        department: dept.name,
        role: pick(r, dept.roles),
        hubId: site.id,
        shift: pick(r, dept.shifts),
        weeklyOff: 0,
        mobile: maskedMobile(r),
        isDriver: false,
      });
    }
  }

  // 20 contract staff.
  for (const c of CONTRACTORS) {
    for (const [site, n] of Object.entries(CONTRACT_STAFF[c.id]) as [SiteId, number][]) {
      for (let i = 0; i < n; i++) {
        const security = c.service === "Security";
        people.push({
          id: nextTp(),
          name: nameFor(site, c.service === "Housekeeping" ? chance(r, 0.6) : false),
          category: "third_party",
          company: c.name,
          companyId: c.id,
          department: c.service,
          role: security ? "Security Guard" : c.service === "Housekeeping" ? "Housekeeping Staff" : "Helper",
          hubId: site,
          shift: security ? (i % 2 === 0 ? "A" : "B") : c.service === "Labour" ? "A" : "general",
          // Guards take turns: their day off isn't always Sunday.
          weeklyOff: security ? (i + site.length) % 7 : 0,
          mobile: maskedMobile(r),
          isDriver: false,
        });
      }
    }
  }

  // 15 vendor drivers: one per vendor vehicle, plus 3 spare.
  const vendorName = (id: string) => VENDORS.find((v) => v.id === id)?.name ?? id;
  const vendorDriver = (vendorId: string, site: SiteId, vehicleId?: string) =>
    people.push({
      id: nextTp(),
      name: nameFor(site, false),
      category: "third_party",
      company: vendorName(vendorId),
      companyId: vendorId,
      department: "Vendor transport",
      role: vehicleId?.startsWith("AP23") ? "Crane Operator" : "Driver",
      hubId: site,
      shift: "general",
      weeklyOff: 0,
      mobile: maskedMobile(r),
      isDriver: true,
      licenceNo: licenceFor(r, site),
      vehicleId,
    });
  for (const v of vehicles) {
    if (v.ownership === "vendor" && v.vendorId) vendorDriver(v.vendorId, v.homeSiteId, v.id);
  }
  for (const [vendorId, site] of SPARE_VENDOR_DRIVERS) vendorDriver(vendorId, site);

  return people;
}

// -------------------------------------------------------------- devices --

/** The hub whose attendance device is offline (an exception for the demo). */
export const OFFLINE_ATTENDANCE_HUB: SiteId = "unit-4";
/** Unit 4's device last synced this long before generation (yesterday evening). */
export const OFFLINE_ATTENDANCE_MIN = 16 * 60 + 20;
/** A fuel sensor that stopped reporting while its vehicle runs (sensor fault). */
export const FAULTY_FUEL_SENSOR_VEHICLE = "TS15UA6120";
export const FAULTY_FUEL_SENSOR_MIN = 190;

function buildDevices(vehicles: readonly Vehicle[]): Device[] {
  const devices: Device[] = [];
  for (const v of vehicles) {
    const offline = v.status === "offline";
    const lastSeenMinAgo = offline ? (v.offlineForMin ?? 60) : 0;
    if (v.gpsDeviceId) {
      devices.push({
        id: v.gpsDeviceId,
        type: "gps_tracker",
        model: "4G GPS tracker",
        siteId: v.homeSiteId,
        vehicleId: v.id,
        status: offline ? "offline" : "online",
        lastSeenMinAgo,
      });
    }
    if (v.fuelSensorId) {
      const fault = v.id === FAULTY_FUEL_SENSOR_VEHICLE;
      devices.push({
        id: v.fuelSensorId,
        type: "fuel_sensor",
        model: "Capacitive fuel level sensor",
        siteId: v.homeSiteId,
        vehicleId: v.id,
        status: offline || fault ? "offline" : "online",
        lastSeenMinAgo: fault ? FAULTY_FUEL_SENSOR_MIN : lastSeenMinAgo,
      });
    }
  }
  for (const s of SITES) {
    const n = s.name.replace("Unit ", "U");
    const off = s.id === OFFLINE_ATTENDANCE_HUB;
    devices.push({
      id: `AT-${n}`,
      type: "attendance",
      model: "Face + card attendance terminal",
      siteId: s.id,
      status: off ? "offline" : "online",
      lastSeenMinAgo: off ? OFFLINE_ATTENDANCE_MIN : 2,
    });
  }
  for (const s of SITES.filter((x) => x.weighbridge)) {
    const n = s.name.replace("Unit ", "U");
    devices.push({ id: `ANPR-${n}`, type: "anpr_camera", model: "ANPR camera (simulated)", siteId: s.id, status: "online", lastSeenMinAgo: 0 });
    devices.push({
      id: `WB-${n}`,
      type: "weighbridge",
      model: s.id === "unit-2" ? "MET India indicator (AEL-PU-DSP-0001)" : "MET India indicator",
      siteId: s.id,
      status: "online",
      lastSeenMinAgo: 0,
    });
  }
  return devices;
}

// ---------------------------------------------------------------- build --

export interface MasterData {
  vendors: readonly Vendor[];
  contractors: readonly Contractor[];
  vehicles: Vehicle[];
  people: Person[];
  devices: Device[];
}

export function buildMaster(): MasterData {
  const vehicles = buildVehicles();
  const people = buildPeople(vehicles);
  for (const p of people) {
    if (!p.vehicleId) continue;
    const v = vehicles.find((x) => x.id === p.vehicleId);
    if (v) v.driverId = p.id;
  }
  return { vendors: VENDORS, contractors: CONTRACTORS, vehicles, people, devices: buildDevices(vehicles) };
}

export function attendanceDeviceId(hubId: SiteId): string {
  return `AT-${hubId.replace("unit-", "U")}`;
}

export function anprCameraId(siteId: SiteId): string {
  return `ANPR-${siteId.replace("unit-", "U")}`;
}
