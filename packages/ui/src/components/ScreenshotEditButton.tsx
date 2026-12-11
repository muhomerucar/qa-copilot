import { Scan } from 'lucide-react';

interface ScreenshotEditButtonProps {
  onClick: () => void;
  imageNumber?: number | undefined;
  className?: string | undefined;
}

export function ScreenshotEditButton({ onClick, imageNumber, className }: ScreenshotEditButtonProps) {
  const label = 'Görseli düzenle';
  return (
    <button
      type="button"
      className={`qc-btn${className ? ` ${className}` : ''}`}
      aria-haspopup="dialog"
      aria-label={imageNumber === undefined ? undefined : `${label}, görsel ${imageNumber}`}
      onClick={onClick}
    >
      <Scan size={14} aria-hidden="true" /> {label}
    </button>
  );
}
