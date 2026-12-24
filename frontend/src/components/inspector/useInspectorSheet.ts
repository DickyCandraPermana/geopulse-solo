import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

export type SheetDetent = "peek" | "half" | "full";

export const DETENT_ORDER: readonly SheetDetent[] = ["peek", "half", "full"];

export const DETENT_HEIGHT_CLASS: Record<SheetDetent, string> = {
  peek: "h-[112px]",
  half: "h-[48dvh]",
  full: "h-[92dvh]",
};

export const DISMISS_VELOCITY_THRESHOLD = 0.11; // px/ms

export function cycleDetent(current: SheetDetent): SheetDetent {
  const idx = DETENT_ORDER.indexOf(current);
  return DETENT_ORDER[(idx + 1) % DETENT_ORDER.length];
}

export function stepDetent(
  current: SheetDetent,
  direction: "up" | "down"
): SheetDetent {
  const idx = DETENT_ORDER.indexOf(current);
  if (direction === "up") {
    return DETENT_ORDER[Math.min(DETENT_ORDER.length - 1, idx + 1)];
  }
  return DETENT_ORDER[Math.max(0, idx - 1)];
}

export interface DragResolution {
  detent: SheetDetent;
  dismiss: boolean;
}

export function resolveDragDetent(
  current: SheetDetent,
  deltaY: number,
  velocityPxPerMs: number
): DragResolution {
  const downwardFlick = velocityPxPerMs > DISMISS_VELOCITY_THRESHOLD;
  const upwardFlick = velocityPxPerMs < -DISMISS_VELOCITY_THRESHOLD;

  if (downwardFlick || deltaY > 72) {
    if (current === "peek") {
      return { detent: "peek", dismiss: true };
    }
    return { detent: stepDetent(current, "down"), dismiss: false };
  }

  if (upwardFlick || deltaY < -72) {
    return { detent: stepDetent(current, "up"), dismiss: false };
  }

  return { detent: current, dismiss: false };
}

interface UseInspectorSheetOptions {
  isOpen: boolean;
  onClose: () => void;
  initialDetent?: SheetDetent;
}

export function useInspectorSheet({
  isOpen,
  onClose,
  initialDetent = "half",
}: UseInspectorSheetOptions) {
  const [detent, setDetent] = useState<SheetDetent>(initialDetent);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef<number>(0);
  const dragOffsetRef = useRef<number>(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Reset to initial detent whenever sheet opens fresh.
  useEffect(() => {
    if (isOpen) {
      setDetent(initialDetent);
      setDragOffsetPx(0);
      setIsDragging(false);
    }
  }, [isOpen, initialDetent]);

  // Escape key closes sheet/drawer immediately.
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen]);

  const snapToPeek = useCallback(() => {
    setDetent("peek");
    setDragOffsetPx(0);
  }, []);

  const snapToHalf = useCallback(() => {
    setDetent("half");
    setDragOffsetPx(0);
  }, []);

  const snapToFull = useCallback(() => {
    setDetent("full");
    setDragOffsetPx(0);
  }, []);

  const handleCycleDetent = useCallback(() => {
    setDetent((prev) => cycleDetent(prev));
    setDragOffsetPx(0);
  }, []);

  const onDragStart = useCallback((e: React.PointerEvent<HTMLElement>) => {
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = e.timeStamp || Date.now();
    dragOffsetRef.current = 0;
    setIsDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, []);

  const onDragMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (dragStartYRef.current === null) return;
    const rawDelta = e.clientY - dragStartYRef.current;
    // Gentle damping when pulling upward above max height.
    const nextOffset = rawDelta < 0 ? rawDelta * 0.35 : rawDelta;
    dragOffsetRef.current = rawDelta;
    setDragOffsetPx(nextOffset);
  }, []);

  const onDragEnd = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (dragStartYRef.current === null) return;
      const elapsed = Math.max(1, (e.timeStamp || Date.now()) - dragStartTimeRef.current);
      const rawDelta = dragOffsetRef.current;
      const velocity = rawDelta / elapsed;

      dragStartYRef.current = null;
      dragOffsetRef.current = 0;
      setIsDragging(false);
      setDragOffsetPx(0);

      // Treat tiny movements (< 8px) as a tap that cycles detents.
      if (Math.abs(rawDelta) < 8) {
        setDetent((prev) => cycleDetent(prev));
        return;
      }

      const result = resolveDragDetent(detent, rawDelta, velocity);
      if (result.dismiss) {
        onCloseRef.current();
      } else {
        setDetent(result.detent);
      }
    },
    [detent]
  );

  return {
    detent,
    setDetent,
    snapToPeek,
    snapToHalf,
    snapToFull,
    cycleDetent: handleCycleDetent,
    dragOffsetPx,
    isDragging,
    dragHandlers: {
      onPointerDown: onDragStart,
      onPointerMove: onDragMove,
      onPointerUp: onDragEnd,
      onPointerCancel: onDragEnd,
    },
  };
}
