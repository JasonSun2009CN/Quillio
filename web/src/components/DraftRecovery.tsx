import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { api } from '../api';
import { blocksToPlainText, uid } from '../lib/utils';
import { forgetDraft, readDrafts, type Draft } from '../lib/autosave';

export default function DraftRecovery({ pageId, title }: { pageId: string; title: string }) {
  const { toast, refreshPages, navigatePage } = useApp();
  const [items, setItems] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    readDrafts(pageId).then(rows => { if (active) setItems(rows); })
      .catch(() => { if (active) toast('Could not read local drafts.', 'error'); });
    return () => { active = false; };
  }, [pageId, toast]);

  async function remove(draft: Draft) {
    await forgetDraft(draft.key);
    setItems(rows => rows.filter(row => row.key !== draft.key));
  }

  async function recover(draft: Draft) {
    setBusy(true);
    try {
      // Keep the live page intact. Synced blocks in a recovery copy must not
      // publish stale text to their original sync groups.
      const name = typeof draft.value === 'string' ? draft.value : title;
      const { page, revision } = await api.createPage({ title: ('Recovered · ' + name).slice(0, 500) });
      if (typeof draft.value !== 'string') {
        const blocks = draft.value.map(block => ({
          ...block, id: uid(),
          props: block.type === 'synced' ? { syncId: uid() } : block.props,
        }));
        await api.saveBlocks(page.id, blocks, revision);
      }
      await remove(draft);
      await refreshPages();
      navigatePage(page.id);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not recover draft.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return items.map(draft => (
    <div className="draft-notice" key={draft.key}>
      <strong>Local {typeof draft.value === 'string' ? 'title' : 'page'} draft · {new Date(draft.time).toLocaleString()}</strong>
      <p>{(typeof draft.value === 'string' ? draft.value : blocksToPlainText(draft.value)).slice(0, 180)}</p>
      <button className="btn small" disabled={busy} onClick={() => recover(draft)}>Recover as new page</button>
      <button className="btn small" onClick={() => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(draft.value)], { type: 'application/json' }));
        link.download = 'quillio-draft.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }}>Download JSON</button>
      <button className="btn small" disabled={busy} onClick={() => {
        if (confirm('Permanently remove this local draft?')) void remove(draft).catch(() => toast('Could not remove draft.', 'error'));
      }}>Discard</button>
    </div>
  ));
}
