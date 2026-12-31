import { FormEvent, MutableRefObject } from "react";
import {
  AiRollRecommendation,
  BackgroundJobRecord,
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ImmichEditionKind,
  OutputMediumId,
  ProcessMode,
  RollDetail,
  StockId,
  VaultImportResponse,
} from "../../types/api";
import { DarkroomToast } from "../DarkroomToast";
import { FilmStockDrawer } from "../FilmStockDrawer";
import { FilmStripModal, StripSlot } from "../FilmStripModal";
import { PrinterNoteDrawer } from "../PrinterNoteDrawer";
import { ServerVaultDrawer } from "../ServerVaultDrawer";
import { RollDangerModals } from "./RollDangerModals";
import { useRollProxyPreparation } from "../../hooks/useRollProxyPreparation";

interface RollWorkspaceDrawersProps {
  roll: RollDetail;
  isDemoMode: boolean;
  isUnexposed: boolean;
  busyLabel: string | null;
  maxFrameIndex: number;
  populatedStrips: StripSlot[][];
  stripIndex: number | null;
  stripFocusFrameId: string | null;
  stripFocusSlotNumber: number | null;
  stripInitialInspect24m: boolean;
  stripOriginRect: DOMRect | null;
  lastStripPosRef: MutableRefObject<{
    stripIdx: number;
    frameId: string | null;
    slotNumber: number | null;
  }>;
  getSleeveSlotRect: (slotNumber: number) => DOMRect | null;
  onSelectStrip: (nextIdx: number) => void;
  onCloseStrip: () => void;
  showPrinterNote: boolean;
  onClosePrinterNote: () => void;
  aiRecommendation: AiRollRecommendation | null;
  aiLoading: boolean;
  aiError: string | null;
  onRequestAiRecommendation: (forceRefresh: boolean) => Promise<void>;
  onJumpToFrameFromLetter: (frame: FrameRecord) => void;
  onAdoptSuggestedTitle: (nextTitle: string) => Promise<void>;
  stockDrawerMode: "dev" | "reroll" | null;
  stockDrawerPrefill: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  } | null;
  onCloseStockDrawer: () => void;
  onSubmitStockDrawer: (payload: {
    stock: StockId;
    output_medium: OutputMediumId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => Promise<void>;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onLocalEvLivePreview?: (frame: FrameRecord, params: DarkroomParams) => Promise<string | null>;
  onCommitLocalParams: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onSetFrameImmichEdition: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  showRenameModal: boolean;
  renameValue: string;
  onChangeRenameValue: (v: string) => void;
  onSubmitRename: (e: FormEvent) => void;
  onCloseRenameModal: () => void;
  showPurgeConfirm: boolean;
  onConfirmPurgeRaw: () => void;
  onClosePurgeConfirm: () => void;
  showDiscardConfirm: boolean;
  onConfirmDiscardRoll: () => void;
  onCloseDiscardConfirm: () => void;
  showDeleteRollModal: boolean;
  deleteConfirmInput: string;
  deleteRollError: string | null;
  deleteSubmitting: boolean;
  onChangeDeleteConfirmInput: (val: string) => void;
  onSubmitDeleteRoll: (e: FormEvent) => void;
  onCloseDeleteRollModal: () => void;
  showServerVault: boolean;
  activeImportJob: BackgroundJobRecord<VaultImportResponse> | null;
  onStartImportJob: (job: BackgroundJobRecord<VaultImportResponse>) => void;
  onCloseServerVault: () => void;
  notice: { kind: "warn" | "info"; text: string } | null;
  onDismissNotice: () => void;
}

export function RollWorkspaceDrawers({
  roll,
  isDemoMode,
  isUnexposed,
  busyLabel,
  maxFrameIndex,
  populatedStrips,
  stripIndex,
  stripFocusFrameId,
  stripFocusSlotNumber,
  stripInitialInspect24m,
  stripOriginRect,
  lastStripPosRef,
  getSleeveSlotRect,
  onSelectStrip,
  onCloseStrip,
  showPrinterNote,
  onClosePrinterNote,
  aiRecommendation,
  aiLoading,
  aiError,
  onRequestAiRecommendation,
  onJumpToFrameFromLetter,
  onAdoptSuggestedTitle,
  stockDrawerMode,
  stockDrawerPrefill,
  onCloseStockDrawer,
  onSubmitStockDrawer,
  onToggleSelection,
  onLocalEvLivePreview,
  onCommitLocalParams,
  onSetFrameImmichEdition,
  onDeleteFrame,
  showRenameModal,
  renameValue,
  onChangeRenameValue,
  onSubmitRename,
  onCloseRenameModal,
  showPurgeConfirm,
  onConfirmPurgeRaw,
  onClosePurgeConfirm,
  showDiscardConfirm,
  onConfirmDiscardRoll,
  onCloseDiscardConfirm,
  showDeleteRollModal,
  deleteConfirmInput,
  deleteRollError,
  deleteSubmitting,
  onChangeDeleteConfirmInput,
  onSubmitDeleteRoll,
  onCloseDeleteRollModal,
  showServerVault,
  activeImportJob,
  onStartImportJob,
  onCloseServerVault,
  notice,
  onDismissNotice,
}: RollWorkspaceDrawersProps) {
  // Warm persistent 1200px linear proxy cache as soon as the user enters a roll.
  useRollProxyPreparation(
    roll.id,
    !roll.raw_purged && roll.frames.length > 0 && !isDemoMode,
    isDemoMode
  );

  const previewFrame =
    (lastStripPosRef.current.frameId
      ? roll.frames.find((f) => f.id === lastStripPosRef.current.frameId)
      : null) ??
    roll.frames.find((f) => Boolean(f.linear_proxy_url)) ??
    roll.frames[0] ??
    null;

  return (
    <>
      <PrinterNoteDrawer
        open={showPrinterNote}
        rollId={roll.id}
        rollTitle={roll.title}
        frameCount={roll.total_frames}
        currentStock={roll.default_stock}
        isUnexposed={isUnexposed}
        frames={roll.frames}
        recommendation={aiRecommendation}
        loading={aiLoading}
        error={aiError}
        busy={!!busyLabel}
        onRequestRecommendation={onRequestAiRecommendation}
        onJumpToFrame={onJumpToFrameFromLetter}
        onAdoptSuggestedTitle={onAdoptSuggestedTitle}
        onClose={onClosePrinterNote}
      />

      <FilmStockDrawer
        open={stockDrawerMode !== null}
        mode={stockDrawerMode ?? "dev"}
        rollId={roll.raw_purged ? null : roll.id}
        initialStock={stockDrawerPrefill?.stock ?? roll.default_stock}
        initialOutputMedium={roll.output_medium ?? null}
        initialRating={stockDrawerPrefill?.exposure_rating ?? roll.exposure_rating}
        initialProcess={stockDrawerPrefill?.process_mode ?? roll.process_mode}
        initialAutoExposure={roll.auto_exposure ?? false}
        previewFrame={previewFrame}
        isDemoMode={isDemoMode}
        busy={!!busyLabel}
        onClose={onCloseStockDrawer}
        onSubmit={onSubmitStockDrawer}
      />

      {stripIndex !== null && populatedStrips[stripIndex] && (
        <FilmStripModal
          frames={roll.frames}
          strips={populatedStrips}
          stripIndex={stripIndex}
          isDemoMode={isDemoMode}
          isUnexposed={isUnexposed}
          rawPurged={roll.raw_purged}
          initialFrameId={stripFocusFrameId}
          initialSlotNumber={stripFocusSlotNumber}
          initialInspect24m={stripInitialInspect24m}
          onFocusChange={(sIdx, frameId, slotNumber) => {
            lastStripPosRef.current = { stripIdx: sIdx, frameId, slotNumber };
          }}
          onSelectStrip={onSelectStrip}
          onToggleSelection={onToggleSelection}
          onLocalEvLivePreview={onLocalEvLivePreview}
          onCommitLocalParams={onCommitLocalParams}
          onSetFrameImmichEdition={onSetFrameImmichEdition}
          onDeleteFrame={async (frame) => {
            await onDeleteFrame(frame);
            if (roll.frames.length <= 1) onCloseStrip();
          }}
          originRect={stripOriginRect}
          getSlotRect={getSleeveSlotRect}
          onClose={onCloseStrip}
        />
      )}

      <RollDangerModals
        roll={roll}
        busyLabel={busyLabel}
        showRenameModal={showRenameModal}
        renameValue={renameValue}
        onChangeRenameValue={onChangeRenameValue}
        onSubmitRename={onSubmitRename}
        onCloseRenameModal={onCloseRenameModal}
        showPurgeConfirm={showPurgeConfirm}
        onConfirmPurgeRaw={onConfirmPurgeRaw}
        onClosePurgeConfirm={onClosePurgeConfirm}
        showDiscardConfirm={showDiscardConfirm}
        onConfirmDiscardRoll={onConfirmDiscardRoll}
        onCloseDiscardConfirm={onCloseDiscardConfirm}
        showDeleteRollModal={showDeleteRollModal}
        deleteConfirmInput={deleteConfirmInput}
        deleteRollError={deleteRollError}
        deleteSubmitting={deleteSubmitting}
        onChangeDeleteConfirmInput={onChangeDeleteConfirmInput}
        onSubmitDeleteRoll={onSubmitDeleteRoll}
        onCloseDeleteRollModal={onCloseDeleteRollModal}
      />

      <ServerVaultDrawer
        open={showServerVault}
        rollId={roll.id}
        rollTitle={roll.title}
        remainingSlots={Math.max(0, roll.max_frames - maxFrameIndex)}
        activeImportJob={activeImportJob}
        onStartImportJob={onStartImportJob}
        onClose={onCloseServerVault}
      />

      <DarkroomToast
        message={
          activeImportJob &&
          (activeImportJob.status === "queued" || activeImportJob.status === "running")
            ? {
                kind: "info",
                text: `IMPORTING ${activeImportJob.progress_done}/${activeImportJob.progress_total}`,
              }
            : notice
        }
        bottomOffset="calc(78px + var(--safe-bottom))"
        onDismiss={onDismissNotice}
      />
    </>
  );
}
