import katex from 'katex';
import type { Block, Database, DbProp, Page } from '../types';
import { escapeHtml, mcqOptionLetter, stripHtml, stripHtmlPreserveLineBreaks } from './utils';

export type PdfMcqMode = 'current' | 'override';

export interface PdfExportOptions {
  /** `current` follows each block's own showAnswer / noteHidden flags. */
  mcqMode: PdfMcqMode;
  /** Only used when mcqMode is `override`. */
  showAnswers: boolean;
  /** Only used when mcqMode is `override`. */
  showNotes: boolean;
}

const PRINT_CSS = `
@page { size: A4; margin: 16mm 14mm; }

#quillio-print-root {
  position: fixed;
  top: 0;
  left: -10000px;
  width: 800px;
  pointer-events: none;

  color-scheme: light;
  --bg: #ffffff;
  --bg-secondary: #f7f7f5;
  --bg-elevated: #ffffff;
  --text: #37352f;
  --text-secondary: rgba(55, 53, 47, 0.65);
  --text-tertiary: rgba(55, 53, 47, 0.45);
  --border: rgba(55, 53, 47, 0.09);
  --border-strong: rgba(55, 53, 47, 0.16);
  --hover: rgba(55, 53, 47, 0.055);
  --hover-strong: rgba(55, 53, 47, 0.09);
  --accent: #2383e2;
  --accent-soft: rgba(35, 131, 226, 0.1);
  --danger: #d44c47;
  --danger-soft: #fdecec;
  --success: #2f7d4f;
  --code-bg: #f7f6f3;
  --callout-gray: #f1f1ef;
  --callout-brown: #f4eeee;
  --callout-orange: #fbecdd;
  --callout-yellow: #fbf3db;
  --callout-green: #edf3ec;
  --callout-blue: #e7f3f8;
  --callout-purple: #f6f3f9;
  --callout-pink: #faf1f5;
  --callout-red: #fdebec;
}

@media print {
html,
body {
  height: auto !important;
  overflow: visible !important;
  background: #fff !important;
}

body {
  margin: 0 !important;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}

body > *:not(#quillio-print-root) {
  display: none !important;
}

#quillio-print-root {
  position: static !important;
  top: auto !important;
  left: auto !important;
  width: auto !important;
  pointer-events: auto !important;
}

.print-doc {
  max-width: 760px;
  margin: 0 auto;
  color: var(--text);
}

.print-doc .page-content {
  max-width: none;
  padding: 0 !important;
  font-size: 15px;
}

.print-header {
  margin: 0 0 22px;
}

.print-icon {
  margin-bottom: 4px;
  font-size: 40px;
  line-height: 1.1;
}

.print-icon img {
  width: 48px;
  height: 48px;
  object-fit: cover;
  border-radius: 8px;
}

.print-title {
  margin: 0;
  font-size: 32px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: -0.02em;
}

.print-content .block-image,
.print-content .mcq-card,
.print-content .block-code,
.print-content .block-columns,
.print-content .block-equation,
.print-content .block-list-row,
.print-content .block-quote,
.print-content .block-callout,
.print-content .block-toggle {
  break-inside: avoid;
}

.print-content .block-row {
  orphans: 3;
  widows: 3;
}

.print-content h1,
.print-content h2,
.print-content h3,
.print-content h4 {
  break-after: avoid;
}

.print-content .block-editable {
  padding-top: 2px;
  padding-bottom: 2px;
}

.print-content .block-editable:empty::before {
  display: none;
}

.print-content .block-columns.columns-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
}
.print-content .block-columns.columns-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
}
.print-content .block-columns.columns-4 {
  grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
}
.print-content .block-columns.columns-5 {
  grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
}

.print-content .block-code {
  padding: 10px 12px;
}

.print-content .block-code pre {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 0.86em;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.print-content .block-equation {
  padding: 6px 0;
  overflow: visible;
}

.print-image-caption {
  margin-top: 4px;
  color: var(--text-tertiary);
  font-size: 0.8em;
  text-align: center;
}

.print-page-link {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 2px;
}

.print-page-link img {
  width: 18px;
  height: 18px;
  object-fit: cover;
  border-radius: 4px;
}

.print-todo {
  flex: 0 0 24px;
  padding-top: 2px;
  font-size: 15px;
  line-height: 1.5;
  text-align: center;
}

.print-content .mcq-card {
  box-shadow: none;
  background: #fff;
}

.print-content .mcq-stem-text {
  font-size: 0.95em;
  color: var(--text-secondary);
}

.print-content .mcq-question-text {
  font-size: 1em;
  font-weight: 500;
}

.print-content .mcq-option-text {
  font-size: 1em;
}

.print-content .mcq-note-text {
  font-size: 0.95em;
}

.print-content .mcq-field-label {
  min-width: 0;
  padding-top: 3px;
}

.print-content .mcq-option-mark {
  cursor: default;
}

/* Keep the option letter readable even if background graphics are disabled. */
.print-content .mcq-option.is-picked .mcq-option-mark {
  background: var(--accent-soft);
  color: var(--accent);
}

.print-content .mcq-option.is-correct .mcq-option-mark {
  background: var(--callout-green);
  color: var(--success);
}

.print-content .mcq-option.is-wrong .mcq-option-mark {
  background: var(--danger-soft);
  color: var(--danger);
}

.mcq-print-summary {
  margin-top: 9px;
  padding-top: 7px;
  border-top: 1px dashed var(--border-strong);
  color: var(--text-secondary);
  font-size: 0.85em;
}

.print-db {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85em;
}

.print-db th,
.print-db td {
  padding: 6px 8px;
  border: 1px solid var(--border-strong);
  text-align: left;
  vertical-align: top;
  overflow-wrap: break-word;
}

.print-db th {
  background: var(--bg-secondary);
  font-weight: 600;
}

.print-db-empty {
  margin: 0;
  color: var(--text-secondary);
}
}
`;

function absoluteUrl(src: string) {
  if (!src) return '';
  try {
    return new URL(src, window.location.href).href;
  } catch {
    return src;
  }
}

function iconHtml(icon: string | null | undefined) {
  if (!icon) return '';
  if (/^(https?:|\/uploads\/|data:)/i.test(icon)) {
    return `<img src="${escapeHtml(absoluteUrl(icon))}" alt="">`;
  }
  return `<span>${escapeHtml(icon)}</span>`;
}

function hasText(html: string | undefined) {
  return stripHtml(html || '').length > 0;
}

/** Rewrites relative media/link URLs so they still resolve inside the print iframe. */
function richHtml(html: string | undefined) {
  const source = html || '';
  if (!source) return '';
  const decode = (value: string) =>
    value
      .replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'");
  const resolve = (value: string) => {
    if (!value || /^(https?:|data:|mailto:|#|\/\/)/i.test(value)) return value;
    return absoluteUrl(value);
  };
  return source
    .replace(/\bsrc="([^"]*)"/gi, (_match, src: string) => `src="${escapeHtml(resolve(decode(src)))}"`)
    .replace(/\bhref="([^"]*)"/gi, (_match, href: string) => `href="${escapeHtml(resolve(decode(href)))}"`);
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

function row(block: Block, inner: string, extraClass = '') {
  const indent = (block.indent || 0) * 24;
  return `<div class="block-row block-${block.type} ${extraClass}" style="padding-left:${indent}px"><div class="block-content">${inner}</div></div>`;
}

function textRow(block: Block, className = '') {
  const color = block.props.color ? ` text-color-${block.props.color}` : '';
  return row(
    block,
    `<div class="block-editable${color}${className ? ` ${className}` : ''}">${richHtml(block.html)}</div>`
  );
}

function renderMcq(block: Block, options: PdfExportOptions) {
  const props = block.props || {};
  const items = Array.isArray(props.options) ? props.options : [];
  const correctIds = new Set(
    Array.isArray(props.correct) ? props.correct : props.answer ? [props.answer] : []
  );
  const wrongIds = new Set(Array.isArray(props.wrong) ? props.wrong : []);
  const firstPick = props.firstPick || '';
  const showAnswers = options.mcqMode === 'current' ? props.showAnswer === true : options.showAnswers;
  const showNotes = options.mcqMode === 'current' ? props.noteHidden !== true : options.showNotes;

  const parts: string[] = [];
  if (hasText(props.stem)) {
    parts.push(
      `<div class="mcq-stem"><div class="mcq-editable mcq-stem-text">${richHtml(props.stem)}</div></div>`
    );
  }
  if (hasText(block.html)) {
    parts.push(`<div class="mcq-editable mcq-question-text">${richHtml(block.html)}</div>`);
  }

  const optionRows = items.map((option, index) => {
    const letter = mcqOptionLetter(index);
    const isCorrect = showAnswers && correctIds.has(option.id);
    const isPicked = showAnswers && firstPick === option.id;
    const isWrong =
      showAnswers &&
      (wrongIds.has(option.id) ||
        (isPicked && correctIds.size > 0 && !correctIds.has(option.id)));
    const classes = ['mcq-option', isPicked && 'is-picked', isCorrect && 'is-correct', isWrong && 'is-wrong']
      .filter(Boolean)
      .join(' ');
    return `<div class="${classes}"><span class="mcq-option-mark">${letter}</span><div class="mcq-editable mcq-option-text">${richHtml(option.html)}</div></div>`;
  });
  parts.push(`<div class="mcq-options">${optionRows.join('')}</div>`);

  if (showAnswers) {
    const correctLetters = items
      .map((option, index) => (correctIds.has(option.id) ? mcqOptionLetter(index) : ''))
      .filter(Boolean);
    const wrongLetters = items
      .map((option, index) => (wrongIds.has(option.id) ? mcqOptionLetter(index) : ''))
      .filter(Boolean);
    const firstIndex = items.findIndex((option) => option.id === firstPick);
    const summary: string[] = [];
    if (correctLetters.length) summary.push(`Answer: ${correctLetters.join(', ')}`);
    if (wrongLetters.length) summary.push(`Wrong: ${wrongLetters.join(', ')}`);
    if (
      firstIndex >= 0 &&
      !correctIds.has(firstPick) &&
      firstPick !== props.answer
    ) {
      summary.push(`First pick: ${mcqOptionLetter(firstIndex)}`);
    }
    if (summary.length) {
      parts.push(`<div class="mcq-print-summary">${summary.join(' · ')}</div>`);
    }
  }

  if (showNotes && hasText(props.note)) {
    parts.push(
      `<div class="mcq-note"><span class="mcq-field-label">Notes</span><div class="mcq-editable mcq-note-text">${richHtml(props.note)}</div></div>`
    );
  }

  return row(block, `<div class="mcq-card print-mcq">${parts.join('')}</div>`);
}

function formatDbValue(prop: DbProp, value: unknown) {
  if (value == null || value === '') return '';
  if (prop.type === 'checkbox') return value ? 'Yes' : 'No';
  if (prop.type === 'multi_select') {
    return Array.isArray(value) ? value.map(String).join(', ') : String(value);
  }
  if (prop.type === 'date') return String(value).slice(0, 10);
  return String(value);
}

function renderDatabase(database: Database | undefined) {
  if (!database) return '';
  if (!database.props.length) {
    return `<ul>${database.rows.map((item) => `<li>${escapeHtml(item.title || 'Untitled')}</li>`).join('')}</ul>`;
  }
  const head = `<tr><th>Title</th>${database.props.map((prop) => `<th>${escapeHtml(prop.name)}</th>`).join('')}</tr>`;
  const body = database.rows
    .map(
      (item) =>
        `<tr><td>${escapeHtml(item.title || 'Untitled')}</td>${database.props
          .map((prop) => `<td>${escapeHtml(formatDbValue(prop, item.props?.[prop.id]))}</td>`)
          .join('')}</tr>`
    )
    .join('');
  return `<table class="print-db"><thead>${head}</thead><tbody>${body}</tbody></table>`;
}

function renderBlock(
  block: Block,
  blocks: Block[],
  index: number,
  options: PdfExportOptions,
  pageMap: Map<string, Page>
) {
  switch (block.type) {
    case 'divider':
      return row(block, '<div class="block-divider-wrap"><hr></div>');

    case 'image': {
      const src = block.props.src || '';
      if (!src) return '';
      const caption = block.props.caption || '';
      return row(
        block,
        `<figure class="block-image"><img src="${escapeHtml(absoluteUrl(src))}" alt="${escapeHtml(caption)}">${
          caption ? `<figcaption class="print-image-caption">${escapeHtml(caption)}</figcaption>` : ''
        }</figure>`
      );
    }

    case 'page': {
      const linked = pageMap.get(block.props.pageId || '');
      if (!linked) return '';
      return row(
        block,
        `<div class="print-page-link">${iconHtml(linked.icon)}<span>${escapeHtml(
          linked.title?.trim() || 'Untitled'
        )}</span></div>`
      );
    }

    case 'code': {
      const code = stripHtmlPreserveLineBreaks(block.html);
      if (!code.trim()) return '';
      const language = block.props.language && block.props.language !== 'plain text'
        ? `<div class="print-code-language">${escapeHtml(block.props.language)}</div>`
        : '';
      return row(
        block,
        `<div class="block-code">${language}<pre><code>${escapeHtml(code)}</code></pre></div>`
      );
    }

    case 'callout': {
      if (!hasText(block.html)) return '';
      const color = block.props.color || 'gray';
      return row(
        block,
        `<div class="block-callout callout-color-${escapeHtml(color)}"><span class="callout-emoji">${escapeHtml(
          block.props.emoji || '💡'
        )}</span><div class="block-editable callout-text">${richHtml(block.html)}</div></div>`
      );
    }

    case 'quote':
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-quote"><div class="block-editable${
          block.props.color ? ` text-color-${block.props.color}` : ''
        }">${richHtml(block.html)}</div></div>`
      );

    case 'todo': {
      if (!hasText(block.html)) return '';
      const checked = block.props.checked === true;
      return row(
        block,
        `<div class="block-list-row"><span class="print-todo">${checked ? '☑' : '☐'}</span><div class="block-editable${
          checked ? ' todo-done' : ''
        }${block.props.color ? ` text-color-${block.props.color}` : ''}">${richHtml(block.html)}</div></div>`
      );
    }

    case 'bulleted':
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-list-row"><span class="block-bullet">•</span><div class="block-editable${
          block.props.color ? ` text-color-${block.props.color}` : ''
        }">${richHtml(block.html)}</div></div>`
      );

    case 'numbered':
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-list-row"><span class="block-number">${listNumber(blocks, index)}.</span><div class="block-editable${
          block.props.color ? ` text-color-${block.props.color}` : ''
        }">${richHtml(block.html)}</div></div>`
      );

    case 'toggle':
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-toggle"><span class="toggle-arrow expanded">▸</span><div class="block-editable">${richHtml(block.html)}</div></div>`
      );

    case 'toggle_h1':
    case 'toggle_h2':
    case 'toggle_h3':
    case 'toggle_h4': {
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-toggle toggle-heading"><span class="toggle-arrow expanded">▸</span><div class="block-editable${
          block.props.color ? ` text-color-${block.props.color}` : ''
        }">${richHtml(block.html)}</div></div>`
      );
    }

    case 'equation': {
      const tex = block.props.tex || '';
      if (!tex.trim()) return '';
      let html = '';
      try {
        html = katex.renderToString(tex, {
          displayMode: true,
          throwOnError: false,
          strict: false,
        });
      } catch {
        html = escapeHtml(tex);
      }
      return row(block, `<div class="block-equation">${html}</div>`);
    }

    case 'columns': {
      const cells = Array.isArray(block.props.cells) ? block.props.cells : [];
      const count = Math.max(2, Math.min(5, block.props.columns || cells.length || 2));
      if (!cells.some((cell) => hasText(cell))) return '';
      return row(
        block,
        `<div class="block-columns columns-${count}" style="grid-template-columns:repeat(${count}, minmax(0, 1fr)) !important">${cells
          .map((cell) => `<div class="column-cell">${richHtml(cell)}</div>`)
          .join('')}</div>`
      );
    }

    case 'synced':
      if (!hasText(block.html)) return '';
      return row(
        block,
        `<div class="block-synced"><div class="block-editable">${richHtml(block.html)}</div></div>`
      );

    case 'mcq':
      return renderMcq(block, options);

    default:
      if (!hasText(block.html)) return '';
      return textRow(block);
  }
}

function buildContent(
  page: Page,
  blocks: Block[],
  database: Database | undefined,
  options: PdfExportOptions,
  pages: Page[]
) {
  const pageMap = new Map(pages.map((item) => [item.id, item]));
  const content =
    page.type === 'database'
      ? renderDatabase(database)
      : blocks
          .map((block, index) => renderBlock(block, blocks, index, options, pageMap))
          .filter(Boolean)
          .join('\n');

  const fontClass =
    page.settings?.font === 'serif'
      ? 'font-serif'
      : page.settings?.font === 'mono'
        ? 'font-mono'
        : '';

  return `<div class="print-doc ${fontClass}">
  <header class="print-header">
    ${page.icon ? `<div class="print-icon">${iconHtml(page.icon)}</div>` : ''}
    <h1 class="print-title">${escapeHtml(page.title?.trim() || 'Untitled')}</h1>
  </header>
  <div class="page-content print-content">${content}</div>
</div>`;
}

function waitForAssets(root: HTMLElement) {
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const images = Array.from(root.querySelectorAll('img'));
    let pending = images.length;
    if (!pending) finish();
    else {
      const done = () => {
        pending -= 1;
        if (pending <= 0) finish();
      };
      for (const image of images) {
        if (image.complete) done();
        else {
          image.addEventListener('load', done, { once: true });
          image.addEventListener('error', done, { once: true });
        }
      }
    }
    if (document.fonts?.ready) document.fonts.ready.catch(() => undefined);
    window.setTimeout(finish, 3000);
  });
}

/**
 * Renders the page into a temporary print-only element and opens the browser
 * print dialog. The user picks "Save as PDF" there; this avoids shipping a PDF
 * library and keeps text selectable and Chinese fonts intact.
 */
export function printPageAsPdf(
  page: Page,
  blocks: Block[],
  database: Database | undefined,
  options: PdfExportOptions,
  pages: Page[]
) {
  // Clean up a previous export that never fired `afterprint`.
  document.getElementById('quillio-print-root')?.remove();
  document.getElementById('quillio-print-style')?.remove();

  const style = document.createElement('style');
  style.id = 'quillio-print-style';
  style.textContent = PRINT_CSS;

  const root = document.createElement('div');
  root.id = 'quillio-print-root';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML = buildContent(page, blocks, database, options, pages);

  document.head.appendChild(style);
  document.body.appendChild(root);

  // Print on a white page even when the workspace is in dark mode. Dark-mode
  // rules are keyed off the root element, so switch it for the duration.
  const htmlEl = document.documentElement;
  const previousTheme = htmlEl.getAttribute('data-theme');
  htmlEl.setAttribute('data-theme', 'light');

  // Chrome/Electron use the document title as the default "Save as PDF" name.
  const previousTitle = document.title;
  document.title = page.title?.trim() || 'Untitled';

  const cleanup = () => {
    root.remove();
    style.remove();
    document.title = previousTitle;
    if (htmlEl.getAttribute('data-theme') === 'light') {
      if (previousTheme == null) htmlEl.removeAttribute('data-theme');
      else htmlEl.setAttribute('data-theme', previousTheme);
    }
  };
  window.addEventListener('afterprint', cleanup, { once: true });
  window.setTimeout(cleanup, 300_000);

  void waitForAssets(root).then(() => {
    try {
      window.print();
    } catch {
      cleanup();
    }
  });
}
