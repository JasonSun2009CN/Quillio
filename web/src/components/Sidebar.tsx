import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  MoreHorizontal,
  Moon,
  PanelLeftClose,
  Plus,
  Printer,
  Search,
  Settings,
  Sparkles,
  Star,
  Sun,
  Trash2,
} from 'lucide-react';
import { useApp } from '../context';
import type { Folder as FolderType, Page, PagePayload } from '../types';
import { api } from '../api';
import {
  cn,
  copyText,
  isMac,
  pageAncestors,
  relativeTime,
  shortcutLabel,
} from '../lib/utils';
import PageIcon from './PageIcon';
import Popover from './Popover';
import { MenuItem, MenuLabel, MenuSeparator } from './MenuItems';
import PdfExportModal from './PdfExportModal';

function loadExpanded(): Set<string> {
  try {
    const stored = localStorage.getItem('quillio.expanded');
    if (stored) return new Set(JSON.parse(stored) as string[]);
  } catch {
    // ignore
  }
  return new Set();
}

export default function Sidebar() {
  const {
    pages,
    folders,
    currentPageId,
    navigatePage,
    navigateTrash,
    sidebarOpen,
    setSidebarOpen,
    createPage,
    createFolder,
    renameFolder,
    deleteFolder,
    archivePage,
    duplicatePage,
    toggleFavorite,
    patchPage,
    updatePageLocal,
    toast,
    confirm,
    settingsOpen,
    setSettingsOpen,
    theme,
    resolvedTheme,
    setTheme,
    aiOpen,
    openAI,
    setSearchOpen,
    workspaceName,
    renameWorkspace,
    trashCount,
    route,
  } = useApp();

  const [expanded, setExpanded] = useState<Set<string>>(loadExpanded);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [privateOpen, setPrivateOpen] = useState(true);
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderDraft, setFolderDraft] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [folderNameDraft, setFolderNameDraft] = useState('');
  const [folderMenu, setFolderMenu] = useState<{ folder: FolderType; anchor: HTMLElement } | null>(
    null
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [pageMenu, setPageMenu] = useState<{ page: Page; anchor: HTMLElement } | null>(null);
  const [pdfTarget, setPdfTarget] = useState<PagePayload | null>(null);
  const [workspaceMenu, setWorkspaceMenu] = useState<HTMLElement | null>(null);
  const [sectionMenu, setSectionMenu] = useState<HTMLElement | null>(null);
  const [editingWorkspace, setEditingWorkspace] = useState(false);
  const [workspaceDraft, setWorkspaceDraft] = useState(workspaceName);

  useEffect(() => {
    try {
      localStorage.setItem('quillio.expanded', JSON.stringify(Array.from(expanded)));
    } catch {
      // ignore
    }
  }, [expanded]);

  useEffect(() => {
    if (!currentPageId) return;
    const ancestors = pageAncestors(pages, currentPageId).slice(0, -1);
    if (!ancestors.length) return;
    setExpanded((current) => {
      let changed = false;
      const next = new Set(current);
      for (const page of ancestors) {
        if (!next.has(page.id)) {
          next.add(page.id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [currentPageId, pages]);

  useEffect(() => {
    if (!currentPageId) return;
    const page = pages.find((item) => item.id === currentPageId);
    if (!page?.folderId) return;
    setOpenFolders((current) => {
      if (current.has(page.folderId!)) return current;
      const next = new Set(current);
      next.add(page.folderId!);
      return next;
    });
  }, [currentPageId, pages]);

  useEffect(() => {
    setWorkspaceDraft(workspaceName);
  }, [workspaceName]);

  const childMap = useMemo(() => {
    const map = new Map<string | null, Page[]>();
    for (const page of pages) {
      const key = page.parentId;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(page);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
    }
    return map;
  }, [pages]);

  const favorites = useMemo(
    () => pages.filter((page) => page.favorite).sort((a, b) => b.updatedAt - a.updatedAt),
    [pages]
  );

  const toggleExpanded = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleFolder = (id: string) => {
    setOpenFolders((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startCreateFolder = () => {
    setFolderDraft('');
    setCreatingFolder(true);
  };

  const commitCreateFolder = async () => {
    const name = folderDraft.trim();
    setCreatingFolder(false);
    setFolderDraft('');
    if (!name) return;
    const folder = await createFolder(name);
    if (folder) setOpenFolders((current) => new Set(current).add(folder.id));
  };

  const startRenameFolder = (folder: FolderType) => {
    setFolderNameDraft(folder.name);
    setRenamingFolderId(folder.id);
    setFolderMenu(null);
  };

  const commitFolderRename = async (folder: FolderType) => {
    const name = folderNameDraft.trim();
    setRenamingFolderId(null);
    if (!name || name === folder.name) return;
    await renameFolder(folder.id, name);
  };

  const removeFolder = async (folder: FolderType) => {
    setFolderMenu(null);
    const ok = await confirm({
      title: `Delete “${folder.name}”?`,
      message: 'Pages inside will move to Private. No pages or notes are deleted.',
      confirmLabel: 'Delete folder',
      danger: true,
    });
    if (ok) await deleteFolder(folder.id);
  };

  const movePageToFolder = async (page: Page, folderId: string | null) => {
    setPageMenu(null);
    if ((page.folderId ?? null) === folderId) return;
    const updated = await patchPage(page.id, { folderId });
    if (!updated) return;
    if (folderId) setOpenFolders((current) => new Set(current).add(folderId));
    toast(folderId ? 'Moved to folder' : 'Removed from folder');
  };

  const createPageInFolder = async (folder: FolderType) => {
    const page = await createPage({ folderId: folder.id });
    if (page) setOpenFolders((current) => new Set(current).add(folder.id));
  };

  const startRename = (page: Page) => {
    setDraftTitle(page.title || '');
    setRenamingId(page.id);
    setPageMenu(null);
  };

  const commitRename = async (page: Page) => {
    const title = draftTitle.trim();
    setRenamingId(null);
    if (title === page.title) return;
    updatePageLocal(page.id, { title });
    await patchPage(page.id, { title });
  };

  const openPageMenu = (page: Page, event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    setPageMenu({ page, anchor: event.currentTarget });
  };

  const createChild = async (parent: Page) => {
    const page = await createPage({ parentId: parent.id });
    if (page) setExpanded((current) => new Set(current).add(parent.id));
  };

  const handleNewPage = () => {
    createPage();
  };

  const handleNewDatabase = async () => {
    const page = await createPage({ type: 'database', icon: '🗂️' });
    if (page) {
      setExpanded((current) => new Set(current).add(page.id));
    }
  };

  const copyPageLink = async (page: Page) => {
    const url = `${window.location.origin}${window.location.pathname}#/page/${page.id}`;
    await copyText(url);
    toast('Link copied to clipboard');
  };

  const exportPage = (page: Page) => {
    window.location.href = api.exportUrl(page.id);
  };

  const exportPageAsPdf = async (page: Page) => {
    try {
      const data = await api.getPage(page.id);
      setPdfTarget(data);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not load the page.', 'error');
    }
  };

  const renderPage = (page: Page, level: number): React.ReactNode => {
    const children = childMap.get(page.id) || [];
    const isExpanded = expanded.has(page.id);
    const active = currentPageId === page.id;
    const title = page.title?.trim() || 'Untitled';

    return (
      <div key={page.id}>
        <div
          className={cn('page-row', active && 'active')}
          style={{ paddingLeft: 6 + level * 12 }}
        >
          <button
            className={cn('disclosure', !children.length && 'hidden')}
            onClick={(event) => {
              event.stopPropagation();
              toggleExpanded(page.id);
            }}
            aria-label={isExpanded ? 'Collapse page' : 'Expand page'}
            tabIndex={children.length ? 0 : -1}
          >
            {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {renamingId === page.id ? (
            <input
              className="page-rename-input"
              autoFocus
              value={draftTitle}
              onChange={(event) => setDraftTitle(event.target.value)}
              onBlur={() => commitRename(page)}
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  commitRename(page);
                }
                if (event.key === 'Escape') {
                  setRenamingId(null);
                }
              }}
            />
          ) : (
            <a
              className="page-link"
              href={`#/page/${page.id}`}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                event.preventDefault();
                navigatePage(page.id);
                if (window.innerWidth < 860) setSidebarOpen(false);
              }}
              onDoubleClick={() => startRename(page)}
            >
              <PageIcon page={page} size={17} />
              <span className="page-title">{title}</span>
            </a>
          )}

          <div className="row-actions">
            <button
              className="row-action"
              title="Add a page inside"
              onClick={(event) => {
                event.stopPropagation();
                createChild(page);
              }}
            >
              <Plus size={14} />
            </button>
            <button
              className="row-action"
              title="More options"
              onClick={(event) => openPageMenu(page, event)}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>
        {children.length > 0 && isExpanded && (
          <div className="page-children">{children.map((child) => renderPage(child, level + 1))}</div>
        )}
      </div>
    );
  };

  const roots = (childMap.get(null) || []).filter((page) => !page.folderId);

  return (
    <>
      <aside className={cn('sidebar', !sidebarOpen && 'sidebar-collapsed')}>
        <div className="sidebar-header">
          <div className="workspace-button">
            <span className="workspace-avatar" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" aria-hidden="true">
                <defs>
                  <mask id="workspace-quill-cut">
                    <rect width="24" height="24" fill="#fff" />
                    <path d="M6.6 17.4C10 13.2 14.4 9.6 19.1 7.3" stroke="#000" strokeWidth="1.5" strokeLinecap="round" />
                    <path d="M10.6 15.4L9.2 17.6M13.6 12.4L12.2 14.6M16.3 9.7L14.9 11.9" stroke="#000" strokeWidth="1.2" strokeLinecap="round" />
                  </mask>
                </defs>
                <path d="M19.5 3.5C12.5 4.8 7.2 9 5.4 15.4L3.5 20.5C7.7 18.4 13.9 15 17.4 10.6C19.8 7.6 21 5.4 19.5 3.5Z" fill="currentColor" mask="url(#workspace-quill-cut)" />
              </svg>
            </span>
            {editingWorkspace ? (
              <input
                className="workspace-name-input"
                autoFocus
                value={workspaceDraft}
                onChange={(event) => setWorkspaceDraft(event.target.value)}
                onBlur={async () => {
                  setEditingWorkspace(false);
                  if (workspaceDraft.trim() && workspaceDraft.trim() !== workspaceName) {
                    await renameWorkspace(workspaceDraft);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    (event.target as HTMLInputElement).blur();
                  }
                  if (event.key === 'Escape') {
                    setEditingWorkspace(false);
                    setWorkspaceDraft(workspaceName);
                  }
                }}
              />
            ) : (
              <button
                className="workspace-name-button"
                onClick={(event) => setWorkspaceMenu(event.currentTarget)}
              >
                <span className="workspace-name">{workspaceName}</span>
                <ChevronDown size={13} className="workspace-chevron" />
              </button>
            )}
          </div>
          <div className="sidebar-header-actions">
            <button className="icon-btn small" title="Search" onClick={() => setSearchOpen(true)}>
              <Search size={16} />
            </button>
            <button className="icon-btn small" title="New page" onClick={handleNewPage}>
              <Plus size={17} />
            </button>
            <button
              className="icon-btn small sidebar-hide-btn"
              title="Close sidebar"
              onClick={() => setSidebarOpen(false)}
            >
              <PanelLeftClose size={16} />
            </button>
          </div>
        </div>

        <div className="sidebar-top-actions">
          <button className="nav-row" onClick={() => setSearchOpen(true)}>
            <Search size={16} />
            <span>Search</span>
            <span className="nav-shortcut">{isMac() ? '⌘K' : 'Ctrl K'}</span>
          </button>
          <button
            className={cn('nav-row', aiOpen && 'active')}
            onClick={() => openAI()}
          >
            <Sparkles size={16} className="ai-sparkle" />
            <span>Quillio AI</span>
            <span className="nav-shortcut">{isMac() ? '⌘J' : 'Ctrl J'}</span>
          </button>
        </div>

        <div className="sidebar-scroll">
          {favorites.length > 0 && (
            <div className="sidebar-section">
              <div className="section-header">
                <button className="section-toggle" onClick={() => setFavoritesOpen(!favoritesOpen)}>
                  {favoritesOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>Favorites</span>
                </button>
              </div>
              {favoritesOpen && (
                <div className="favorites-list">
                  {favorites.map((page) => (
                    <div
                      key={page.id}
                      className={cn('page-row favorite-row', currentPageId === page.id && 'active')}
                      style={{ paddingLeft: 6 }}
                    >
                      <span className="disclosure hidden" />
                      <a
                        className="page-link"
                        href={`#/page/${page.id}`}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                          event.preventDefault();
                          navigatePage(page.id);
                          if (window.innerWidth < 860) setSidebarOpen(false);
                        }}
                      >
                        <PageIcon page={page} size={17} />
                        <span className="page-title">{page.title?.trim() || 'Untitled'}</span>
                      </a>
                      <div className="row-actions">
                        <button
                          className="row-action"
                          title="More options"
                          onClick={(event) => openPageMenu(page, event)}
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {(folders.length > 0 || creatingFolder) && (
            <div className="folders-area">
              {creatingFolder && (
                <div className="folder-create-row">
                  <Folder size={14} className="folder-icon" />
                  <input
                    className="folder-name-input"
                    autoFocus
                    placeholder="Folder name"
                    value={folderDraft}
                    onChange={(event) => setFolderDraft(event.target.value)}
                    onBlur={commitCreateFolder}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                      if (event.key === 'Escape') {
                        setCreatingFolder(false);
                        setFolderDraft('');
                      }
                    }}
                  />
                </div>
              )}

              {folders.map((folder) => {
                const isOpen = openFolders.has(folder.id);
                const folderPages = (childMap.get(null) || []).filter(
                  (page) => page.folderId === folder.id
                );
                return (
                  <div className="sidebar-section folder-section" key={folder.id}>
                    <div className="section-header">
                      {renamingFolderId === folder.id ? (
                        <input
                          className="folder-name-input folder-rename-input"
                          autoFocus
                          value={folderNameDraft}
                          onChange={(event) => setFolderNameDraft(event.target.value)}
                          onBlur={() => commitFolderRename(folder)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              event.currentTarget.blur();
                            }
                            if (event.key === 'Escape') setRenamingFolderId(null);
                          }}
                        />
                      ) : (
                        <button className="section-toggle folder-toggle" onClick={() => toggleFolder(folder.id)}>
                          {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                          <Folder size={13} className="folder-icon" />
                          <span className="folder-name">{folder.name}</span>
                          {folderPages.length > 0 && (
                            <span className="folder-count">{folderPages.length}</span>
                          )}
                        </button>
                      )}
                      <div className="section-actions">
                        <button
                          className="icon-btn tiny"
                          title="New page in folder"
                          onClick={() => createPageInFolder(folder)}
                        >
                          <Plus size={14} />
                        </button>
                        <button
                          className="icon-btn tiny"
                          title="Folder options"
                          onClick={(event) =>
                            setFolderMenu({ folder, anchor: event.currentTarget })
                          }
                        >
                          <MoreHorizontal size={14} />
                        </button>
                      </div>
                    </div>
                    {isOpen &&
                      (folderPages.length > 0 ? (
                        <div className="page-tree">
                          {folderPages.map((page) => renderPage(page, 0))}
                        </div>
                      ) : (
                        <button className="sidebar-empty folder-empty" onClick={() => createPageInFolder(folder)}>
                          <FilePlus2 size={14} />
                          Add a page
                        </button>
                      ))}
                  </div>
                );
              })}
            </div>
          )}

          <div className="sidebar-section">
            <div className="section-header">
              <button className="section-toggle" onClick={() => setPrivateOpen(!privateOpen)}>
                {privateOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span>Private</span>
              </button>
              <div className="section-actions">
                <button className="icon-btn tiny" title="New page" onClick={handleNewPage}>
                  <Plus size={14} />
                </button>
                <button className="icon-btn tiny" title="New folder" onClick={startCreateFolder}>
                  <FolderPlus size={14} />
                </button>
                <button
                  className="icon-btn tiny"
                  title="More"
                  onClick={(event) => setSectionMenu(event.currentTarget)}
                >
                  <MoreHorizontal size={14} />
                </button>
              </div>
            </div>

            {privateOpen && (
              <div className="page-tree">
                {roots.length === 0 ? (
                  <button className="sidebar-empty" onClick={handleNewPage}>
                    <FilePlus2 size={15} />
                    Create your first page
                  </button>
                ) : (
                  roots.map((page) => renderPage(page, 0))
                )}
              </div>
            )}
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            className={cn('nav-row', route.view === 'trash' && 'active')}
            onClick={navigateTrash}
          >
            <Trash2 size={16} />
            <span>Trash</span>
            {trashCount > 0 && <span className="trash-count">{trashCount}</span>}
          </button>
          <button
            className={cn('nav-row', settingsOpen && 'active')}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={16} />
            <span>Settings</span>
          </button>
          <button
            className="nav-row"
            onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          >
            {resolvedTheme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            <span>{resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            <span className="nav-shortcut">{isMac() ? '⌘⇧L' : 'Ctrl Shift L'}</span>
          </button>
          <div className="sidebar-hint">
            <span className="sidebar-hint-dot" />
            Local workspace
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Popover
        open={!!workspaceMenu}
        anchor={workspaceMenu}
        onClose={() => setWorkspaceMenu(null)}
        className="menu workspace-menu"
        minWidth={240}
      >
        <MenuLabel>{workspaceName}</MenuLabel>
        <MenuItem
          icon={<FileText size={16} />}
          label="Rename workspace"
          onClick={() => {
            setEditingWorkspace(true);
            setWorkspaceMenu(null);
          }}
        />
        <MenuItem
          icon={<Search size={16} />}
          label="Search"
          shortcut={isMac() ? '⌘K' : 'Ctrl K'}
          onClick={() => {
            setWorkspaceMenu(null);
            setSearchOpen(true);
          }}
        />
        <MenuItem
          icon={<Settings size={16} />}
          label="Settings"
          onClick={() => {
            setWorkspaceMenu(null);
            setSettingsOpen(true);
          }}
        />
        <MenuSeparator />
        <MenuItem
          icon={<Trash2 size={16} />}
          label="Trash"
          onClick={() => {
            setWorkspaceMenu(null);
            navigateTrash();
          }}
        />
        <MenuItem
          icon={<Copy size={16} />}
          label="Copy workspace link"
          onClick={async () => {
            await copyText(`${window.location.origin}${window.location.pathname}`);
            setWorkspaceMenu(null);
            toast('Workspace link copied');
          }}
        />
      </Popover>

      <Popover
        open={!!sectionMenu}
        anchor={sectionMenu}
        onClose={() => setSectionMenu(null)}
        className="menu"
        minWidth={210}
      >
        <MenuItem
          icon={<FileText size={16} />}
          label="New page"
          onClick={() => {
            setSectionMenu(null);
            handleNewPage();
          }}
        />
        <MenuItem
          icon={<Database size={16} />}
          label="New database"
          onClick={() => {
            setSectionMenu(null);
            handleNewDatabase();
          }}
        />
        <MenuItem
          icon={<FolderPlus size={16} />}
          label="New folder"
          onClick={() => {
            setSectionMenu(null);
            startCreateFolder();
          }}
        />
      </Popover>

      <Popover
        open={!!folderMenu}
        anchor={folderMenu?.anchor || null}
        onClose={() => setFolderMenu(null)}
        className="menu"
        minWidth={220}
      >
        {folderMenu && (
          <>
            <MenuLabel>{folderMenu.folder.name}</MenuLabel>
            <MenuItem
              icon={<FolderPlus size={16} />}
              label="New page in folder"
              onClick={() => {
                createPageInFolder(folderMenu.folder);
                setFolderMenu(null);
              }}
            />
            <MenuItem
              icon={<FileText size={16} />}
              label="Rename folder"
              onClick={() => startRenameFolder(folderMenu.folder)}
            />
            <MenuSeparator />
            <MenuItem
              icon={<Trash2 size={16} />}
              label="Delete folder"
              danger
              onClick={() => removeFolder(folderMenu.folder)}
            />
            <div className="menu-footnote">Pages move to Private, not to Trash.</div>
          </>
        )}
      </Popover>

      <Popover
        open={!!pageMenu}
        anchor={pageMenu?.anchor || null}
        onClose={() => setPageMenu(null)}
        className="menu"
        minWidth={230}
      >
        {pageMenu && (
          <>
            <MenuLabel>{pageMenu.page.title?.trim() || 'Untitled'}</MenuLabel>
            <MenuItem
              icon={<FilePlus2 size={16} />}
              label="Add page inside"
              onClick={() => {
                createChild(pageMenu.page);
                setPageMenu(null);
              }}
            />
            <MenuItem
              icon={<FileText size={16} />}
              label="Rename"
              onClick={() => startRename(pageMenu.page)}
            />
            <MenuItem
              icon={<Star size={16} />}
              label={pageMenu.page.favorite ? 'Remove from favorites' : 'Add to favorites'}
              onClick={() => {
                toggleFavorite(pageMenu.page);
                setPageMenu(null);
              }}
            />
            <MenuItem
              icon={<Copy size={16} />}
              label="Copy link"
              onClick={() => {
                copyPageLink(pageMenu.page);
                setPageMenu(null);
              }}
            />
            <MenuItem
              icon={<Download size={16} />}
              label="Export as Markdown"
              onClick={() => {
                exportPage(pageMenu.page);
                setPageMenu(null);
              }}
            />
            <MenuItem
              icon={<Printer size={16} />}
              label="Export as PDF"
              onClick={() => {
                const page = pageMenu.page;
                setPageMenu(null);
                void exportPageAsPdf(page);
              }}
            />
            <MenuSeparator />
            <MenuItem
              icon={<FileText size={16} />}
              label="Duplicate"
              onClick={() => {
                duplicatePage(pageMenu.page.id);
                setPageMenu(null);
              }}
            />
            {folders.length > 0 && (
              <>
                <MenuSeparator />
                <MenuLabel>Move to folder</MenuLabel>
                <MenuItem
                  icon={pageMenu.page.folderId ? <Folder size={16} /> : <Check size={16} />}
                  label="No folder"
                  active={!pageMenu.page.folderId}
                  onClick={() => movePageToFolder(pageMenu.page, null)}
                />
                {folders.map((folder) => (
                  <MenuItem
                    key={folder.id}
                    icon={
                      pageMenu.page.folderId === folder.id ? (
                        <Check size={16} />
                      ) : (
                        <Folder size={16} />
                      )
                    }
                    label={folder.name}
                    active={pageMenu.page.folderId === folder.id}
                    onClick={() => movePageToFolder(pageMenu.page, folder.id)}
                  />
                ))}
              </>
            )}
            <MenuItem
              icon={<Trash2 size={16} />}
              label="Move to trash"
              danger
              onClick={() => {
                archivePage(pageMenu.page.id);
                setPageMenu(null);
              }}
            />
            <div className="menu-footnote">
              Edited {relativeTime(pageMenu.page.updatedAt)}
            </div>
          </>
        )}
      </Popover>

      <PdfExportModal
        open={!!pdfTarget}
        onClose={() => setPdfTarget(null)}
        page={pdfTarget?.page || null}
        blocks={pdfTarget?.blocks || []}
        database={pdfTarget?.database}
        pages={pages}
      />
    </>
  );
}
