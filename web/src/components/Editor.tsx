import { SaveQueue, type SaveState } from '../lib/autosave';
import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  FilePlus2,
  FileText,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  Minus,
  Plus,
  Quote,
  RefreshCw,
  Sparkles,
  Strikethrough,
  Trash2,
  Underline,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import katex from 'katex';
import { useApp } from '../context';
import { api } from '../api';
import type { Block, BlockProps, BlockType } from '../types';
import {
  CODE_LANGUAGES,
  EDITABLE_TYPES,
  LIST_TYPES,
  TURN_TYPES,
  codeHtmlFromText,
  codeTextFromHtml,
  isCaretAtEnd,
  isCaretAtStart,
  isEditableBlock,
  isEmptyHtml,
  isToggleBlock,
  sanitizePastedHtml,
  setCaret,
  splitHtmlAtCaret,
  wordCount,
} from '../lib/editor';
import { newBlock } from '../lib/markdown';
import {
  CALLOUT_COLORS,
  cn,
  copyText,
  escapeHtml,
  mcqToHtml,
  mcqToPlainText,
  stripHtml,
  uid,
} from '../lib/utils';
import Popover from './Popover';
import SlashMenu, { type SlashItem } from './SlashMenu';
import EmojiPicker from './EmojiPicker';
import PageIcon from './PageIcon';
import Modal from './Modal';
import McqBlock from './McqBlock';
import { MenuItem, MenuSeparator } from './MenuItems';

export interface EditorHandle {
  insertBlocks: (blocks: Block[]) => void;
  getBlocks: () => Block[];
  focusEnd: () => void;
  focusStart: () => void;
}

interface EditorProps {
  pageId: string;
  revision: string;
  initialBlocks: Block[];
  onChange: (blocks: Block[]) => void;
}

interface EditableProps {
  block: Block;
  className?: string;
  placeholder: string;
  registerEditable: (id: string, el: HTMLDivElement | null) => void;
  onInput: (el: HTMLDivElement) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onBlur: () => void;
}

function EditableBlock({
  block,
  className,
  placeholder,
  registerEditable,
  onInput,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
}: EditableProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement !== el && el.innerHTML !== block.html) {
      el.innerHTML = block.html || '';
    }
  }, [block.html, block.id]);

  useEffect(() => {
    registerEditable(block.id, ref.current);
    return () => registerEditable(block.id, null);
  }, [block.id, registerEditable]);

  return (
    <div
      ref={ref}
      className={cn('block-editable', className)}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      role="textbox"
      aria-multiline="true"
      data-placeholder={placeholder}
      onInput={(event) => onInput(event.currentTarget)}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  );
}



function defaultPropsFor(type: BlockType, previous: BlockProps): BlockProps {
  switch (type) {
    case 'todo':
      return { checked: previous.checked ?? false };
    case 'toggle':
    case 'toggle_h1':
    case 'toggle_h2':
    case 'toggle_h3':
    case 'toggle_h4':
      return {
        ...(previous.color ? { color: previous.color } : {}),
        collapsed: previous.collapsed ?? false,
      };
    case 'code':
      return { language: previous.language || 'plain text' };
    case 'callout':
      return { emoji: previous.emoji || '💡', color: previous.color || 'gray' };
    case 'equation':
      return { tex: previous.tex || '' };
    case 'synced':
      return { syncId: previous.syncId || uid() };
    case 'columns':
      return {
        columns: Math.max(2, Math.min(5, previous.columns || 2)),
        cells: previous.cells || [],
      };
    case 'mcq':
      return {
        stem: previous.stem || '',
        options:
          previous.options && previous.options.length
            ? previous.options
            : Array.from({ length: 4 }, () => ({ id: uid(), html: '' })),
        correct: previous.correct || (previous.answer ? [previous.answer] : []),
        wrong: previous.wrong || [],
        firstPick: previous.firstPick || '',
        note: previous.note || '',
        showAnswer: previous.showAnswer === true,
        noteHidden: previous.noteHidden === true,
      };
    case 'image':
      return previous;
    case 'page':
      return previous;
    case 'divider':
      return {};
    default:
      return previous.color ? { color: previous.color } : {};
  }
}

function listNumber(blocks: Block[], index: number) {
  const indent = blocks[index].indent;
  let count = 1;
  for (let i = index - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block.indent < indent) break;
    if (block.indent === indent) {
      if (block.type === 'numbered') count += 1;
      else break;
    }
  }
  return count;
}

function groupEnd(blocks: Block[], start: number) {
  const indent = blocks[start].indent;
  let end = start + 1;
  while (end < blocks.length && blocks[end].indent > indent) end += 1;
  return end;
}

function adjacentSiblingIndex(blocks: Block[], index: number, direction: -1 | 1) {
  const block = blocks[index];
  if (!block) return -1;
  if (direction === 1) {
    const next = groupEnd(blocks, index);
    return next < blocks.length && blocks[next].indent === block.indent ? next : -1;
  }
  for (let previous = index - 1; previous >= 0; previous -= 1) {
    if (blocks[previous].indent < block.indent) return -1;
    if (blocks[previous].indent === block.indent) return previous;
  }
  return -1;
}

/** Caret range under a viewport point; Blink/WebKit and Firefox expose different APIs. */
function caretRangeAtPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => CaretPosition | null;
  };
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y);
  }
  const position = doc.caretPositionFromPoint?.(x, y);
  if (!position) return null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
}

function blockRowAt(node: Node | null, root: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const row = element?.closest('.block-row');
  return row instanceof HTMLElement && root.contains(row) ? row : null;
}

function setSelectionBetween(anchorNode: Node, anchorOffset: number, focus: Range) {
  const selection = window.getSelection();
  if (!selection) return;
  const focusNode = focus.startContainer;
  const focusOffset = focus.startOffset;
  if (typeof selection.setBaseAndExtent === 'function') {
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return;
  }

  const anchor = document.createRange();
  anchor.setStart(anchorNode, anchorOffset);
  anchor.collapse(true);
  const focusPoint = focus.cloneRange();
  focusPoint.collapse(true);
  const range = document.createRange();
  if (anchor.compareBoundaryPoints(Range.START_TO_START, focusPoint) <= 0) {
    range.setStart(anchorNode, anchorOffset);
    range.setEnd(focusNode, focusOffset);
  } else {
    range.setStart(focusNode, focusOffset);
    range.setEnd(anchorNode, anchorOffset);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function editableAt(node: Node | null, root: HTMLElement): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const editable = element?.closest('.block-editable');
  return editable instanceof HTMLElement && root.contains(editable) ? editable : null;
}

function htmlAtRangeBoundary(
  editable: HTMLElement,
  node: Node,
  offset: number,
  side: 'before' | 'after'
) {
  const range = document.createRange();
  range.selectNodeContents(editable);
  if (side === 'before') range.setEnd(node, offset);
  else range.setStart(node, offset);
  const wrapper = document.createElement('div');
  wrapper.append(range.cloneContents());
  return wrapper.innerHTML;
}

function htmlForEditable(block: Block, editable: HTMLElement) {
  if (block.type === 'mcq') {
    switch (editable.dataset.mcqField) {
      case 'question':
        return block.html;
      case 'stem':
        return block.props.stem || '';
      case 'note':
        return block.props.note || '';
      case 'option': {
        const option = block.props.options?.find((item) => item.id === editable.dataset.optionId);
        return option?.html || '';
      }
      default:
        return '';
    }
  }
  if (block.type === 'columns') {
    const index = Number(editable.dataset.columnIndex);
    return block.props.cells?.[index] || '';
  }
  return block.html;
}

function blockWithEditableHtml(block: Block, editable: HTMLElement, html: string): Block {
  if (block.type === 'mcq') {
    switch (editable.dataset.mcqField) {
      case 'question':
        return { ...block, html };
      case 'stem':
        return { ...block, props: { ...block.props, stem: html } };
      case 'note':
        return { ...block, props: { ...block.props, note: html } };
      case 'option':
        return {
          ...block,
          props: {
            ...block.props,
            options: (block.props.options || []).map((option) =>
              option.id === editable.dataset.optionId ? { ...option, html } : option
            ),
          },
        };
      default:
        return block;
    }
  }
  if (block.type === 'columns') {
    const index = Number(editable.dataset.columnIndex);
    const count = Math.max(2, Math.min(5, block.props.columns || 2));
    const cells = Array.from({ length: count }, (_, cellIndex) => block.props.cells?.[cellIndex] || '');
    if (!Number.isInteger(index) || index < 0 || index >= cells.length) return block;
    cells[index] = html;
    return { ...block, props: { ...block.props, cells } };
  }
  return { ...block, html };
}

function EquationBlock({
  block,
  onChange,
}: {
  block: Block;
  onChange: (props: BlockProps) => void;
}) {
  const [editing, setEditing] = useState(() => !block.props.tex);
  const tex = block.props.tex || '';
  const html = useMemo(() => {
    if (!tex.trim()) return '';
    try {
      return katex.renderToString(tex, { displayMode: true, throwOnError: false, strict: false });
    } catch {
      return escapeHtml(tex);
    }
  }, [tex]);

  if (editing) {
    return (
      <div className="block-equation editing">
        <textarea
          autoFocus
          value={tex}
          placeholder="E = mc^2"
          spellCheck={false}
          onChange={(event) => onChange({ ...block.props, tex: event.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              setEditing(false);
            }
            if (event.key === 'Escape') setEditing(false);
          }}
          rows={2}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className={cn('block-equation', !tex.trim() && 'empty')}
      onClick={() => setEditing(true)}
      title="Click to edit equation"
    >
      {tex.trim() ? (
        <span dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        'Click to add an equation'
      )}
    </button>
  );
}

function ColumnsBlock({
  block,
  onChange,
  registerEditable,
}: {
  block: Block;
  onChange: (props: BlockProps) => void;
  registerEditable: (id: string, el: HTMLDivElement | null) => void;
}) {
  const count = Math.max(2, Math.min(5, block.props.columns || 2));
  const cells = block.props.cells || [];
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  useLayoutEffect(() => {
    for (let index = 0; index < count; index += 1) {
      const el = refs.current[index];
      const html = cells[index] || '';
      if (el && document.activeElement !== el && el.innerHTML !== html) el.innerHTML = html;
    }
  }, [cells, count, block.id]);

  useEffect(() => {
    registerEditable(block.id, refs.current[0] || null);
    return () => registerEditable(block.id, null);
  }, [block.id, registerEditable]);

  return (
    <div className={cn('block-columns', `columns-${count}`)}>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          className="column-cell block-editable"
          contentEditable
          suppressContentEditableWarning
          spellCheck
          data-column-index={index}
          data-placeholder={`Column ${index + 1}`}
          onInput={(event) => {
            const next = Array.from({ length: count }, (_, cellIndex) =>
              cellIndex === index ? event.currentTarget.innerHTML : cells[cellIndex] || ''
            );
            onChange({ ...block.props, columns: count, cells: next });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              document.execCommand('insertLineBreak');
              const next = Array.from({ length: count }, (_, cellIndex) =>
                cellIndex === index ? event.currentTarget.innerHTML : cells[cellIndex] || ''
              );
              onChange({ ...block.props, columns: count, cells: next });
            }
          }}
        />
      ))}
    </div>
  );
}

const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(
  { pageId, initialBlocks, onChange, revision },
  ref
) {
  const {
    pages,
    refreshPages,
    navigatePage,
    openAI,
    toast,
  } = useApp();

  const [blocks, setBlocks] = useState<Block[]>(() =>
    initialBlocks.length ? initialBlocks : [newBlock('paragraph', '', 0)]
  );
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [slash, setSlash] = useState<{
    blockId: string;
    query: string;
    index: number;
    anchor: HTMLElement;
  } | null>(null);
  const [blockMenu, setBlockMenu] = useState<{ blockId: string; anchor: HTMLElement } | null>(null);
  const [emojiMenu, setEmojiMenu] = useState<{ blockId: string; anchor: HTMLElement } | null>(null);
  const [toolbar, setToolbar] = useState<{ top: number; left: number } | null>(null);
  const [selectionBlockId, setSelectionBlockId] = useState<string | null>(null);
  const [turnMenu, setTurnMenu] = useState<{ blockId: string; anchor: HTMLElement } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(
    null
  );
  const [imageDialog, setImageDialog] = useState<{ blockId?: string; afterId?: string } | null>(
    null
  );
  const [imageUrl, setImageUrl] = useState('');
  const [imageError, setImageError] = useState('');
  const [imageBusy, setImageBusy] = useState(false);

  const blocksRef = useRef(blocks);
  const containerRef = useRef<HTMLDivElement>(null);
  const editableRefs = useRef(new Map<string, HTMLDivElement>());
  const [writer] = useState(() => new SaveQueue(pageId, revision, (state, error) => {
    setSaveState(state);
    if (error) toast(error, 'error');
  }));
  useEffect(() => writer.attach(), [writer]);
  const onChangeRef = useRef(onChange);
  const lastSelectedRange = useRef<Range | null>(null);
  const dragSelect = useRef<{
    anchorEditable: HTMLElement;
    anchorNode: Node;
    anchorOffset: number;
    extending: boolean;
  } | null>(null);
  const editLocked = useRef(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onChangeRef.current(blocks);
  }, [blocks]);

  const applyBlocks = useCallback(
    (next: Block[], save = true) => {
      blocksRef.current = next;
      flushSync(() => setBlocks(next));
      if (save) writer.edit(next);
    },
    [writer]
  );

  const registerEditable = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) editableRefs.current.set(id, el);
    else editableRefs.current.delete(id);
  }, []);

  const focusBlock = useCallback((id: string, position: 'start' | 'end' = 'end') => {
    const attempt = () => {
      const el = editableRefs.current.get(id);
      if (!el) return false;
      setCaret(el, position);
      el.scrollIntoView({ block: 'nearest' });
      return true;
    };
    if (attempt()) return;
    let tries = 0;
    const retry = () => {
      if (attempt()) return;
      if (tries < 6) {
        tries += 1;
        requestAnimationFrame(retry);
      }
    };
    requestAnimationFrame(retry);
  }, []);

  const updateBlock = useCallback(
    (id: string, patch: Partial<Block>, save = true) => {
      const target = blocksRef.current.find((block) => block.id === id);
      const syncId = target?.type === 'synced' ? target.props.syncId : undefined;
      const next = blocksRef.current.map((block) => {
        const isTarget = block.id === id;
        const isTwin =
          !isTarget &&
          Boolean(syncId) &&
          block.type === 'synced' &&
          block.props.syncId === syncId &&
          patch.html !== undefined;
        if (!isTarget && !isTwin) return block;
        if (isTwin) return { ...block, html: patch.html as string };
        return {
          ...block,
          ...patch,
          props: patch.props ? { ...block.props, ...patch.props } : block.props,
        };
      });
      applyBlocks(next, save);
    },
    [applyBlocks]
  );

  const syncBlockFromDom = useCallback(
    (id: string, el: HTMLDivElement) => {
      updateBlock(id, { html: el.innerHTML });
    },
    [updateBlock]
  );

  const closeFloating = useCallback(() => {
    setSlash(null);
    setBlockMenu(null);
    setEmojiMenu(null);
    setToolbar(null);
    setTurnMenu(null);
  }, []);

  const defaultIndent = useCallback((id: string) => {
    return blocksRef.current.find((block) => block.id === id)?.indent || 0;
  }, []);

  const setHtmlDirect = useCallback((id: string, html: string) => {
    const el = editableRefs.current.get(id);
    if (el) el.innerHTML = html;
  }, []);

  const applyType = useCallback(
    (
      blockId: string,
      type: BlockType,
      options?: { clear?: boolean; props?: BlockProps; focus?: boolean }
    ) => {
      const current = blocksRef.current.find((block) => block.id === blockId);
      if (!current) return;
      const index = blocksRef.current.findIndex((block) => block.id === blockId);

      if (type === 'divider') {
        const divider: Block = {
          ...current,
          type: 'divider',
          html: '',
          props: {},
        };
        const paragraph = newBlock('paragraph', '', current.indent);
        const next = [...blocksRef.current];
        next.splice(index, 1, divider, paragraph);
        applyBlocks(next);
        setBlockMenu(null);
        setSlash(null);
        focusBlock(paragraph.id, 'start');
        return;
      }

      let sourceHtml = current.html;
      if (current.type === 'mcq' && type !== 'mcq') {
        sourceHtml = mcqToHtml(current);
      } else if (type === 'mcq' && current.type === 'equation') {
        sourceHtml = escapeHtml(current.props.tex || '');
      } else if (type === 'mcq' && current.type === 'columns') {
        sourceHtml = (current.props.cells || []).join('<br>');
      }
      let html = options?.clear ? '' : sourceHtml;
      if (type === 'code' && current.type !== 'code') {
        const el = editableRefs.current.get(blockId);
        const text =
          current.type === 'mcq'
            ? stripHtml(sourceHtml)
            : el
              ? el.textContent || ''
              : stripHtml(sourceHtml);
        html = codeHtmlFromText(text);
      }
      if (type === 'paragraph' && current.type === 'code') {
        html = codeTextFromHtml(html).split('\n').map(escapeHtml).join('<br>');
      }
      if (current.type === 'equation' && type !== 'equation') {
        html = escapeHtml(current.props.tex || '');
      }
      if (current.type === 'columns' && type !== 'columns') {
        html = (current.props.cells || []).join('<br>');
      }
      if (type === 'equation' || type === 'columns' || type === 'page') {
        html = '';
      }

      const props = defaultPropsFor(type, { ...current.props, ...(options?.props || {}) });
      const next = blocksRef.current.map((block) =>
        block.id === blockId ? { ...block, type, html, props } : block
      );

      if (editableRefs.current.has(blockId)) setHtmlDirect(blockId, html);
      applyBlocks(next);
      setBlockMenu(null);
      setSlash(null);
      if (options?.focus !== false && EDITABLE_TYPES.includes(type)) {
        focusBlock(blockId, 'end');
      }
    },
    [applyBlocks, focusBlock, setHtmlDirect]
  );

  const insertBlockAfter = useCallback(
    (blockId: string, block: Block, focus = true) => {
      const index = blocksRef.current.findIndex((item) => item.id === blockId);
      if (index < 0) return;
      const next = [...blocksRef.current];
      next.splice(index + 1, 0, block);
      applyBlocks(next);
      if (focus) focusBlock(block.id, 'start');
    },
    [applyBlocks, focusBlock]
  );

  const addBlockBelow = useCallback(
    (blockId: string) => {
      const indent = defaultIndent(blockId);
      const block = newBlock('paragraph', '', indent);
      insertBlockAfter(blockId, block);
    },
    [defaultIndent, insertBlockAfter]
  );

  const duplicateBlock = useCallback(
    (blockId: string) => {
      const source = blocksRef.current.find((block) => block.id === blockId);
      if (!source) return;
      const copy: Block = {
        ...source,
        id: uid(),
        props: { ...source.props },
      };
      insertBlockAfter(blockId, copy, false);
      setBlockMenu(null);
    },
    [insertBlockAfter]
  );

  const deleteBlock = useCallback(
    (blockId: string) => {
      const index = blocksRef.current.findIndex((block) => block.id === blockId);
      if (index < 0) return;
      setBlockMenu(null);
      if (blocksRef.current.length === 1) {
        const fresh = newBlock('paragraph', '', 0);
        applyBlocks([fresh]);
        focusBlock(fresh.id);
        return;
      }
      const next = blocksRef.current.filter((block) => block.id !== blockId);
      applyBlocks(next);
      const previousEditable = [...next]
        .slice(0, index)
        .reverse()
        .find((block) => isEditableBlock(block));
      const nextEditable = next.slice(index).find((block) => isEditableBlock(block));
      const target = previousEditable || nextEditable;
      if (target) focusBlock(target.id, 'end');
    },
    [applyBlocks, focusBlock]
  );

  const moveBlockBy = useCallback(
    (blockId: string, direction: -1 | 1) => {
      const source = [...blocksRef.current];
      const index = source.findIndex((block) => block.id === blockId);
      if (index < 0) return;
      const siblingIndex = adjacentSiblingIndex(source, index, direction);
      if (siblingIndex < 0) return;
      const end = groupEnd(source, index);
      const siblingEnd = groupEnd(source, siblingIndex);
      const group = source.slice(index, end);
      const sibling = source.slice(siblingIndex, siblingEnd);
      const next =
        direction === -1
          ? [...source.slice(0, siblingIndex), ...group, ...sibling, ...source.slice(end)]
          : [...source.slice(0, index), ...sibling, ...group, ...source.slice(siblingEnd)];
      applyBlocks(next);
      setBlockMenu(null);
      focusBlock(blockId, 'end');
    },
    [applyBlocks, focusBlock]
  );

  const changeIndent = useCallback(
    (blockId: string, delta: number) => {
      const block = blocksRef.current.find((item) => item.id === blockId);
      if (!block) return;
      const indent = Math.max(0, Math.min(8, block.indent + delta));
      if (indent === block.indent) return;
      updateBlock(blockId, { indent });
      setBlockMenu(null);
      focusBlock(blockId, 'end');
    },
    [focusBlock, updateBlock]
  );

  const moveByDrag = useCallback(
    (draggedId: string, targetId: string, position: 'before' | 'after') => {
      const source = [...blocksRef.current];
      const fromIndex = source.findIndex((block) => block.id === draggedId);
      const targetIndex = source.findIndex((block) => block.id === targetId);
      if (fromIndex < 0 || targetIndex < 0) return;
      const fromEnd = groupEnd(source, fromIndex);
      if (targetIndex >= fromIndex && targetIndex < fromEnd) return;

      const group = source.slice(fromIndex, fromEnd);
      const rest = [...source.slice(0, fromIndex), ...source.slice(fromEnd)];
      const restTargetIndex = rest.findIndex((block) => block.id === targetId);
      if (restTargetIndex < 0) return;
      let insertAt = restTargetIndex;
      if (position === 'after') insertAt = groupEnd(rest, restTargetIndex);
      const next = [...rest.slice(0, insertAt), ...group, ...rest.slice(insertAt)];
      applyBlocks(next);
      setDropTarget(null);
      setDragId(null);
    },
    [applyBlocks]
  );

  const splitBlock = useCallback(
    (block: Block, index: number, before: string, after: string) => {
      let newType: BlockType = 'paragraph';
      let newIndent = block.indent;
      let newProps: BlockProps = {};

      if (LIST_TYPES.includes(block.type)) {
        newType = block.type;
        newProps = block.type === 'todo' ? { checked: false } : {};
      } else if (isToggleBlock(block.type)) {
        newType = 'paragraph';
        newIndent = Math.min(8, block.indent + 1);
      }

      const nextBlock = newBlock(newType, after, newIndent, newProps);
      const current = { ...block, html: before, props: { ...block.props } };
      if (isToggleBlock(block.type) && block.props.collapsed) {
        current.props.collapsed = false;
      }

      const next = [...blocksRef.current];
      next.splice(index, 1, current, nextBlock);
      setHtmlDirect(block.id, before);
      applyBlocks(next);
      setSlash(null);
      focusBlock(nextBlock.id, 'start');
    },
    [applyBlocks, focusBlock, setHtmlDirect]
  );

  const mergeWithPrevious = useCallback(
    (block: Block, index: number) => {
      if (index <= 0) return;
      const previous = blocksRef.current[index - 1];
      if (!isEditableBlock(previous)) {
        deleteBlock(block.id);
        return;
      }
      if (previous.type === 'page' || previous.type === 'image' || previous.type === 'divider' || previous.type === 'columns' || previous.type === 'mcq') {
        return;
      }
      const mergedHtml = `${previous.html}${block.html}`;
      const next = blocksRef.current
        .map((item) =>
          item.id === previous.id
            ? { ...item, html: mergedHtml, props: { ...item.props, collapsed: false } }
            : item
        )
        .filter((item) => item.id !== block.id);
      const previousEl = editableRefs.current.get(previous.id);
      if (previousEl) previousEl.innerHTML = mergedHtml;
      applyBlocks(next);
      focusBlock(previous.id, 'end');
    },
    [applyBlocks, deleteBlock, focusBlock]
  );

  const mergeWithNext = useCallback(
    (block: Block, index: number) => {
      const nextBlock = blocksRef.current[index + 1];
      if (!nextBlock || !isEditableBlock(nextBlock)) return;
      if (nextBlock.type === 'code' || block.type === 'code') return;
      if (nextBlock.type === 'columns' || block.type === 'columns') return;
      if (nextBlock.type === 'mcq' || block.type === 'mcq') return;
      const mergedHtml = `${block.html}${nextBlock.html}`;
      const next = blocksRef.current
        .map((item) => (item.id === block.id ? { ...item, html: mergedHtml } : item))
        .filter((item) => item.id !== nextBlock.id);
      setHtmlDirect(block.id, mergedHtml);
      applyBlocks(next);
      focusBlock(block.id, 'end');
    },
    [applyBlocks, focusBlock, setHtmlDirect]
  );

  const clearSlashText = useCallback(
    (blockId: string) => {
      setHtmlDirect(blockId, '');
      updateBlock(blockId, { html: '' });
    },
    [setHtmlDirect, updateBlock]
  );

  const createInlinePage = useCallback(
    async (block: Block, index: number) => {
      clearSlashText(block.id);
      setSlash(null);
      try {
        const payload = await api.createPage({ parentId: pageId });
        await refreshPages();
        const pageBlock: Block = {
          ...block,
          type: 'page',
          html: '',
          props: { pageId: payload.page.id },
        };
        const paragraph = newBlock('paragraph', '', block.indent);
        const next = [...blocksRef.current];
        next.splice(index, 1, pageBlock, paragraph);
        applyBlocks(next);
        focusBlock(paragraph.id, 'start');
        toast('Subpage created');
      } catch (error) {
        toast(error instanceof Error ? error.message : 'Could not create the subpage.', 'error');
      }
    },
    [applyBlocks, clearSlashText, focusBlock, pageId, refreshPages, toast]
  );

  const turnInto = useCallback(
    async (blockId: string, type: BlockType, columns = 2) => {
      const block = blocksRef.current.find((item) => item.id === blockId);
      if (!block) return;
      setTurnMenu(null);
      setBlockMenu(null);
      setToolbar(null);

      if (type === 'page') {
        if (block.type === 'page') return;
        try {
          const title = stripHtml(block.type === 'mcq' ? mcqToHtml(block) : block.html)
            .trim()
            .slice(0, 500);
          const payload = await api.createPage({ parentId: pageId, title });
          await refreshPages();
          const pageBlock: Block = {
            ...block,
            type: 'page',
            html: '',
            props: { pageId: payload.page.id },
          };
          const paragraph = newBlock('paragraph', '', block.indent);
          const index = blocksRef.current.findIndex((item) => item.id === blockId);
          if (index < 0) return;
          const next = [...blocksRef.current];
          next.splice(index, 1, pageBlock, paragraph);
          applyBlocks(next);
          focusBlock(paragraph.id, 'start');
          toast('Subpage created');
        } catch (error) {
          toast(error instanceof Error ? error.message : 'Could not create the subpage.', 'error');
        }
        return;
      }

      if (type === 'columns') {
        const existing = block.props.cells || [];
        const source = block.type === 'mcq' ? mcqToHtml(block) : block.html;
        const cells = Array.from({ length: columns }, (_, index) =>
          existing[index] ?? (index === 0 ? source : '')
        );
        applyType(blockId, 'columns', { props: { columns, cells }, focus: false });
        return;
      }

      if (type === 'equation') {
        const tex =
          block.type === 'equation'
            ? block.props.tex || ''
            : block.type === 'mcq'
              ? stripHtml(mcqToHtml(block))
              : stripHtml(block.html);
        applyType(blockId, 'equation', { props: { tex }, focus: false });
        return;
      }

      if (type === 'synced') {
        applyType(blockId, 'synced', { props: { syncId: block.props.syncId || uid() } });
        return;
      }

      applyType(blockId, type);
    },
    [applyBlocks, applyType, focusBlock, pageId, refreshPages, toast]
  );

  const insertImage = useCallback(
    (afterId: string, src: string) => {
      const index = blocksRef.current.findIndex((block) => block.id === afterId);
      if (index < 0) return;
      const source = blocksRef.current[index];
      const image: Block = newBlock('image', '', source.indent, { src, caption: '' });
      const paragraph = newBlock('paragraph', '', source.indent);
      const next = [...blocksRef.current];
      if (isEmptyHtml(source.html) && source.type === 'paragraph') {
        next.splice(index, 1, image, paragraph);
      } else {
        next.splice(index + 1, 0, image, paragraph);
      }
      applyBlocks(next);
      focusBlock(paragraph.id, 'start');
    },
    [applyBlocks, focusBlock]
  );

  const uploadImage = useCallback(
    async (file: File, afterId?: string, blockId?: string) => {
      setImageBusy(true);
      setImageError('');
      try {
        const { url } = await api.upload(file);
        if (blockId) {
          updateBlock(blockId, {
            props: { ...blocksRef.current.find((b) => b.id === blockId)?.props, src: url },
          });
          setImageDialog(null);
          setImageUrl('');
        } else if (afterId) {
          insertImage(afterId, url);
          setImageDialog(null);
          setImageUrl('');
        }
      } catch (error) {
        setImageError(error instanceof Error ? error.message : 'Upload failed.');
      } finally {
        setImageBusy(false);
      }
    },
    [insertImage, updateBlock]
  );

  const submitImageUrl = useCallback(() => {
    const url = imageUrl.trim();
    if (!/^(https?:\/\/|\/uploads\/).+/i.test(url)) {
      setImageError('Enter a valid image URL or upload a file.');
      return;
    }
    if (!imageDialog) return;
    if (imageDialog.blockId) {
      updateBlock(imageDialog.blockId, {
        props: { ...blocksRef.current.find((b) => b.id === imageDialog.blockId)?.props, src: url },
      });
    } else if (imageDialog.afterId) {
      insertImage(imageDialog.afterId, url);
    }
    setImageDialog(null);
    setImageUrl('');
    setImageError('');
  }, [imageDialog, imageUrl, insertImage, updateBlock]);

  const openImageDialog = useCallback(
    (options: { blockId?: string; afterId?: string }) => {
      setImageUrl('');
      setImageError('');
      setImageDialog(options);
      setSlash(null);
    },
    []
  );

  const runAISlash = useCallback(
    (block: Block, prompt: string, autoSend: boolean) => {
      clearSlashText(block.id);
      setSlash(null);
      openAI({ prompt, autoSend });
    },
    [clearSlashText, openAI]
  );

  const copyCode = useCallback(
    async (html: string) => {
      try {
        await navigator.clipboard.writeText(codeTextFromHtml(html));
        toast('Copied to clipboard');
      } catch {
        toast('Could not copy code.', 'error');
      }
    },
    [toast]
  );

  const handlePaste = useCallback(
    (block: Block, event: ClipboardEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      const imageFiles = Array.from(event.clipboardData.files || []).filter((file) =>
        file.type.startsWith('image/')
      );
      if (imageFiles.length) {
        event.preventDefault();
        uploadImage(imageFiles[0], block.id);
        return;
      }
      const html = event.clipboardData.getData('text/html');
      const text = event.clipboardData.getData('text/plain');
      if (html) {
        event.preventDefault();
        const clean = sanitizePastedHtml(html);
        document.execCommand('insertHTML', false, clean);
        syncBlockFromDom(block.id, el);
        return;
      }
      if (text.includes('\n')) {
        event.preventDefault();
        const lines = text.split(/\r?\n/);
        const first = lines.shift() || '';
        if (first) document.execCommand('insertText', false, first);
        syncBlockFromDom(block.id, el);
        const index = blocksRef.current.findIndex((item) => item.id === block.id);
        if (index >= 0 && lines.length) {
          const inserted = lines.map((line) =>
            newBlock('paragraph', line ? escapeHtml(line) : '', block.indent)
          );
          const next = [...blocksRef.current];
          next.splice(index + 1, 0, ...inserted);
          applyBlocks(next);
        }
      }
    },
    [applyBlocks, syncBlockFromDom, uploadImage]
  );

  const handleMarkdownShortcut = useCallback(
    (block: Block, el: HTMLDivElement) => {
      if (block.type !== 'paragraph' || slash) return;
      const text = el.textContent || '';
      const shortcuts: Record<string, BlockType> = {
        '# ': 'h1',
        '## ': 'h2',
        '### ': 'h3',
        '#### ': 'h4',
        '- ': 'bulleted',
        '* ': 'bulleted',
        '+ ': 'bulleted',
        '1. ': 'numbered',
        '[] ': 'todo',
        '[ ] ': 'todo',
        '> ': 'quote',
      };
      if (text === '```') {
        el.innerHTML = '';
        applyType(block.id, 'code', { clear: true });
        return;
      }
      const type = shortcuts[text];
      if (!type) return;
      el.innerHTML = '';
      applyType(block.id, type, { clear: true });
    },
    [applyType, slash]
  );

  const handleInput = useCallback(
    (block: Block, el: HTMLDivElement) => {
      const html = el.innerHTML;
      updateBlock(block.id, { html });
      const text = el.textContent || '';

      if (text === '/' && !slash) {
        setSlash({ blockId: block.id, query: '', index: 0, anchor: el });
        return;
      }
      if (slash?.blockId === block.id) {
        if (text.startsWith('/')) {
          setSlash((current) =>
            current ? { ...current, query: text.slice(1), index: 0, anchor: el } : current
          );
        } else {
          setSlash(null);
        }
        return;
      }
      handleMarkdownShortcut(block, el);
    },
    [handleMarkdownShortcut, slash, updateBlock]
  );

  const slashItems: SlashItem[] = [
    {
      id: 'text',
      label: 'Text',
      description: 'Just start writing with plain text.',
      icon: <FileText size={18} />,
      group: 'Basic blocks',
      keywords: ['paragraph', 'plain'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'paragraph', { clear: true }); } },
    },
    {
      id: 'h1',
      label: 'Heading 1',
      description: 'Big section heading.',
      icon: <Heading1 size={18} />,
      group: 'Basic blocks',
      keywords: ['title', 'h1'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'h1', { clear: true }); } },
    },
    {
      id: 'h2',
      label: 'Heading 2',
      description: 'Medium section heading.',
      icon: <Heading2 size={18} />,
      group: 'Basic blocks',
      keywords: ['h2'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'h2', { clear: true }); } },
    },
    {
      id: 'h3',
      label: 'Heading 3',
      description: 'Small section heading.',
      icon: <Heading3 size={18} />,
      group: 'Basic blocks',
      keywords: ['h3'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'h3', { clear: true }); } },
    },
    {
      id: 'h4',
      label: 'Heading 4',
      description: 'Smallest section heading.',
      icon: <Heading4 size={18} />,
      group: 'Basic blocks',
      keywords: ['h4'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'h4', { clear: true }); } },
    },
    {
      id: 'bulleted',
      label: 'Bulleted list',
      description: 'Create a simple bulleted list.',
      icon: <List size={18} />,
      group: 'Basic blocks',
      keywords: ['bullet', 'unordered', 'list'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'bulleted', { clear: true }); } },
    },
    {
      id: 'numbered',
      label: 'Numbered list',
      description: 'Create a list with numbering.',
      icon: <ListOrdered size={18} />,
      group: 'Basic blocks',
      keywords: ['ordered', 'list'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'numbered', { clear: true }); } },
    },
    {
      id: 'todo',
      label: 'To-do list',
      description: 'Track tasks with a checkbox.',
      icon: <CheckSquare size={18} />,
      group: 'Basic blocks',
      keywords: ['task', 'checkbox'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'todo', { clear: true }); } },
    },
    {
      id: 'toggle',
      label: 'Toggle list',
      description: 'Hide and show nested content.',
      icon: <ChevronRight size={18} />,
      group: 'Basic blocks',
      keywords: ['collapse', 'accordion'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'toggle', { clear: true }); } },
    },
    {
      id: 'quote',
      label: 'Quote',
      description: 'Capture a quote.',
      icon: <Quote size={18} />,
      group: 'Basic blocks',
      keywords: ['blockquote'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'quote', { clear: true }); } },
    },
    {
      id: 'callout',
      label: 'Callout',
      description: 'Make writing stand out.',
      icon: <span className="slash-emoji">💡</span>,
      group: 'Basic blocks',
      keywords: ['note', 'tip'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'callout', { clear: true }); } },
    },
    {
      id: 'mcq',
      label: 'MCQ question',
      description: 'A single-choice question with options and notes.',
      icon: <ListChecks size={18} />,
      group: 'Basic blocks',
      keywords: ['mcq', 'question', 'choice', 'quiz', 'multiple choice', '选择题', '题目'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'mcq', { clear: true }); } },
    },
    {
      id: 'divider',
      label: 'Divider',
      description: 'Visually divide blocks.',
      icon: <Minus size={18} />,
      group: 'Basic blocks',
      keywords: ['line', 'hr'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) applyType(b.id, 'divider', { clear: true }); },
    },
    {
      id: 'image',
      label: 'Image',
      description: 'Upload or embed an image.',
      icon: <ImageIcon size={18} />,
      group: 'Media',
      keywords: ['picture', 'photo', 'file'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { clearSlashText(b.id); openImageDialog({ afterId: b.id }); } },
    },
    {
      id: 'code',
      label: 'Code',
      description: 'Capture a snippet with syntax.',
      icon: <Code2 size={18} />,
      group: 'Media',
      keywords: ['snippet', 'pre'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) { applyType(b.id, 'code', { clear: true }); } },
    },
    {
      id: 'page',
      label: 'Page',
      description: 'Create a subpage inside this page.',
      icon: <FilePlus2 size={18} />,
      group: 'Media',
      keywords: ['subpage', 'child'],
      action: () => {
        if (!slash) return;
        const index = blocksRef.current.findIndex((x) => x.id === slash.blockId);
        const b = blocksRef.current[index];
        if (b) createInlinePage(b, index);
      },
    },
    {
      id: 'ai-continue',
      label: 'Continue writing',
      description: 'Let AI pick up where you left off.',
      icon: <Wand2 size={18} />,
      group: 'AI',
      keywords: ['ai', 'write', 'generate'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) runAISlash(b, 'Continue writing this page in the same voice and structure. Return only the continuation.', true); },
    },
    {
      id: 'ai-summarize',
      label: 'Summarize page',
      description: 'Get the key points of this page.',
      icon: <Sparkles size={18} />,
      group: 'AI',
      keywords: ['ai', 'summary', 'tldr'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) runAISlash(b, 'Summarize this page in a short, skimmable list.', true); },
    },
    {
      id: 'ai-improve',
      label: 'Improve writing',
      description: 'Polish the language on this page.',
      icon: <Sparkles size={18} />,
      group: 'AI',
      keywords: ['ai', 'rewrite', 'grammar'],
      action: () => { const b = slash && blocksRef.current.find((x) => x.id === slash.blockId); if (b) runAISlash(b, 'Improve the writing on this page. Return the improved version only.', true); },
    },
  ];

  const filteredSlash = slash
    ? slashItems.filter((item) => {
        const haystack = `${item.label} ${item.keywords?.join(' ') || ''}`.toLowerCase();
        return haystack.includes(slash.query.trim().toLowerCase());
      })
    : [];

  const selectedSlashItem =
    slash && filteredSlash.length
      ? filteredSlash[Math.min(slash.index, filteredSlash.length - 1)]
      : undefined;

  /**
   * Chromium keeps a selection inside one contentEditable editing host, so a
   * cross-block selection is only possible while the blocks are not editable.
   */
  const setEditingLocked = useCallback((locked: boolean) => {
    if (editLocked.current === locked) return;
    editLocked.current = locked;
    containerRef.current?.querySelectorAll<HTMLElement>('.block-editable').forEach((el) => {
      el.contentEditable = locked ? 'false' : 'true';
    });
  }, []);

  const replaceLockedSelection = useCallback(
    (range: Range, insertedHtml: string) => {
      const root = containerRef.current;
      if (!root || range.collapsed || !root.contains(range.commonAncestorContainer)) return false;
      const startEditable = editableAt(range.startContainer, root);
      const endEditable = editableAt(range.endContainer, root);
      const startRow = blockRowAt(range.startContainer, root);
      const endRow = blockRowAt(range.endContainer, root);
      const startId = startRow?.dataset.blockId;
      const endId = endRow?.dataset.blockId;
      if (!startEditable || !endEditable || !startId || !endId) return false;

      const startIndex = blocksRef.current.findIndex((block) => block.id === startId);
      const endIndex = blocksRef.current.findIndex((block) => block.id === endId);
      if (startIndex < 0 || endIndex < startIndex) return false;

      const source = blocksRef.current;
      const startBlock = source[startIndex];
      const startBefore = htmlAtRangeBoundary(
        startEditable,
        range.startContainer,
        range.startOffset,
        'before'
      );
      const endAfter = htmlAtRangeBoundary(
        endEditable,
        range.endContainer,
        range.endOffset,
        'after'
      );
      let updatedStart = startBlock;

      if (startEditable === endEditable) {
        updatedStart = blockWithEditableHtml(
          startBlock,
          startEditable,
          `${startBefore}${insertedHtml}${endAfter}`
        );
      } else if (startIndex === endIndex) {
        const row = startRow;
        const editables = row
          ? Array.from(row.querySelectorAll<HTMLElement>('.block-editable'))
          : [];
        const firstField = editables.indexOf(startEditable);
        const lastField = editables.indexOf(endEditable);
        if (firstField < 0 || lastField < firstField) return false;
        for (let fieldIndex = firstField; fieldIndex <= lastField; fieldIndex += 1) {
          const field = editables[fieldIndex];
          const html =
            field === startEditable
              ? `${startBefore}${insertedHtml}`
              : field === endEditable
                ? endAfter
                : '';
          updatedStart = blockWithEditableHtml(updatedStart, field, html);
          field.innerHTML = html;
        }
      } else {
        updatedStart = blockWithEditableHtml(
          startBlock,
          startEditable,
          `${startBefore}${insertedHtml}${endAfter}`
        );
      }

      startEditable.innerHTML = htmlForEditable(updatedStart, startEditable);
      const next = source.filter((_, index) => index <= startIndex || index > endIndex);
      next[startIndex] = updatedStart;

      if (updatedStart.type === 'synced' && updatedStart.props.syncId) {
        for (let index = 0; index < next.length; index += 1) {
          const block = next[index];
          if (
            block.id !== updatedStart.id &&
            block.type === 'synced' &&
            block.props.syncId === updatedStart.props.syncId
          ) {
            next[index] = { ...block, html: updatedStart.html };
          }
        }
      }

      applyBlocks(next);
      setEditingLocked(false);
      setSlash(null);
      lastSelectedRange.current = null;
      setToolbar(null);
      setCaret(startEditable, 'end');
      return true;
    },
    [applyBlocks, setEditingLocked]
  );

  /** Each block is its own contentEditable, so the native ⌘A only covers one block. */
  const selectAllBlocks = useCallback(() => {
    const root = containerRef.current;
    if (!root) return;
    const editables = Array.from(root.querySelectorAll<HTMLElement>('.block-editable'));
    setEditingLocked(true);
    const range = document.createRange();
    if (editables.length) {
      const first = editables[0];
      const last = editables[editables.length - 1];
      range.setStart(first, 0);
      range.setEnd(last, last.childNodes.length);
    } else {
      const blocksRoot = root.querySelector('.editor-blocks');
      if (!blocksRoot) return;
      range.selectNodeContents(blocksRoot);
    }
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
    lastSelectedRange.current = range.cloneRange();
    setToolbar(null);
  }, [setEditingLocked]);

  const handleKeyDown = useCallback(
    (block: Block, index: number, event: ReactKeyboardEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      const mod = event.metaKey || event.ctrlKey;

      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        selectAllBlocks();
        return;
      }

      if (slash && slash.blockId === block.id) {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSlash((current) =>
            current
              ? { ...current, index: filteredSlash.length ? (current.index + 1) % filteredSlash.length : 0 }
              : current
          );
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSlash((current) =>
            current
              ? {
                  ...current,
                  index: filteredSlash.length
                    ? (current.index - 1 + filteredSlash.length) % filteredSlash.length
                    : 0,
                }
              : current
          );
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          if (selectedSlashItem) selectedSlashItem.action();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          setSlash(null);
          return;
        }
        if (event.key === 'Backspace' && el.textContent === '/') {
          setSlash(null);
        }
      }

      if (mod && event.shiftKey && event.key.toLowerCase() === 'm') {
        event.preventDefault();
        setBlockMenu({ blockId: block.id, anchor: el });
        return;
      }
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        duplicateBlock(block.id);
        return;
      }
      if (mod && event.key === 'Enter' && block.type === 'todo') {
        event.preventDefault();
        updateBlock(block.id, { props: { ...block.props, checked: !block.props.checked } });
        return;
      }
      if (mod && !event.shiftKey && ['b', 'i', 'u'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        const command = event.key.toLowerCase() === 'b' ? 'bold' : event.key.toLowerCase() === 'i' ? 'italic' : 'underline';
        document.execCommand(command);
        syncBlockFromDom(block.id, el);
        return;
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        document.execCommand('strikeThrough');
        syncBlockFromDom(block.id, el);
        return;
      }

      if (event.key === 'Enter') {
        if (event.shiftKey) {
          event.preventDefault();
          document.execCommand('insertLineBreak');
          syncBlockFromDom(block.id, el);
          return;
        }
        if (block.type === 'code') {
          event.preventDefault();
          document.execCommand('insertLineBreak');
          syncBlockFromDom(block.id, el);
          return;
        }
        event.preventDefault();

        const empty = isEmptyHtml(el.innerHTML);
        if (empty && (LIST_TYPES.includes(block.type) || isToggleBlock(block.type) || block.type === 'quote' || block.type === 'callout')) {
          if (block.indent > 0 && LIST_TYPES.includes(block.type)) {
            updateBlock(block.id, { indent: block.indent - 1 });
            return;
          }
          setHtmlDirect(block.id, '');
          applyType(block.id, 'paragraph', { clear: true });
          return;
        }

        const { before, after } = splitHtmlAtCaret(el);
        splitBlock(block, index, before, after);
        return;
      }

      if (event.key === 'Backspace') {
        const selection = window.getSelection();
        if (!selection || !selection.isCollapsed) return;
        if (!isCaretAtStart(el)) return;
        if (block.indent > 0) {
          event.preventDefault();
          updateBlock(block.id, { indent: block.indent - 1 });
          return;
        }
        if (block.type !== 'paragraph') {
          event.preventDefault();
          setHtmlDirect(block.id, block.html);
          applyType(block.id, 'paragraph', { clear: false });
          return;
        }
        if (index > 0) {
          const previous = blocksRef.current[index - 1];
          if (isEditableBlock(previous) && previous.type !== 'code') {
            event.preventDefault();
            mergeWithPrevious(block, index);
          } else {
            event.preventDefault();
            deleteBlock(block.id);
          }
        }
        return;
      }

      if (event.key === 'Delete') {
        const selection = window.getSelection();
        if (!selection || !selection.isCollapsed) return;
        if (!isCaretAtEnd(el)) return;
        if (index < blocksRef.current.length - 1) {
          const nextBlock = blocksRef.current[index + 1];
          if (isEditableBlock(nextBlock) && nextBlock.type !== 'code' && block.type !== 'code') {
            event.preventDefault();
            mergeWithNext(block, index);
          }
        }
        return;
      }

      if (event.key === 'Tab') {
        event.preventDefault();
        if (block.type === 'code') {
          document.execCommand('insertText', false, '  ');
          syncBlockFromDom(block.id, el);
          return;
        }
        updateBlock(block.id, {
          indent: event.shiftKey ? Math.max(0, block.indent - 1) : Math.min(8, block.indent + 1),
        });
        return;
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const selection = window.getSelection();
        if (!selection || !selection.isCollapsed) return;
        const atBoundary =
          event.key === 'ArrowUp' ? isCaretAtStart(el) : isCaretAtEnd(el);
        if (!atBoundary) return;
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        let targetIndex = index + direction;
        while (
          targetIndex >= 0 &&
          targetIndex < blocksRef.current.length &&
          !isEditableBlock(blocksRef.current[targetIndex])
        ) {
          targetIndex += direction;
        }
        if (targetIndex >= 0 && targetIndex < blocksRef.current.length) {
          event.preventDefault();
          focusBlock(blocksRef.current[targetIndex].id, direction === -1 ? 'end' : 'start');
        }
        return;
      }

      if (event.key === 'Escape' && block.type === 'code') {
        event.preventDefault();
        const paragraph = newBlock('paragraph', '', block.indent);
        insertBlockAfter(block.id, paragraph);
      }
    },
    [
      applyType,
      deleteBlock,
      duplicateBlock,
      filteredSlash.length,
      focusBlock,
      insertBlockAfter,
      mergeWithNext,
      mergeWithPrevious,
      selectAllBlocks,
      selectedSlashItem,
      setHtmlDirect,
      slash,
      splitBlock,
      syncBlockFromDom,
      updateBlock,
    ]
  );

  const updateToolbar = useCallback(() => {
    const root = containerRef.current;
    const selection = window.getSelection();
    if (!root || !selection || selection.isCollapsed || !selection.rangeCount) {
      setToolbar(null);
      setSelectionBlockId(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) {
      setToolbar(null);
      setSelectionBlockId(null);
      return;
    }
    const startRow = blockRowAt(range.startContainer, root);
    const endRow = blockRowAt(range.endContainer, root);
    // Inline formatting only applies inside one block.
    if (!startRow || !endRow || startRow !== endRow) {
      setToolbar(null);
      setSelectionBlockId(null);
      return;
    }
    lastSelectedRange.current = range.cloneRange();
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      setToolbar(null);
      setSelectionBlockId(null);
      return;
    }
    setSelectionBlockId(startRow.dataset.blockId || null);
    setToolbar({
      top: Math.max(58, rect.top - 46),
      left: Math.min(Math.max(80, rect.left + rect.width / 2), window.innerWidth - 80),
    });
  }, []);

  useEffect(() => {
    if (!toolbar) return;
    const hide = () => setToolbar(null);
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [toolbar]);

  /**
   * Native selection is confined to one editing host. When a drag crosses rows,
   * make the fields read-only and extend a document range from the saved anchor.
   * Clipboard and keyboard edits are applied to the block data before editing resumes.
   */
  useEffect(() => {
    const onMouseMove = (event: MouseEvent) => {
      const drag = dragSelect.current;
      if (!drag) return;
      if ((event.buttons & 1) === 0) {
        dragSelect.current = null;
        return;
      }
      const root = containerRef.current;
      if (!root) return;
      const current = caretRangeAtPoint(event.clientX, event.clientY);
      if (!current) return;
      const currentEditable = editableAt(current.startContainer, root);
      if (!currentEditable) return;
      if (!drag.extending) {
        if (currentEditable === drag.anchorEditable) return;
        drag.extending = true;
        setEditingLocked(true);
        setToolbar(null);
      }
      setSelectionBetween(drag.anchorNode, drag.anchorOffset, current);
    };

    const onMouseUp = (event: MouseEvent) => {
      const drag = dragSelect.current;
      const root = containerRef.current;
      if (drag?.extending && event.button === 0 && root) {
        const current = caretRangeAtPoint(event.clientX, event.clientY);
        if (current && editableAt(current.startContainer, root)) {
          setSelectionBetween(drag.anchorNode, drag.anchorOffset, current);
        }
      }
      dragSelect.current = null;
    };

    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      if (editLocked.current) setEditingLocked(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!editLocked.current) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && !event.shiftKey && !event.altKey && key === 'a') {
        event.preventDefault();
        event.stopPropagation();
        selectAllBlocks();
        return;
      }
      if (mod && (key === 'c' || key === 'x' || key === 'v')) return;
      if (mod) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return;

      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.rangeCount) {
        const range = selection.getRangeAt(0).cloneRange();
        const arrowKey = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
        if (arrowKey && event.shiftKey) return;
        if (arrowKey) {
          const toEnd = event.key === 'ArrowRight' || event.key === 'ArrowDown';
          const node = toEnd ? range.endContainer : range.startContainer;
          const offset = toEnd ? range.endOffset : range.startOffset;
          const root = containerRef.current;
          const target = root ? editableAt(node, root) : null;
          if (target) {
            event.preventDefault();
            event.stopPropagation();
            setEditingLocked(false);
            target.focus();
            const caret = document.createRange();
            caret.setStart(node, offset);
            caret.collapse(true);
            selection.removeAllRanges();
            selection.addRange(caret);
            return;
          }
        }
        let insertedHtml: string | null = null;
        if (event.key === 'Backspace' || event.key === 'Delete') insertedHtml = '';
        else if (event.key === 'Enter') insertedHtml = '<br>';
        else if (!event.altKey && event.key.length === 1) insertedHtml = escapeHtml(event.key);
        if (insertedHtml !== null && replaceLockedSelection(range, insertedHtml)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setEditingLocked(false);
        window.getSelection()?.removeAllRanges();
        return;
      }
      // Any other key ends the whole-page selection; keep the editor usable.
      event.preventDefault();
      event.stopPropagation();
      setEditingLocked(false);
      const root = containerRef.current;
      const editables = root ? Array.from(root.querySelectorAll<HTMLElement>('.block-editable')) : [];
      if (!editables.length) return;
      const toStart = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
      const target = toStart ? editables[0] : editables[editables.length - 1];
      setCaret(target, toStart ? 'start' : 'end');
    };

    const onCut = (event: Event) => {
      if (!editLocked.current) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0).cloneRange();
      const text = range.toString();
      if (!replaceLockedSelection(range, '')) return;
      (event as Event & { clipboardData: DataTransfer | null }).clipboardData?.setData(
        'text/plain',
        text
      );
      event.preventDefault();
      event.stopPropagation();
    };

    const onPaste = (event: Event) => {
      if (!editLocked.current) return;
      const root = containerRef.current;
      if (!root) return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0).cloneRange();
      const clipboard = (event as Event & { clipboardData: DataTransfer | null }).clipboardData;
      if (!clipboard) return;
      const html = clipboard.getData('text/html');
      const text = clipboard.getData('text/plain');
      if (!html && !text) return;
      const startRow = blockRowAt(range.startContainer, root);
      const startBlock = blocksRef.current.find((block) => block.id === startRow?.dataset.blockId);
      const insertedHtml = html
        ? sanitizePastedHtml(html, startBlock?.type === 'mcq')
        : escapeHtml(text).replace(/\r?\n/g, '<br>');
      if (replaceLockedSelection(range, insertedHtml)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('cut', onCut, true);
    window.addEventListener('paste', onPaste, true);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('cut', onCut, true);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [replaceLockedSelection, selectAllBlocks, setEditingLocked]);

  const handleEditorMouseDown = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('input, textarea, select, button, .block-controls')) return;
    const root = containerRef.current;
    if (!root) return;
    const editable = target.closest('.block-editable');
    if (!(editable instanceof HTMLElement) || !root.contains(editable)) return;
    const anchor = caretRangeAtPoint(event.clientX, event.clientY);
    if (!anchor) return;
    dragSelect.current = {
      anchorEditable: editable,
      anchorNode: anchor.startContainer,
      anchorOffset: anchor.startOffset,
      extending: false,
    };
  }, []);

  const syncSelectionBlock = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const node = selection.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    const row = element?.closest?.('.block-row') as HTMLElement | null;
    if (!row) return;
    const id = row.dataset.blockId;
    if (!id) return;
    const block = blocksRef.current.find((item) => item.id === id);
    if (block?.type === 'mcq') {
      const fieldEl = element?.closest?.('[data-mcq-field]') as HTMLElement | null;
      const field = fieldEl?.dataset.mcqField;
      if (!fieldEl || !field) return;
      const html = fieldEl.innerHTML;
      if (field === 'question') {
        updateBlock(id, { html });
      } else if (field === 'stem') {
        updateBlock(id, { props: { stem: html } });
      } else if (field === 'note') {
        updateBlock(id, { props: { note: html } });
      } else if (field === 'option') {
        const optionId = fieldEl.dataset.optionId;
        if (!optionId) return;
        updateBlock(id, {
          props: {
            options: (block.props.options || []).map((option) =>
              option.id === optionId ? { ...option, html } : option
            ),
          },
        });
      }
      return;
    }
    const editable = editableRefs.current.get(id);
    if (editable) updateBlock(id, { html: editable.innerHTML });
  }, [updateBlock]);

  const format = useCallback(
    (command: 'bold' | 'italic' | 'underline' | 'strikeThrough') => {
      document.execCommand(command);
      syncSelectionBlock();
      updateToolbar();
    },
    [syncSelectionBlock, updateToolbar]
  );

  const wrapCode = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const text = range.toString();
    if (!text) return;
    const code = document.createElement('code');
    code.textContent = text;
    range.deleteContents();
    range.insertNode(code);
    range.selectNodeContents(code);
    selection.removeAllRanges();
    selection.addRange(range);
    syncSelectionBlock();
    updateToolbar();
  }, [syncSelectionBlock, updateToolbar]);

  const addLink = useCallback(() => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const saved = selection.getRangeAt(0).cloneRange();
    const url = window.prompt('Link URL', 'https://');
    if (!url) return;
    if (!/^(https?:|mailto:)/i.test(url)) {
      toast('Use a valid http(s) or mailto link.', 'error');
      return;
    }
    selection.removeAllRanges();
    selection.addRange(saved);
    document.execCommand('createLink', false, url);
    syncSelectionBlock();
    updateToolbar();
  }, [syncSelectionBlock, toast, updateToolbar]);

  const askAIAboutSelection = useCallback(() => {
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text) return;
    setToolbar(null);
    openAI({ prompt: `Improve this passage:\n\n“${text}”\n\nReturn only the improved passage.`, autoSend: false });
  }, [openAI]);

  useImperativeHandle(
    ref,
    () => ({
      insertBlocks(incoming: Block[]) {
        let next = [...blocksRef.current];
        if (
          next.length &&
          next[next.length - 1].type === 'paragraph' &&
          isEmptyHtml(next[next.length - 1].html)
        ) {
          next.pop();
        }
        const prepared = incoming.map((block) => ({
          ...block,
          id: uid(),
          props: { ...block.props },
        }));
        next = [...next, ...prepared, newBlock('paragraph', '', 0)];
        applyBlocks(next);
        requestAnimationFrame(() => {
          containerRef.current?.querySelector('.editor-tail')?.scrollIntoView({ block: 'nearest' });
        });
      },
      getBlocks() {
        return blocksRef.current;
      },
      focusEnd() {
        const last = blocksRef.current[blocksRef.current.length - 1];
        if (last) focusBlock(last.id, 'end');
      },
      focusStart() {
        const first = blocksRef.current.find((block) => isEditableBlock(block));
        if (first) focusBlock(first.id, 'start');
      },
    }),
    [applyBlocks, focusBlock]
  );

  const visibleRows: React.ReactNode[] = [];
  const hiddenAtIndent: number[] = [];

  blocks.forEach((block, index) => {
    while (
      hiddenAtIndent.length &&
      block.indent <= hiddenAtIndent[hiddenAtIndent.length - 1]
    ) {
      hiddenAtIndent.pop();
    }
    if (hiddenAtIndent.length) return;

    if (isToggleBlock(block.type) && block.props.collapsed) {
      hiddenAtIndent.push(block.indent);
    }

    const editableProps = {
      block,
      registerEditable,
      onInput: (el: HTMLDivElement) => handleInput(block, el),
      onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => handleKeyDown(block, index, event),
      onPaste: (event: ClipboardEvent<HTMLDivElement>) => handlePaste(block, event),
      onFocus: () => setFocusedId(block.id),
      onBlur: () => setFocusedId(null),
    };

    const menuOpen = blockMenu?.blockId === block.id;
    const dropBefore = dropTarget?.id === block.id && dropTarget.position === 'before';
    const dropAfter = dropTarget?.id === block.id && dropTarget.position === 'after';

    const rowClass = cn(
      'block-row',
      `block-${block.type}`,
      dragId === block.id && 'dragging',
      dropBefore && 'drop-before',
      dropAfter && 'drop-after'
    );

    const controls = (
      <div className="block-controls">
        <button
          type="button"
          className="block-control-btn block-add-btn"
          title="Add block below"
          onClick={() => addBlockBelow(block.id)}
        >
          <Plus size={14} />
        </button>
        <button
          type="button"
          className={cn('block-control-btn block-handle', menuOpen && 'active')}
          title="Drag to move · Click for options"
          draggable
          onClick={(event) => {
            if (dragId) return;
            setBlockMenu({ blockId: block.id, anchor: event.currentTarget });
          }}
          onDragStart={(event) => {
            setDragId(block.id);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', block.id);
          }}
          onDragEnd={() => {
            setDragId(null);
            setDropTarget(null);
          }}
        >
          <GripVertical size={14} />
        </button>
      </div>
    );

    const onDragOver = (event: React.DragEvent<HTMLDivElement>) => {
      if (!dragId) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      const position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      if (!dropTarget || dropTarget.id !== block.id || dropTarget.position !== position) {
        setDropTarget({ id: block.id, position });
      }
    };

    const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
      if (!dragId) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      const position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
      moveByDrag(dragId, block.id, position);
    };

    let content: React.ReactNode = null;

    switch (block.type) {
      case 'divider':
        content = (
          <div className="block-divider-wrap">
            <hr />
          </div>
        );
        break;

      case 'image':
        content = (
          <figure className="block-image">
            {block.props.src ? (
              <img src={block.props.src} alt={block.props.caption || ''} loading="lazy" />
            ) : (
              <button className="image-empty" onClick={() => openImageDialog({ blockId: block.id })}>
                <ImageIcon size={20} /> Add an image
              </button>
            )}
            <div className="image-actions">
              <button onClick={() => openImageDialog({ blockId: block.id })}>Replace</button>
              <button onClick={() => deleteBlock(block.id)}>Remove</button>
            </div>
            <input
              className="image-caption"
              value={block.props.caption || ''}
              placeholder="Add a caption"
              onChange={(event) =>
                updateBlock(block.id, { props: { ...block.props, caption: event.target.value } })
              }
            />
          </figure>
        );
        break;

      case 'page': {
        const linkedPage = pages.find((page) => page.id === block.props.pageId);
        content = linkedPage ? (
          <button
            className="block-page-link"
            onClick={() => navigatePage(linkedPage.id)}
          >
            <PageIcon page={linkedPage} size={20} />
            <span>{linkedPage.title?.trim() || 'Untitled'}</span>
            <ChevronRight size={15} className="page-link-arrow" />
          </button>
        ) : (
          <div className="block-page-missing">
            <FileText size={17} /> Page not found
          </div>
        );
        break;
      }

      case 'code':
        content = (
          <div className="block-code">
            <div className="code-toolbar">
              <select
                value={block.props.language || 'plain text'}
                onChange={(event) =>
                  updateBlock(block.id, {
                    props: { ...block.props, language: event.target.value },
                  })
                }
                aria-label="Code language"
              >
                {CODE_LANGUAGES.map((language) => (
                  <option key={language} value={language}>
                    {language}
                  </option>
                ))}
              </select>
              <button className="icon-btn tiny" title="Copy code" onClick={() => copyCode(block.html)}>
                <Copy size={14} />
              </button>
            </div>
            <EditableBlock
              {...editableProps}
              className="code-editable"
              placeholder="Code"
            />
          </div>
        );
        break;

      case 'callout':
        content = (
          <div className={cn('block-callout', `callout-color-${block.props.color || 'gray'}`)}>
            <button
              className="callout-emoji"
              onClick={(event) =>
                setEmojiMenu({ blockId: block.id, anchor: event.currentTarget })
              }
              title="Change icon"
            >
              {block.props.emoji || '💡'}
            </button>
            <EditableBlock {...editableProps} className="callout-text" placeholder="Type something…" />
          </div>
        );
        break;

      case 'quote':
        content = (
          <div className={cn('block-quote', block.props.color && `text-color-${block.props.color}`)}>
            <EditableBlock {...editableProps} placeholder="Quote" />
          </div>
        );
        break;

      case 'todo':
        content = (
          <div className="block-list-row">
            <button
              className={cn('todo-checkbox', block.props.checked && 'checked')}
              aria-checked={!!block.props.checked}
              role="checkbox"
              onClick={() =>
                updateBlock(block.id, {
                  props: { ...block.props, checked: !block.props.checked },
                })
              }
            >
              {block.props.checked && <Check size={12} strokeWidth={3} />}
            </button>
            <EditableBlock
              {...editableProps}
              className={cn(block.props.checked && 'todo-done', block.props.color && `text-color-${block.props.color}`)}
              placeholder="To-do"
            />
          </div>
        );
        break;

      case 'bulleted':
        content = (
          <div className="block-list-row">
            <span className="block-bullet" aria-hidden>•</span>
            <EditableBlock
              {...editableProps}
              className={block.props.color ? `text-color-${block.props.color}` : undefined}
              placeholder="List"
            />
          </div>
        );
        break;

      case 'numbered':
        content = (
          <div className="block-list-row">
            <span className="block-number" aria-hidden>{listNumber(blocks, index)}.</span>
            <EditableBlock
              {...editableProps}
              className={block.props.color ? `text-color-${block.props.color}` : undefined}
              placeholder="List"
            />
          </div>
        );
        break;

      case 'toggle':
        content = (
          <div className="block-toggle">
            <button
              className={cn('toggle-arrow', !block.props.collapsed && 'expanded')}
              onClick={() =>
                updateBlock(block.id, {
                  props: { ...block.props, collapsed: !block.props.collapsed },
                })
              }
              aria-label={block.props.collapsed ? 'Expand' : 'Collapse'}
            >
              <ChevronRight size={15} />
            </button>
            <EditableBlock {...editableProps} placeholder="Toggle" />
          </div>
        );
        break;

      case 'toggle_h1':
      case 'toggle_h2':
      case 'toggle_h3':
      case 'toggle_h4': {
        const level = block.type.slice(-1);
        content = (
          <div className="block-toggle toggle-heading">
            <button
              className={cn('toggle-arrow', !block.props.collapsed && 'expanded')}
              onClick={() =>
                updateBlock(block.id, {
                  props: { ...block.props, collapsed: !block.props.collapsed },
                })
              }
              aria-label={block.props.collapsed ? 'Expand' : 'Collapse'}
            >
              <ChevronRight size={15} />
            </button>
            <EditableBlock
              {...editableProps}
              className={cn(
                'heading-text',
                `heading-h${level}`,
                block.props.color && `text-color-${block.props.color}`
              )}
              placeholder={`Toggle heading ${level}`}
            />
          </div>
        );
        break;
      }

      case 'equation':
        content = (
          <EquationBlock
            block={block}
            onChange={(props) => updateBlock(block.id, { props })}
          />
        );
        break;

      case 'columns':
        content = (
          <ColumnsBlock
            block={block}
            onChange={(props) => updateBlock(block.id, { props })}
            registerEditable={registerEditable}
          />
        );
        break;

      case 'mcq':
        content = (
          <McqBlock
            block={block}
            onChange={(patch) => updateBlock(block.id, patch)}
            registerEditable={registerEditable}
            toast={toast}
          />
        );
        break;

      case 'synced':
        content = (
          <div className="block-synced">
            <div className="synced-label">
              <RefreshCw size={11} /> Synced block
            </div>
            <EditableBlock {...editableProps} placeholder="Synced content" />
          </div>
        );
        break;

      default:
        content = (
          <EditableBlock
            {...editableProps}
            className={cn(
              block.type !== 'paragraph' && `heading-text heading-${block.type}`,
              block.props.color && `text-color-${block.props.color}`
            )}
            placeholder={
              block.type === 'h1'
                ? 'Heading 1'
                : block.type === 'h2'
                  ? 'Heading 2'
                  : block.type === 'h3'
                    ? 'Heading 3'
                    : block.type === 'h4'
                      ? 'Heading 4'
                      : "Type '/' for commands"
            }
          />
        );
    }

    visibleRows.push(
      <div
        key={block.id}
        className={rowClass}
        data-block-id={block.id}
        style={{ paddingLeft: `${block.indent * 26}px` }}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        {controls}
        <div className="block-content">{content}</div>
      </div>
    );
  });

  const words = wordCount(blocks);
  const selectedBlock = selectionBlockId
    ? blocks.find((block) => block.id === selectionBlockId) || null
    : null;
  const currentTurn =
    TURN_TYPES.find(
      (item) =>
        item.type === selectedBlock?.type &&
        (item.type !== 'columns' || item.columns === (selectedBlock?.props.columns || 2))
    ) || TURN_TYPES[0];

  return (
    <div
      className="editor"
      ref={containerRef}
      onMouseDown={handleEditorMouseDown}
      onMouseUp={updateToolbar}
      onKeyUp={updateToolbar}
    >
      <div className="editor-blocks">
        {visibleRows}
      </div>
      <button
        className="editor-tail"
        aria-label="Add a block"
        onClick={() => {
          const last = blocksRef.current[blocksRef.current.length - 1];
          if (last && isEditableBlock(last) && isEmptyHtml(last.html)) {
            focusBlock(last.id);
          } else {
            const block = newBlock('paragraph', '', last?.indent || 0);
            applyBlocks([...blocksRef.current, block]);
            focusBlock(block.id);
          }
        }}
      >
        <span />
      </button>

      <div className={cn('save-status', saveState)}>
        {saveState === 'failed' ? (
          <button className="btn small" onClick={() => void writer.flush()}>Save failed · Retry</button>
        ) : saveState === 'saving' ? (
          <>
            <Loader2 size={12} className="spin" /> Saving…
          </>
        ) : saveState === 'dirty' ? (
          <>Unsaved changes</>
        ) : (
          <>{words} {words === 1 ? 'word' : 'words'} · Saved</>
        )}
      </div>

      <Popover
        open={!!slash}
        anchor={slash?.anchor || null}
        onClose={() => setSlash(null)}
        className="slash-popover"
        minWidth={300}
      >
        <SlashMenu
          items={filteredSlash}
          activeIndex={slash?.index || 0}
          onHover={(index) => setSlash((current) => (current ? { ...current, index } : current))}
          onSelect={(item) => item.action()}
          query={slash?.query || ''}
        />
      </Popover>

      <Popover
        open={!!emojiMenu}
        anchor={emojiMenu?.anchor || null}
        onClose={() => setEmojiMenu(null)}
        className="emoji-popover"
      >
        <EmojiPicker
          onSelect={(emoji) => {
            if (!emojiMenu) return;
            updateBlock(emojiMenu.blockId, {
              props: {
                ...blocksRef.current.find((block) => block.id === emojiMenu.blockId)?.props,
                emoji,
              },
            });
            setEmojiMenu(null);
          }}
        />
      </Popover>

      <Popover
        open={!!blockMenu}
        anchor={blockMenu?.anchor || null}
        onClose={() => setBlockMenu(null)}
        className="block-menu-popover"
        minWidth={280}
      >
        {blockMenu &&
          (() => {
            const block = blocksRef.current.find((item) => item.id === blockMenu.blockId);
            if (!block) return null;
            const index = blocksRef.current.findIndex((item) => item.id === block.id);
            const colorable = ['paragraph', 'h1', 'h2', 'h3', 'h4', 'bulleted', 'numbered', 'todo', 'toggle', 'toggle_h1', 'toggle_h2', 'toggle_h3', 'toggle_h4', 'quote', 'callout'].includes(block.type);
            return (
              <div className="block-menu">
                {block.type !== 'image' && block.type !== 'page' && (
                  <>
                    <div className="block-menu-label">Turn into</div>
                    <div className="turn-grid">
                      {TURN_TYPES.map((item) => (
                        <button
                          key={`${item.type}-${item.label}`}
                          className={cn(
                            'turn-button',
                            block.type === item.type &&
                              (item.type !== 'columns' || (block.props.columns || 2) === item.columns) &&
                              'active'
                          )}
                          onClick={() => turnInto(block.id, item.type, item.columns)}
                        >
                          <span className={`turn-glyph turn-${item.type}`}>{item.icon}</span>
                          <span>{item.label}</span>
                        </button>
                      ))}
                    </div>
                    <MenuSeparator />
                  </>
                )}
                {block.type === 'image' && (
                  <>
                    <MenuItem
                      icon={<ImageIcon size={16} />}
                      label="Replace image"
                      onClick={() => {
                        openImageDialog({ blockId: block.id });
                        setBlockMenu(null);
                      }}
                    />
                    <MenuSeparator />
                  </>
                )}
                {block.type === 'page' && (
                  <>
                    <MenuItem
                      icon={<FileText size={16} />}
                      label="Open page"
                      onClick={() => {
                        const page = pages.find((item) => item.id === block.props.pageId);
                        if (page) navigatePage(page.id);
                        setBlockMenu(null);
                      }}
                    />
                    <MenuSeparator />
                  </>
                )}
                <MenuItem
                  icon={<Copy size={16} />}
                  label="Duplicate"
                  shortcut="⌘D"
                  onClick={() => duplicateBlock(block.id)}
                />
                <MenuItem
                  icon={<Code2 size={16} />}
                  label="Copy text"
                  onClick={() => {
                    const text =
                      block.type === 'mcq' ? mcqToPlainText(block) : stripHtml(block.html);
                    copyText(text).then((ok) => {
                      setBlockMenu(null);
                      toast(
                        ok ? 'Copied to clipboard' : 'Could not copy.',
                        ok ? 'default' : 'error'
                      );
                    });
                  }}
                />
                {block.type === 'mcq' && (
                  <MenuItem
                    icon={<ListChecks size={16} />}
                    label="Copy with answer"
                    onClick={() => {
                      copyText(mcqToPlainText(block, { includeAnswer: true })).then((ok) => {
                        setBlockMenu(null);
                        toast(
                          ok ? 'Copied to clipboard' : 'Could not copy.',
                          ok ? 'default' : 'error'
                        );
                      });
                    }}
                  />
                )}
                <MenuItem
                  icon={<ArrowUp size={16} />}
                  label="Move up"
                  disabled={adjacentSiblingIndex(blocks, index, -1) < 0}
                  onClick={() => moveBlockBy(block.id, -1)}
                />
                <MenuItem
                  icon={<ArrowDown size={16} />}
                  label="Move down"
                  disabled={adjacentSiblingIndex(blocks, index, 1) < 0}
                  onClick={() => moveBlockBy(block.id, 1)}
                />
                <MenuItem
                  icon={<IndentIncrease size={16} />}
                  label="Indent"
                  disabled={block.indent >= 8}
                  onClick={() => changeIndent(block.id, 1)}
                />
                <MenuItem
                  icon={<IndentDecrease size={16} />}
                  label="Outdent"
                  disabled={block.indent === 0}
                  onClick={() => changeIndent(block.id, -1)}
                />
                {colorable && (
                  <>
                    <MenuSeparator />
                    <div className="color-row">
                      <button
                        className="color-dot color-default"
                        title="Default"
                        onClick={() => updateBlock(block.id, { props: { ...block.props, color: '' } })}
                      />
                      {CALLOUT_COLORS.map((color) => (
                        <button
                          key={color}
                          className={`color-dot color-${color}`}
                          title={color}
                          onClick={() =>
                            updateBlock(block.id, { props: { ...block.props, color } })
                          }
                        />
                      ))}
                    </div>
                  </>
                )}
                <MenuSeparator />
                <MenuItem
                  icon={<Trash2 size={16} />}
                  label="Delete"
                  danger
                  onClick={() => deleteBlock(block.id)}
                />
              </div>
            );
          })()}
      </Popover>

      {toolbar &&
        createPortal(
          <div
            className={cn('inline-toolbar', turnMenu && 'toolbar-hidden')}
            style={{ top: toolbar.top, left: toolbar.left }}
            onMouseDown={(event) => event.preventDefault()}
          >
            {selectionBlockId && (
              <button
                className="toolbar-turn"
                title="Turn into"
                onClick={(event) =>
                  setTurnMenu({ blockId: selectionBlockId, anchor: event.currentTarget })
                }
              >
                <span className="toolbar-turn-glyph">{currentTurn.icon}</span>
                <ChevronDown size={11} />
              </button>
            )}
            <span className="toolbar-separator" />
            <button title="Bold" onClick={() => format('bold')}>
              <Bold size={14} />
            </button>
            <button title="Italic" onClick={() => format('italic')}>
              <Italic size={14} />
            </button>
            <button title="Underline" onClick={() => format('underline')}>
              <Underline size={14} />
            </button>
            <button title="Strikethrough" onClick={() => format('strikeThrough')}>
              <Strikethrough size={14} />
            </button>
            <span className="toolbar-separator" />
            <button title="Inline code" onClick={wrapCode}>
              <Code2 size={14} />
            </button>
            <button title="Link" onClick={addLink}>
              <Link2 size={14} />
            </button>
            <span className="toolbar-separator" />
            <button title="Ask AI about this selection" className="ai-tool" onClick={askAIAboutSelection}>
              <Sparkles size={14} />
            </button>
          </div>,
          document.body
        )}

      <Popover
        open={!!turnMenu}
        anchor={turnMenu?.anchor || null}
        onClose={() => setTurnMenu(null)}
        placement="top-start"
        className="turn-popover"
        minWidth={230}
      >
        <div className="turn-list">
          {TURN_TYPES.map((item, index) => (
            <Fragment key={`${item.type}-${item.label}`}>
              {(index === 0 || TURN_TYPES[index - 1].group !== item.group) && (
                <div className="turn-group-label">{item.group}</div>
              )}
              <button
                type="button"
                className={cn(
                  'turn-list-item',
                  selectedBlock?.type === item.type &&
                    (item.type !== 'columns' ||
                      (selectedBlock?.props.columns || 2) === item.columns) &&
                    'active'
                )}
                onClick={() => {
                  if (turnMenu) turnInto(turnMenu.blockId, item.type, item.columns);
                }}
              >
                <span className={`turn-glyph turn-${item.type}`}>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            </Fragment>
          ))}
        </div>
      </Popover>

      <Modal
        open={!!imageDialog}
        onClose={() => {
          setImageDialog(null);
          setImageError('');
          setImageUrl('');
        }}
        width={540}
        className="image-modal"
      >
        <div className="image-modal-content">
          <h2>Add an image</h2>
          <label className={cn('image-upload', imageBusy && 'busy')}>
            {imageBusy ? (
              <>
                <Loader2 size={18} className="spin" /> Uploading…
              </>
            ) : (
              <>
                <Upload size={18} /> Upload an image
              </>
            )}
            <input
              type="file"
              accept="image/*"
              disabled={imageBusy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) uploadImage(file, imageDialog?.afterId, imageDialog?.blockId);
              }}
            />
          </label>
          <div className="image-or">or paste a URL</div>
          <input
            className="text-input"
            value={imageUrl}
            onChange={(event) => {
              setImageUrl(event.target.value);
              setImageError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitImageUrl();
            }}
            placeholder="https://images.unsplash.com/…"
            autoFocus
          />
          {imageError && <div className="form-error">{imageError}</div>}
          <div className="image-modal-actions">
            <button className="btn ghost" onClick={() => setImageDialog(null)}>
              Cancel
            </button>
            <button className="btn primary" onClick={submitImageUrl} disabled={!imageUrl.trim() || imageBusy}>
              Add image
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
});

export default Editor;
