import type {
  CategoryType,
  ImportLocalItemPayload,
  ImportLocalPayload,
  LocationStatus,
  ProjectCreatePayload,
  ProjectLocationCreatePayload,
  ProjectLocationResponse,
  ProjectLocationUpdatePayload,
  ProjectResponse,
  ProjectUpdatePayload,
} from "../types/geopulse";
import { authorizedFetch } from "./auth";

export const MAX_PROJECT_LOCATIONS = 20;

export interface ParsedNumericInput {
  value: number | null;
  valid: boolean;
}

export function parseRentInput(raw: string): ParsedNumericInput {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null, valid: true };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
    return { value: null, valid: false };
  }
  return { value: num, valid: true };
}

export function parseAreaInput(raw: string): ParsedNumericInput {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { value: null, valid: true };
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return { value: null, valid: false };
  }
  return { value: num, valid: true };
}

export interface RentComparisonHint {
  monthlyIdr: number | null;
  rentPerSqmYear: number | null;
  ratioVsNsr: number | null;
  label: string;
  tone: "slate" | "emerald" | "amber" | "rose";
}

export const LOCATION_STATUS_META: Record<
  LocationStatus,
  {
    label: string;
    description: string;
    tone: "slate" | "teal" | "amber" | "rose" | "emerald";
  }
> = {
  incaran: {
    label: "Incaran",
    description: "Baru ditandai untuk dipertimbangkan",
    tone: "slate",
  },
  survei: {
    label: "Survei",
    description: "Sedang dicek langsung di lapangan",
    tone: "teal",
  },
  negosiasi: {
    label: "Negosiasi",
    description: "Membahas harga dan syarat sewa",
    tone: "amber",
  },
  ditolak: {
    label: "Ditolak",
    description: "Tidak dilanjutkan setelah pengecekan",
    tone: "rose",
  },
  sudah_buka: {
    label: "Sudah Buka",
    description: "Aktif beroperasi dan dipantau berkala",
    tone: "emerald",
  },
};

export function formatIdr(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? "-" : "";
  const formatted = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp ${formatted}`;
}

export function formatRentComparisonHint(
  askingRentIdrYear: number | null | undefined,
  areaSqm: number | null | undefined,
  perwaliNsrJt: number | null | undefined
): RentComparisonHint {
  if (
    askingRentIdrYear == null ||
    !Number.isFinite(askingRentIdrYear) ||
    askingRentIdrYear <= 0
  ) {
    return {
      monthlyIdr: null,
      rentPerSqmYear: null,
      ratioVsNsr: null,
      label: "Isi harga sewa tahunan untuk menghitung estimasi per bulan.",
      tone: "slate",
    };
  }

  const monthlyIdr = Math.round(askingRentIdrYear / 12);
  const monthlyText = `${formatIdr(monthlyIdr)}/bln`;

  if (areaSqm == null || !Number.isFinite(areaSqm) || areaSqm <= 0) {
    return {
      monthlyIdr,
      rentPerSqmYear: null,
      ratioVsNsr: null,
      label: `${monthlyText} (isi luas m2 untuk hitung tarif per meter persegi)`,
      tone: "slate",
    };
  }

  const rentPerSqmYear = Math.round((askingRentIdrYear / areaSqm) * 100) / 100;
  const sqmText = `${formatIdr(rentPerSqmYear)}/m2/thn`;

  if (perwaliNsrJt == null || !Number.isFinite(perwaliNsrJt) || perwaliNsrJt <= 0) {
    return {
      monthlyIdr,
      rentPerSqmYear,
      ratioVsNsr: null,
      label: `${monthlyText} (${sqmText})`,
      tone: "slate",
    };
  }

  const ratioVsNsr =
    Math.round((rentPerSqmYear / (perwaliNsrJt * 1_000_000)) * 100) / 100;
  const nsrFormatted = perwaliNsrJt.toFixed(1).replace(".", ",");
  const ratioFormatted = ratioVsNsr.toFixed(2).replace(".", ",");

  let tone: RentComparisonHint["tone"] = "emerald";
  if (ratioVsNsr >= 1.25) {
    tone = "rose";
  } else if (ratioVsNsr >= 0.8) {
    tone = "amber";
  }

  return {
    monthlyIdr,
    rentPerSqmYear,
    ratioVsNsr,
    label: `${monthlyText} (${sqmText}, ${ratioFormatted}x indeks Perwali Rp ${nsrFormatted} jt)`,
    tone,
  };
}

function isValidCategory(value: unknown): value is CategoryType {
  return value === "coffee_shop" || value === "laundry" || value === "minimarket";
}

export function groupLocalCompareByCategory(
  rawItems: Array<{ h3_id?: unknown; category?: unknown; zone_name?: unknown }>
): Array<{ category: CategoryType; items: ImportLocalItemPayload[] }> {
  const byCategory = new Map<CategoryType, Map<string, ImportLocalItemPayload>>();

  for (const raw of rawItems) {
    if (!raw || typeof raw.h3_id !== "string") continue;
    const h3Id = raw.h3_id.trim();
    if (!h3Id) continue;
    const category: CategoryType = isValidCategory(raw.category)
      ? raw.category
      : "coffee_shop";
    let bucket = byCategory.get(category);
    if (!bucket) {
      bucket = new Map<string, ImportLocalItemPayload>();
      byCategory.set(category, bucket);
    }
    if (bucket.has(h3Id)) continue;
    const label =
      typeof raw.zone_name === "string" && raw.zone_name.trim()
        ? raw.zone_name.trim()
        : undefined;
    bucket.set(h3Id, label ? { h3_id: h3Id, label } : { h3_id: h3Id });
  }

  return Array.from(byCategory.entries()).map(([category, itemsMap]) => ({
    category,
    items: Array.from(itemsMap.values()),
  }));
}

export function fetchProjects(): Promise<ProjectResponse[]> {
  return authorizedFetch<ProjectResponse[]>("/api/v1/projects");
}

export function createProject(payload: ProjectCreatePayload): Promise<ProjectResponse> {
  return authorizedFetch<ProjectResponse>("/api/v1/projects", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateProject(
  projectId: string,
  payload: ProjectUpdatePayload
): Promise<ProjectResponse> {
  return authorizedFetch<ProjectResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteProject(projectId: string): Promise<void> {
  return authorizedFetch<void>(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
  });
}

export function addProjectLocation(
  projectId: string,
  payload: ProjectLocationCreatePayload
): Promise<ProjectLocationResponse> {
  return authorizedFetch<ProjectLocationResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/locations`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function updateProjectLocation(
  projectId: string,
  locId: string,
  payload: ProjectLocationUpdatePayload
): Promise<ProjectLocationResponse> {
  return authorizedFetch<ProjectLocationResponse>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(locId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteProjectLocation(projectId: string, locId: string): Promise<void> {
  return authorizedFetch<void>(
    `/api/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(locId)}`,
    {
      method: "DELETE",
    }
  );
}

export function importLocalCandidates(
  payload: ImportLocalPayload
): Promise<ProjectResponse> {
  return authorizedFetch<ProjectResponse>("/api/v1/projects/import-local", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function upsertProjectInList(
  projects: ProjectResponse[],
  project: ProjectResponse
): ProjectResponse[] {
  const exists = projects.some((p) => p.id === project.id);
  if (exists) {
    return projects.map((p) => (p.id === project.id ? project : p));
  }
  return [project, ...projects];
}

export function appendLocationToProjectInList(
  projects: ProjectResponse[],
  projectId: string,
  location: ProjectLocationResponse
): ProjectResponse[] {
  return projects.map((p) => {
    if (p.id !== projectId) return p;
    if (p.locations.some((loc) => loc.h3_id === location.h3_id)) return p;
    const nextLocations = [...p.locations, location];
    return {
      ...p,
      location_count: nextLocations.length,
      locations: nextLocations,
    };
  });
}

export interface SaveLocationToProjectOptions {
  item: {
    h3_id: string;
    zone_name: string;
    category: CategoryType;
    lat: number;
    lon: number;
  };
  projects: ProjectResponse[];
  activeProjectId: string | null;
  targetProjectId?: string;
  defaultProjectName: string;
  onProjectEnsured?: (project: ProjectResponse, wasCreated: boolean) => void;
  createProjectFn?: typeof createProject;
  addLocationFn?: typeof addProjectLocation;
}

export async function saveLocationToCategoryProject({
  item,
  projects,
  activeProjectId,
  targetProjectId,
  defaultProjectName,
  onProjectEnsured,
  createProjectFn = createProject,
  addLocationFn = addProjectLocation,
}: SaveLocationToProjectOptions): Promise<{
  project: ProjectResponse;
  addedLocation: ProjectLocationResponse | null;
  wasCreated: boolean;
}> {
  let target =
    (targetProjectId
      ? projects.find(
          (p) => p.id === targetProjectId && p.category === item.category
        )
      : undefined) ??
    projects.find(
      (p) => p.id === activeProjectId && p.category === item.category
    ) ??
    projects.find((p) => p.category === item.category);

  let wasCreated = false;
  if (!target) {
    target = await createProjectFn({
      name: defaultProjectName,
      category: item.category,
      notes: "",
    });
    wasCreated = true;
    // Commit immediately so a subsequent addLocationFn failure cannot orphan the project
    onProjectEnsured?.(target, true);
  } else {
    onProjectEnsured?.(target, false);
  }

  const alreadyExists = target.locations.some((loc) => loc.h3_id === item.h3_id);
  if (alreadyExists) {
    return { project: target, addedLocation: null, wasCreated };
  }

  const addedLocation = await addLocationFn(target.id, {
    h3_id: item.h3_id,
    label: item.zone_name,
    lat: item.lat,
    lon: item.lon,
  });

  return { project: target, addedLocation, wasCreated };
}

export interface ImportLocalCompareResult<T> {
  importedCount: number;
  lastImportedProjectId: string | null;
  remainingItems: T[];
  hitCap: boolean;
}

export async function importLocalCompareGroups<
  T extends { h3_id: string; category: CategoryType; zone_name?: string }
>(
  localCompareItems: T[],
  projects: ProjectResponse[],
  importFn: typeof importLocalCandidates = importLocalCandidates
): Promise<ImportLocalCompareResult<T>> {
  const groups = groupLocalCompareByCategory(localCompareItems);
  if (groups.length === 0) {
    return {
      importedCount: 0,
      lastImportedProjectId: null,
      remainingItems: [],
      hitCap: false,
    };
  }

  let importedCount = 0;
  let lastImportedProjectId: string | null = null;
  let hitCap = false;
  const remainingKeys = new Set<string>();

  for (const group of groups) {
    const existingMatching = projects.find((p) => p.category === group.category);
    const beforeCount = existingMatching ? existingMatching.location_count : 0;
    const res = await importFn({
      category: group.category,
      items: group.items,
      project_id: existingMatching?.id,
    });
    lastImportedProjectId = res.id;
    importedCount += Math.max(0, res.location_count - beforeCount);

    const presentH3Ids = new Set(res.locations.map((loc) => loc.h3_id));
    const unimported = group.items.filter((item) => !presentH3Ids.has(item.h3_id));
    if (unimported.length > 0 && res.location_count >= MAX_PROJECT_LOCATIONS) {
      hitCap = true;
      for (const item of unimported) {
        remainingKeys.add(`${group.category}:${item.h3_id}`);
      }
    }
  }

  const remainingItems =
    remainingKeys.size === 0
      ? []
      : localCompareItems.filter((item) =>
          remainingKeys.has(`${item.category}:${item.h3_id}`)
        );

  return {
    importedCount,
    lastImportedProjectId,
    remainingItems,
    hitCap,
  };
}
