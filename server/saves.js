import { createHash } from 'node:crypto';

export function revision(blocks) {
  return createHash('sha256').update(JSON.stringify(blocks)).digest('hex');
}

export function validateSnapshot(blocks) {
  if (!Array.isArray(blocks) || !blocks.length) return 'A complete page is required.';
  if (blocks.length > 5000) return 'This page exceeds 5,000 blocks. Split it before saving.';
  const ids = new Set();
  for (const block of blocks) {
    if (!block || typeof block.id !== 'string' || !block.id || block.id.length > 64 ||
        ids.has(block.id) || typeof block.html !== 'string') return 'Invalid or duplicate block.';
    ids.add(block.id);
    const props = block.props ?? {};
    if (block.html.length > 200000) return 'A block exceeds 200,000 HTML characters.';
    if (block.type === 'columns' && Array.isArray(props.cells) &&
        (props.cells.length > Math.min(5, props.columns ?? 2) || props.cells.some(cell => cell?.length > 200000))) {
      return 'Column contents exceed the page limits.';
    }
    if (block.type === 'mcq' && (props.stem?.length > 20000 || props.note?.length > 20000 ||
        (Array.isArray(props.options) && (props.options.length > 8 || props.options.some(o => o?.html?.length > 5000))))) {
      return 'A question exceeds the stem, note or option limit.';
    }
    if (block.type === 'equation' && props.tex?.length > 20000) return 'Equation exceeds 20,000 characters.';
    if (block.type === 'image' && (props.src?.length > 4000 || props.caption?.length > 500)) {
      return 'Image URL or caption is too long.';
    }
  }
}
