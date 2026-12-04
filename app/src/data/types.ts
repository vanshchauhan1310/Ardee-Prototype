import type { SignalCategory } from "@/config/roles";
import type { SiteId } from "@/config/sites";

/*
 * The shared data contract. Every page reads these shapes through the hooks
 * in `store/demo.ts`; see docs/DATA-CONTRACT.md. Times are epoch milliseconds.
 */

// ---------------------------------------------------------------- master --

export interface Vendor {
  id: string;
  name: string;
  kind: "transport" | "crane";
  /** True for names made up for the demo (only Siddhi Vinayaka is real). */
  dummy: boolean;
}

export interface Contractor {
  id: string;
  name: string;
  service: "Security" | "Housekeeping" | "Labour";
}

export type VehicleCategory = "Truck" | "Trailer" | "Tipper" | "DCM" | "Bolero" | "Pickup" | "Crane";

export type Ownership = "ardee" | "vendor";

/** GPS tracker fitment. Vendor vehicles are "not_applicable". */
export type Fitment = "fitted" | "not_fitted" | "not_applicable";

/** Doc 5.2 "Current status". */
export type LiveStatus = "moving" | "stopped" | "idle" | "offline" | "no_gps";

export interface Vehicle {
  /** Normalised plate, e.g. "TS09UC5336". Unique. */
  id: string;
  /** Display plate, e.g. "TS 09 UC 5336". */
  plate: string;
  category: VehicleCategory;
  model: string;
  ownership: Ownership;
  vendorId?: string;
  rental?: "monthly" | "per_trip";
  homeSiteId: SiteId;
  fitment: Fitment;
  gpsDeviceId?: string;
  fuelSensorId?: string;
  /** Tank size; only vehicles with a fuel sensor have one. */
  tankL?: number;
  /** Registered unladen weight. */
  tareKg: number;
  /** Payload it may carry. */
  capacityKg: number;
  driverId?: string;
  /** Status when the data was generated: 18 moving, 6 stopped, 4 idle, 7 offline, 15 no GPS. */
  status: LiveStatus;
  /** Offline vehicles: how long before generation the device last reported. */
  offlineForMin?: number;
  /** Added during the demo (Add Vehicle, or an unregistered plate tagged to a vendor). */
  addedInDemo?: boolean;
}

export type PersonCategory = "employee" | "third_party";
/** "D": the drivers' duty, 06:00–18:00 (8 h + overtime), so the first dispatch is early. */
export type Shift = "general" | "A" | "B" | "D";

export interface Person {
  /** "EMP-0001" or "TP-0001". */
  id: string;
  name: string;
  category: PersonCategory;
  /** "Ardee Engineering Ltd", a vendor or a contractor. */
  company: string;
  /** Vendor or contractor id, for third-party people. */
  companyId?: string;
  department: string;
  role: string;
  hubId: SiteId;
  shift: Shift;
  /** Day of the week off: 0 = Sunday. */
  weeklyOff: number;
  /** Masked on purpose, e.g. "+91 98xxx x4417": sample data must not look like a real number. */
  mobile: string;
  isDriver: boolean;
  licenceNo?: string;
  vehicleId?: string;
}

export type DeviceType = "gps_tracker" | "fuel_sensor" | "attendance" | "anpr_camera" | "weighbridge";

export interface Device {
  id: string;
  type: DeviceType;
  model: string;
  siteId: SiteId;
  vehicleId?: string;
  status: "online" | "offline";
  /** Minutes before generation that it last reported. */
  lastSeenMinAgo: number;
}

// ----------------------------------------------------------------- trips --

export interface Place {
  label: string;
  lat: number;
  lng: number;
}

export interface Trip {
  /** "T-TS09UC5336-20261128-2". */
  id: string;
  vehicleId: string;
  driverId?: string;
  /** Operating hub: the vehicle's home site. */
  siteId: SiteId;
  start: number;
  /** Planned end; in the future for a trip in progress. */
  end: number;
  from: Place;
  to: Place;
  /** Whole-trip distance; for a trip in progress, see `kmSoFar()` in trips.ts. */
  km: number;
  maxSpeedKmh: number;
  status: "completed" | "in_progress" | "cancelled";
}

// ------------------------------------------------------------ attendance --

/**
 * Past days: present / missed_check_out / missed_check_in / absent / leave / weekly_off.
 * Today: checked_in / checked_out / yet_to_check_in / absent / leave / weekly_off.
 */
export type AttendanceStatus =
  | "present"
  | "checked_in"
  | "checked_out"
  | "yet_to_check_in"
  | "missed_check_in"
  | "missed_check_out"
  | "absent"
  | "leave"
  | "weekly_off";

export interface AttendanceRecord {
  id: string;
  personId: string;
  /** "2026-11-28". */
  day: string;
  dayStart: number;
  hubId: SiteId;
  shift: Shift;
  status: AttendanceStatus;
  checkIn?: number;
  checkOut?: number;
  deviceId: string;
  /** Today, at a hub whose device is offline: punches haven't synced. */
  pendingSync?: boolean;
}

// ------------------------------------------------------------------ fuel --

export type FuelEventType = "refuel" | "drop" | "low_fuel";

export interface FuelEvent {
  id: string;
  vehicleId: string;
  siteId: SiteId;
  type: FuelEventType;
  time: number;
  beforeL: number;
  afterL: number;
  /** Added (refuel) or lost (drop); 0 for low fuel. */
  amountL: number;
  durationMin: number;
  ignition: "on" | "off";
  vehicleState: "moving" | "parked";
  location: string;
}

export interface FuelDay {
  vehicleId: string;
  day: string;
  dayStart: number;
  openingL: number;
  refuelledL: number;
  consumedL: number;
  droppedL: number;
  closingL: number;
  km: number;
  /** Consumption well above this vehicle's normal (abnormal consumption). */
  abnormal: boolean;
}

export interface FuelPoint {
  t: number;
  litres: number;
}

// ----------------------------------------------------------- weighbridge --

export type PlateClass = "ardee" | "vendor" | "visitor" | "unregistered";

export interface AnprDetection {
  id: string;
  siteId: SiteId;
  cameraId: string;
  time: number;
  /** What the camera read; "" when it couldn't read the plate. */
  plateRead: string;
  confidence: number;
  /** A manual correction, if the operator fixed the plate. */
  correctedPlate?: string;
  weighmentId?: string;
  /** True when this detection was made by the live feed during the demo. */
  live?: boolean;
}

export interface WeightReading {
  time: number;
  kg: number;
}

export interface Weighment {
  /** Ticket number, e.g. "U2-281126-014". */
  id: string;
  siteId: SiteId;
  /** Normalised plate as recorded on the ticket. */
  plate: string;
  direction: "inward" | "outward";
  first: WeightReading;
  second?: WeightReading;
  material: string;
  /** Detections linked to this ticket. */
  detectionIds: string[];
  live?: boolean;
  /** Weight typed in by hand instead of read from the indicator. */
  manualWeight?: boolean;
}

// --------------------------------------------------------------- signals --

export type Severity = "critical" | "high" | "medium" | "low";
export type SignalStatus = "open" | "acknowledged" | "resolved";

export interface Signal {
  /** Stable across reloads, so a status change sticks. */
  id: string;
  category: SignalCategory;
  /** Machine key, e.g. "fuel.drop". */
  type: string;
  /** "Fuel drop — review needed". */
  title: string;
  time: number;
  siteId: SiteId;
  severity: Severity;
  subject: { kind: "vehicle" | "person" | "device" | "weighment" | "stock"; id: string; label: string };
  detail: string;
  /** Where "View" goes, e.g. "/fuel-energy?vehicle=TS09UC5336". */
  link?: string;
  /** Status before any user action. */
  baseStatus: SignalStatus;
}

export interface SignalHistoryEntry {
  at: number;
  status: SignalStatus;
  note?: string;
  by: string;
}
