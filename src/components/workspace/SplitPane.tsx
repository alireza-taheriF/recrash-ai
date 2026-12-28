"use client";
import { useCallback, useRef } from "react";
import type { ReactNode } from "react";
import type { SplitLayoutMode } from "./types";

export interface SplitPaneProps {
  leftTitle: ReactNode;
  rightTitle: ReactNode;
  left: ReactNode;
  right: ReactNode;
  layoutMode: SplitLayoutMode;
  splitPercent: number;
  minPercent?: number;
  maxPercent?: number;
  onChangeSplit: (nextPercent: number) => void;
  onResetSplit?: () => void;
}

export function clampSplitPercent(
  value: number,
  minPercent = 25,
  maxPercent = 75,
): number {
  if (!Number.isFinite(value)) return 50;
  return Math.round(Math.max(minPercent, Math.min(maxPercent, value)));
}

export function SplitPane({
  leftTitle,
  rightTitle,
  left,
  right,
  layoutMode,
  splitPercent,
  minPercent = 25,
  maxPercent = 75,
  onChangeSplit,
  onResetSplit,
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const safePercent = clampSplitPercent(splitPercent, minPercent, maxPercent);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      onChangeSplit(clampSplitPercent(pct, minPercent, maxPercent));
    },
    [minPercent, maxPercent, onChangeSplit],
  );

  const gridStyle =
    layoutMode === "split"
      ? ({
          "--rc-split-left": `${safePercent}%`,
          "--rc-split-right": `${100 - safePercent}%`,
        } as React.CSSProperties)
      : undefined;

  return (
    <div
      ref={containerRef}
      className={`rc-split rc-split--${layoutMode}`}
      style={gridStyle}
      data-layout-mode={layoutMode}
      data-split-percent={safePercent}
    >
      {layoutMode !== "scene" && (
        <section
          className="rc-pane rc-pane--video"
          aria-label="Source footage panel"
        >
          <div className="rc-pane-header">{leftTitle}</div>
          <div className="rc-pane-body">{left}</div>
        </section>
      )}

      {layoutMode === "split" && (
        <div
          role="separator"
          tabIndex={0}
          className="rc-split-handle"
          aria-orientation="vertical"
          aria-label="Resize source footage and 3D reconstruction panels"
          aria-valuemin={minPercent}
          aria-valuemax={maxPercent}
          aria-valuenow={safePercent}
          aria-valuetext={`${safePercent}% source footage, ${100 - safePercent}% 3D reconstruction`}
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return;
            updateFromClientX(e.clientX);
          }}
          onPointerUp={(e) => {
            draggingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onDoubleClick={() => onResetSplit?.()}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 5;
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              onChangeSplit(
                clampSplitPercent(safePercent - step, minPercent, maxPercent),
              );
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              onChangeSplit(
                clampSplitPercent(safePercent + step, minPercent, maxPercent),
              );
            } else if (e.key === "Home") {
              e.preventDefault();
              onChangeSplit(minPercent);
            } else if (e.key === "End") {
              e.preventDefault();
              onChangeSplit(maxPercent);
            } else if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onResetSplit?.();
            }
          }}
        >
          <span className="rc-split-grip" aria-hidden="true" />
        </div>
      )}

      {layoutMode !== "video" && (
        <section
          className="rc-pane rc-pane--scene"
          aria-label="3D reconstruction panel"
        >
          <div className="rc-pane-header">{rightTitle}</div>
          <div className="rc-pane-body">{right}</div>
        </section>
      )}
    </div>
  );
}
