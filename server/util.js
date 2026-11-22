import sanitizeHtml from 'sanitize-html';

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);

const ALLOWED_BLOCK_TYPES = new Set([
  'paragraph',
  'h1',
  'h2',
  'h3',
  'h4',
  'bulleted',
  'numbered',
  'todo',
  'toggle',
  'toggle_h1',
  'toggle_h2',
  'toggle_h3',
  'toggle_h4',
  'quote',
  'callout',
  'code',
  'equation',
  'synced',
  'columns',
  'divider',
  'image',
  'page',
  'database',
  'mcq',
]);

const SANITIZE_OPTIONS = {
  allowedTags: ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'code', 'a', 'br', 'mark'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: {
    a: (tagName, attribs) => ({
      tagName: 'a',
      attribs: {
        href: attribs.href || '#',
        target: '_blank',
        rel: 'noopener noreferrer',
      },
    }),
  },
  disallowedTagsMode: 'discard',
};

// MCQ fields are rich text and may contain inline images alongside text.
const RICH_SANITIZE_OPTIONS = {
  ...SANITIZE_OPTIONS,
  allowedTags: [...SANITIZE_OPTIONS.allowedTags, 'img'],
  allowedAttributes: {
    ...SANITIZE_OPTIONS.allowedAttributes,
    img: ['src', 'alt'],
  },
};

export function cleanHtml(html) {
  if (typeof html !== 'string') return '';
  return sanitizeHtml(html.slice(0, 200_000), SANITIZE_OPTIONS);
}

export function cleanRichHtml(html) {
  if (typeof html !== 'string') return '';
  return sanitizeHtml(html.slice(0, 200_000), RICH_SANITIZE_OPTIONS).replace(
    /<img\b(?![^>]*\bsrc=)[^>]*>/gi,
    ''
  );
}

export function safeJson(value, fallback) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function sanitizeBlocks(input) {
  if (!Array.isArray(input)) return [];
  const blocks = [];
  for (const raw of input.slice(0, 5000)) {
    if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') continue;
    const type = ALLOWED_BLOCK_TYPES.has(raw.type) ? raw.type : 'paragraph';
    const props = raw.props && typeof raw.props === 'object' ? raw.props : {};
    blocks.push({
      id: String(raw.id).slice(0, 64),
      type,
      html:
        type === 'divider' || type === 'image' || type === 'page' || type === 'equation' || type === 'columns'
          ? ''
          : type === 'mcq'
            ? cleanRichHtml(raw.html || '')
            : cleanHtml(raw.html || ''),
      props: sanitizeProps(type, props),
      indent: Math.max(0, Math.min(8, Number(raw.indent) || 0)),
    });
  }
  return blocks;
}

function sanitizeProps(type, props) {
  const out = {};
  const str = (value, max = 2000) =>
    typeof value === 'string' ? value.slice(0, max) : undefined;

  if (type === 'todo') out.checked = !!props.checked;
  if (type === 'toggle' || type.startsWith('toggle_h')) out.collapsed = !!props.collapsed;
  if (type === 'code') out.language = str(props.language, 40) || 'plain text';
  if (type === 'callout') {
    out.emoji = str(props.emoji, 16) || '💡';
    out.color = str(props.color, 24) || 'gray';
  }
  if (type === 'image') {
    out.src = str(props.src, 4000) || '';
    out.caption = str(props.caption, 500) || '';
  }
  if (type === 'page') out.pageId = str(props.pageId, 64) || '';
  if (type === 'equation') out.tex = str(props.tex, 20000) || '';
  if (type === 'synced') out.syncId = str(props.syncId, 64) || '';
  if (type === 'columns') {
    const count = Math.max(2, Math.min(5, Number(props.columns) || 2));
    const cells = Array.isArray(props.cells) ? props.cells.slice(0, count) : [];
    out.columns = count;
    out.cells = Array.from({ length: count }, (_, index) => cleanHtml(cells[index] || ''));
  }
  if (type === 'paragraph' || type === 'quote' || type === 'callout') {
    const color = str(props.color, 24);
    if (color) out.color = color;
  }
  if (
    type === 'numbered' ||
    type === 'bulleted' ||
    type === 'h1' ||
    type === 'h2' ||
    type === 'h3' ||
    type === 'h4' ||
    type.startsWith('toggle_h')
  ) {
    const color = str(props.color, 24);
    if (color) out.color = color;
  }
  if (type === 'mcq') {
    out.stem = cleanRichHtml(str(props.stem, 20000) || '');
    out.note = cleanRichHtml(str(props.note, 20000) || '');
    const rawOptions = Array.isArray(props.options) ? props.options.slice(0, 8) : [];
    const options = [];
    const seen = new Set();
    for (const option of rawOptions) {
      if (!option || typeof option !== 'object') continue;
      let id = str(option.id, 64);
      if (!id || seen.has(id)) id = uid();
      seen.add(id);
      options.push({ id, html: cleanRichHtml(str(option.html, 5000) || '') });
    }
    while (options.length < 2) options.push({ id: uid(), html: '' });
    out.options = options;
    const optionIds = new Set(options.map((option) => option.id));
    const firstPick = str(props.firstPick, 64);
    const correct = [];
    const wrong = [];
    for (const raw of Array.isArray(props.correct) ? props.correct : []) {
      const id = str(raw, 64);
      if (id && optionIds.has(id) && !correct.includes(id)) correct.push(id);
    }
    // Older blocks stored one correct answer in `answer`; fold it into `correct`.
    // Only do this when the block has no `correct` field at all, so clearing every
    // mark in the editor is not undone on the next save.
    const legacyAnswer = str(props.answer, 64);
    if (!Array.isArray(props.correct) && legacyAnswer && optionIds.has(legacyAnswer)) {
      correct.push(legacyAnswer);
    }
    for (const raw of Array.isArray(props.wrong) ? props.wrong : []) {
      const id = str(raw, 64);
      if (id && optionIds.has(id) && !correct.includes(id) && !wrong.includes(id)) {
        wrong.push(id);
      }
    }
    out.correct = correct;
    out.wrong = wrong;
    out.firstPick = firstPick && optionIds.has(firstPick) ? firstPick : '';
    out.showAnswer = props.showAnswer === true;
    out.noteHidden = props.noteHidden === true;
  }
  return out;
}

export function escapeHtml(text = '') {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function htmlToText(html = '') {
  return sanitizeHtml(String(html).replace(/<br\s*\/?>/gi, '\n'), {
    allowedTags: [],
    allowedAttributes: {},
  })
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .trim();
}

/** Flattens a block into searchable plain text, including props-only content. */
export function blockSearchText(block) {
  if (!block) return '';
  const props = block.props || {};
  if (block.type === 'mcq') {
    return [
      props.stem,
      block.html,
      ...(Array.isArray(props.options) ? props.options.map((option) => option.html) : []),
      props.note,
    ]
      .map((html) => htmlToText(html || ''))
      .filter(Boolean)
      .join(' ');
  }
  if (block.type === 'image') {
    return [props.caption, props.src]
      .map((value) => htmlToText(value || ''))
      .filter(Boolean)
      .join(' ');
  }
  if (block.type === 'equation') return htmlToText(props.tex || '');
  if (block.type === 'columns') {
    return (Array.isArray(props.cells) ? props.cells : [])
      .map((cell) => htmlToText(cell || ''))
      .filter(Boolean)
      .join(' ');
  }
  return htmlToText(block.html);
}

/** Minimal HTML → Markdown for inline content. */
export function htmlToMarkdown(html = '') {
  let out = String(html);
  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<(strong|b)>(.*?)<\/\1>/gis, '**$2**');
  out = out.replace(/<(em|i)>(.*?)<\/\1>/gis, '*$2*');
  out = out.replace(/<(s|strike|del)>(.*?)<\/\1>/gis, '~~$2~~');
  out = out.replace(/<code>(.*?)<\/code>/gis, '`$1`');
  out = out.replace(/<mark>(.*?)<\/mark>/gis, '==$1==');
  out = out.replace(/<img\b[^>]*>/gi, (tag) => {
    const src = tag.match(/\bsrc="([^"]*)"/i)?.[1] || '';
    const alt = tag.match(/\balt="([^"]*)"/i)?.[1] || '';
    return src ? `![${alt}](${src})` : '';
  });
  out = out.replace(/<a[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gis, '[$2]($1)');
  out = out.replace(/<[^>]+>/g, '');
  out = out
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
  return out;
}

export function blocksToMarkdown(page, blocks, database) {
  const lines = [];
  if (page.icon && !page.icon.startsWith('http')) lines.push(`# ${page.icon} ${page.title || 'Untitled'}`);
  else lines.push(`# ${page.title || 'Untitled'}`);
  lines.push('');

  if (page.type === 'database' && database) {
    if (database.props.length) {
      lines.push(`| Title | ${database.props.map((p) => p.name).join(' | ')} |`);
      lines.push(`| --- | ${database.props.map(() => '---').join(' | ')} |`);
      for (const row of database.rows) {
        const cells = database.props.map((prop) => formatDbValue(prop, row.props?.[prop.id]));
        lines.push(`| ${row.title || 'Untitled'} | ${cells.join(' | ')} |`);
      }
    } else {
      for (const row of database.rows) lines.push(`- ${row.title || 'Untitled'}`);
    }
    return lines.join('\n') + '\n';
  }

  for (const block of blocks) {
    const text = htmlToMarkdown(block.html);
    const indent = '  '.repeat(block.indent || 0);
    switch (block.type) {
      case 'h1':
        lines.push(`# ${text}`);
        break;
      case 'h2':
        lines.push(`## ${text}`);
        break;
      case 'h3':
        lines.push(`### ${text}`);
        break;
      case 'h4':
        lines.push(`#### ${text}`);
        break;
      case 'toggle_h1':
        lines.push(`# ${text}`);
        break;
      case 'toggle_h2':
        lines.push(`## ${text}`);
        break;
      case 'toggle_h3':
        lines.push(`### ${text}`);
        break;
      case 'toggle_h4':
        lines.push(`#### ${text}`);
        break;
      case 'bulleted':
        lines.push(`${indent}- ${text}`);
        break;
      case 'numbered':
        lines.push(`${indent}1. ${text}`);
        break;
      case 'todo':
        lines.push(`${indent}- [${block.props?.checked ? 'x' : ' '}] ${text}`);
        break;
      case 'toggle':
        lines.push(`${indent}▸ ${text}`);
        break;
      case 'quote':
        lines.push(`> ${text}`);
        break;
      case 'callout':
        lines.push(`> ${block.props?.emoji || '💡'} ${text}`);
        break;
      case 'equation':
        lines.push('$$');
        lines.push(block.props?.tex || '');
        lines.push('$$');
        break;
      case 'columns': {
        const cells = (block.props?.cells || []).map((cell) => htmlToMarkdown(cell)).filter(Boolean);
        if (cells.length) lines.push(cells.join(' | '));
        break;
      }
      case 'mcq': {
        const props = block.props || {};
        const options = Array.isArray(props.options) ? props.options : [];
        const stem = htmlToMarkdown(props.stem || '');
        const question = htmlToMarkdown(block.html);
        if (stem) {
          lines.push(`> ${stem}`);
          lines.push('');
        }
        if (question) lines.push(question);
        options.forEach((option, index) => {
          lines.push(`- ${mcqOptionLetter(index)}. ${htmlToMarkdown(option.html || '')}`);
        });
        const correctIds = new Set(
          Array.isArray(props.correct)
            ? props.correct
            : props.answer
              ? [props.answer]
              : []
        );
        const wrongIds = new Set(Array.isArray(props.wrong) ? props.wrong : []);
        const answerIndex = options.findIndex((option) => option.id === props.answer);
        const firstIndex = options.findIndex((option) => option.id === props.firstPick);
        const correctIndices = options
          .map((option, index) => (correctIds.has(option.id) ? index : -1))
          .filter((index) => index >= 0);
        const wrongIndices = options
          .map((option, index) => (wrongIds.has(option.id) ? index : -1))
          .filter((index) => index >= 0);
        if (correctIndices.length) {
          lines.push('');
          lines.push(
            `**Answer: ${correctIndices.map((index) => mcqOptionLetter(index)).join(', ')}**`
          );
        } else if (answerIndex >= 0) {
          lines.push('');
          lines.push(`**Answer: ${mcqOptionLetter(answerIndex)}**`);
        }
        if (wrongIndices.length) {
          lines.push(`Wrong: ${wrongIndices.map((index) => mcqOptionLetter(index)).join(', ')}`);
        }
        if (firstIndex >= 0 && !correctIndices.includes(firstIndex) && firstIndex !== answerIndex) {
          lines.push(`First pick: ${mcqOptionLetter(firstIndex)}`);
        }
        const note = htmlToMarkdown(props.note || '');
        if (note) {
          lines.push('');
          lines.push(`> Notes: ${note}`);
        }
        break;
      }
      case 'code':
        lines.push('```' + (block.props?.language && block.props.language !== 'plain text' ? block.props.language : ''));
        lines.push(htmlToText(block.html));
        lines.push('```');
        break;
      case 'divider':
        lines.push('---');
        break;
      case 'image':
        lines.push(`![${block.props?.caption || ''}](${block.props?.src || ''})`);
        break;
      case 'page':
        lines.push(`- 📄 ${text || 'Subpage'}`);
        break;
      default:
        lines.push(text);
    }
    lines.push('');
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

function mcqOptionLetter(index) {
  return String.fromCharCode(65 + index);
}

function formatDbValue(prop, value) {
  if (value == null || value === '') return '';
  if (prop.type === 'checkbox') return value ? 'Yes' : 'No';
  if (prop.type === 'multi_select') return Array.isArray(value) ? value.join(', ') : String(value);
  if (prop.type === 'date') return String(value).slice(0, 10);
  return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}
