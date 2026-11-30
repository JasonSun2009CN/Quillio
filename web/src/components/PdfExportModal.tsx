import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import type { Block, Database, Page } from '../types';
import { printPageAsPdf, type PdfMcqMode } from '../lib/print';
import Modal from './Modal';

interface PdfExportModalProps {
  open: boolean;
  onClose: () => void;
  page: Page | null;
  blocks: Block[];
  database?: Database;
  pages: Page[];
}

export default function PdfExportModal({
  open,
  onClose,
  page,
  blocks,
  database,
  pages,
}: PdfExportModalProps) {
  const [mode, setMode] = useState<PdfMcqMode>('current');
  const [showAnswers, setShowAnswers] = useState(true);
  const [showNotes, setShowNotes] = useState(true);

  useEffect(() => {
    if (!open) return;
    setMode('current');
    setShowAnswers(true);
    setShowNotes(true);
  }, [open]);

  const hasMcq = blocks.some((block) => block.type === 'mcq');

  const handleExport = () => {
    if (!page) return;
    onClose();
    const options = { mcqMode: mode, showAnswers, showNotes };
    window.setTimeout(() => printPageAsPdf(page, blocks, database, options, pages), 60);
  };

  return (
    <Modal open={open} onClose={onClose} width={500} className="pdf-export-modal">
      <h2>Export as PDF</h2>
      <p className="pdf-export-intro">
        The print dialog will open. Choose “Save as PDF” (or “Print to PDF”) there.
      </p>

      {hasMcq && (
        <div className="pdf-export-section">
          <div className="pdf-export-label">MCQ questions</div>
          <label className={mode === 'current' ? 'pdf-export-choice active' : 'pdf-export-choice'}>
            <input
              type="radio"
              name="pdf-mcq-mode"
              checked={mode === 'current'}
              onChange={() => setMode('current')}
            />
            <div className="pdf-export-choice-text">
              <strong>Use each question’s current state</strong>
              <span>
                Questions currently showing answers or notes keep them; hidden ones stay hidden.
              </span>
            </div>
          </label>
          <label className={mode === 'override' ? 'pdf-export-choice active' : 'pdf-export-choice'}>
            <input
              type="radio"
              name="pdf-mcq-mode"
              checked={mode === 'override'}
              onChange={() => setMode('override')}
            />
            <div className="pdf-export-choice-text">
              <strong>Apply one setting to all questions</strong>
              <span>Choose whether answers and notes are shown for every question.</span>
            </div>
          </label>

          {mode === 'override' && (
            <div className="pdf-export-switches">
              <label className="pdf-export-switch">
                <span>Show answers</span>
                <input
                  type="checkbox"
                  checked={showAnswers}
                  onChange={(event) => setShowAnswers(event.target.checked)}
                />
              </label>
              <label className="pdf-export-switch">
                <span>Show notes</span>
                <input
                  type="checkbox"
                  checked={showNotes}
                  onChange={(event) => setShowNotes(event.target.checked)}
                />
              </label>
            </div>
          )}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={handleExport}>
          <Printer size={15} />
          Open print dialog
        </button>
      </div>
    </Modal>
  );
}
