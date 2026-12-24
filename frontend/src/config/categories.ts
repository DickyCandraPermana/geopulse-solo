import type { CategoryType } from "../types/geopulse";

export const ALL_CATEGORIES: readonly CategoryType[] = [
  "coffee_shop",
  "laundry",
  "minimarket",
];

const VALID_CATEGORY_SET = new Set<string>(ALL_CATEGORIES);

// [INVARIANT] Default/empty/invalid env values must fall back safely to ["coffee_shop"]
// so TA builds never render an empty selector or drift to another category.
export function getEnabledCategories(rawEnv?: string): CategoryType[] {
  const trimmed = (rawEnv ?? "").trim().toLowerCase();
  if (!trimmed) {
    return ["coffee_shop"];
  }
  if (trimmed === "all") {
    return [...ALL_CATEGORIES];
  }

  const parsed: CategoryType[] = [];
  const seen = new Set<CategoryType>();
  for (const token of trimmed.split(",")) {
    const candidate = token.trim();
    if (!VALID_CATEGORY_SET.has(candidate)) continue;
    const typed = candidate as CategoryType;
    if (seen.has(typed)) continue;
    seen.add(typed);
    parsed.push(typed);
  }

  return parsed.length > 0 ? parsed : ["coffee_shop"];
}

export const ENABLED_CATEGORIES: CategoryType[] = getEnabledCategories(
  import.meta.env.VITE_ENABLED_CATEGORIES as string | undefined
);

export function isSingleCategoryMode(
  list: readonly CategoryType[] = ENABLED_CATEGORIES
): boolean {
  return list.length === 1;
}
