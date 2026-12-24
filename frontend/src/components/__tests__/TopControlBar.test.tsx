// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TopControlBar } from "../TopControlBar";
import type { CategoryMetrics, CategoryType } from "../../types/geopulse";

function makeMetric(category: CategoryType, label: string): CategoryMetrics {
  return {
    category,
    label,
    champion_model: "XGBoost",
    roc_auc: 0.85,
    pr_auc: 0.72,
    ndcg_at_10: 0.9,
    morans_i: 0.08,
    morans_p_value: 0.25,
    n_cells: 469,
    n_positive: 120,
    overture_release: "2026-11",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

describe("TopControlBar", () => {
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ query: "", count: 0, results: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("hides category switcher buttons and renders static Kedai Kopi badge in single-category mode", () => {
    const onSelectCategory = vi.fn();
    render(
      <TopControlBar
        categories={[makeMetric("coffee_shop", "Kedai Kopi")]}
        selectedCategory="coffee_shop"
        onSelectCategory={onSelectCategory}
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenBenchmarks={vi.fn()}
        onGoHome={vi.fn()}
        onSelectSearchResult={vi.fn()}
        cellCount={469}
        user={null}
        projectCount={0}
        onOpenProjects={vi.fn()}
        onLogout={vi.fn()}
        alerts={[]}
        onAlertRead={vi.fn()}
        onJumpToMonitor={vi.fn()}
      />
    );

    expect(screen.getByText("Kedai Kopi")).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Pilih kategori usaha" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Laundry" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Minimarket" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Kedai Kopi" })
    ).not.toBeInTheDocument();
  });

  it("renders all 3 category switcher buttons and invokes onSelectCategory on click", () => {
    const onSelectCategory = vi.fn();
    render(
      <TopControlBar
        categories={[
          makeMetric("coffee_shop", "Kedai Kopi"),
          makeMetric("laundry", "Laundry"),
          makeMetric("minimarket", "Minimarket"),
        ]}
        selectedCategory="coffee_shop"
        onSelectCategory={onSelectCategory}
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenBenchmarks={vi.fn()}
        onGoHome={vi.fn()}
        onSelectSearchResult={vi.fn()}
        cellCount={469}
        user={null}
        projectCount={0}
        onOpenProjects={vi.fn()}
        onLogout={vi.fn()}
        alerts={[]}
        onAlertRead={vi.fn()}
        onJumpToMonitor={vi.fn()}
      />
    );

    expect(
      screen.getByRole("group", { name: "Pilih kategori usaha" })
    ).toBeInTheDocument();

    const coffeeBtn = screen.getByRole("button", { name: "Kedai Kopi" });
    const laundryBtn = screen.getByRole("button", { name: "Laundry" });
    const minimarketBtn = screen.getByRole("button", { name: "Minimarket" });

    expect(coffeeBtn).toHaveAttribute("aria-pressed", "true");
    expect(laundryBtn).toHaveAttribute("aria-pressed", "false");
    expect(minimarketBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(laundryBtn);
    expect(onSelectCategory).toHaveBeenCalledWith("laundry");

    fireEvent.click(minimarketBtn);
    expect(onSelectCategory).toHaveBeenCalledWith("minimarket");
  });
});
