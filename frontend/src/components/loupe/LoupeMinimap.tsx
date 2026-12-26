import { RefObject } from "react";

interface LoupeMinimapProps {
  occupiedSlots: Set<number>;
  culledSlots: Set<number>;
  adjustedSlots: Set<number>;
  printedSlots: Set<number>;
  dirtySlots: Set<number>;
  activePhysicalRow: number;
  initialDotTransform: string;
  minimapDotRef: RefObject<HTMLSpanElement | null>;
  onClose: () => void;
}

/**
 * 6x6 etched contact-sheet minimap with a ref-driven amber dot updated
 * directly via 120Hz rAF without triggering React re-renders.
 */
export function LoupeMinimap({
  occupiedSlots,
  culledSlots,
  adjustedSlots,
  printedSlots,
  dirtySlots,
  activePhysicalRow,
  initialDotTransform,
  minimapDotRef,
  onClose,
}: LoupeMinimapProps) {
  return (
    <button
      type="button"
      className="l2-minimap-btn"
      onClick={onClose}
      aria-label="Close Strip View"
      title="EXIT"
    >
      <div className="l2-minimap-grid" aria-hidden="true">
        {Array.from({ length: 36 }, (_, idx) => {
          const slotNum = idx + 1;
          const rowIdx = Math.floor(idx / 6);
          const isOccupied = occupiedSlots.has(slotNum);
          const isCulledSlot = culledSlots.has(slotNum);
          const isAdjustedSlot = adjustedSlots.has(slotNum);
          const isPrintedSlot = printedSlots.has(slotNum);
          const isDirtySlot = dirtySlots.has(slotNum);
          const isRowActive = rowIdx === activePhysicalRow;
          return (
            <span
              key={slotNum}
              className={`l2-minimap-cell ${isOccupied ? "is-occupied" : ""} ${
                isCulledSlot ? "is-culled" : ""
              } ${isPrintedSlot ? "is-printed" : ""} ${
                isDirtySlot ? "is-dirty" : ""
              } ${isAdjustedSlot ? "is-adjusted" : ""} ${
                isRowActive ? "is-active-row" : ""
              }`}
            />
          );
        })}
        <span
          ref={minimapDotRef}
          className="l2-minimap-amber-dot"
          style={{ transform: initialDotTransform }}
        />
      </div>
    </button>
  );
}
