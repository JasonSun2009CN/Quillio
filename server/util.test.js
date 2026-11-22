import assert from 'node:assert/strict';
import test from 'node:test';
import {
  blockSearchText,
  blocksToMarkdown,
  cleanHtml,
  cleanRichHtml,
  escapeHtml,
  htmlToMarkdown,
  htmlToText,
  sanitizeBlocks,
  uid,
} from './util.js';

test('uid returns 20 url-safe characters', () => {
  const id = uid();
  assert.match(id, /^[a-z0-9]{20}$/);
  assert.notEqual(id, uid());
});

test('cleanHtml strips scripts, event handlers, and unsafe urls', () => {
  const dirty = `
    <p onclick="alert(1)">Hello <strong>world</strong></p>
    <script>alert(1)</script>
    <img src=x onerror="alert(1)">
    <a href="javascript:alert(1)">bad</a>
    <a href="https://example.com">good</a>
  `;
  const clean = cleanHtml(dirty);
  assert.ok(!clean.includes('script'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('javascript:'));
  assert.ok(clean.includes('<strong>world</strong>'));
  assert.ok(clean.includes('https://example.com'));
  assert.ok(clean.includes('rel="noopener noreferrer"'));
});

test('cleanHtml tolerates non-strings and caps length', () => {
  assert.equal(cleanHtml(null), '');
  assert.equal(cleanHtml(42), '');
  assert.ok(cleanHtml('a'.repeat(300_000)).length <= 200_000);
});

test('sanitizeBlocks normalizes types, indentation, and props', () => {
  const blocks = sanitizeBlocks([
    { id: 'a', type: 'h2', html: '<b>Title</b>', indent: 99 },
    { id: 'b', type: 'evil', html: 'text', indent: -4 },
    { id: 'c', type: 'todo', html: '', props: { checked: 1, extra: 'nope' } },
    { id: 'd', type: 'image', html: '<b>x</b>', props: { src: 'https://x.test/a.png', caption: 'Hi' } },
    { id: 'e', type: 'divider', html: '<b>x</b>' },
    { id: 'f', type: 'callout', html: 'note', props: { emoji: '💡', color: 'blue' } },
    { type: 'paragraph', html: 'no id' },
    null,
    'nope',
  ]);

  assert.equal(blocks.length, 6);
  const [heading, fallback, todo, image, divider, callout] = blocks;
  assert.equal(heading.type, 'h2');
  assert.equal(heading.indent, 8);
  assert.equal(fallback.type, 'paragraph');
  assert.equal(fallback.indent, 0);
  assert.equal(todo.props.checked, true);
  assert.equal(todo.props.extra, undefined);
  assert.equal(image.html, '');
  assert.equal(image.props.caption, 'Hi');
  assert.equal(divider.html, '');
  assert.deepEqual(divider.props, {});
  assert.equal(callout.props.color, 'blue');
});

test('escapeHtml and htmlToText round-trip common entities', () => {
  assert.equal(escapeHtml('a < b & "c"'), 'a &lt; b &amp; &quot;c&quot;');
  assert.equal(htmlToText('<b>Hello</b> &amp; <i>bye</i>'), 'Hello & bye');
  assert.equal(htmlToText('<script>alert(1)</script>safe'), 'safe');
});

test('htmlToMarkdown converts inline formatting', () => {
  assert.equal(htmlToMarkdown('<b>bold</b> and <i>it</i>'), '**bold** and *it*');
  assert.equal(htmlToMarkdown('<s>gone</s>'), '~~gone~~');
  assert.equal(htmlToMarkdown('<code>x</code>'), '`x`');
  assert.equal(htmlToMarkdown('<a href="https://a.test">link</a>'), '[link](https://a.test)');
});

test('sanitizeBlocks supports headings, toggles, equations, synced blocks, and columns', () => {
  const blocks = sanitizeBlocks([
    { id: 'h4', type: 'h4', html: 'Small' },
    { id: 'th1', type: 'toggle_h1', html: 'Toggle', props: { collapsed: 1 } },
    { id: 'eq', type: 'equation', html: '<b>x</b>', props: { tex: 'E = mc^2' } },
    { id: 'sync', type: 'synced', html: '<b>Shared</b>', props: { syncId: 'sync-1' } },
    {
      id: 'cols',
      type: 'columns',
      html: '<b>ignored</b>',
      props: { columns: 9, cells: ['<b>left</b>', 'right', '<script>x</script>'] },
    },
  ]);

  assert.equal(blocks[0].type, 'h4');
  assert.equal(blocks[1].props.collapsed, true);
  assert.equal(blocks[2].html, '');
  assert.equal(blocks[2].props.tex, 'E = mc^2');
  assert.equal(blocks[3].html, '<b>Shared</b>');
  assert.equal(blocks[3].props.syncId, 'sync-1');
  assert.equal(blocks[4].html, '');
  assert.equal(blocks[4].props.columns, 5);
  assert.equal(blocks[4].props.cells.length, 5);
  assert.equal(blocks[4].props.cells[0], '<b>left</b>');
  assert.ok(!blocks[4].props.cells[2].includes('script'));
});

test('blocksToMarkdown renders heading 4, toggle headings, equations, and columns', () => {
  const markdown = blocksToMarkdown(
    { title: 'New blocks', type: 'page' },
    [
      { type: 'h4', html: 'Small heading' },
      { type: 'toggle_h2', html: 'Toggle heading', props: { collapsed: false } },
      { type: 'equation', props: { tex: 'a^2 + b^2 = c^2' } },
      { type: 'columns', props: { columns: 2, cells: ['left', 'right'] } },
    ]
  );
  assert.match(markdown, /^#### Small heading$/m);
  assert.match(markdown, /^## Toggle heading$/m);
  assert.match(markdown, /\$\$\na\^2 \+ b\^2 = c\^2\n\$\$/);
  assert.match(markdown, /^left \| right$/m);
});

test('blocksToMarkdown renders pages, lists, code, and databases', () => {
  const markdown = blocksToMarkdown(
    { title: 'Doc', icon: '📄', type: 'page' },
    [
      { type: 'h1', html: 'Heading', indent: 0 },
      { type: 'bulleted', html: 'one', indent: 1 },
      { type: 'todo', html: 'task', indent: 0, props: { checked: true } },
      { type: 'code', html: 'const x = 1;<br>const y = 2;', indent: 0, props: { language: 'js' } },
      { type: 'image', html: '', indent: 0, props: { src: '/uploads/a.png', caption: 'Shot' } },
    ]
  );
  assert.match(markdown, /^# 📄 Doc/);
  assert.match(markdown, /# Heading/);
  assert.match(markdown, /^ {2}- one$/m);
  assert.match(markdown, /- \[x\] task/);
  assert.match(markdown, /```js\nconst x = 1;\nconst y = 2;\n```/);
  assert.match(markdown, /!\[Shot\]\(\/uploads\/a.png\)/);

  const dbMarkdown = blocksToMarkdown(
    { title: 'Books', type: 'database' },
    [],
    {
      props: [{ id: 's', name: 'Status', type: 'select' }],
      rows: [{ title: 'Dune', props: { s: 'Reading' } }],
    }
  );
  assert.match(dbMarkdown, /\| Title \| Status \|/);
  assert.match(dbMarkdown, /\| Dune \| Reading \|/);
});

test('sanitizeBlocks keeps MCQ rich text, images, and valid option references', () => {
  const blocks = sanitizeBlocks([
    {
      id: 'mcq',
      type: 'mcq',
      html: '<b>Question</b><img src="/uploads/q.png" onerror="alert(1)">',
      props: {
        stem: '<i>Stem</i>',
        note: '<script>x</script>Note',
        options: [
          { id: 'a', html: '<b>A</b><img src="/uploads/a.png">' },
          { id: 'b', html: 'B' },
          { id: 'b', html: 'duplicate id' },
        ],
        answer: 'a',
        correct: ['a', 'missing'],
        wrong: ['b', 'a'],
        firstPick: 'missing',
        showAnswer: true,
        noteHidden: true,
      },
    },
  ]);

  const block = blocks[0];
  assert.equal(block.type, 'mcq');
  assert.ok(block.html.includes('<b>Question</b>'));
  assert.ok(block.html.includes('/uploads/q.png'));
  assert.ok(!block.html.includes('onerror'));
  assert.equal(block.props.stem, '<i>Stem</i>');
  assert.equal(block.props.note, 'Note');
  assert.equal(block.props.options.length, 3);
  assert.equal(block.props.options[0].html, '<b>A</b><img src="/uploads/a.png" />');
  assert.notEqual(block.props.options[1].id, block.props.options[2].id);
  assert.deepEqual(block.props.correct, ['a']);
  assert.deepEqual(block.props.wrong, ['b']);
  assert.equal(block.props.firstPick, '');
  assert.equal(block.props.showAnswer, true);
  assert.equal(block.props.noteHidden, true);
});

test('sanitizeBlocks folds the legacy MCQ answer into correct', () => {
  const [block] = sanitizeBlocks([
    {
      id: 'mcq',
      type: 'mcq',
      html: 'Q',
      props: {
        options: [
          { id: 'a', html: 'A' },
          { id: 'b', html: 'B' },
        ],
        answer: 'b',
      },
    },
  ]);
  assert.deepEqual(block.props.correct, ['b']);
  assert.deepEqual(block.props.wrong, []);
  assert.equal(block.props.answer, undefined);
  assert.equal(block.props.noteHidden, false);
});

test('sanitizeBlocks does not resurrect a legacy answer after all marks are cleared', () => {
  const [block] = sanitizeBlocks([
    {
      id: 'mcq',
      type: 'mcq',
      html: 'Q',
      props: {
        options: [
          { id: 'a', html: 'A' },
          { id: 'b', html: 'B' },
        ],
        answer: 'a',
        correct: [],
        wrong: [],
      },
    },
  ]);
  assert.deepEqual(block.props.correct, []);
  assert.deepEqual(block.props.wrong, []);
});

test('sanitizeBlocks keeps multiple correct and wrong MCQ marks', () => {  const [block] = sanitizeBlocks([
    {
      id: 'mcq',
      type: 'mcq',
      html: 'Q',
      props: {
        options: [
          { id: 'a', html: 'A' },
          { id: 'b', html: 'B' },
          { id: 'c', html: 'C' },
        ],
        correct: ['a', 'c', 'c'],
        wrong: ['b'],
      },
    },
  ]);
  assert.deepEqual(block.props.correct, ['a', 'c']);
  assert.deepEqual(block.props.wrong, ['b']);
});

test('sanitizeBlocks pads MCQ blocks to at least two options', () => {
  const [block] = sanitizeBlocks([
    { id: 'mcq', type: 'mcq', html: 'Q', props: { options: [{ id: 'a', html: 'A' }] } },
  ]);
  assert.equal(block.props.options.length, 2);
  assert.equal(block.props.showAnswer, false);
});

test('cleanRichHtml drops images without a usable source', () => {
  assert.equal(
    cleanRichHtml('<img src="javascript:alert(1)"><img><img src="/uploads/ok.png">'),
    '<img src="/uploads/ok.png" />'
  );
});

test('blocksToMarkdown renders MCQ stems, options, answers, wrong marks, first pick, and notes', () => {
  const markdown = blocksToMarkdown(
    { title: 'Quiz', type: 'page' },
    [
      {
        type: 'mcq',
        html: 'What is <b>2 + 2</b>?',
        props: {
          stem: 'Basic arithmetic',
          options: [
            { id: 'a', html: '3' },
            { id: 'b', html: '4' },
            { id: 'c', html: '5' },
          ],
          correct: ['b', 'c'],
          wrong: ['a'],
          firstPick: 'a',
          note: 'Count on your fingers.',
        },
      },
    ]
  );
  assert.match(markdown, /^> Basic arithmetic$/m);
  assert.match(markdown, /What is \*\*2 \+ 2\*\*\?/);
  assert.match(markdown, /^- A\. 3$/m);
  assert.match(markdown, /^- B\. 4$/m);
  assert.match(markdown, /^- C\. 5$/m);
  assert.match(markdown, /\*\*Answer: B, C\*\*/);
  assert.match(markdown, /^Wrong: A$/m);
  assert.match(markdown, /^First pick: A$/m);
  assert.match(markdown, /^> Notes: Count on your fingers\.$/m);
});

test('blockSearchText includes MCQ stems, options, and notes', () => {
  const text = blockSearchText({
    type: 'mcq',
    html: 'Question text',
    props: {
      stem: 'Stem text',
      options: [{ id: 'a', html: 'Option alpha' }, { id: 'b', html: 'Option beta' }],
      note: 'Note text',
    },
  });
  assert.ok(text.includes('Stem text'));
  assert.ok(text.includes('Question text'));
  assert.ok(text.includes('Option alpha'));
  assert.ok(text.includes('Option beta'));
  assert.ok(text.includes('Note text'));
  assert.equal(
    blockSearchText({ type: 'equation', html: '', props: { tex: 'E = mc^2' } }),
    'E = mc^2'
  );
  assert.equal(
    blockSearchText({ type: 'image', html: '', props: { src: '/uploads/a.png', caption: 'Chart' } }),
    'Chart /uploads/a.png'
  );
  assert.equal(
    blockSearchText({ type: 'columns', html: '', props: { cells: ['left', 'right'] } }),
    'left right'
  );
});
