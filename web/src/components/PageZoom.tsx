import { Minus, Plus, ZoomIn } from 'lucide-react';
import { cn } from '../lib/utils';

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;
const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

export function clampZoom(value: number) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

function nextZoom(zoom: number, direction: 1 | -1) {
  if (direction > 0) {
    return ZOOM_LEVELS.find((level) => level > zoom + 0.001) ?? MAX_ZOOM;
  }
  return [...ZOOM_LEVELS].reverse().find((level) => level < zoom - 0.001) ?? MIN_ZOOM;
}

interface PageZoomProps {
  zoom: number;
  onChange: (zoom: number) => void;
  besideAI?: boolean;
}

export default function PageZoom({ zoom, onChange, besideAI }: PageZoomProps) {
  const percent = Math.round(zoom * 100);
  return (
    <div
      className={cn('page-zoom', besideAI && 'page-zoom-beside-ai')}
      role="group"
      aria-label="Page zoom"
    >
      <ZoomIn size={14} className="page-zoom-icon" aria-hidden />
      <button
        type="button"
        className="page-zoom-btn"
        onClick={() => onChange(nextZoom(zoom, -1))}
        disabled={zoom <= MIN_ZOOM}
        title="Zoom out"
        aria-label="Zoom out"
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        className={cn('page-zoom-value', zoom !== 1 && 'active')}
        onClick={() => onChange(1)}
        title="Reset to 100%"
      >
        {percent}%
      </button>
      <button
        type="button"
        className="page-zoom-btn"
        onClick={() => onChange(nextZoom(zoom, 1))}
        disabled={zoom >= MAX_ZOOM}
        title="Zoom in"
        aria-label="Zoom in"
      >
        <Plus size={14} />
      </button>
    </div>
  );
}
