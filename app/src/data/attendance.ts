import { OFFLINE_ATTENDANCE_HUB, OFFLINE_ATTENDANCE_MIN, attendanceDeviceId } from "./master";
import { chance, int, rng } from "./random";
import { MINUTE, atHour, dayKey, historyDayStarts } from "./time";
import type { AttendanceRecord, AttendanceStatus, Person, Shift } from "./types";

/*
 * One record per person per day for the 90 days, from the hub's attendance
 * device (doc 5.6). Past days end as present / missed check-out / missed
 * check-in / absent / leave / weekly off. Today follows the clock: checked in,
 * checked out or yet to check in. Unit 4's device is offline since yesterday
 * evening, so punches after that haven't synced.
 */

export const SHIFT_HOURS: Record<Shift, { start: number; end: number; label: string }> = {
  general: { start: 9, end: 18, label: "General 09:00–18:00" },
  A: { start: 6, end: 14, label: "Shift A 06:00–14:00" },
  B: { start: 14, end: 22, label: "Shift B 14:00–22:00" },
  D: { start: 6, end: 18, label: "Driver duty 06:00–18:00" },
};

const LEAVE = 0.04;
const ABSENT = 0.025;
const MISSED_OUT = 0.015;
const MISSED_IN = 0.01;

export function buildAttendance(people: readonly Person[], now: Date): AttendanceRecord[] {
  const nowMs = now.getTime();
  const days = historyDayStarts(now);
  const today = days[days.length - 1];
  const offlineSince = nowMs - OFFLINE_ATTENDANCE_MIN * MINUTE;
  const out: AttendanceRecord[] = [];

  for (const p of people) {
    const deviceId = attendanceDeviceId(p.hubId);
    const unsynced = p.hubId === OFFLINE_ATTENDANCE_HUB;
    for (const day of days) {
      const key = dayKey(day);
      const r = rng(`ardee:att:${p.id}:${key}`);
      const base = { id: `A-${p.id}-${key}`, personId: p.id, day: key, dayStart: day, hubId: p.hubId, shift: p.shift, deviceId };
      if (new Date(day).getDay() === p.weeklyOff) {
        out.push({ ...base, status: "weekly_off" });
        continue;
      }
      const roll = r();
      if (roll < LEAVE) {
        out.push({ ...base, status: "leave" });
        continue;
      }
      const sh = SHIFT_HOURS[p.shift];
      const shiftStart = atHour(day, sh.start);
      const shiftEnd = atHour(day, sh.end);
      const absent = roll < LEAVE + ABSENT;
      const late = chance(r, 0.1);
      let checkIn: number | undefined = shiftStart + (late ? int(r, 20, 55) : int(r, -20, 12)) * MINUTE;
      let checkOut: number | undefined = shiftEnd + (chance(r, 0.08) ? int(r, 60, 150) : int(r, -10, 45)) * MINUTE;
      const miss = r();

      let status: AttendanceStatus;
      if (day === today) {
        if (absent) {
          status = nowMs > shiftEnd ? "absent" : "yet_to_check_in";
          checkIn = checkOut = undefined;
        } else if (checkIn > nowMs) {
          status = "yet_to_check_in";
          checkIn = checkOut = undefined;
        } else if (checkOut > nowMs || miss < MISSED_OUT) {
          status = "checked_in";
          checkOut = undefined;
        } else {
          status = "checked_out";
        }
      } else if (absent) {
        status = "absent";
        checkIn = checkOut = undefined;
      } else if (miss < MISSED_OUT) {
        status = "missed_check_out";
        checkOut = undefined;
      } else if (miss < MISSED_OUT + MISSED_IN) {
        status = "missed_check_in";
        checkIn = undefined;
      } else {
        status = "present";
      }

      // Unit 4: anything punched after the device went offline hasn't reached us.
      let pendingSync = false;
      if (unsynced) {
        if (checkIn !== undefined && checkIn > offlineSince) {
          checkIn = checkOut = undefined;
          pendingSync = true;
          status = day === today ? "yet_to_check_in" : "absent";
        } else if (checkOut !== undefined && checkOut > offlineSince) {
          checkOut = undefined;
          pendingSync = true;
          status = day === today ? "checked_in" : "missed_check_out";
        }
      }
      out.push({ ...base, status, checkIn, checkOut, pendingSync: pendingSync || undefined });
    }
  }
  return out;
}

/** Counted as "present" on a day: there is a check-in or check-out. */
export function wasPresent(rec: AttendanceRecord): boolean {
  return rec.checkIn !== undefined || rec.checkOut !== undefined;
}

/** On the roster that day (not on weekly off or leave). */
export function isRostered(rec: AttendanceRecord): boolean {
  return rec.status !== "weekly_off" && rec.status !== "leave";
}
