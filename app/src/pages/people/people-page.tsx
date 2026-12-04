import { useMemo, useState } from "react";
import { Navigate, Route, Routes, useParams, useSearchParams } from "react-router";
import { Network } from "lucide-react";
import { SearchInput } from "@/components/common/filters";
import { StatCard } from "@/components/common/stat-card";
import { Button } from "@/components/ui/button";
import { useFilters } from "@/store/filters";
import { hubText } from "./head-office";
import { HierarchyColumns, initials } from "./hierarchy-columns";
import { hubInCharges } from "./org-tree";
import { FieldsButton } from "./person-details";
import { PersonProfilePage } from "./person-profile";
import { presenceOf } from "./profile-fields";
import { usePeopleOrg } from "./use-people-org";
import { WHOLE_ORG } from "./viewing-as";
import { ViewingAsPicker } from "./viewing-as-picker";

/**
 * People: who reports to whom, for every role. Opened from the top bar (it is
 * not one of the requirements' 12 menu items). Each person has a profile at
 * /people/:personId.
 */
export function PeoplePage() {
  return (
    <Routes>
      <Route index element={<OrgChart />} />
      <Route path=":personId" element={<PersonProfilePage />} />
      <Route path="*" element={<Navigate to="/people" replace />} />
    </Routes>
  );
}

/** Old links (/attendance/people/:id) land here. */
export function LegacyProfileRedirect() {
  const { personId = "" } = useParams();
  return <Navigate to={`/people/${personId}`} replace />;
}

function OrgChart() {
  const { site, siteText, role } = useFilters();
  const { full, tree, today, viewerId, setViewer, canSeeAll, allowed } = usePeopleOrg(site);
  const [params, setParams] = useSearchParams();
  const focusId = params.get("focus") ?? undefined;
  const [q, setQ] = useState("");

  // Start at the viewer; for the whole organisation with one site picked, at that hub's in-charge.
  const inCharges = hubInCharges(tree);
  const siteHead = site === "all" ? undefined : inCharges.find((n) => n.inChargeOf === site);
  const viewerNode = viewerId === WHOLE_ORG ? undefined : tree.byPerson.get(viewerId);
  const start = (focusId && tree.byPerson.has(focusId) ? focusId : undefined) ?? viewerNode?.id ?? siteHead?.id;

  // Tiles count the hub people you can see (head office has no attendance device).
  const visible = [...tree.byPerson.values()].filter((n) => !n.office).map((n) => n.person!);
  const presentToday = visible.filter((p) => presenceOf(today.get(p.id)).present).length;
  const matches = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return [];
    return [...tree.byPerson.values()]
      .map((x) => x.person!)
      .filter((p) => p.name.toLowerCase().includes(n) || p.id.toLowerCase().includes(n) || p.role.toLowerCase().includes(n))
      .slice(0, 8);
  }, [q, tree]);
  const goTo = (id: string) => {
    setParams({ focus: id }, { replace: true });
    setQ("");
  };
  const changeViewer = (id: string) => {
    setViewer(id);
    setParams({}, { replace: true });
  };
  const viewerText = viewerId === WHOLE_ORG ? "Whole organisation" : (full.byPerson.get(viewerId)?.label ?? "Whole organisation");

  return (
    <>
      <div className="flex flex-wrap items-start gap-4 border-b px-6 py-4">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Network className="size-5" aria-hidden /> People
          </h1>
          <p className="text-muted-foreground text-sm">Who reports to whom, who is in today, and each person's profile.</p>
          <p className="text-muted-foreground mt-1 text-xs">
            Ardee Engineering · {siteText} · Today · {role.label} view · Viewing as {viewerText}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <ViewingAsPicker allowed={allowed} full={full} viewerId={viewerId} onChange={changeViewer} canSeeAll={canSeeAll} />
          <FieldsButton />
        </div>
      </div>

      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard label="People" value={visible.length} sub={`${visible.filter((p) => p.category === "employee").length} employees · ${visible.filter((p) => p.category === "third_party").length} third party`} hint="Hub people you can see. Head office isn't counted: it has no attendance device." />
          <StatCard label="Present today" value={presentToday} tone="success" hint="Checked in or checked out today." />
          <StatCard label="Not present" value={visible.length - presentToday} hint="Not in yet, absent, on leave or weekly off." />
          <StatCard label="Hub in-charges" value={inCharges.length} hint="The most senior person at each hub." />
        </div>

        <div className="relative flex flex-wrap items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="Find a person: name, ID or role" className="w-[320px]" />
          {focusId && (
            <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>
              Show from the top
            </Button>
          )}
          {matches.length > 0 && (
            <ul className="bg-popover absolute top-9 left-0 z-20 w-[320px] rounded-md border p-1 shadow-md">
              {matches.map((p) => (
                <li key={p.id}>
                  <button type="button" className="hover:bg-accent flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm" onClick={() => goTo(p.id)}>
                    <span className="bg-status-info-soft text-status-info flex size-7 items-center justify-center rounded-full text-[10px] font-bold">{initials(p.name)}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{p.name}</span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {p.role} · {hubText(p).name}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {viewerId !== WHOLE_ORG && !viewerNode && (
          <p className="text-muted-foreground text-sm">
            {viewerText} is not at {siteText}: only the head-office part of their reporting line is shown.{!role.lockedSite && " Pick All Sites to see their whole line."}
          </p>
        )}

        <HierarchyColumns key={`${viewerId}|${start ?? "top"}`} tree={tree} today={today} focusId={start} markFocus={false} />
      </div>
    </>
  );
}
