interface DevelopingOverlayProps {
  message: string;
}

export function DevelopingOverlay({ message }: DevelopingOverlayProps) {
  return (
    <div className="developing-overlay" role="status" aria-live="polite">
      <div className="safelight-orb" />
      <div className="developing-text">{message}</div>
    </div>
  );
}
