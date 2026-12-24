import { describe, expect, it } from "vitest";
import {
  ALL_CATEGORIES,
  getEnabledCategories,
  isSingleCategoryMode,
} from "../../config/categories";

describe("getEnabledCategories", () => {
  it("falls back safely to coffee_shop when env is undefined, empty, or whitespace", () => {
    expect(getEnabledCategories(undefined)).toEqual(["coffee_shop"]);
    expect(getEnabledCategories("")).toEqual(["coffee_shop"]);
    expect(getEnabledCategories("   ")).toEqual(["coffee_shop"]);
  });

  it("returns single coffee_shop category when explicitly configured", () => {
    expect(getEnabledCategories("coffee_shop")).toEqual(["coffee_shop"]);
  });

  it("returns all 3 categories when set to 'all' (case-insensitive)", () => {
    expect(getEnabledCategories("all")).toEqual([
      "coffee_shop",
      "laundry",
      "minimarket",
    ]);
    expect(getEnabledCategories(" ALL ")).toEqual([...ALL_CATEGORIES]);
  });

  it("filters out invalid entries and preserves valid categories without duplicates", () => {
    expect(
      getEnabledCategories("coffee_shop, invalid_cat, minimarket")
    ).toEqual(["coffee_shop", "minimarket"]);
    expect(
      getEnabledCategories("laundry, laundry, minimarket, ")
    ).toEqual(["laundry", "minimarket"]);
  });

  it("falls back safely to coffee_shop when env contains only invalid typos", () => {
    expect(getEnabledCategories("typo_only")).toEqual(["coffee_shop"]);
    expect(getEnabledCategories("cafe,bakso")).toEqual(["coffee_shop"]);
  });
});

describe("isSingleCategoryMode", () => {
  it("returns true only when exactly one category is enabled", () => {
    expect(isSingleCategoryMode(["coffee_shop"])).toBe(true);
    expect(isSingleCategoryMode(["coffee_shop", "laundry"])).toBe(false);
    expect(isSingleCategoryMode(ALL_CATEGORIES)).toBe(false);
    expect(isSingleCategoryMode([])).toBe(false);
  });
});
