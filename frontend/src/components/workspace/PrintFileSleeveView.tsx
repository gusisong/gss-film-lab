import { RefObject, useCallback, useEffect, useRef, useState } from "react";
import { ChinaRedSlash } from "../ChinaRedSlash";
import { StripSlot } from "../FilmStripModal";
import { HoldToEnlargeButton } from "../HoldToEnlargeButton";
import { buildBhPerfPath, getFilmRebateSpec } from "../film/filmRebateSpec";
import { IconDevTank, IconPlus, IconPrinterNote } from "../icons/EtchedIcons";
import { RollDetail, StockMeta, isFrameAdjusted } from "../../types/api";
import { blurActiveElement } from "../../utils/dom";
import { preloadImage } from "../../utils/imagePreload";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { peekCachedObjectUrl, resolveCachedImageUrl } from "../../utils/persistentMediaCache";
import { PilotLampState } from "../../utils/taskIndicators";

interface PrintFileSleeveViewProps {
  roll: RollDetail;
  rollDateStr: string;
  stockCategory: StockMeta["category"];
  isUnexposed: boolean;
  hasAiRecommendation: boolean;
  printerNoteLamp?: PilotLampState;
  busyLabel: string | null;
  selectedPendingPrintCount: number;
  sleeveRows: StripSlot[][];
  stripIndexMap: Record<number, number>;
  nextLoadSlot: number | null;
  emergingIds: Record<string, boolean>;
  lightboxPlateRef: RefObject<HTMLDivElement | null>;
  transitionClass?: string;
  onOpenFileInput: () => void;
  onOpenStripAt: (
    populatedIdx: number,
    frameId: string | null,
    slotNumber?: number | null,
    originEl?: HTMLElement | null
  ) => void;
  onOpenPrinterNote: () => void;
  onOpenDevStockDrawer: () => void;
  onDevPlusN: () => void;
  onPrintRoll: () => void;
}

const SLEEVE_IMG_MAX_CONCURRENCY = 6;
const SLEEVE_IMG_RETRY_DELAYS_MS = [500, 1500, 3000];

function appendRetryParam(url: string, retry: number): string {
  if (retry <= 0 || !url) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}retry=${retry}`;
}

interface SleeveLoaderQueue {
  active: Set<string>;
  waiting: Array<{ id: string; order: number; grant: () => void }>;
  loaded: Set<string>;
}

function ThrottledSleeveImg({
  frameKey,
  order,
  candidates,
  className,
  loaderRef,
}: {
  frameKey: string;
  order: number;
  candidates: string[];
  className: string;
  loaderRef: RefObject<SleeveLoaderQueue>;
}) {
  const candidatesKey = candidates.join("|");
  const [stage, setStage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [admitted, setAdmitted] = useState<boolean>(() => {
    const first = candidates[0] ?? "";
    return Boolean(first && loaderRef.current.loaded.has(first));
  });
  const retryTimerRef = useRef<number | null>(null);
  const releasedRef = useRef(false);

  const pump = useCallback(() => {
    const q = loaderRef.current;
    while (q.active.size < SLEEVE_IMG_MAX_CONCURRENCY && q.waiting.length > 0) {
      q.waiting.sort((a, b) => a.order - b.order);
      const next = q.waiting.shift()!;
      q.active.add(next.id);
      next.grant();
    }
  }, [loaderRef]);

  const releaseSlot = useCallback(() => {
    if (releasedRef.current) return;
    releasedRef.current = true;
    const q = loaderRef.current;
    if (q.active.delete(frameKey)) {
      pump();
    } else {
      const idx = q.waiting.findIndex((w) => w.id === frameKey);
      if (idx >= 0) q.waiting.splice(idx, 1);
    }
  }, [frameKey, loaderRef, pump]);

  useEffect(() => {
    setStage(0);
    setRetry(0);
    releasedRef.current = false;
    const first = candidates[0] ?? "";
    setAdmitted(Boolean(first && loaderRef.current.loaded.has(first)));
  }, [candidatesKey, frameKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentUrl = candidates[stage] ?? "";
  const requestUrl = appendRetryParam(currentUrl, retry);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    peekCachedObjectUrl(requestUrl)
  );

  useEffect(() => {
    const ramHit = peekCachedObjectUrl(requestUrl);
    if (ramHit) {
      setResolvedSrc(ramHit);
      return;
    }
    setResolvedSrc(null);
  }, [requestUrl]);

  useEffect(() => {
    if (!currentUrl) return;
    if (peekCachedObjectUrl(requestUrl)) {
      setAdmitted(true);
      return;
    }
    if (!admitted) {
      const q = loaderRef.current;
      if (q.loaded.has(currentUrl)) {
        setAdmitted(true);
        return;
      }
      releasedRef.current = false;
      const existingIdx = q.waiting.findIndex((w) => w.id === frameKey);
      if (existingIdx >= 0) q.waiting.splice(existingIdx, 1);
      if (q.active.has(frameKey)) {
        setAdmitted(true);
        return;
      }
      q.waiting.push({
        id: frameKey,
        order,
        grant: () => setAdmitted(true),
      });
      pump();
      return () => {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        releaseSlot();
      };
    }

    let cancelled = false;
    void resolveCachedImageUrl(requestUrl).then((objUrl) => {
      if (cancelled) return;
      if (objUrl) {
        loaderRef.current.loaded.add(currentUrl);
        setResolvedSrc(objUrl);
      } else {
        setResolvedSrc(requestUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [admitted, currentUrl, frameKey, loaderRef, order, pump, releaseSlot, requestUrl]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      releaseSlot();
    };
  }, [releaseSlot]);

  if (!currentUrl || !resolvedSrc) return null;

  return (
    <img
      src={resolvedSrc}
      alt=""
      className={className}
      loading="eager"
      decoding="async"
      draggable={false}
      onLoad={() => {
        loaderRef.current.loaded.add(currentUrl);
        releaseSlot();
      }}
      onError={() => {
        releaseSlot();
        if (retry < SLEEVE_IMG_RETRY_DELAYS_MS.length) {
          const delay = SLEEVE_IMG_RETRY_DELAYS_MS[retry];
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            releasedRef.current = false;
            setAdmitted(false);
            setRetry((r) => r + 1);
          }, delay);
        } else if (stage + 1 < candidates.length) {
          releasedRef.current = false;
          setAdmitted(false);
          setRetry(0);
          setStage((s) => s + 1);
        }
      }}
    />
  );
}

/**
 * Level 1 PrintFile 35-6B D50 light-table sleeve plus the pinned bottom darkroom dock.
 */
export function PrintFileSleeveView({
  roll,
  rollDateStr,
  stockCategory,
  isUnexposed,
  hasAiRecommendation,
  printerNoteLamp = null,
  busyLabel,
  selectedPendingPrintCount,
  sleeveRows,
  stripIndexMap,
  nextLoadSlot,
  emergingIds,
  lightboxPlateRef,
  transitionClass = "is-entering-desk",
  onOpenFileInput,
  onOpenStripAt,
  onOpenPrinterNote,
  onOpenDevStockDrawer,
  onDevPlusN,
  onPrintRoll,
}: PrintFileSleeveViewProps) {
  const loaderRef = useRef<SleeveLoaderQueue>({
    active: new Set(),
    waiting: [],
    loaded: new Set(),
  });
  const frameGenKey = roll.frames.map((f) => `${f.id}:${f.render_generation}`).join(",");

  useEffect(() => {
    loaderRef.current.loaded.clear();
  }, [roll.id, frameGenKey]);

  const showDock =
    (roll.total_frames > 0 && (!roll.raw_purged || hasAiRecommendation)) ||
    (!roll.raw_purged &&
      (roll.latent_count > 0 || (!isUnexposed && selectedPendingPrintCount > 0)));
  const rollPerfType = isUnexposed ? "ks" : getFilmRebateSpec(roll.default_stock).perf_type;

  return (
    <>
      {/* Level 1: PrintFile 35-6B Acid-Free Sleeve (slides onto lit D50 lightbox) */}
      <div
        ref={lightboxPlateRef}
        className={`lightbox-plate ${transitionClass} ${
          !isUnexposed && stockCategory === "positive" ? "is-reversal" : "is-negative"
        } ${roll.frames.length === 0 ? "is-blank-sleeve" : ""}`}
      >
        {/* Left 7-Hole Binder Punch Margin */}
        <div className="printfile-punch-margin" aria-hidden="true">
          <div className="printfile-punch-group">
            <span className="printfile-punch-hole" />
            <span className="printfile-punch-hole" />
          </div>
          <div className="printfile-punch-group is-middle">
            <span className="printfile-punch-hole" />
            <span className="printfile-punch-hole" />
            <span className="printfile-punch-hole" />
          </div>
          <div className="printfile-punch-group">
            <span className="printfile-punch-hole" />
            <span className="printfile-punch-hole" />
          </div>
        </div>

        <div className="printfile-sheet-body">
          <div className="printfile-memo-header" aria-hidden="true">
            <div className="printfile-memo-top">
              <div className="printfile-logo-stack">
                <span className="printfile-logo-main">
                  Print File<sup className="printfile-reg">®</sup>
                </span>
                <span className="printfile-logo-sub">ARCHIVAL PRESERVERS</span>
              </div>
              <span className="printfile-emulsion-note mono">INSERT EMULSION SIDE DOWN</span>
              <span className="printfile-style-no mono">STYLE NO. 35-6B</span>
            </div>
            <div className="printfile-memo-fields mono">
              <span className="printfile-memo-field">
                <em>DATE:</em> {rollDateStr}
              </span>
              <span className="printfile-memo-field is-assignment">
                <em>ASSIGNMENT:</em> {roll.title}
              </span>
              <span className="printfile-memo-field">
                <em>FILE NO:</em> {roll.total_frames}/{roll.max_frames}
              </span>
            </div>
          </div>

          {roll.frames.length === 0 && !roll.raw_purged && (
            <button
              type="button"
              className="sleeve-load-center"
              onClick={onOpenFileInput}
              aria-label="Open RAW Library"
            >
              <span className="sleeve-load-ring" aria-hidden="true">
                <span className="sleeve-load-well">
                  <IconPlus size={22} />
                </span>
              </span>
            </button>
          )}

          <div className="sleeve-strips-list">
            {sleeveRows.map((rowCells, rIdx) => {
              const populatedIdx = stripIndexMap[rIdx];
              const hasAnyFrame = populatedIdx !== undefined;
              const firstNum = rowCells.find((c) => c.frame)?.frame?.frame_number ?? "";
              const lastNum =
                [...rowCells].reverse().find((c) => c.frame)?.frame?.frame_number ?? "";
              const miniPatId = `mini-perf-pat-${rIdx}`;

              return (
                <div
                  key={`strip-${rIdx}`}
                  role={hasAnyFrame ? "group" : undefined}
                  className={`lightbox-pocket-row ${hasAnyFrame ? "" : "is-empty-pocket"}`}
                  onClick={() => {
                    if (populatedIdx !== undefined) onOpenStripAt(populatedIdx, null);
                  }}
                  aria-label={
                    hasAnyFrame ? `STRIP ${rIdx + 1} (${firstNum}–${lastNum})` : `EMPTY STRIP ${rIdx + 1}`
                  }
                >
                  <div className="mini-film-strip">
                    <svg
                      className="mini-sprocket-svg"
                      viewBox="0 0 228 4.2"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      <defs>
                        <pattern
                          id={miniPatId}
                          width="4.75"
                          height="4.2"
                          patternUnits="userSpaceOnUse"
                        >
                          {rollPerfType === "bh" ? (
                            <path
                              d={buildBhPerfPath(1.448, 0.703, 1.854, 2.794)}
                              className="mini-perf-hole"
                            />
                          ) : (
                            <rect
                              x="1.385"
                              y="0.7"
                              width="1.98"
                              height="2.8"
                              rx="0.50"
                              className="mini-perf-hole"
                            />
                          )}
                        </pattern>
                      </defs>
                      {rowCells.map((cell, slotIdx) =>
                        cell.frame !== null || cell.isCutout ? (
                          <rect
                            key={`mt-${rIdx}-${slotIdx}`}
                            x={slotIdx * 38}
                            y={0}
                            width={38}
                            height={4.2}
                            fill={`url(#${miniPatId})`}
                          />
                        ) : null
                      )}
                    </svg>

                    <div className="mini-six-cells">
                      {rowCells.map((cell, slotIdx) => {
                        const frame = cell.frame;
                        if (!frame) {
                          if (cell.isCutout && populatedIdx !== undefined) {
                            return (
                              <div
                                key={`cut-${rIdx}-${slotIdx}`}
                                role="button"
                                tabIndex={0}
                                data-sleeve-slot={cell.slotNumber}
                                className="sleeve-cell is-cutout"
                                aria-label={`CUT SLOT ${String(cell.slotNumber).padStart(2, "0")}A`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenStripAt(
                                    populatedIdx,
                                    null,
                                    cell.slotNumber,
                                    e.currentTarget
                                  );
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onOpenStripAt(
                                      populatedIdx,
                                      null,
                                      cell.slotNumber,
                                      e.currentTarget
                                    );
                                  }
                                }}
                              />
                            );
                          }
                          if (cell.slotNumber === nextLoadSlot) {
                            return (
                              <button
                                key={`add-${rIdx}-${slotIdx}`}
                                type="button"
                                data-sleeve-slot={cell.slotNumber}
                                className="sleeve-cell empty is-next-load-slot"
                                aria-label="ADD DNG"
                                title="ADD DNG"
                                disabled={!!busyLabel}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  blurActiveElement();
                                  playMechanicalSound("detent");
                                  onOpenFileInput();
                                }}
                              >
                                <IconPlus size={14} className="sleeve-next-load-plus" />
                              </button>
                            );
                          }
                          return (
                            <div
                              key={`empty-${rIdx}-${slotIdx}`}
                              data-sleeve-slot={cell.slotNumber}
                              className={`sleeve-cell ${cell.isCutout ? "is-cutout" : "empty"}`}
                            />
                          );
                        }
                        const contactThumb = frame.contact_thumb_url ?? "";
                        const contactFull = frame.contact_url ?? "";
                        const latentSrc = frame.latent_thumb_url ?? frame.latent_url ?? "";
                        const isQueued =
                          frame.status === "uploading" ||
                          frame.status === "contact_queued" ||
                          frame.status === "print_queued";
                        const isReDeveloping =
                          frame.status === "uploading" ||
                          frame.status === "latent_ready" ||
                          frame.status === "contact_queued";
                        const candidates = isReDeveloping
                          ? [latentSrc, contactThumb, contactFull]
                          : [contactThumb, contactFull, latentSrc];
                        const uniqueCandidates: string[] = [];
                        for (const u of candidates) {
                          if (u && !uniqueCandidates.includes(u)) uniqueCandidates.push(u);
                        }
                        const thumbSrc = uniqueCandidates[0] ?? "";
                        const isCulled = !frame.selected_for_print;
                        const isPrintReady = frame.status === "print_ready" && !frame.print_dirty;
                        const isDirty = frame.print_dirty || frame.status === "print_dirty";
                        const isAdjusted = isFrameAdjusted(frame);
                        const isEmerging = !!emergingIds[frame.id];
                        const isPortrait = frame.height > frame.width;

                        return (
                          <div
                            key={frame.id}
                            role="button"
                            tabIndex={0}
                            data-sleeve-slot={cell.slotNumber}
                            className={`sleeve-cell ${isCulled ? "culled" : ""} ${
                              isPrintReady ? "is-print-ready" : ""
                            } ${isDirty ? "is-print-dirty" : ""} ${
                              !isPrintReady && !isDirty && !isCulled ? "is-contact-tier" : ""
                            } ${isQueued ? "is-developing" : ""}`}
                            data-testid={`sleeve-frame-${frame.frame_number}`}
                            onPointerDown={() => {
                              if (frame.contact_url) {
                                void preloadImage(frame.contact_url, "high");
                              }
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (populatedIdx !== undefined) {
                                onOpenStripAt(
                                  populatedIdx,
                                  frame.id,
                                  cell.slotNumber,
                                  e.currentTarget
                                );
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                if (populatedIdx !== undefined) {
                                  onOpenStripAt(
                                    populatedIdx,
                                    frame.id,
                                    cell.slotNumber,
                                    e.currentTarget
                                  );
                                }
                              }
                            }}
                          >
                            {isEmerging && latentSrc && thumbSrc && thumbSrc !== latentSrc && !isReDeveloping && (
                              <img
                                src={latentSrc}
                                alt=""
                                className={`sleeve-thumb-img sleeve-latent-underlay ${
                                  isPortrait ? "is-portrait-ccw" : ""
                                }`}
                                loading="eager"
                                decoding="async"
                                draggable={false}
                              />
                            )}
                            {uniqueCandidates.length > 0 && (
                              <ThrottledSleeveImg
                                frameKey={`${frame.id}:${frame.render_generation}`}
                                order={frame.frame_index}
                                candidates={uniqueCandidates}
                                loaderRef={loaderRef}
                                className={`sleeve-thumb-img ${isPortrait ? "is-portrait-ccw" : ""} ${
                                  isReDeveloping ? "is-latent-preview" : ""
                                } ${isEmerging ? "is-emerging" : ""}`}
                              />
                            )}
                            {isCulled && <ChinaRedSlash />}
                            {isAdjusted && !isReDeveloping && (
                              <span
                                className="sleeve-adj-dot"
                                data-testid={`sleeve-adj-${frame.frame_number}`}
                                aria-label="Adjusted"
                              />
                            )}
                            {(isPrintReady || isDirty) && (
                              <>
                                <span className="crop-reticle tl" aria-hidden="true" />
                                <span className="crop-reticle tr" aria-hidden="true" />
                                <span className="crop-reticle bl" aria-hidden="true" />
                                <span className="crop-reticle br" aria-hidden="true" />
                                {(frame.immich_paper_enabled || frame.immich_35mm_enabled) && (
                                  <span
                                    className="sleeve-edition-marks"
                                    data-testid={`sleeve-editions-${frame.frame_number}`}
                                    aria-hidden="true"
                                  >
                                    {frame.immich_paper_enabled && (
                                      <span className="sleeve-edition-paper" />
                                    )}
                                    {frame.immich_35mm_enabled && (
                                      <span className="sleeve-edition-35mm">
                                        <span />
                                        <span />
                                        <span />
                                      </span>
                                    )}
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <svg
                      className="mini-sprocket-svg"
                      viewBox="0 0 228 4.2"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {rowCells.map((cell, slotIdx) =>
                        cell.frame !== null || cell.isCutout ? (
                          <rect
                            key={`mb-${rIdx}-${slotIdx}`}
                            x={slotIdx * 38}
                            y={0}
                            width={38}
                            height={4.2}
                            fill={`url(#${miniPatId})`}
                          />
                        ) : null
                      )}
                    </svg>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Explicit Bottom Action Dock (sole 24MP ENLARGE entry, unified anodized deck) */}
      {showDock && (
        <div className="ws-bottom-dock">
          <div className="ws-bottom-dock-inner">
            {roll.total_frames > 0 && (!roll.raw_purged || hasAiRecommendation) && (
              <button
                type="button"
                className="btn btn-primary ws-dock-btn printer-note-trigger-btn mono"
                disabled={!!busyLabel}
                onClick={() => {
                  playMechanicalSound("detent");
                  blurActiveElement();
                  onOpenPrinterNote();
                }}
              >
                <IconPrinterNote size={16} />
                <span>PRINTER&apos;S NOTE</span>
                {printerNoteLamp && (
                  <span
                    className={`btn-pilot-lamp pilot-lamp is-${printerNoteLamp}`}
                    data-testid="printer-note-lamp"
                    aria-hidden="true"
                  />
                )}
              </button>
            )}

            {!roll.raw_purged && isUnexposed && roll.latent_count > 0 && (
              <button
                type="button"
                className="btn btn-primary ws-dock-btn dock-dev-btn mono"
                disabled={!!busyLabel}
                onClick={() => {
                  playMechanicalSound("switch");
                  blurActiveElement();
                  onOpenDevStockDrawer();
                }}
              >
                <IconDevTank size={16} />
                <span>DEV · {roll.latent_count}</span>
              </button>
            )}

            {!roll.raw_purged && !isUnexposed && roll.latent_count > 0 && (
              <button
                type="button"
                className="btn btn-primary ws-dock-btn mono"
                disabled={!!busyLabel}
                onClick={onDevPlusN}
              >
                <IconDevTank size={16} />
                <span>+{roll.latent_count}</span>
              </button>
            )}

            {!roll.raw_purged && !isUnexposed && selectedPendingPrintCount > 0 && (
              <HoldToEnlargeButton
                count={selectedPendingPrintCount}
                className="ws-dock-btn"
                disabled={!!busyLabel}
                onTrigger={onPrintRoll}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
