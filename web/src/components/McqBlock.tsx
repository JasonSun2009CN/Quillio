import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Check,
  CircleX,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Plus,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { Block, BlockProps } from '../types';
import { sanitizePastedHtml, setCaret } from '../lib/editor';
import { cn, escapeHtml, mcqOptionLetter, uid } from '../lib/utils';

type McqField = 'stem' | 'question' | 'option' | 'note';

interface McqBlockProps {
  block: Block;
  onChange: (patch: Partial<Block>) => void;
  registerEditable: (id: string, el: HTMLDivElement | null) => void;
  toast: (message: string, kind?: 'default' | 'error' | 'success') => void;
}

function saveRange(el: HTMLDivElement) {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.commonAncestorContainer)) return null;
  return range.cloneRange();
}

function restoreRange(range: Range | null) {
  if (!range) return;
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

export default function McqBlock({
  block,
  onChange,
  registerEditable,
  toast,
}: McqBlockProps) {
  const props = block.props;
  const options = props.options || [];
  const showAnswer = props.showAnswer === true;
  const noteHidden = props.noteHidden === true;
  // New blocks store marks as arrays; fall back to the legacy single `answer`.
  const correctIds = Array.isArray(props.correct)
    ? props.correct
    : props.answer
      ? [props.answer]
      : [];
  const wrongIds = Array.isArray(props.wrong) ? props.wrong : [];
  const questionRef = useRef<HTMLDivElement>(null);
  const stemRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef(new Map<string, HTMLDivElement>());
  const imageInputRef = useRef<HTMLInputElement>(null);
  const savedRange = useRef<Range | null>(null);
  const lastField = useRef<{ el: HTMLDivElement; field: McqField; optionId?: string } | null>(null);
  const [focusOptionId, setFocusOptionId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const updateProps = useCallback(
    (patch: Partial<BlockProps>) => {
      onChange({ props: patch });
    },
    [onChange]
  );

  const syncField = useCallback(
    (el: HTMLDivElement) => {
      const field = el.dataset.mcqField as McqField | undefined;
      if (field === 'question') {
        onChange({ html: el.innerHTML });
        return;
      }
      if (field === 'stem') {
        updateProps({ stem: el.innerHTML });
        return;
      }
      if (field === 'note') {
        updateProps({ note: el.innerHTML });
        return;
      }
      if (field === 'option') {
        const optionId = el.dataset.optionId;
        if (!optionId) return;
        updateProps({
          options: options.map((option) =>
            option.id === optionId ? { ...option, html: el.innerHTML } : option
          ),
        });
      }
    },
    [onChange, options, updateProps]
  );

  useLayoutEffect(() => {
    const el = questionRef.current;
    if (el && document.activeElement !== el && el.innerHTML !== (block.html || '')) {
      el.innerHTML = block.html || '';
    }
  }, [block.html, block.id]);

  useLayoutEffect(() => {
    const el = stemRef.current;
    if (el && document.activeElement !== el && el.innerHTML !== (props.stem || '')) {
      el.innerHTML = props.stem || '';
    }
  }, [block.id, props.stem]);

  useLayoutEffect(() => {
    const el = noteRef.current;
    if (el && document.activeElement !== el && el.innerHTML !== (props.note || '')) {
      el.innerHTML = props.note || '';
    }
  }, [block.id, noteHidden, props.note]);

  useLayoutEffect(() => {
    for (const option of options) {
      const el = optionRefs.current.get(option.id);
      if (el && document.activeElement !== el && el.innerHTML !== (option.html || '')) {
        el.innerHTML = option.html || '';
      }
    }
  }, [block.id, options]);

  useEffect(() => {
    registerEditable(block.id, questionRef.current);
    return () => registerEditable(block.id, null);
  }, [block.id, registerEditable]);

  useEffect(() => {
    if (!focusOptionId) return;
    const el = optionRefs.current.get(focusOptionId);
    if (el) {
      setCaret(el, 'end');
      setFocusOptionId(null);
    }
  }, [focusOptionId, options]);

  const insertHtml = useCallback(
    (el: HTMLDivElement, html: string, range: Range | null) => {
      el.focus();
      if (range && el.contains(range.commonAncestorContainer)) {
        restoreRange(range);
      } else {
        setCaret(el, 'end');
      }
      document.execCommand('insertHTML', false, html);
      syncField(el);
    },
    [syncField]
  );

  const uploadAndInsert = useCallback(
    async (files: File[], el: HTMLDivElement, range: Range | null) => {
      if (!files.length) return;
      setUploading(true);
      try {
        const urls: string[] = [];
        for (const file of files) {
          const { url } = await api.upload(file);
          urls.push(url);
        }
        insertHtml(
          el,
          urls.map((url) => `<img src="${escapeHtml(url)}" alt="">`).join(' '),
          range
        );
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not upload the image.', 'error');
      } finally {
        setUploading(false);
      }
    },
    [insertHtml, toast]
  );

  const handlePaste = useCallback(
    (el: HTMLDivElement, event: ClipboardEvent<HTMLDivElement>) => {
      const imageFiles = Array.from(event.clipboardData.files || []).filter((file) =>
        file.type.startsWith('image/')
      );
      if (imageFiles.length) {
        event.preventDefault();
        const range = saveRange(el);
        void uploadAndInsert(imageFiles, el, range);
        return;
      }
      const html = event.clipboardData.getData('text/html');
      if (html) {
        event.preventDefault();
        document.execCommand('insertHTML', false, sanitizePastedHtml(html, true));
        syncField(el);
        return;
      }
      const text = event.clipboardData.getData('text/plain');
      if (text.includes('\n')) {
        event.preventDefault();
        document.execCommand('insertHTML', false, escapeHtml(text).replaceAll('\n', '<br>'));
        syncField(el);
      }
    },
    [syncField, uploadAndInsert]
  );

  const handleDrop = useCallback(
    (el: HTMLDivElement, event: DragEvent<HTMLDivElement>) => {
      const files = Array.from(event.dataTransfer.files || []).filter((file) =>
        file.type.startsWith('image/')
      );
      if (!files.length) return;
      event.preventDefault();
      const range = saveRange(el);
      void uploadAndInsert(files, el, range);
    },
    [uploadAndInsert]
  );

  const handleKeyDown = useCallback(
    (el: HTMLDivElement, event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        document.execCommand('insertLineBreak');
        syncField(el);
      }
    },
    [syncField]
  );

  const rememberField = useCallback((el: HTMLDivElement) => {
    lastField.current = {
      el,
      field: el.dataset.mcqField as McqField,
      optionId: el.dataset.optionId,
    };
  }, []);

  const openImagePicker = useCallback(() => {
    const el = lastField.current?.el || questionRef.current;
    if (el) {
      savedRange.current = saveRange(el);
      el.focus();
    }
    imageInputRef.current?.click();
  }, []);

  const handleImageInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files || []).filter((file) =>
        file.type.startsWith('image/')
      );
      event.target.value = '';
      const el = lastField.current?.el || questionRef.current;
      if (!el || !files.length) return;
      void uploadAndInsert(files, el, savedRange.current);
      savedRange.current = null;
    },
    [uploadAndInsert]
  );

  const setFirstPick = useCallback(
    (id: string) => {
      updateProps({ firstPick: props.firstPick === id ? '' : id });
    },
    [props.firstPick, updateProps]
  );

  const markOption = useCallback(
    (id: string, mark: 'correct' | 'wrong') => {
      if (mark === 'correct') {
        updateProps({
          correct: correctIds.includes(id)
            ? correctIds.filter((optionId) => optionId !== id)
            : [...correctIds, id],
          wrong: wrongIds.filter((optionId) => optionId !== id),
        });
        return;
      }
      updateProps({
        wrong: wrongIds.includes(id)
          ? wrongIds.filter((optionId) => optionId !== id)
          : [...wrongIds, id],
        correct: correctIds.filter((optionId) => optionId !== id),
      });
    },
    [correctIds, updateProps, wrongIds]
  );

  const addOption = useCallback(() => {
    if (options.length >= 8) return;
    const option = { id: uid(), html: '' };
    updateProps({ options: [...options, option] });
    setFocusOptionId(option.id);
  }, [options, updateProps]);

  const removeOption = useCallback(
    (id: string) => {
      if (options.length <= 2) return;
      optionRefs.current.delete(id);
      updateProps({
        options: options.filter((option) => option.id !== id),
        correct: correctIds.filter((optionId) => optionId !== id),
        wrong: wrongIds.filter((optionId) => optionId !== id),
        firstPick: props.firstPick === id ? '' : props.firstPick,
      });
    },
    [correctIds, options, props.firstPick, updateProps, wrongIds]
  );

  const fieldProps = (field: McqField, optionId?: string) => ({
    className: cn(
      'block-editable',
      'mcq-editable',
      field === 'question' && 'mcq-question-text',
      field === 'stem' && 'mcq-stem-text',
      field === 'note' && 'mcq-note-text',
      field === 'option' && 'mcq-option-text'
    ),
    contentEditable: true,
    suppressContentEditableWarning: true,
    spellCheck: true,
    role: 'textbox',
    'aria-multiline': true,
    'data-mcq-field': field,
    'data-option-id': optionId,
    onInput: (event: FormEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      rememberField(el);
      syncField(el);
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) =>
      handleKeyDown(event.currentTarget, event),
    onPaste: (event: ClipboardEvent<HTMLDivElement>) => handlePaste(event.currentTarget, event),
    onDrop: (event: DragEvent<HTMLDivElement>) => handleDrop(event.currentTarget, event),
    onFocus: (event: FocusEvent<HTMLDivElement>) => rememberField(event.currentTarget),
  });

  return (
    <div className={cn('mcq-card', showAnswer && 'show-answers', uploading && 'uploading')}>
      <div className="mcq-header">
        <div className="mcq-heading">
          <span className="mcq-badge">MCQ</span>
          <span className="mcq-mode">Single choice</span>
        </div>
        <div className="mcq-actions">
          <button
            type="button"
            className={cn('mcq-action', !noteHidden && 'active')}
            aria-pressed={!noteHidden}
            onClick={() => updateProps({ noteHidden: !noteHidden })}
            title={noteHidden ? 'Show notes' : 'Hide notes'}
          >
            <StickyNote size={14} />
            <span>{noteHidden ? 'Show notes' : 'Hide notes'}</span>
          </button>
          <button
            type="button"
            className="mcq-action"
            onClick={openImagePicker}
            title="Insert image"
          >
            <ImageIcon size={14} />
            <span>Image</span>
          </button>
          <button
            type="button"
            className={cn('mcq-action', showAnswer && 'active')}
            aria-pressed={showAnswer}
            onClick={() => updateProps({ showAnswer: !showAnswer })}
            title={showAnswer ? 'Hide answer' : 'Show answer'}
          >
            {showAnswer ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>{showAnswer ? 'Hide answer' : 'Show answer'}</span>
          </button>
        </div>
      </div>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={handleImageInput}
      />

      <div className="mcq-stem">
        <span className="mcq-field-label">Stem</span>
        <div
          ref={stemRef}
          {...fieldProps('stem')}
          data-placeholder="Stem (optional) — paste an image or type"
        />
      </div>

      <div
        ref={questionRef}
        {...fieldProps('question')}
        data-placeholder="Question — paste or insert an image…"
      />

      <div className="mcq-options" role="radiogroup" aria-label="Options">
        {options.map((option, index) => {
          const letter = mcqOptionLetter(index);
          const isCorrect = correctIds.includes(option.id);
          const isWrongMarked = wrongIds.includes(option.id);
          const isPicked = props.firstPick === option.id;
          const isWrongPick = isPicked && correctIds.length > 0 && !isCorrect;
          const isWrong = isWrongMarked || isWrongPick;
          return (
            <div
              key={option.id}
              className={cn(
                'mcq-option',
                isPicked && 'is-picked',
                showAnswer && isCorrect && 'is-correct',
                showAnswer && isWrong && 'is-wrong'
              )}
            >
              <button
                type="button"
                className={cn('mcq-option-mark', isPicked && 'active')}
                aria-pressed={isPicked}
                title={isPicked ? 'Clear first pick' : 'Mark as first pick'}
                onClick={() => setFirstPick(option.id)}
              >
                {letter}
              </button>
              <div
                ref={(el) => {
                  if (el) optionRefs.current.set(option.id, el);
                  else optionRefs.current.delete(option.id);
                }}
                {...fieldProps('option', option.id)}
                data-placeholder={`Option ${letter}`}
                aria-label={`Option ${letter}`}
              />
              <div className="mcq-option-actions">
                {showAnswer && (
                  <>
                    <button
                      type="button"
                      className={cn('mcq-option-btn', 'mcq-correct-btn', isCorrect && 'active')}
                      aria-pressed={isCorrect}
                      title={isCorrect ? 'Clear correct mark' : 'Mark as correct'}
                      onClick={() => markOption(option.id, 'correct')}
                    >
                      <Check size={14} />
                    </button>
                    <button
                      type="button"
                      className={cn('mcq-option-btn', 'mcq-wrong-btn', isWrongMarked && 'active')}
                      aria-pressed={isWrongMarked}
                      title={isWrongMarked ? 'Clear wrong mark' : 'Mark as wrong'}
                      onClick={() => markOption(option.id, 'wrong')}
                    >
                      <CircleX size={14} />
                    </button>
                  </>
                )}
                {options.length > 2 && (
                  <button
                    type="button"
                    className="mcq-option-btn mcq-remove-btn"
                    title="Remove option"
                    onClick={() => removeOption(option.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mcq-options-footer">
        <button
          type="button"
          className="mcq-add-option"
          onClick={addOption}
          disabled={options.length >= 8}
        >
          <Plus size={14} />
          Add option
        </button>
        {options.length >= 8 && <span className="mcq-limit">Up to 8 options</span>}
        {showAnswer && !correctIds.length && !wrongIds.length && (
          <span className="mcq-hint">Use ✓ / ✗ to mark correct and wrong options</span>
        )}
        {!props.firstPick && (
          <span className="mcq-hint">Click a letter to mark your first pick</span>
        )}
      </div>

      {!noteHidden && (
        <div className="mcq-note">
          <span className="mcq-field-label">Notes</span>
          <div
            ref={noteRef}
            {...fieldProps('note')}
            data-placeholder="Mistake notes, key ideas, how to solve…"
          />
        </div>
      )}
    </div>
  );
}
