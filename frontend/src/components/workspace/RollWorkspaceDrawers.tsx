import { FormEvent, MutableRefObject } from "react";
import { filmLabApi } from "../../api/client";
import {
  AiRollRecommendation,
  BackgroundJobRecord,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  ExposureRating,
  FrameRecord,
  ImmichEditionKind,
  ProcessMode,
  RollDetail,
  StockId,
  TestStripItemInput,
  TestStripResponse,
  VaultImportResponse,
} from "../../types/api";
import { RollTaskIndicators } from "../../utils/taskIndicators";
import { DarkroomToast } from "../DarkroomToast";
import { FilmStockDrawer } from "../FilmStockDrawer";
import { FilmStripModal, StripSlot } from "../FilmStripModal";
import { PrinterNoteDrawer } from "../PrinterNoteDrawer";
import { ServerVaultDrawer } from "../ServerVaultDrawer";
import { TestStripModal } from "../TestStripModal";
import { RollDangerModals } from "./RollDangerModals";

interface RollWorkspaceDrawersProps {
  roll: RollDetail;
  isDemoMode: boolean;
  isUnexposed: boolean;
  indicators: RollTaskIndicators | null;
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
  onOpenTestStripFromNote: () => void;
  onPrinterNoteDevelop: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => Promise<void>;
  showTestStrip: boolean;
  testStripDeepLinkFrameId: string | null;
  onCloseTestStrip: () => void;
  stockDrawerMode: "dev" | "reroll" | null;
  stockDrawerPrefill: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  } | null;
  onCloseStockDrawer: () => void;
  onSubmitStockDrawer: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => Promise<void>;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
  onSetFrameImmichEdition: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onApplyEvBracket: (frame: FrameRecord, payload: EvBracketApplyInput) => Promise<void>;
  onLocalEvBracket?: (
    frame: FrameRecord,
    evStops: number[],
    diffusion: DiffusionFilterId,
    onProgress: (done: number, total: number) => void
  ) => Promise<EvBracketResponse | null>;
  onLocalTestStrip?: (
    frame: FrameRecord,
    items: TestStripItemInput[]
  ) => Promise<TestStripResponse | null>;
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
  indicators,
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
  onOpenTestStripFromNote,
  onPrinterNoteDevelop,
  showTestStrip,
  testStripDeepLinkFrameId,
  onCloseTestStrip,
  stockDrawerMode,
  stockDrawerPrefill,
  onCloseStockDrawer,
  onSubmitStockDrawer,
  onToggleSelection,
  onReproofFrame,
  onPrintFrame,
  onSetFrameImmichEdition,
  onApplyEvBracket,
  onLocalEvBracket,
  onLocalTestStrip,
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
  return (
    <>
      <PrinterNoteDrawer
        open={showPrinterNote}
        rollId={roll.id}
        mode={isUnexposed ? "dev" : "reroll"}
        rawPurged={roll.raw_purged}
        rollTitle={roll.title}
        frameCount={roll.total_frames}
        frames={roll.frames}
        currentStock={roll.default_stock}
        currentExposureRating={roll.exposure_rating}
        currentProcessMode={roll.process_mode}
        recommendation={aiRecommendation}
        loading={aiLoading}
        error={aiError}
        busy={!!busyLabel}
        testStripLamp={indicators?.testStrip ?? null}
        onRequestRecommendation={onRequestAiRecommendation}
        onOpenTestStrip={onOpenTestStripFromNote}
        onDevelop={onPrinterNoteDevelop}
        onClose={onClosePrinterNote}
      />

      <TestStripModal
        open={showTestStrip}
        frames={roll.frames}
        recipes={aiRecommendation?.recommendations ?? []}
        mode={isUnexposed ? "dev" : "reroll"}
        currentStock={roll.default_stock}
        currentExposureRating={roll.exposure_rating}
        currentProcessMode={roll.process_mode}
        rawPurged={roll.raw_purged}
        busy={!!busyLabel}
        initialFrameId={testStripDeepLinkFrameId}
        onStartTestStripJob={(frameId, items) => filmLabApi.startTestStripJob(frameId, items)}
        onGetLatestTestStripJob={(frameId) => filmLabApi.getLatestTestStripJob(frameId)}
        onGetBackgroundJob={(jobId, signal) => filmLabApi.getBackgroundJob(jobId, signal)}
        onApplyRecipe={onPrinterNoteDevelop}
        onLocalTestStrip={onLocalTestStrip}
        onClose={onCloseTestStrip}
      />

      <FilmStockDrawer
        open={stockDrawerMode !== null}
        mode={stockDrawerMode ?? "dev"}
        initialStock={stockDrawerPrefill?.stock ?? roll.default_stock}
        initialRating={stockDrawerPrefill?.exposure_rating ?? roll.exposure_rating}
        initialProcess={stockDrawerPrefill?.process_mode ?? roll.process_mode}
        initialAutoExposure={roll.auto_exposure ?? false}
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
          onReproof={onReproofFrame}
          onPrintFrame={onPrintFrame}
          onSetFrameImmichEdition={onSetFrameImmichEdition}
          onStartEvBracketJob={(frameId, opts) => filmLabApi.startEvBracketJob(frameId, opts)}
          onGetLatestEvBracketJob={(frameId) => filmLabApi.getLatestEvBracketJob(frameId)}
          onGetBackgroundJob={(jobId, signal) => filmLabApi.getBackgroundJob(jobId, signal)}
          onApplyEvBracket={onApplyEvBracket}
          onLocalEvBracket={onLocalEvBracket}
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
