import { validFileName } from '../src/core/project-file';
import { copyFile, fileStore, type SavedFile } from './file-store';
import { projectId } from './storage';
import { create, notify, openPanel, panel } from './ui';
import icons from './icons.json';
import './files.css';

let files: SavedFile[] = [];
let error = '';
let loaded = false;
let revision = 0;
let onUpdate: () => void;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('sorobox.files') : null;

export function initFiles(update: () => void) {
  onUpdate = update;
  if (channel)
    channel.onmessage = (event) => {
      if (event.data === projectId) void refresh();
    };
  void refresh();
}

async function refresh() {
  const request = ++revision;
  try {
    const list = await fileStore.list(projectId);
    if (request !== revision) return;
    files = list.sort((a, b) => b.added - a.added);
    error = '';
  } catch (e) {
    if (request !== revision) return;
    error = problem(e);
  }
  loaded = true;
  onUpdate();
}

function problem(e: unknown) {
  return e instanceof Error ? e.message : 'Unable to read local storage.';
}

async function changed() {
  channel?.postMessage(projectId);
  await refresh();
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  const unit = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / 1024 ** unit).toFixed(1) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][unit];
}

export function fileStats() {
  return { count: files.length, bytes: files.reduce((n, f) => n + f.content.size, 0), error, loaded };
}

function icon(name: keyof typeof icons) {
  const i = create('i');
  i.innerHTML = icons[name];
  i.setAttribute('aria-hidden', 'true');
  return i;
}

function action(name: string, fn: () => void, style = '') {
  const button = create('button', name);
  button.className = style;
  button.onclick = fn;
  return button;
}

export async function addFiles(selected: File[]) {
  if (!selected.length) return;
  try {
    await fileStore.checkCapacity(selected.reduce((n, file) => n + file.size, 0));
    const added = Date.now();
    const copies: SavedFile[] = [];
    for (const file of selected)
      copies.push({ id: crypto.randomUUID(), name: file.name, added, content: await copyFile(file) });
    await fileStore.add(projectId, copies);
    await changed();
    notify(selected.length === 1 ? 'Saved ' + selected[0].name : 'Saved ' + selected.length + ' files');
  } catch (e) {
    openPanel('Files could not be saved', problem(e));
  }
}

function pickFiles() {
  const input = create('input');
  input.type = 'file';
  input.multiple = true;
  input.onchange = () => void addFiles(Array.from(input.files ?? []));
  input.click();
}

function download(file: SavedFile) {
  const link = create('a');
  link.download = file.name;
  link.href = URL.createObjectURL(file.content);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

function confirmRemove(file: SavedFile) {
  openPanel(
    'Remove file?',
    'This removes the saved copy of “' +
      file.name +
      '” from this project. The original file on your device stays intact.',
  );
  const footer = create('footer');
  const feedback = create('p');
  feedback.setAttribute('role', 'alert');
  footer.append(
    action('Cancel', () => panel.close()),
    action(
      'Remove file',
      async () => {
        try {
          await fileStore.remove(projectId, file.id);
          await changed();
          if (panel.contains(footer)) panel.close();
          notify('File removed');
        } catch (e) {
          feedback.textContent = problem(e);
        }
      },
      'danger',
    ),
  );
  panel.append(feedback, footer);
}

function renameFile(file: SavedFile) {
  openPanel('Rename file', 'Only the copy in this project will change.');
  const form = create('form');
  const label = create('label', 'File name');
  const name = create('input');
  name.value = file.name;
  name.required = true;
  name.maxLength = 255;
  label.append(name);
  const feedback = create('p');
  feedback.setAttribute('role', 'alert');
  form.append(label, feedback, create('button', 'Save name'));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const value = name.value.trim();
    if (!validFileName(value)) {
      feedback.textContent = 'Enter a filename without a path.';
      return;
    }
    try {
      await fileStore.rename(projectId, file.id, value);
      await changed();
      if (panel.contains(form)) panel.close();
    } catch (e) {
      feedback.textContent = problem(e);
    }
  };
  panel.append(form);
  name.select();
}

async function preview(file: SavedFile, inspect: (file: File) => void) {
  openPanel(file.name, formatSize(file.content.size) + ' · Added ' + new Date(file.added).toLocaleString());
  panel.classList.add('file-window');
  const body = create('pre', 'Reading file…');
  body.className = 'file-preview';
  const footer = create('footer');
  footer.append(
    action('Remove', () => confirmRemove(file), 'file-remove'),
    action('Rename', () => renameFile(file)),
  );
  if (/\.wasm$/i.test(file.name)) {
    footer.append(
      action('Use as contract', () => {
        panel.close();
        inspect(new File([file.content], file.name, { type: 'application/wasm' }));
      }),
    );
  }
  footer.append(action('Download', () => download(file), 'primary'));
  panel.append(body, footer);
  // Render untrusted text inertly. Never open a document as HTML or execute a stored file.
  const limit = 128 * 1024;
  try {
    const bytes = await file.content.slice(0, limit).arrayBuffer();
    const partial = file.content.size > limit;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: partial });
    if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw Error();
    body.textContent = (text || 'Empty file') + (partial ? '\n\nPreview limited to 128 KiB.' : '');
  } catch {
    body.textContent = 'No text preview available. Download the file to open it on your device.';
  }
}

export function fileRows(inspect: (file: File) => void) {
  return files.map((file) => ({
    name: file.name,
    detail: formatSize(file.content.size),
    open: () => void preview(file, inspect),
  }));
}

export function filesView(inspect: (file: File) => void) {
  const area = create('div');
  area.className = 'files-view';
  const drop = create('section');
  drop.className = 'files-drop';
  const text = create('div');
  text.append(
    create('h2', 'Add files from this device'),
    create(
      'p',
      'Files stay in this browser. To register a WASM on the local server, open it and choose Use as contract.',
    ),
  );
  const upload = action('Upload files', pickFiles, 'file-upload');
  upload.prepend(icon('plus'));
  drop.append(icon('file-up'), text, upload);
  const table = create('section');
  table.className = 'files-list';
  const bar = create('div');
  bar.className = 'files-bar';
  const stats = fileStats();
  const count = create('h2', 'Saved files');
  const total = create('span', stats.count + ' · ' + formatSize(stats.bytes));
  count.append(total);
  bar.append(count);
  const filter = create('input');
  filter.type = 'search';
  filter.placeholder = 'Find a file';
  filter.setAttribute('aria-label', 'Find a file');
  const sort = create('select');
  sort.setAttribute('aria-label', 'Sort files');
  sort.append(
    new Option('Newest first', 'date'),
    new Option('Name A–Z', 'name'),
    new Option('Largest first', 'size'),
  );
  if (files.length) bar.append(filter, sort);
  const list = create('div');
  function draw() {
    list.replaceChildren();
    const visible = files.filter((f) => f.name.toLowerCase().includes(filter.value.trim().toLowerCase()));
    if (sort.value === 'name') visible.sort((a, b) => a.name.localeCompare(b.name));
    if (sort.value === 'size') visible.sort((a, b) => b.content.size - a.content.size);
    if (!visible.length) {
      const empty = create('div');
      empty.className = 'files-empty';
      empty.append(
        icon('folder'),
        create(
          'h2',
          error || (!loaded ? 'Loading files…' : files.length ? 'No matching files' : 'No files yet'),
        ),
      );
      if (!files.length && !error && loaded)
        empty.append(create('p', 'Files you add will appear here and in the sidebar.'));
      list.append(empty);
    }
    for (const file of visible) {
      const row = action('', () => void preview(file, inspect), 'file-row');
      row.setAttribute('aria-label', file.name);
      const source = /\.(js|ts|rs|toml|json|wasm|py|sol|sh|xml|html|css|yaml|yml)$/i.test(file.name);
      const title = create('span', file.name);
      title.title = file.name;
      row.append(
        icon(source ? 'file-code' : 'file-text'),
        title,
        create('time', new Date(file.added).toLocaleDateString()),
        create('small', formatSize(file.content.size)),
        icon('chevron-right'),
      );
      list.append(row);
    }
  }
  sort.onchange = filter.oninput = draw;
  draw();
  table.append(bar, list);
  area.append(drop, table);
  return area;
}
