import type { CategoryType } from "../types/geopulse";

export type AppView = "landing" | "workspace" | "projects";

export interface RouteState {
  view: AppView;
  category: CategoryType;
  h3Id: string | null;
  magicToken: string | null;
}

export function parseRouteState(pathname: string, search: string): RouteState {
  const params = new URLSearchParams(search);
  const catParam = params.get("kategori");
  const validCat: CategoryType =
    catParam === "laundry" || catParam === "minimarket" ? catParam : "coffee_shop";
  const h3Id = params.get("h3");
  const magicToken = pathname.startsWith("/auth/magic-link")
    ? params.get("token")
    : null;
  let view: AppView = "landing";
  if (pathname.startsWith("/proyek")) {
    view = "projects";
  } else if (pathname.startsWith("/cek-lokasi") || Boolean(h3Id)) {
    view = "workspace";
  }
  return { view, category: validCat, h3Id, magicToken };
}

export function buildWorkspaceUrl(
  category: CategoryType,
  h3Id?: string | null
): string {
  const params = new URLSearchParams({ kategori: category });
  if (h3Id) params.set("h3", h3Id);
  return `/cek-lokasi?${params.toString()}`;
}
