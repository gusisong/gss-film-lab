import { CSSProperties, RefObject, useMemo, useRef } from "react";
import { useDryingLineSway } from "../../hooks/useDryingLineSway";
import { BorderMode, FrameRecord } from "../../types/api";
import { preloadImage } from "../../utils/imagePreload";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { SegmentedDetentControl } from "../DarkroomControls";
import { IconExportTray } from "../icons/EtchedIcons";

interface DryingRoomPanelProps {
  printFrames: FrameRecord[];
  defaultPrintBorder: BorderMode;
  busyLabel: string | null;
  batchSaveReady: boolean;
  batchSaveChunkLen?: number;
  printBoxPanelRef: RefObject<HTMLDivElement | null>;
  transitionClass?: string;
  onChangeDefaultBorder: (mode: BorderMode) => void;
  onSaveAllPrints: () => void;
  onOpenPrintLightbox: (printIdx: number) => void;
}

/**
 * 24MP Darkroom Drying Room tab with cotton paper hanging cards and spring-damped cord sway.
 */
export function DryingRoomPanel({
  printFrames,
  defaultPrintBorder,
  busyLabel,
  batchSaveReady,
  batchSaveChunkLen,
  printBoxPanelRef,
  transitionClass = "",
  onChangeDefaultBorder,
  onSaveAllPrints,
  onOpenPrintLightbox,
}: DryingRoomPanelProps) {
  const dryingLinesRef = useRef<HTMLDivElement | null>(null);
  useDryingLineSway(dryingLinesRef, printFrames.length > 0);

  const printLines = useMemo(() => {
    const lines: Array<Array<{ frame: FrameRecord; printIdx: number }>> = [];
    for (let i = 0; i < printFrames.length; i += 2) {
      const pair: Array<{ frame: FrameRecord; printIdx: number }> = [
        { frame: printFrames[i], printIdx: i },
      ];
      if (printFrames[i + 1]) {
        pair.push({ frame: printFrames[i + 1], printIdx: i + 1 });
      }
      lines.push(pair);
    }
    return lines;
  }, [printFrames]);

  return (
    <div
      ref={printBoxPanelRef}
      className={`drying-room-panel ${transitionClass}`.trim()}
    >
      {printFrames.length === 0 ? (
        <div className="print-box-empty mono">NO 24M PRINTS</div>
      ) : (
        <>
          <div className="drying-toolbar">
            <span className="mono drying-toolbar-count">
              {printFrames.length} {printFrames.length === 1 ? "PRINT" : "PRINTS"} · 24MP
            </span>

            <div className="drying-toolbar-controls">
              <div className="drying-format-switch">
                <SegmentedDetentControl<BorderMode>
                  options={[
                    { id: "paper", label: "PAPER" },
                    { id: "none", label: "FULL" },
                    { id: "35mm", label: "35MM" },
                  ]}
                  value={defaultPrintBorder}
                  onChange={onChangeDefaultBorder}
                />
              </div>
              <button
                type="button"
                className={`btn btn-sm drying-save-all-btn mono ${
                  batchSaveReady ? "is-share-ready" : ""
                }`}
                disabled={!!busyLabel}
                aria-label={`Save All ${printFrames.length} Prints`}
                onClick={onSaveAllPrints}
              >
                <IconExportTray size={15} />
                <span>
                  {busyLabel && busyLabel.startsWith("PREP")
                    ? busyLabel.replace("PREP ", "")
                    : batchSaveReady
                      ? `SAVE ${batchSaveChunkLen ?? printFrames.length}`
                      : printFrames.length}
                </span>
              </button>
            </div>
          </div>

          <div ref={dryingLinesRef} className="drying-lines-wrap">
            {printLines.map((line, lineIdx) => (
              <div key={`line-${lineIdx}`} className="drying-line-row">
                <svg
                  className="drying-cord-svg"
                  viewBox="0 0 400 22"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path
                    d="M 0,4 Q 200,19 400,4"
                    fill="none"
                    stroke="rgba(194, 166, 121, 0.34)"
                    strokeWidth="1.2"
                  />
                  <path
                    d="M 0,4.6 Q 200,19.6 400,4.6"
                    fill="none"
                    stroke="rgba(0, 0, 0, 0.65)"
                    strokeWidth="1"
                  />
                </svg>

                <div className="drying-hangers-grid">
                  {line.map(({ frame, printIdx }, colIdx) => {
                    const previewSrc =
                      frame.contact_thumb_url ?? frame.contact_url ?? frame.print_url ?? "";
                    const isPortrait = frame.height > frame.width;
                    const dropVariants = [1, 4, 2, 3];
                    const tiltVariants = [-1.8, 1.5, 1.2, -1.9];
                    const swayFactors = [0.92, -1.08, 1.12, -0.88];
                    const sagFactors = [1.0, 0.86, 0.94, 1.08];
                    const variantIdx = (lineIdx * 2 + colIdx) % 4;
                    const dropPx = dropVariants[variantIdx];
                    const tiltDeg = tiltVariants[variantIdx];
                    const swayFactor = swayFactors[variantIdx];
                    const sagFactor = sagFactors[variantIdx];
                    return (
                      <button
                        key={frame.id}
                        type="button"
                        className={`drying-print-card ${
                          isPortrait ? "is-portrait" : "is-landscape"
                        }`}
                        style={
                          {
                            "--hang-drop": `${dropPx}px`,
                            "--hang-tilt": `${tiltDeg}deg`,
                            "--sway-factor": swayFactor,
                            "--sag-factor": sagFactor,
                          } as CSSProperties
                        }
                        onPointerDown={() => {
                          if (frame.contact_url) {
                            void preloadImage(frame.contact_url, "high");
                          }
                        }}
                        onClick={() => {
                          playMechanicalSound("switch");
                          onOpenPrintLightbox(printIdx);
                        }}
                        aria-label={`Inspect 24MP Print ${frame.frame_number}`}
                      >
                        <span className="drying-clip" aria-hidden="true">
                          <span className="drying-clip-jaw" />
                          <span className="drying-clip-spring" />
                        </span>

                        <div className="drying-paper-sheet">
                          <div
                            className="drying-paper-photo-well"
                            style={{
                              aspectRatio:
                                frame.width > 0 && frame.height > 0
                                  ? `${frame.width} / ${frame.height}`
                                  : isPortrait
                                    ? "2 / 3"
                                    : "3 / 2",
                            }}
                          >
                            {previewSrc && (
                              <img
                                src={previewSrc}
                                alt={frame.original_filename}
                                className="drying-print-img"
                                loading="lazy"
                                draggable={false}
                              />
                            )}
                          </div>
                        </div>

                        <div className="drying-print-caption">
                          <span className="drying-print-num">{frame.frame_number}</span>
                          {frame.print_dirty && (
                            <span className="drying-dirty-dot mono">RE-DEV</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
