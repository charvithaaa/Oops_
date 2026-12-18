import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from './api/client.js';

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const body = mode === 'login' ? { email, password } : { email, displayName, password };
      const response = await apiRequest(path, { method: 'POST', body });
      onAuthenticated(response.user);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-aside">
        <a className="brand" href="/" aria-label="Oops! home">
          oops<span>!</span>
        </a>
        <div>
          <p className="eyebrow">A LITTLE SPACE FOR YOUR THOUGHTS</p>
          <h1>Keep the good ideas close.</h1>
          <p>Write freely. Revisit what matters. Your notes are yours.</p>
        </div>
        <span className="auth-aside-foot">A quieter kind of notes app.</span>
      </section>
      <section className="auth-card" aria-labelledby="auth-title">
        <p className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'MAKE YOURSELF AT HOME'}</p>
        <h2 id="auth-title">{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
        <p className="muted">
          {mode === 'login'
            ? 'Your thoughts are right where you left them.'
            : 'A personal space for all the things worth remembering.'}
        </p>
        <form aria-busy={busy} className="stack-form" onSubmit={submit}>
          {mode === 'register' && (
            <label>
              Name
              <input
                autoComplete="name"
                maxLength={80}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                value={displayName}
              />
            </label>
          )}
          <label>
            Email
            <input
              autoComplete="email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label>
            Password
            <input
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={8}
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </label>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <button className="button button-primary button-wide" disabled={busy} type="submit">
            {busy ? 'One moment…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        <p className="auth-switch">
          {mode === 'login' ? 'New around here?' : 'Already have an account?'}{' '}
          <button
            className="text-button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
            }}
            type="button"
          >
            {mode === 'login' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </section>
    </main>
  );
}

function NoteEditor({ note, onSave, onDelete, onRestore }) {
  const [title, setTitle] = useState(note?.title ?? '');
  const [content, setContent] = useState(note?.content ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setTitle(note?.title ?? '');
    setContent(note?.content ?? '');
    setError('');
  }, [note?.id, note?.version]);

  if (!note) {
    return (
      <section className="editor-empty">
        <span className="empty-mark">✳</span>
        <h2>A fresh page</h2>
        <p>Pick a note from the list, or start a new one.</p>
      </section>
    );
  }

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave(note, { title, content });
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    setBusy(true);
    setError('');
    try {
      await action(note);
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="note-editor" onSubmit={submit}>
      <div className="editor-topline">
        <span className={`save-status ${note.deletedAt ? 'status-deleted' : ''}`}>
          {note.deletedAt ? 'IN TRASH' : `VERSION ${note.version + 1}`}
        </span>
        <div className="editor-actions">
          {note.deletedAt ? (
            <button
              className="button button-secondary"
              disabled={busy}
              onClick={() => runAction(onRestore)}
              type="button"
            >
              Restore note
            </button>
          ) : (
            <>
              <button
                className="button button-quiet"
                disabled={busy}
                onClick={() => runAction(onDelete)}
                type="button"
              >
                Move to trash
              </button>
              <button className="button button-primary" disabled={busy} type="submit">
                {busy ? 'Saving…' : 'Save note'}
              </button>
            </>
          )}
        </div>
      </div>
      {error && <p className="inline-error editor-error" role="alert">{error}</p>}
      <input
        aria-label="Note title"
        className="title-input"
        disabled={Boolean(note.deletedAt)}
        maxLength={160}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Untitled note"
        required
        value={title}
      />
      <textarea
        aria-label="Note content"
        className="content-input"
        disabled={Boolean(note.deletedAt)}
        maxLength={50000}
        onChange={(event) => setContent(event.target.value)}
        placeholder="Start wherever you are…"
        value={content}
      />
      <div className="editor-footer">
        <span>{content.length.toLocaleString()} characters</span>
        <span>Last edited {new Date(note.updatedAt).toLocaleString()}</span>
      </div>
    </form>
  );
}

function ActivityPanel({
  actions,
  versions,
  versionsCursor,
  selectedAction,
  onSelectAction,
  onSelectVersion,
  onLoadMoreVersions,
  activityCursor,
  onLoadMoreActivity,
  noteFilter,
  onFilterChange,
}) {
  return (
    <aside className="activity-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">YOUR TRAIL</p>
          <h2>Activity</h2>
        </div>
        <label className="filter-label">
          <span className="sr-only">Activity filter</span>
          <select
            aria-label="Activity filter"
            onChange={(event) => onFilterChange(event.target.value)}
            value={noteFilter}
          >
            <option value="all">All notes</option>
            <option value="selected">This note</option>
          </select>
        </label>
      </div>
      {actions.length === 0 ? (
        <p className="panel-empty">Your note history will appear here.</p>
      ) : (
        <ol className="activity-list">
          {actions.map((action) => (
            <li key={action.id}>
              <button
                aria-pressed={selectedAction?.id === action.id}
                className={`activity-item ${selectedAction?.id === action.id ? 'activity-selected' : ''}`}
                onClick={() => onSelectAction(action)}
                type="button"
              >
                <span className={`activity-dot dot-${action.kind}`} />
                <span className="activity-copy">
                  <strong>{activityLabel(action)}</strong>
                  <span>{action.title || 'Untitled note'}</span>
                  <time dateTime={action.createdAt}>{new Date(action.createdAt).toLocaleString()}</time>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {activityCursor && (
        <button className="text-button load-versions" onClick={onLoadMoreActivity} type="button">
          Load older activity
        </button>
      )}
      <section className="versions-section" aria-label="Selected note versions">
        <div className="comparison-heading">
          <h3>Note versions</h3>
          <span className="version-count">{versions.length}</span>
        </div>
        {versions.length === 0 ? (
          <p className="panel-empty">Select a note to browse its versions.</p>
        ) : (
          <>
            <ol className="version-list">
              {versions.map((version) => (
                <li key={version.id}>
                  <button
                    aria-pressed={selectedAction?.id === version.id}
                    className={`version-item ${selectedAction?.id === version.id ? 'activity-selected' : ''}`}
                    onClick={() => onSelectVersion(version)}
                    type="button"
                  >
                    <span>{activityLabel(version)}</span>
                    <strong>{version.after?.title ?? version.before?.title ?? 'Untitled note'}</strong>
                    <time dateTime={version.createdAt}>
                      {new Date(version.createdAt).toLocaleDateString()}
                    </time>
                  </button>
                </li>
              ))}
            </ol>
            {versionsCursor && (
              <button className="text-button load-versions" onClick={onLoadMoreVersions} type="button">
                Load older versions
              </button>
            )}
          </>
        )}
      </section>
      {selectedAction && (
        <section className="comparison" aria-label="Note version comparison">
          <div className="comparison-heading">
            <h3>Before &amp; after</h3>
            <button className="text-button" onClick={() => onSelectAction(null)} type="button">
              Close
            </button>
          </div>
          <div className="snapshot-grid">
            <Snapshot label="Before" snapshot={selectedAction.before} />
            <Snapshot label="After" snapshot={selectedAction.after} />
          </div>
        </section>
      )}
    </aside>
  );
}

function Snapshot({ label, snapshot }) {
  return (
    <article className="snapshot">
      <span>{label}</span>
      {!snapshot ? (
        <p className="muted">Note did not exist</p>
      ) : (
        <>
          <strong>{snapshot.title}</strong>
          <p>{snapshot.content || 'No content'}</p>
          {snapshot.deletedAt && <small>In trash</small>}
        </>
      )}
    </article>
  );
}

function activityLabel(action) {
  const labels = {
    create: 'Created',
    update: 'Edited',
    delete: 'Moved to trash',
    restore: 'Restored',
    undo: 'Undid a change',
    redo: 'Redid a change',
  };
  return labels[action.kind] ?? action.kind;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [notes, setNotes] = useState([]);
  const [noteCursor, setNoteCursor] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [actions, setActions] = useState([]);
  const [activityCursor, setActivityCursor] = useState(null);
  const [versions, setVersions] = useState([]);
  const [versionsCursor, setVersionsCursor] = useState(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  const [selectedAction, setSelectedAction] = useState(null);
  const [noteFilter, setNoteFilter] = useState('all');
  const [globalError, setGlobalError] = useState('');
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [versionsRefresh, setVersionsRefresh] = useState(0);
  const sessionGeneration = useRef(0);

  const selectedNote = notes.find((note) => note.id === selectedId) ?? null;
  const visibleNotes = useMemo(
    () => notes.filter((note) => showDeleted || !note.deletedAt),
    [notes, showDeleted],
  );
  const visibleActions = useMemo(
    () =>
      noteFilter === 'selected' && selectedId
        ? actions.filter((action) => action.targetNoteId === selectedId)
        : actions,
    [actions, noteFilter, selectedId],
  );

  useEffect(() => {
    let active = true;
    apiRequest('/auth/me')
      .then((response) => {
        if (active) setUser(response.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setSessionLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadWorkspace = useCallback(async () => {
    if (!user) return;
    const generation = sessionGeneration.current;
    setLoadingNotes(true);
    setGlobalError('');
    try {
      const [notePage, historyState, activityPage] = await Promise.all([
        apiRequest(`/notes?includeDeleted=${showDeleted}&limit=20`),
        apiRequest('/history'),
        apiRequest('/activity?limit=50'),
      ]);
      if (generation !== sessionGeneration.current) return;
      setNotes(notePage.notes);
      setNoteCursor(notePage.nextCursor);
      setHistory(historyState);
      setActions(activityPage.actions);
      setActivityCursor(activityPage.nextCursor);
      setSelectedId((current) =>
        notePage.notes.some((note) => note.id === current)
          ? current
          : notePage.notes.find((note) => !note.deletedAt)?.id ?? notePage.notes[0]?.id ?? null,
      );
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    } finally {
      if (generation === sessionGeneration.current) setLoadingNotes(false);
    }
  }, [showDeleted, user]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    let active = true;
    const generation = sessionGeneration.current;
    if (!user || !selectedId) {
      setVersions([]);
      setVersionsCursor(null);
      return () => {
        active = false;
      };
    }

    apiRequest(`/notes/${selectedId}/versions?limit=30`)
      .then((page) => {
        if (!active || generation !== sessionGeneration.current) return;
        setVersions(page.versions);
        setVersionsCursor(page.nextCursor);
      })
      .catch((error) => {
        if (active && generation === sessionGeneration.current) setGlobalError(error.message);
      });

    return () => {
      active = false;
    };
  }, [selectedId, user, versionsRefresh]);

  async function createNewNote() {
    const generation = sessionGeneration.current;
    setGlobalError('');
    try {
      const response = await apiRequest('/notes', {
        method: 'POST',
        body: { title: 'Untitled note', content: '' },
      });
      if (generation !== sessionGeneration.current) return;
      setNotes((current) => [response.note, ...current]);
      setSelectedId(response.note.id);
      setSelectedAction(null);
      const historyState = await apiRequest('/history');
      if (generation !== sessionGeneration.current) return;
      setHistory(historyState);
      const activityPage = await apiRequest('/activity?limit=50');
      if (generation !== sessionGeneration.current) return;
      setActions(activityPage.actions);
      setActivityCursor(activityPage.nextCursor);
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    }
  }

  async function saveNote(note, changes) {
    const generation = sessionGeneration.current;
    const response = await apiRequest(`/notes/${note.id}`, {
      method: 'PATCH',
      body: { ...changes, version: note.version },
    });
    if (generation !== sessionGeneration.current) return;
    setNotes((current) => current.map((item) => (item.id === note.id ? response.note : item)));
    const [historyState, activityPage, versionsPage] = await Promise.all([
      apiRequest('/history'),
      apiRequest('/activity?limit=50'),
      apiRequest(`/notes/${note.id}/versions?limit=50`),
    ]);
    if (generation !== sessionGeneration.current) return;
    setHistory(historyState);
    setActions(activityPage.actions);
    setActivityCursor(activityPage.nextCursor);
    setVersions(versionsPage.versions);
    setVersionsCursor(versionsPage.nextCursor);
    if (versionsPage.versions.length) {
      const latestVersion = versionsPage.versions.at(-1);
      setSelectedAction({
        ...latestVersion,
        before: latestVersion.before,
        after: latestVersion.after,
      });
    }
  }

  async function loadMoreVersions() {
    if (!selectedId || !versionsCursor) return;
    const generation = sessionGeneration.current;
    try {
      const page = await apiRequest(
        `/notes/${selectedId}/versions?limit=30&cursor=${encodeURIComponent(versionsCursor)}`,
      );
      if (generation !== sessionGeneration.current) return;
      setVersions((current) => [...current, ...page.versions]);
      setVersionsCursor(page.nextCursor);
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    }
  }

  async function loadMoreActivity() {
    if (!activityCursor) return;
    const generation = sessionGeneration.current;
    try {
      const page = await apiRequest(`/activity?limit=50&cursor=${encodeURIComponent(activityCursor)}`);
      if (generation !== sessionGeneration.current) return;
      setActions((current) => [...current, ...page.actions]);
      setActivityCursor(page.nextCursor);
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    }
  }

  async function loadMoreNotes() {
    if (!noteCursor) return;
    const generation = sessionGeneration.current;
    try {
      const page = await apiRequest(
        `/notes?includeDeleted=${showDeleted}&limit=20&cursor=${encodeURIComponent(noteCursor)}`,
      );
      if (generation !== sessionGeneration.current) return;
      setNotes((current) => [...current, ...page.notes]);
      setNoteCursor(page.nextCursor);
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    }
  }

  async function removeNote(note) {
    const generation = sessionGeneration.current;
    await apiRequest(`/notes/${note.id}`, { method: 'DELETE' });
    if (generation !== sessionGeneration.current) return;
    await loadWorkspace();
    setVersionsRefresh((current) => current + 1);
  }

  async function restoreNote(note) {
    const generation = sessionGeneration.current;
    await apiRequest(`/notes/${note.id}/restore`, { method: 'POST' });
    if (generation !== sessionGeneration.current) return;
    await loadWorkspace();
    setVersionsRefresh((current) => current + 1);
  }

  async function transitionHistory(direction) {
    const generation = sessionGeneration.current;
    setGlobalError('');
    try {
      await apiRequest(`/history/${direction}`, { method: 'POST' });
      if (generation !== sessionGeneration.current) return;
      await loadWorkspace();
      setVersionsRefresh((current) => current + 1);
      setSelectedAction(null);
    } catch (error) {
      if (generation !== sessionGeneration.current) return;
      setGlobalError(error.message);
      if (error.status === 409) {
        await loadWorkspace();
        setVersionsRefresh((current) => current + 1);
      }
    }
  }

  async function openActivity(action) {
    if (!action) {
      setSelectedAction(null);
      return;
    }
    const generation = sessionGeneration.current;
    try {
      const response = await apiRequest(`/activity/${action.id}`);
      if (generation === sessionGeneration.current) setSelectedAction(response.action);
    } catch (error) {
      if (generation === sessionGeneration.current) setGlobalError(error.message);
    }
  }

  async function logout() {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
      sessionGeneration.current += 1;
      setUser(null);
      setNotes([]);
      setNoteCursor(null);
      setActions([]);
      setActivityCursor(null);
      setVersions([]);
      setVersionsCursor(null);
      setHistory({ canUndo: false, canRedo: false, nextUndo: null, nextRedo: null });
      setSelectedAction(null);
      setSelectedId(null);
      setShowDeleted(false);
      setNoteFilter('all');
      setLoadingNotes(false);
    } catch (error) {
      setGlobalError(error.message);
    }
  }

  if (sessionLoading) {
    return (
      <main className="loading-screen" aria-label="Loading Oops!" role="status">
        <span className="loading-indicator" aria-hidden="true" />
        <span>Loading your space…</span>
      </main>
    );
  }

  if (!user) return <AuthScreen onAuthenticated={setUser} />;

  return (
    <main className="workspace">
      <header className="workspace-header">
        <div className="workspace-brand">
          <a className="brand" href="/" aria-label="Oops! home">
            oops<span>!</span>
          </a>
          <span className="brand-divider" />
          <span className="header-caption">A little space for your thoughts</span>
        </div>
        <div className="user-menu">
          <span className="user-avatar" aria-hidden="true">{user.displayName?.[0]?.toUpperCase() ?? '?'}</span>
          <span className="user-name">{user.displayName}</span>
          <button className="button button-quiet" onClick={logout} type="button">Sign out</button>
        </div>
      </header>

      <section className="toolbar" aria-label="Note history controls">
        <div className="toolbar-intro">
          <p className="eyebrow">YOUR PERSONAL LIBRARY</p>
          <h1>Notes</h1>
        </div>
        <div className="history-controls">
          <button
            aria-label="Undo last note action"
            className="button button-secondary"
            disabled={!history.canUndo}
            onClick={() => transitionHistory('undo')}
            title={history.nextUndo ? `Undo ${history.nextUndo.kind}: ${history.nextUndo.title ?? ''}` : 'Nothing to undo'}
            type="button"
          >
            <span aria-hidden="true">↶</span> Undo
          </button>
          <button
            aria-label="Redo last undone note action"
            className="button button-secondary"
            disabled={!history.canRedo}
            onClick={() => transitionHistory('redo')}
            title={history.nextRedo ? `Redo ${history.nextRedo.kind}: ${history.nextRedo.title ?? ''}` : 'Nothing to redo'}
            type="button"
          >
            <span aria-hidden="true">↷</span> Redo
          </button>
        </div>
      </section>

      {globalError && (
        <div className="global-error" role="alert">
          <span>{globalError}</span>
          <button className="text-button" onClick={() => setGlobalError('')} type="button">Dismiss</button>
        </div>
      )}

      <section className="workspace-grid">
        <aside className="notes-sidebar" aria-label="Your notes">
          <div className="notes-heading">
            <span>{showDeleted ? 'Trash' : 'All notes'} <span className="count-pill">{visibleNotes.length}</span></span>
            <button
              aria-label={showDeleted ? 'Show active notes' : 'Show trashed notes'}
              className={`trash-toggle ${showDeleted ? 'trash-active' : ''}`}
              onClick={() => setShowDeleted((value) => !value)}
              title={showDeleted ? 'Show active notes' : 'Show trash'}
              type="button"
            >
              {showDeleted ? '← Notes' : 'Trash'}
            </button>
          </div>
          <button className="new-note-button" onClick={createNewNote} type="button">
            <span aria-hidden="true">＋</span> New note
          </button>
          <div className="notes-list" aria-live="polite">
            {loadingNotes ? (
              <p className="panel-empty" role="status">Loading notes…</p>
            ) : visibleNotes.length ? (
              visibleNotes.map((note) => (
                <button
                  aria-current={selectedId === note.id ? 'true' : undefined}
                  className={`note-row ${selectedId === note.id ? 'note-row-selected' : ''}`}
                  key={note.id}
                  onClick={() => {
                    setSelectedId(note.id);
                    setSelectedAction(null);
                  }}
                  type="button"
                >
                  <strong>{note.title || 'Untitled note'}</strong>
                  <span>{note.content || 'No additional text'}</span>
                  <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleDateString()}</time>
                </button>
              ))
            ) : (
              <div className="sidebar-empty">
                <span aria-hidden="true">✳</span>
                <p>{showDeleted ? 'Nothing in the trash.' : 'Your first note is waiting.'}</p>
              </div>
            )}
            {noteCursor && (
              <button className="text-button load-notes" onClick={loadMoreNotes} type="button">
                Load more notes
              </button>
            )}
          </div>
          <p className="sidebar-foot">Your notes stay yours.</p>
        </aside>

        <NoteEditor
          key={selectedNote?.id ?? 'empty'}
          note={selectedNote}
          onDelete={removeNote}
          onRestore={restoreNote}
          onSave={saveNote}
        />

        <ActivityPanel
          actions={visibleActions}
          noteFilter={noteFilter}
          onFilterChange={setNoteFilter}
          activityCursor={activityCursor}
          onLoadMoreActivity={loadMoreActivity}
          onLoadMoreVersions={loadMoreVersions}
          onSelectAction={openActivity}
          onSelectVersion={setSelectedAction}
          selectedAction={selectedAction}
          versions={versions}
          versionsCursor={versionsCursor}
        />
      </section>
    </main>
  );
}
