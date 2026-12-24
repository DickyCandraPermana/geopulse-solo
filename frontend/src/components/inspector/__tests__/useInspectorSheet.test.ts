// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  cycleDetent,
  resolveDragDetent,
  stepDetent,
  useInspectorSheet,
} from "../useInspectorSheet";

describe("useInspectorSheet helpers", () => {
  it("cycles detents peek -> half -> full -> peek", () => {
    expect(cycleDetent("peek")).toBe("half");
    expect(cycleDetent("half")).toBe("full");
    expect(cycleDetent("full")).toBe("peek");
  });

  it("steps detents up and down with clamping", () => {
    expect(stepDetent("peek", "up")).toBe("half");
    expect(stepDetent("half", "up")).toBe("full");
    expect(stepDetent("full", "up")).toBe("full");

    expect(stepDetent("full", "down")).toBe("half");
    expect(stepDetent("half", "down")).toBe("peek");
    expect(stepDetent("peek", "down")).toBe("peek");
  });

  it("resolves drag flicks and distance thresholds accurately", () => {
    // Fast downward flick (> 0.11 px/ms) steps down
    expect(resolveDragDetent("full", 30, 0.25)).toEqual({
      detent: "half",
      dismiss: false,
    });
    expect(resolveDragDetent("half", 30, 0.25)).toEqual({
      detent: "peek",
      dismiss: false,
    });
    // Downward flick from peek dismisses sheet
    expect(resolveDragDetent("peek", 30, 0.25)).toEqual({
      detent: "peek",
      dismiss: true,
    });

    // Large slow drag downward also steps down
    expect(resolveDragDetent("half", 90, 0.05)).toEqual({
      detent: "peek",
      dismiss: false,
    });

    // Upward flick expands sheet
    expect(resolveDragDetent("peek", -20, -0.2)).toEqual({
      detent: "half",
      dismiss: false,
    });
    expect(resolveDragDetent("half", -85, -0.04)).toEqual({
      detent: "full",
      dismiss: false,
    });

    // Small movement stays at current detent
    expect(resolveDragDetent("half", 12, 0.02)).toEqual({
      detent: "half",
      dismiss: false,
    });
  });
});

describe("useInspectorSheet hook", () => {
  it("defaults to half and supports snapToPeek, snapToFull, snapToHalf, and cycleDetent", () => {
    const onClose = vi.fn();
    const { result } = renderHook(() =>
      useInspectorSheet({ isOpen: true, onClose })
    );

    expect(result.current.detent).toBe("half");

    act(() => {
      result.current.snapToPeek();
    });
    expect(result.current.detent).toBe("peek");

    act(() => {
      result.current.snapToFull();
    });
    expect(result.current.detent).toBe("full");

    act(() => {
      result.current.cycleDetent();
    });
    expect(result.current.detent).toBe("peek");

    act(() => {
      result.current.snapToHalf();
    });
    expect(result.current.detent).toBe("half");
  });

  it("resets detent to initialDetent when reopened", () => {
    const onClose = vi.fn();
    const { result, rerender } = renderHook(
      ({ isOpen }) =>
        useInspectorSheet({ isOpen, onClose, initialDetent: "half" }),
      { initialProps: { isOpen: true } }
    );

    act(() => {
      result.current.snapToPeek();
    });
    expect(result.current.detent).toBe("peek");

    rerender({ isOpen: false });
    rerender({ isOpen: true });
    expect(result.current.detent).toBe("half");
  });

  it("calls onClose on Escape key only when open", () => {
    const onClose = vi.fn();
    const { rerender } = renderHook(
      ({ isOpen }) => useInspectorSheet({ isOpen, onClose }),
      { initialProps: { isOpen: false } }
    );

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).not.toHaveBeenCalled();

    rerender({ isOpen: true });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
