import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.jsx';
import { apiRequest } from './api/client.js';

vi.mock('./api/client.js', () => ({
  apiRequest: vi.fn(),
}));

const user = { id: 'user-1', email: 'person@example.com', displayName: 'Person' };
const secondUser = { id: 'user-2', email: 'beta@example.com', displayName: 'Beta' };

function createNote(id, title, content = '', version = 0) {
  const now = '2026-12-18T07:00:00.000Z';
  return {
    id,
    title,
    content,
    version,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

describe('notes application', () => {
  let session;
  let notes;
  let actions;
  let history;
  let nextId;
  let deferredTrashPage;

  beforeEach(() => {
    session = null;
    notes = [];
    actions = [];
    nextId = 1;
    history = { canUndo: false, canRedo: false, nextUndo: null, nextRedo: null };
    deferredTrashPage = null;
    apiRequest.mockReset();
    apiRequest.mockImplementation(async (path, options = {}) => {
      if (path === '/auth/me') {
        if (!session) throw new Error('Authentication is required');
        return { user: session };
      }
      if (path === '/auth/login' || path === '/auth/register') {
        session = options.body.email === secondUser.email ? secondUser : user;
        return { user: session };
      }
      if (path === '/auth/logout') {
        session = null;
        return null;
      }
      if (path.startsWith('/notes?')) {
        const includeDeleted = path.includes('includeDeleted=true');
        if (includeDeleted && deferredTrashPage) return deferredTrashPage.promise;
        return { notes: notes.filter((note) => includeDeleted || !note.deletedAt), nextCursor: null };
      }
      if (path === '/notes' && options.method === 'POST') {
        const note = createNote(`note-${nextId++}`, options.body.title, options.body.content);
        notes.unshift(note);
        actions.unshift({
          id: 'action-create',
          sequence: 1,
          kind: 'create',
          targetNoteId: note.id,
          title: note.title,
          createdAt: note.createdAt,
          before: null,
          after: note,
        });
        history = {
          canUndo: true,
          canRedo: false,
          nextUndo: { kind: 'create', title: note.title, noteId: note.id },
          nextRedo: null,
        };
        return { note };
      }
      if (path === '/history' && options.method === undefined) return history;
      if (path === '/activity?limit=50') return { actions, nextCursor: null };
      if (path.startsWith('/notes/') && path.includes('/versions')) {
        return {
          versions: [...actions].sort((left, right) => left.sequence - right.sequence),
          nextCursor: null,
        };
      }
      if (path.startsWith('/activity/')) {
        const action = actions.find((entry) => entry.id === path.split('/').at(-1));
        if (!action) throw new Error('Activity item not found');
        return { action };
      }
      if (path.startsWith('/notes/') && options.method === 'PATCH') {
        const noteId = path.split('/').at(-1);
        const note = notes.find((entry) => entry.id === noteId);
        const before = { ...note };
        Object.assign(note, options.body, { version: note.version + 1 });
        const action = {
          id: `action-${actions.length + 1}`,
          sequence: actions.length + 1,
          kind: 'update',
          targetNoteId: note.id,
          title: note.title,
          createdAt: note.updatedAt,
          before,
          after: { ...note },
        };
        actions.unshift(action);
        history = {
          canUndo: true,
          canRedo: false,
          nextUndo: { kind: 'update', title: note.title, noteId: note.id },
          nextRedo: null,
        };
        return { note: { ...note } };
      }
      if (path.startsWith('/notes/') && options.method === 'DELETE') {
        const noteId = path.split('/').at(-1);
        const note = notes.find((entry) => entry.id === noteId);
        note.deletedAt = '2026-12-18T07:01:00.000Z';
        note.version += 1;
        actions.unshift({
          id: `action-${actions.length + 1}`,
          sequence: actions.length + 1,
          kind: 'delete',
          targetNoteId: note.id,
          title: note.title,
          createdAt: note.deletedAt,
          before: { ...note, deletedAt: null, version: note.version - 1 },
          after: { ...note },
        });
        return { note: { ...note } };
      }
      if (path.startsWith('/notes/') && options.method === 'POST' && path.endsWith('/restore')) {
        const noteId = path.split('/').at(-2);
        const note = notes.find((entry) => entry.id === noteId);
        note.deletedAt = null;
        note.version += 1;
        actions.unshift({
          id: `action-${actions.length + 1}`,
          sequence: actions.length + 1,
          kind: 'restore',
          targetNoteId: note.id,
          title: note.title,
          createdAt: note.updatedAt,
          before: { ...note, deletedAt: '2026-12-18T07:01:00.000Z', version: note.version - 1 },
          after: { ...note },
        });
        return { note: { ...note } };
      }
      if (path === '/history/undo' || path === '/history/redo') {
        history = {
          canUndo: path.endsWith('/redo'),
          canRedo: path.endsWith('/undo'),
          nextUndo: null,
          nextRedo: null,
        };
        return { history };
      }
      throw new Error(`Unexpected API request: ${options.method ?? 'GET'} ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('signs in, creates and edits a note, shows version comparison, and exposes undo/redo controls', async () => {
    const userActions = userEvent.setup();
    render(<App />);

    await userActions.type(await screen.findByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Notes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo last note action' }).disabled).toBe(true);

    await userActions.click(screen.getByRole('button', { name: 'New note' }));
    const title = await screen.findByLabelText('Note title');
    await userActions.clear(title);
    await userActions.type(title, 'A saved thought');
    const content = screen.getByLabelText('Note content');
    await userActions.type(content, 'Remember to keep it simple.');
    await userActions.click(screen.getByRole('button', { name: 'Save note' }));

    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/notes/note-1', {
      method: 'PATCH',
      body: {
        title: 'A saved thought',
        content: 'Remember to keep it simple.',
        version: 0,
      },
    }));
    expect(screen.getByRole('button', { name: 'Undo last note action' }).disabled).toBe(false);
    expect(screen.getByText('Before & after')).toBeTruthy();
    expect(screen.getAllByText('Remember to keep it simple.').length).toBeGreaterThan(1);

    const activityItem = within(screen.getAllByRole('button', { name: /Edited A saved thought/ })[0]);
    expect(activityItem.getByText('Edited')).toBeTruthy();

    await userActions.click(screen.getByRole('button', { name: 'Undo last note action' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/history/undo', { method: 'POST' }));
    expect(screen.getByRole('button', { name: 'Redo last undone note action' }).disabled).toBe(false);
  });

  it('switches to account creation and displays API validation errors accessibly', async () => {
    const userActions = userEvent.setup();
    apiRequest.mockImplementation(async (path, options = {}) => {
      if (path === '/auth/me') throw new Error('Authentication is required');
      if (path === '/auth/register') throw new Error('Password is too short');
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<App />);

    await userActions.click(await screen.findByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeTruthy();
    await userActions.type(screen.getByLabelText('Name'), 'Person');
    await userActions.type(screen.getByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Password is too short');
  });

  it('moves a note to trash and restores it from the trash view', async () => {
    const userActions = userEvent.setup();
    render(<App />);
    await userActions.type(await screen.findByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Notes' });

    await userActions.click(screen.getByRole('button', { name: 'New note' }));
    await userActions.click(await screen.findByRole('button', { name: 'Move to trash' }));
    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/notes/note-1', { method: 'DELETE' }));

    await userActions.click(screen.getByRole('button', { name: 'Show trashed notes' }));
    const notesSidebar = within(screen.getByRole('complementary', { name: 'Your notes' }));
    await userActions.click(await notesSidebar.findByRole('button', { name: /Untitled note/ }));
    await userActions.click(await screen.findByRole('button', { name: 'Restore note' }));

    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/notes/note-1/restore', { method: 'POST' }));
    expect(await screen.findByRole('button', { name: 'Move to trash' })).toBeTruthy();
  });

  it('resets the trash filter when signing out', async () => {
    const userActions = userEvent.setup();
    render(<App />);
    await userActions.type(await screen.findByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Notes' });

    await userActions.click(screen.getByRole('button', { name: 'Show trashed notes' }));
    await userActions.click(screen.getByRole('button', { name: 'Sign out' }));
    await userActions.type(await screen.findByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('button', { name: 'Show trashed notes' })).toBeTruthy();
  });

  it('ignores a previous account workspace response that finishes after logout', async () => {
    const userActions = userEvent.setup();
    render(<App />);
    await userActions.type(await screen.findByLabelText('Email'), 'person@example.com');
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Notes' });

    let resolveTrashPage;
    deferredTrashPage = {
      promise: new Promise((resolve) => {
        resolveTrashPage = resolve;
      }),
    };
    await userActions.click(screen.getByRole('button', { name: 'Show trashed notes' }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith('/notes?includeDeleted=true&limit=20'),
    );
    await userActions.click(screen.getByRole('button', { name: 'Sign out' }));

    await userActions.type(await screen.findByLabelText('Email'), secondUser.email);
    await userActions.type(screen.getByLabelText('Password'), 'password123');
    await userActions.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Notes' });
    resolveTrashPage({
      notes: [createNote('private-alpha-note', 'Alpha secret')],
      nextCursor: null,
    });

    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/notes?includeDeleted=false&limit=20'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Alpha secret')).toBeNull();
    expect(screen.getByText('Your first note is waiting.')).toBeTruthy();
  });
});
