import { startOfDay } from "date-fns";
import { buildAttendance } from "./attendance";
import { buildFuel, type FuelData } from "./fuel";
import { buildMaster, type MasterData } from "./master";
import { buildTrips } from "./trips";
import type { AttendanceRecord, Trip } from "./types";
import { buildWeighbridge, type WeighbridgeData } from "./weighbridge";

/** Everything generated at load (or on Reset demo data), for one point in time. */
export interface Dataset {
  generatedAt: number;
  todayStart: number;
  master: MasterData;
  trips: Trip[];
  attendance: AttendanceRecord[];
  fuel: FuelData;
  weighbridge: WeighbridgeData;
}

export function buildDataset(now: Date = new Date()): Dataset {
  const master = buildMaster();
  // Trips follow the drivers' attendance: a vehicle runs while its driver is on duty.
  const attendance = buildAttendance(master.people, now);
  const trips = buildTrips(master.vehicles, attendance, now);
  return {
    generatedAt: now.getTime(),
    todayStart: startOfDay(now).getTime(),
    master,
    trips,
    attendance,
    fuel: buildFuel(master.vehicles, trips, now),
    weighbridge: buildWeighbridge(master.vehicles, trips, now),
  };
}
