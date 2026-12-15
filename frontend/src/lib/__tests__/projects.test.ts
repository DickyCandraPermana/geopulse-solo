import { describe, expect, it, vi } from "vitest";
import {
  appendLocationToProjectInList,
  formatRentComparisonHint,
  groupLocalCompareByCategory,
  importLocalCompareGroups,
  LOCATION_STATUS_META,
  parseAreaInput,
  parseRentInput,
  saveLocationToCategoryProject,
  upsertProjectInList,
} from "../projects";
import { buildWorkspaceUrl, parseRouteState } from "../routes";
import type { ProjectLocationResponse, ProjectResponse } from "../../types/geopulse";

describe("formatRentComparisonHint", () => {
  it("computes monthly rent and compares against Perwali NSR index", () => {
    const res = formatRentComparisonHint(48_000_000, 60, 4.4);
    expect(res.monthlyIdr).toBe(4_000_000);
    expect(res.rentPerSqmYear).toBe(800_000);
    expect(res.ratioVsNsr).toBe(0.18);
    expect(res.label).toContain("Rp 4.000.000/bln");
    expect(res.label).not.toContain("\u2014");
  });

  it("handles missing rent or area gracefully", () => {
    const empty = formatRentComparisonHint(null, null, 2.8);
    expect(empty.monthlyIdr).toBeNull();
    expect(empty.rentPerSqmYear).toBeNull();
    expect(empty.tone).toBe("slate");

    const noArea = formatRentComparisonHint(36_000_000, null, 2.8);
    expect(noArea.monthlyIdr).toBe(3_000_000);
    expect(noArea.rentPerSqmYear).toBeNull();
    expect(noArea.label).toContain("Rp 3.000.000/bln");
  });
});

describe("groupLocalCompareByCategory", () => {
  it("groups valid lokapas-compare-v1 items by category and deduplicates h3_id", () => {
    const grouped = groupLocalCompareByCategory([
      { h3_id: "898d8242003ffff", category: "coffee_shop", zone_name: "Manahan" },
      { h3_id: "898d8242003ffff", category: "coffee_shop", zone_name: "Manahan Duplikat" },
      { h3_id: "898d8242007ffff", category: "laundry", zone_name: "Kentingan" },
      { h3_id: "", category: "coffee_shop", zone_name: "Invalid" },
    ]);

    expect(grouped).toEqual([
      {
        category: "coffee_shop",
        items: [{ h3_id: "898d8242003ffff", label: "Manahan" }],
      },
      {
        category: "laundry",
        items: [{ h3_id: "898d8242007ffff", label: "Kentingan" }],
      },
    ]);
  });
});

describe("LOCATION_STATUS_META", () => {
  it("includes all 5 backend workflow statuses without em dashes", () => {
    const keys = Object.keys(LOCATION_STATUS_META);
    expect(keys).toEqual(["incaran", "survei", "negosiasi", "ditolak", "sudah_buka"]);
    for (const meta of Object.values(LOCATION_STATUS_META)) {
      expect(meta.label).not.toContain("\u2014");
    }
  });
});

describe("saveLocationToCategoryProject", () => {
  it("commits newly created project before addProjectLocation fails to prevent duplicates on retry", async () => {
    let stateProjects: ProjectResponse[] = [];
    const createdProject: ProjectResponse = {
      id: "proj-1",
      user_id: "user-1",
      name: "Survei Kedai Kopi",
      category: "coffee_shop",
      notes: "",
      location_count: 0,
      locations: [],
      created_at: "2026-12-15T00:00:00Z",
      updated_at: "2026-12-15T00:00:00Z",
    };
    const addedLocation: ProjectLocationResponse = {
      id: "loc-1",
      project_id: "proj-1",
      h3_id: "898d8242003ffff",
      label: "Manahan",
      lat: -7.556,
      lon: 110.806,
      status: "incaran",
      asking_rent_idr_year: null,
      area_sqm: null,
      field_notes: "",
      baseline_snapshot_id: null,
      opened_at: null,
      is_monitored: false,
      monitored_location_id: null,
      perwali_nsr_jt: 4.4,
      monthly_rent_idr: null,
      rent_per_sqm_year: null,
      rent_vs_nsr_ratio: null,
      created_at: "2026-12-15T00:00:00Z",
      updated_at: "2026-12-15T00:00:00Z",
    };

    const createProjectFn = vi.fn(async () => createdProject);
    const addLocationFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("Network timeout"))
      .mockResolvedValueOnce(addedLocation);

    const item = {
      h3_id: "898d8242003ffff",
      zone_name: "Manahan",
      category: "coffee_shop" as const,
      lat: -7.556,
      lon: 110.806,
    };

    await expect(
      saveLocationToCategoryProject({
        item,
        projects: stateProjects,
        activeProjectId: null,
        defaultProjectName: "Survei Kedai Kopi",
        onProjectEnsured: (project, wasCreated) => {
          if (wasCreated) {
            stateProjects = upsertProjectInList(stateProjects, project);
          }
        },
        createProjectFn,
        addLocationFn,
      })
    ).rejects.toThrow("Network timeout");

    // Project must already be committed to state despite addLocationFn failure
    expect(stateProjects).toHaveLength(1);
    expect(stateProjects[0].id).toBe("proj-1");

    // Retry with updated state reuses proj-1 and does not create a duplicate project
    const retryRes = await saveLocationToCategoryProject({
      item,
      projects: stateProjects,
      activeProjectId: "proj-1",
      defaultProjectName: "Survei Kedai Kopi",
      createProjectFn,
      addLocationFn,
    });

    expect(createProjectFn).toHaveBeenCalledTimes(1);
    expect(addLocationFn).toHaveBeenCalledTimes(2);
    expect(retryRes.wasCreated).toBe(false);
    expect(retryRes.addedLocation?.id).toBe("loc-1");

    stateProjects = appendLocationToProjectInList(
      stateProjects,
      retryRes.project.id,
      retryRes.addedLocation!
    );
    expect(stateProjects[0].location_count).toBe(1);
    expect(stateProjects[0].locations[0].h3_id).toBe("898d8242003ffff");
  });
});

describe("routes parsing and workspace jump URL", () => {
  it("parses /proyek, /cek-lokasi?h3=..., and /auth/magic-link", () => {
    const jumpUrl = buildWorkspaceUrl("laundry", "898d8242007ffff");
    expect(jumpUrl).toBe("/cek-lokasi?kategori=laundry&h3=898d8242007ffff");

    const parsedJump = parseRouteState("/cek-lokasi", "?kategori=laundry&h3=898d8242007ffff");
    expect(parsedJump).toEqual({
      view: "workspace",
      category: "laundry",
      h3Id: "898d8242007ffff",
      magicToken: null,
    });

    expect(parseRouteState("/proyek", "").view).toBe("projects");
    expect(parseRouteState("/auth/magic-link", "?token=abc123456789")).toEqual({
      view: "landing",
      category: "coffee_shop",
      h3Id: null,
      magicToken: "abc123456789",
    });
  });
});

describe("parseRentInput and parseAreaInput", () => {
  it("parses valid rent/area values and rejects negative or malformed strings", () => {
    expect(parseRentInput("")).toEqual({ value: null, valid: true });
    expect(parseRentInput("   ")).toEqual({ value: null, valid: true });
    expect(parseRentInput("0")).toEqual({ value: 0, valid: true });
    expect(parseRentInput("48000000")).toEqual({ value: 48_000_000, valid: true });
    expect(parseRentInput("48.5")).toEqual({ value: null, valid: false });
    expect(parseRentInput("-5000")).toEqual({ value: null, valid: false });
    expect(parseRentInput("abc")).toEqual({ value: null, valid: false });
    expect(parseRentInput("1.2.3")).toEqual({ value: null, valid: false });
    expect(parseRentInput("Infinity")).toEqual({ value: null, valid: false });

    expect(parseAreaInput("")).toEqual({ value: null, valid: true });
    expect(parseAreaInput("60.5")).toEqual({ value: 60.5, valid: true });
    expect(parseAreaInput("0")).toEqual({ value: null, valid: false });
    expect(parseAreaInput("-10")).toEqual({ value: null, valid: false });
    expect(parseAreaInput("luas")).toEqual({ value: null, valid: false });
  });
});

describe("importLocalCompareGroups", () => {
  const makeLoc = (h3_id: string, project_id = "proj-1"): ProjectLocationResponse => ({
    id: `loc-${h3_id}`,
    project_id,
    h3_id,
    label: h3_id,
    lat: -7.56,
    lon: 110.82,
    status: "incaran",
    asking_rent_idr_year: null,
    area_sqm: null,
    field_notes: "",
    baseline_snapshot_id: null,
    opened_at: null,
    is_monitored: false,
    monitored_location_id: null,
    perwali_nsr_jt: 3.0,
    monthly_rent_idr: null,
    rent_per_sqm_year: null,
    rent_vs_nsr_ratio: null,
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
  });

  const makeProject = (h3Ids: string[]): ProjectResponse => ({
    id: "proj-1",
    user_id: "user-1",
    name: "Survei Kopi",
    category: "coffee_shop",
    notes: "",
    location_count: h3Ids.length,
    locations: h3Ids.map((id) => makeLoc(id)),
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
  });

  it("computes actual imported count excluding already-saved items", async () => {
    const existing = makeProject(["h3-existing"]);
    const importFn = vi.fn(async () => makeProject(["h3-existing", "h3-new"]));

    const res = await importLocalCompareGroups(
      [
        { h3_id: "h3-existing", category: "coffee_shop", zone_name: "Sudah Ada" },
        { h3_id: "h3-new", category: "coffee_shop", zone_name: "Baru" },
      ],
      [existing],
      importFn
    );

    expect(res.importedCount).toBe(1);
    expect(res.hitCap).toBe(false);
    expect(res.remainingItems).toEqual([]);
  });

  it("retains unimported local items without clearing when project hits 20-location cap", async () => {
    const fullIds = Array.from({ length: 20 }, (_, i) => `h3-${i}`);
    const fullProject = makeProject(fullIds);
    const importFn = vi.fn(async () => fullProject);

    const localItems = [
      { h3_id: "h3-new-1", category: "coffee_shop" as const, zone_name: "Kandidat A" },
      { h3_id: "h3-new-2", category: "coffee_shop" as const, zone_name: "Kandidat B" },
    ];
    const res = await importLocalCompareGroups(localItems, [fullProject], importFn);

    expect(res.importedCount).toBe(0);
    expect(res.hitCap).toBe(true);
    expect(res.remainingItems).toEqual(localItems);
  });

  it("retains only remaining unimported items on partial cap import (19 -> 20)", async () => {
    const nineteenIds = Array.from({ length: 19 }, (_, i) => `h3-${i}`);
    const project19 = makeProject(nineteenIds);
    const project20 = makeProject([...nineteenIds, "h3-new-1"]);
    const importFn = vi.fn(async () => project20);

    const item1 = { h3_id: "h3-new-1", category: "coffee_shop" as const, zone_name: "Kandidat A" };
    const item2 = { h3_id: "h3-new-2", category: "coffee_shop" as const, zone_name: "Kandidat B" };
    const res = await importLocalCompareGroups([item1, item2], [project19], importFn);

    expect(res.importedCount).toBe(1);
    expect(res.hitCap).toBe(true);
    expect(res.remainingItems).toEqual([item2]);
  });
});
