import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { DEFAULT_THRESHOLDS, type Thresholds } from "@/config/thresholds";
import type { SiteId } from "@/config/sites";
import { buildDataset, type Dataset } from "@/data/dataset";
import { normalizePlate } from "@/data/plates";
import { mergePeople, mergeVehicles } from "./overlay";
import type {
  AnprDetection,
  Person,
  SignalHistoryEntry,
  SignalStatus,
  Vehicle,
  VehicleCategory,
  Weighment,
  WeightReading,
} from "@/data/types";

/*
 * The one shared state (doc section 7). `dataset` is generated at load and on
 * Reset demo data; it isn't saved, but the moment it was generated for
 * (`dataAt`) is, so a refresh rebuilds exactly the same data (same times, same
 * km) instead of moving everything to the new "now". Everything people do
 * during the demo is the overlay below, saved in localStorage so a refresh keeps it. Pages read
 * through the hooks in `store/selectors.ts`, never from here directly.
 */

export interface DemoOverlay {
  /** Status changes per signal id, oldest first. */
  signalActions: Record<string, SignalHistoryEntry[]>;
  /** Detections and weighments made by the live feed. */
  liveDetections: AnprDetection[];
  liveWeighments: Weighment[];
  /** Plate typed in for a detection (detection id → plate). */
  plateCorrections: Record<string, string>;
  /** Plate corrected on a ticket (ticket id → plate). */
  ticketPlates: Record<string, string>;
  /** Second weight for a generated ticket: by the live feed, or typed in by hand (`manual`). */
  secondWeights: Record<string, WeightReading & { manual?: boolean }>;
  addedVehicles: Vehicle[];
  vehicleEdits: Record<string, Partial<Vehicle>>;
  /** People (employees, third party, drivers) added during the demo, and edits to any person. */
  addedPeople: Person[];
  personEdits: Record<string, Partial<Person>>;
  /** Generated vehicles and people deleted during the demo (ids). Added ones are simply removed. */
  deletedVehicles: string[];
  deletedPeople: string[];
  /** Single records deleted during the demo (ids): trips, weighment tickets, signals. */
  deletedTrips: string[];
  deletedWeighments: string[];
  deletedSignals: string[];
  /** Plates marked as visitors. */
  visitors: string[];
  thresholds: Thresholds;
}

const EMPTY_OVERLAY: DemoOverlay = {
  signalActions: {},
  liveDetections: [],
  liveWeighments: [],
  plateCorrections: {},
  ticketPlates: {},
  secondWeights: {},
  addedVehicles: [],
  vehicleEdits: {},
  addedPeople: [],
  personEdits: {},
  deletedVehicles: [],
  deletedPeople: [],
  deletedTrips: [],
  deletedWeighments: [],
  deletedSignals: [],
  visitors: [],
  thresholds: DEFAULT_THRESHOLDS,
};

interface DemoState extends DemoOverlay {
  /** The moment `dataset` was generated for; saved, so a refresh gives the same data. */
  dataAt: number;
  dataset: Dataset;
  setSignalStatus: (id: string, status: SignalStatus, by: string, note?: string) => void;
  correctDetectionPlate: (detectionId: string, plate: string) => void;
  correctTicketPlate: (ticketId: string, plate: string) => void;
  setSecondWeight: (ticketId: string, reading: WeightReading, manual: boolean) => void;
  /** Register an unregistered plate as a per-trip vendor vehicle, or mark it as a visitor. */
  tagPlate: (plate: string, siteId: SiteId, to: { vendorId: string; category: VehicleCategory; tareKg?: number } | "visitor") => void;
  addLiveDetection: (d: AnprDetection) => void;
  addLiveWeighment: (w: Weighment) => void;
  updateLiveWeighment: (id: string, patch: Partial<Weighment>) => void;
  addVehicle: (v: Vehicle) => void;
  editVehicle: (id: string, patch: Partial<Vehicle>) => void;
  addPerson: (p: Person) => void;
  editPerson: (id: string, patch: Partial<Person>) => void;
  /** Delete a vehicle; its driver keeps working but no longer has it. */
  deleteVehicle: (id: string) => void;
  /** Delete a person; a vehicle they drove keeps going without a driver. */
  deletePerson: (id: string) => void;
  deleteTrip: (id: string) => void;
  /** Delete a weighment ticket; its ANPR reads stay, unlinked. */
  deleteWeighment: (id: string) => void;
  deleteSignal: (id: string) => void;
  setThresholds: (t: Thresholds) => void;
  /** New data for "now", and every demo change undone. */
  resetDemo: () => void;
}

const CAPACITY: Record<VehicleCategory, number> = {
  Truck: 16_500,
  Trailer: 30_000,
  Tipper: 16_000,
  DCM: 4_500,
  Bolero: 600,
  Pickup: 1_700,
  Crane: 0,
};

const STORAGE_KEY = "ardee-prototype-demo";
/** A refresh reuses the saved moment for this long (same day only); after that the data is made for now. */
const REUSE_FOR_MS = 3 * 60 * 60_000;

/** The saved generation moment if it is still fresh, else now. Read before the store is made, so the data is built once. */
function initialDataAt(): number {
  const now = Date.now();
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    const at = raw ? (JSON.parse(raw) as { state?: { dataAt?: unknown } })?.state?.dataAt : undefined;
    if (typeof at === "number" && at <= now && now - at < REUSE_FOR_MS && new Date(at).toDateString() === new Date(now).toDateString()) return at;
  } catch {
    // No storage (private window, blocked site data): make it for now.
  }
  return now;
}
const DATA_AT = initialDataAt();

export const useDemo = create<DemoState>()(
  persist(
    (set, get) => ({
      ...EMPTY_OVERLAY,
      dataAt: DATA_AT,
      dataset: buildDataset(new Date(DATA_AT)),
      setSignalStatus: (id, status, by, note) =>
        set((s) => ({
          signalActions: { ...s.signalActions, [id]: [...(s.signalActions[id] ?? []), { at: Date.now(), status, by, note: note?.trim() || undefined }] },
        })),
      correctDetectionPlate: (detectionId, plate) =>
        set((s) => {
          const p = normalizePlate(plate);
          const live = s.liveDetections.find((d) => d.id === detectionId);
          if (live) return { liveDetections: s.liveDetections.map((d) => (d.id === detectionId ? { ...d, correctedPlate: p } : d)) };
          return { plateCorrections: { ...s.plateCorrections, [detectionId]: p } };
        }),
      correctTicketPlate: (ticketId, plate) =>
        set((s) => {
          const p = normalizePlate(plate);
          const live = s.liveWeighments.find((w) => w.id === ticketId);
          if (live) return { liveWeighments: s.liveWeighments.map((w) => (w.id === ticketId ? { ...w, plate: p } : w)) };
          return { ticketPlates: { ...s.ticketPlates, [ticketId]: p } };
        }),
      setSecondWeight: (ticketId, reading, manual) =>
        set((s) => {
          const live = s.liveWeighments.find((w) => w.id === ticketId);
          if (live) return { liveWeighments: s.liveWeighments.map((w) => (w.id === ticketId ? { ...w, second: reading, manualWeight: manual || undefined } : w)) };
          return { secondWeights: { ...s.secondWeights, [ticketId]: { ...reading, manual: manual || undefined } } };
        }),
      tagPlate: (plate, siteId, to) => {
        const p = normalizePlate(plate);
        if (to === "visitor") {
          set((s) => ({ visitors: s.visitors.includes(p) ? s.visitors : [...s.visitors, p] }));
          return;
        }
        const exists = get().dataset.master.vehicles.some((v) => v.id === p) || get().addedVehicles.some((v) => v.id === p);
        if (exists) return;
        const v: Vehicle = {
          id: p,
          plate: p,
          category: to.category,
          model: `${to.category} (registered at the gate)`,
          ownership: "vendor",
          vendorId: to.vendorId,
          rental: "per_trip",
          homeSiteId: siteId,
          fitment: "not_applicable",
          tareKg: Math.round((to.tareKg ?? 9_300) / 10) * 10,
          capacityKg: CAPACITY[to.category],
          status: "no_gps",
          addedInDemo: true,
        };
        set((s) => ({ addedVehicles: [...s.addedVehicles, v], visitors: s.visitors.filter((x) => x !== p) }));
      },
      addLiveDetection: (d) => set((s) => ({ liveDetections: [d, ...s.liveDetections] })),
      addLiveWeighment: (w) => set((s) => ({ liveWeighments: [w, ...s.liveWeighments] })),
      updateLiveWeighment: (id, patch) => set((s) => ({ liveWeighments: s.liveWeighments.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
      addVehicle: (v) => set((s) => ({ addedVehicles: [...s.addedVehicles, { ...v, addedInDemo: true }] })),
      editVehicle: (id, patch) => set((s) => ({ vehicleEdits: { ...s.vehicleEdits, [id]: { ...s.vehicleEdits[id], ...patch } } })),
      addPerson: (p) => set((s) => ({ addedPeople: [...s.addedPeople, p] })),
      editPerson: (id, patch) => set((s) => ({ personEdits: { ...s.personEdits, [id]: { ...s.personEdits[id], ...patch } } })),
      deleteVehicle: (id) =>
        set((s) => {
          const people = mergePeople(s.dataset.master.people, s.addedPeople, s.personEdits, s.deletedPeople);
          const personEdits = { ...s.personEdits };
          for (const p of people) if (p.vehicleId === id) personEdits[p.id] = { ...personEdits[p.id], vehicleId: "" };
          const { [id]: _dropped, ...vehicleEdits } = s.vehicleEdits;
          const added = s.addedVehicles.some((v) => v.id === id);
          return {
            personEdits,
            vehicleEdits,
            addedVehicles: added ? s.addedVehicles.filter((v) => v.id !== id) : s.addedVehicles,
            deletedVehicles: added || s.deletedVehicles.includes(id) ? s.deletedVehicles : [...s.deletedVehicles, id],
          };
        }),
      deleteTrip: (id) => set((s) => ({ deletedTrips: s.deletedTrips.includes(id) ? s.deletedTrips : [...s.deletedTrips, id] })),
      deleteWeighment: (id) =>
        set((s) => {
          const live = s.liveWeighments.some((w) => w.id === id);
          const { [id]: _plate, ...ticketPlates } = s.ticketPlates;
          const { [id]: _second, ...secondWeights } = s.secondWeights;
          return {
            ticketPlates,
            secondWeights,
            liveWeighments: live ? s.liveWeighments.filter((w) => w.id !== id) : s.liveWeighments,
            liveDetections: live ? s.liveDetections.map((d) => (d.weighmentId === id ? { ...d, weighmentId: undefined } : d)) : s.liveDetections,
            deletedWeighments: live || s.deletedWeighments.includes(id) ? s.deletedWeighments : [...s.deletedWeighments, id],
          };
        }),
      deleteSignal: (id) =>
        set((s) => {
          const { [id]: _history, ...signalActions } = s.signalActions;
          return { signalActions, deletedSignals: s.deletedSignals.includes(id) ? s.deletedSignals : [...s.deletedSignals, id] };
        }),
      deletePerson: (id) =>
        set((s) => {
          const vehicles = mergeVehicles(s.dataset.master.vehicles, s.addedVehicles, s.vehicleEdits, s.deletedVehicles);
          const vehicleEdits = { ...s.vehicleEdits };
          for (const v of vehicles) if (v.driverId === id) vehicleEdits[v.id] = { ...vehicleEdits[v.id], driverId: "" };
          const { [id]: _dropped, ...personEdits } = s.personEdits;
          const added = s.addedPeople.some((p) => p.id === id);
          return {
            vehicleEdits,
            personEdits,
            addedPeople: added ? s.addedPeople.filter((p) => p.id !== id) : s.addedPeople,
            deletedPeople: added || s.deletedPeople.includes(id) ? s.deletedPeople : [...s.deletedPeople, id],
          };
        }),
      setThresholds: (thresholds) => set({ thresholds }),
      resetDemo: () => {
        const now = Date.now();
        set({ ...EMPTY_OVERLAY, dataAt: now, dataset: buildDataset(new Date(now)) });
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s): DemoOverlay & { dataAt: number } => ({
        dataAt: s.dataAt,
        signalActions: s.signalActions,
        liveDetections: s.liveDetections,
        liveWeighments: s.liveWeighments,
        plateCorrections: s.plateCorrections,
        ticketPlates: s.ticketPlates,
        secondWeights: s.secondWeights,
        addedVehicles: s.addedVehicles,
        vehicleEdits: s.vehicleEdits,
        addedPeople: s.addedPeople,
        personEdits: s.personEdits,
        deletedVehicles: s.deletedVehicles,
        deletedPeople: s.deletedPeople,
        deletedTrips: s.deletedTrips,
        deletedWeighments: s.deletedWeighments,
        deletedSignals: s.deletedSignals,
        visitors: s.visitors,
        thresholds: s.thresholds,
      }),
      // `dataAt` always comes from the store (initialDataAt already chose the saved one or now).
      merge: (persisted, current) => ({ ...current, ...(persisted as Partial<DemoOverlay>), dataAt: current.dataAt, dataset: current.dataset, thresholds: { ...DEFAULT_THRESHOLDS, ...(persisted as Partial<DemoOverlay>)?.thresholds } }),
    },
  ),
);
