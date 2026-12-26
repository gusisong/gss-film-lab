import { useRef } from "react";
import { useBottomDrawerDrag } from "../../hooks/useBottomDrawerDrag";
import { RollSummary } from "../../types/api";
import { DrawerHeader } from "../ui";

export interface MonthGroup {
  yearMonth: string;
  label: string;
  rolls: RollSummary[];
}

interface TimelineJumpDrawerProps {
  open: boolean;
  monthGroups: MonthGroup[];
  onJump: (yearMonth: string) => void;
  onClose: () => void;
}

export function TimelineJumpDrawer({
  open,
  monthGroups,
  onJump,
  onClose,
}: TimelineJumpDrawerProps) {
  const jumpBackdropRef = useRef<HTMLDivElement | null>(null);
  const jumpSheetRef = useRef<HTMLDivElement | null>(null);
  const jumpListRef = useRef<HTMLDivElement | null>(null);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef: jumpSheetRef,
    backdropRef: jumpBackdropRef,
    scrollRef: jumpListRef,
    onClose,
  });

  if (!open) return null;

  return (
    <div
      ref={jumpBackdropRef}
      className="breakdown-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Timeline Index"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissAnimated();
      }}
    >
      <div ref={jumpSheetRef} className="breakdown-sheet">
        <DrawerHeader title="TIMELINE INDEX" />

        <div ref={jumpListRef} className="timeline-jump-list">
          {monthGroups.map((g) => (
            <button
              key={g.yearMonth}
              type="button"
              className="timeline-jump-item mono"
              onClick={() => onJump(g.yearMonth)}
            >
              <span>{g.label}</span>
              <span className="timeline-jump-count">
                {g.rolls.length} {g.rolls.length === 1 ? "ROLL" : "ROLLS"}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
