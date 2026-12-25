import {
  createElement,
  Box,
  Boxes,
  KeyRound,
  Plug,
  Activity,
  LogOut,
  Database,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Search,
  X,
  Upload,
  Plus,
  Copy,
  Check,
  Download,
  Link2,
  LockKeyhole,
  Globe2,
  ShieldCheck,
  ExternalLink,
  Trash2,
  RefreshCw,
  Folder,
  File,
  FileText,
  FileImage,
  FileCode2,
  FileVideo,
  FileAudio,
  FileArchive,
  CloudUpload,
  Terminal,
  Camera,
  Code2,
  ArrowUpRight,
  Clock,
  Eye,
  EyeOff,
  Menu,
  ArrowUpDown,
  CircleCheck,
  Unlink,
  CircleAlert,
  FolderOpen,
  GitBranch,
} from 'lucide';

const $ = (s) => document.querySelector(s);
const root = $('#root'),
  dialog = $('#dialog'),
  notice = $('#notice');
const icon = (def, size = 17) =>
  createElement(def, { width: size, height: size, 'aria-hidden': 'true', 'stroke-width': 1.8 })
    .outerHTML;
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const logo = '<span class="logo"><img src="/mark.svg" alt="">FastTrack</span>';
const bytes = (n) => {
  const i = Math.max(0, Math.floor(Math.log(n || 1) / Math.log(1024)));
  return Number((n / 1024 ** i).toFixed(i ? 2 : 0)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i];
};
const when = (n) =>
  new Date(n * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const fileName = (k) => k.split('/').at(-1);
const folder = (k) => k.substring(0, k.lastIndexOf('/') + 1);
const visibility = (v) =>
  '<span class="badge ' +
  v +
  '">' +
  icon(v === 'private' ? LockKeyhole : Globe2, 13) +
  (v === 'private' ? 'Private' : 'Public') +
  '</span>';
const smallButton = (i, title, attrs) =>
  `<button type="button" class="icon" title="${title}" aria-label="${title}" ${attrs}>${icon(i)}</button>`;
const dismiss = () => smallButton(X, 'Close', 'data-close');
const links = 'https://github.com/So10-k/FastTrack';
let uploading = false;
let token = sessionStorage.getItem('ft-session'),
  me,
  toastTimer,
  page = 'objects',
  objects = [],
  keys = [],
  filter = {},
  offset = 0,
  loading = 0;
function toast(msg, bad = false) {
  clearTimeout(toastTimer);
  (dialog.open ? dialog : document.body).append(notice);
  notice.className = bad ? 'show bad' : 'show';
  notice.replaceChildren(
    createElement(bad ? CircleAlert : CircleCheck, { width: 17, height: 17 }),
    document.createTextNode(msg),
  );
  toastTimer = setTimeout(() => (notice.className = ''), 4000);
}
async function copy(value, msg = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(value);
    toast(msg);
  } catch {
    window.prompt('Copy this value', value);
  }
}
function show(html, wide = false) {
  dialog.className = wide ? 'wide' : '';
  dialog.innerHTML = html;
  if (!dialog.open) dialog.showModal();
  dialog.querySelectorAll('[data-close]').forEach((el) => (el.onclick = () => dialog.close()));
}
dialog.onclose = () => {
  document.body.append(notice);
  dialog.replaceChildren();
};
function title(text, sub = '') {
  return `<header class="dialogtitle"><div><h2>${text}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${dismiss()}</header>`;
}
function logout() {
  if (token)
    void fetch('/v1/session', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } }).catch(
      () => {},
    );
  token = null;
  me = null;
  sessionStorage.removeItem('ft-session');
  if (dialog.open) dialog.close();
  login();
}
async function api(path, method = 'GET', payload) {
  const res = await fetch('/v1/' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({ error: 'Request failed (' + res.status + ')' }));
  if (!res.ok) {
    if (res.status === 401 && me) logout();
    throw Error(data.error || 'Request failed');
  }
  return data;
}
async function guarded(fn, btn) {
  if (btn) btn.disabled = true;
  try {
    await fn();
  } catch (e) {
    toast(e.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}
function trackArt() {
  const tracks = Array.from({ length: 31 }, (_, i) => {
    const d = `M -120 ${390 + i * 12} L ${95 + i * 4} ${390 + i * 12} C ${370 + i * 4} ${390 + i * 12} ${190 + i * 7} ${95 + i * 8} ${500 + i * 7} ${95 + i * 8} L 900 ${95 + i * 8}`;
    return (
      `<path d="${d}" stroke="url(#fade)" stroke-width="1.4" opacity="${(0.38 + Math.sin(i * 0.12) * 0.45).toFixed(2)}"/>` +
      ([6, 7, 8, 9, 10, 11, 12].includes(i)
        ? `<path d="${d}" stroke="url(#hot)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${390 - i * 9} 1550" stroke-dashoffset="${-360 + i * 15}"/>`
        : '')
    );
  }).join('');
  return `<svg class="track" viewBox="0 0 710 790" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="fade"><stop stop-color="#ff7936"/><stop offset=".4" stop-color="#ff8347"/><stop offset="1" stop-color="#ae431c"/></linearGradient>
    <linearGradient id="hot"><stop stop-color="#ff4512"/><stop offset=".39" stop-color="#ff5216"/><stop offset=".74" stop-color="#ffc188"/><stop offset="1" stop-color="#ff5d17"/></linearGradient></defs>
    <g transform="translate(-12 -15) rotate(-12 355 395)">${tracks}</g>
    <g stroke="#f9c399" stroke-width="1.5" opacity=".62"><path d="M145 247h14m-7-7v14M528 547h14m-7-7v14M635 452h14m-7-7v14M65 335h14m-7-7v14"/></g>
    </svg>`;
}
function login(error = '') {
  document.title = 'Sign in · FastTrack';
  root.innerHTML = `<div class="login"><section class="art">${logo}${trackArt()}<div class="art-foot"><span>Self-hosted object storage</span><span>S3 · MCP · REST</span></div></section>
  <section class="loginpane"><div class="brand-sm">${logo}</div><form id="login"><div class="mini">${icon(LockKeyhole, 21)}</div>
    <h1>Sign in to FastTrack</h1><p>Manage your files, sharing links and access keys.</p>
    <label for="secret">Admin token</label><div class="secret"><input required id="secret" type="password" placeholder="ft_admin_…" autocomplete="current-password" autofocus>${smallButton(Eye, 'Show token', 'id="showtoken"')}</div>
    <button class="primary full" type="submit">Sign in ${icon(ArrowRight, 18)}</button>
    <div class="error" role="alert">${esc(error)}</div>
    <details><summary>Where do I find my token?</summary><p>In the FastTrack install directory, run</p><code>npm run --silent token</code><p>Use the admin token from your private <code>.env</code> file. Keep it out of shared logs and screenshots.</p></details>
  </form><a class="source" href="${links}" target="_blank" rel="noreferrer">${icon(GitBranch, 16)} View on GitHub ${icon(ArrowUpRight, 14)}</a></section></div>`;
  $('#showtoken').onclick = (e) => {
    const show = $('#secret').type === 'password';
    $('#secret').type = show ? 'text' : 'password';
    e.currentTarget.innerHTML = icon(show ? EyeOff : Eye);
    e.currentTarget.setAttribute('aria-label', show ? 'Hide token' : 'Show token');
  };
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    if (e.submitter) e.submitter.disabled = true;
    token = $('#secret').value.trim();
    await start();
  };
}
async function start() {
  if (!token) return login();
  try {
    if (!token.startsWith('ft_session_')) token = (await api('session', 'POST')).token;
    const account = await api('me');
    if (!account.admin) throw Error('Use the admin token to open this console.');
    me = account;
    sessionStorage.setItem('ft-session', token);
    shell();
    await navigate();
  } catch (e) {
    sessionStorage.removeItem('ft-session');
    login(e.message);
  }
}
const views = {
  objects: ['Objects', Boxes],
  keys: ['Access keys', KeyRound],
  integrations: ['Integrations', Plug],
  activity: ['Activity', Activity],
};
function shell() {
  root.innerHTML = `<div class="shell"><aside>
    ${logo}
    <div class="store"><span class="dbicon">${icon(Database, 18)}</span><div><b>${esc(me.bucket || 'Local disk')}</b><small>${me.storage === 's3' ? 'S3 bucket' : 'Filesystem'}</small></div></div>
    <nav>${Object.entries(views)
      .map(([id, [label, i]]) => `<a href="#${id}">${icon(i, 18)}${label}</a>`)
      .join('')}</nav>
    <div class="spacer"></div>
    <div id="usage"></div>
    <a class="help" target="_blank" rel="noreferrer" href="${links}#readme">${icon(ExternalLink, 16)} Documentation</a>
    <button id="logout">${icon(LogOut, 16)} Sign out</button>
    </aside>
    <div id="workspace"><header class="topbar"><button class="icon mobile" id="menu" aria-label="Toggle navigation">${icon(Menu, 20)}</button><span class="hostname">${esc(location.host)}</span>${icon(ChevronRight, 14)}<b id="crumb"></b><span class="spacer"></span><span class="live"><i></i>Connected</span></header>
    <article></article></div></div>`;
  $('#logout').onclick = logout;
  $('#menu').onclick = () => $('aside').classList.toggle('open');
  usage();
}
function usage() {
  $('#usage').innerHTML =
    `<div class="pair"><b>Storage</b><span>${Number(((me.used * 100) / me.quota).toFixed(1))}%</span></div><progress value="${me.used}" max="${me.quota}"></progress><small>${bytes(me.used)} of ${bytes(me.quota)}</small>`;
}
async function refreshUsage() {
  me = await api('me');
  usage();
}
async function navigate() {
  if (!me || uploading) return;
  page = Object.hasOwn(views, location.hash.slice(1)) ? location.hash.slice(1) : 'objects';
  const name = views[page][0];
  document.title = name + ' · FastTrack';
  $('#crumb').textContent = name;
  if (dialog.open) dialog.close();
  $('aside').classList.remove('open');
  document
    .querySelectorAll('nav a')
    .forEach((el) => el.classList.toggle('active', el.hash === '#' + page));
  filter = {};
  offset = 0;
  await guarded(() =>
    ({ objects: renderObjects, keys: renderKeys, integrations: integrations, activity: activity })[
      page
    ](),
  );
}
window.addEventListener('hashchange', navigate);
function heading(name, sub, button = '') {
  return `<div class="head"><div><h1>${name}</h1><p>${sub}</p></div>${button}</div>`;
}
function fileIcon(f) {
  const kind = f.type.split('/')[0];
  let [i, cls] = {
    image: [FileImage, 'purple'],
    audio: [FileAudio, 'green'],
    video: [FileVideo, 'pink'],
    text: [FileText, 'blue'],
  }[kind] || [File, 'gray'];
  if (/(zip|gzip|tar|rar|compressed)/.test(f.type)) [i, cls] = [FileArchive, 'amber'];
  if (/(javascript|json|css|html|xml)/.test(f.type)) [i, cls] = [FileCode2, 'blue'];
  if (f.type === 'application/pdf') [i, cls] = [FileText, 'red'];
  if (f.preview === 'office')
    [i, cls] = [
      FileText,
      /\.(xlsx?|ods)$/i.test(f.key) ? 'green' : /\.(pptx?|odp)$/i.test(f.key) ? 'amber' : 'blue',
    ];
  return `<span class="fileicon ${cls}">${icon(i, 19)}</span>`;
}
async function renderObjects() {
  $('article').innerHTML =
    heading(
      'Objects <span id="count"></span>',
      'Upload files and control who can access them.',
      `<button class="primary" id="upload">${icon(Upload)} Upload files</button>`,
    ) +
    `<div class="tools"><div class="search">${icon(Search)}<input type="search" id="search" aria-label="Search objects" placeholder="Search by name or path"></div>
  <select aria-label="Filter visibility" id="visibility"><option value="">All access</option><option value="private">Private</option><option value="public">Public</option></select>
  <select aria-label="Sort objects" id="sort"><option value="newest">Newest first</option><option value="name">Name A–Z</option><option value="size">Largest first</option></select>
  ${smallButton(RefreshCw, 'Refresh', 'id="reload"')}</div><div id="list" aria-live="polite"></div>`;
  $('#upload').onclick = () => uploader();
  $('#reload').onclick = () =>
    guarded(async () => {
      await load();
      await refreshUsage();
    });
  let timeout;
  for (const field of ['search', 'visibility', 'sort']) {
    $('#' + field).oninput = (e) => {
      if (e.target.value) filter[field] = e.target.value;
      else delete filter[field];
      clearTimeout(timeout);
      offset = 0;
      timeout = setTimeout(() => guarded(load), field === 'search' ? 180 : 0);
    };
  }
  await load();
}
async function load() {
  const turn = ++loading;
  const data = await api('objects?' + new URLSearchParams({ ...filter, offset, limit: 30 }));
  if (page !== 'objects' || turn !== loading) return;
  $('#count').textContent = data.total;
  objects = data.items;
  if (!objects.length) {
    if (offset > 0) {
      offset = Math.max(offset - 30, 0);
      return load();
    }
    const filtered = filter.visibility || filter.search;
    $('#list').innerHTML = filtered
      ? `<div class="empty">${icon(Search, 28)}<h2>No matches</h2><p>Try another name or access filter.</p><button id="clear">Clear filters</button></div>`
      : `<div class="empty drop" id="drop"><div class="boxart">${icon(Box, 47)}</div><h2>Drop your first file here</h2><p>All file types supported, up to ${bytes(me.maxBytes)} each.<br>Objects are private by default.</p>
    <button id="browse">${icon(Plus)} Choose files</button></div>
    <div class="quick"><a href="#integrations">${icon(Terminal, 20)}<span><b>Connect an AI agent</b><small>Use MCP to upload files and share links.</small></span>${icon(ChevronRight)}</a>
    <a href="#integrations">${icon(Camera, 20)}<span><b>Set up ShareX</b><small>Send captures to your own storage.</small></span>${icon(ChevronRight)}</a></div>`;
    if (filtered) $('#clear').onclick = () => navigate();
    else $('#browse').onclick = () => uploader([], true);
    return;
  }
  $('#list').innerHTML =
    `<div class="table"><table><thead><tr><th>Object</th><th>Access</th><th class="optional">Size</th><th class="date">Uploaded</th><th></th></tr></thead>
  <tbody>${objects
    .map(
      (
        f,
        i,
      ) => `<tr data-index="${i}"><td><button class="filebtn">${fileIcon(f)}<span><b>${esc(fileName(f.key))}</b>${folder(f.key) ? `<small>${esc(folder(f.key))}</small>` : ''}</span></button></td>
  <td>${visibility(f.visibility)}</td><td class="optional mono">${bytes(f.size)}</td><td class="date">${when(f.created)}</td><td class="actions">${f.preview ? smallButton(Eye, 'Preview document', 'data-open') : ''}${smallButton(Link2, f.preview ? 'Copy preview link' : f.publicUrl ? 'Copy public URL' : 'Copy signed URL', 'data-link')}${smallButton(Download, 'Download', 'data-download')}${smallButton(ChevronRight, 'Object details', 'data-detail')}</td></tr>`,
    )
    .join('')}</tbody></table>
  <footer><span>${offset + 1}–${offset + objects.length} of ${data.total} objects · ${bytes(data.bytes)}</span><span>${smallButton(ChevronLeft, 'Previous page', 'id="prev" ' + (!offset ? 'disabled' : ''))}${smallButton(ChevronRight, 'Next page', 'id="next" ' + (offset + objects.length >= data.total ? 'disabled' : ''))}</span></footer></div>`;
  $('#next').onclick = () => {
    offset += 30;
    guarded(load);
  };
  $('#prev').onclick = () => {
    offset -= 30;
    guarded(load);
  };
  $('#list').onclick = (e) => {
    const row = e.target.closest('tr[data-index]');
    if (!row) return;
    const f = objects[+row.dataset.index];
    guarded(async () => {
      if (e.target.closest('[data-open]')) await openPreview(f);
      else if (e.target.closest('[data-link]')) await copyURL(f);
      else if (e.target.closest('[data-download]')) await download(f);
      else details(f);
    });
  };
}
const sign = (f, expiresIn, download = false) =>
  api('objects/' + f.id + '/links', 'POST', { expiresIn, download });
async function openPreview(f, lifetime = me.linkTTL) {
  const link = f.publicPreviewUrl || (await sign(f, lifetime)).previewUrl;
  if (!link) throw Error('Preview unavailable. Download the original instead.');
  location.assign(link);
}
async function copyURL(f, type = 'shareUrl', lifetime = me.linkTTL) {
  const links = f.publicUrl
    ? {
        shareUrl: f.publicPreviewUrl || f.publicUrl,
        url: f.publicUrl,
        downloadUrl: f.publicUrl.replace('/f/', '/download/'),
      }
    : await sign(f, lifetime);
  await copy(
    links[type],
    links.expires ? 'Copied · expires ' + when(links.expires) : 'Public link copied',
  );
}
async function download(f) {
  const { url } = await sign(f, 600, true);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName(f.key);
  a.click();
}
function details(f) {
  const isPublic = f.visibility === 'public';
  const canPreview = /^image\/(png|jpeg|gif|webp|avif)$/.test(f.type) && f.size < 15 * 1024 ** 2;
  show(
    title('Object details') +
      `
    <div class="filename">${fileIcon(f)} <b>${esc(f.key)}</b></div>
    ${canPreview ? '<div class="preview"><img alt="Object preview"></div>' : ''}
    ${f.preview ? '<button class="full" id="open-preview">' + icon(Eye) + ' Preview document</button>' : ''}
    <dl><dt>Access</dt><dd>${visibility(f.visibility)}</dd><dt>Size</dt><dd>${bytes(f.size)}</dd>
    <dt>Content type</dt><dd>${esc(f.type)}</dd><dt>Uploaded</dt><dd>${when(f.created)}</dd>
    <dt>Object ID</dt><dd class="mono">${esc(f.id)}</dd><dt>SHA-256</dt><dd class="mono">${esc(f.sha256)}</dd>
    ${f.storageKey ? `<dt>S3 key</dt><dd class="mono">${esc(f.storageKey)}</dd>` : ''}</dl>
    <div class="line"></div>
    <div class="pair"><b>Share a link</b><span class="muted">${isPublic ? 'Public' : 'Signed'}</span></div>
    ${f.preview ? '<label class="link-format">Open as<select id="linktype"><option value="shareUrl">Browser preview</option><option value="url">Direct file</option><option value="downloadUrl">Download original</option></select></label>' : ''}
    <div class="buttons">${isPublic ? '' : `<select id="ttl" aria-label="Link lifetime" title="Link lifetime"><option value="300">5 minutes</option><option value="3600" selected>1 hour</option><option value="86400">1 day</option><option value="604800">7 days</option></select>`}
    <button class="primary" id="copylink">${icon(Link2)} Copy ${isPublic ? 'public' : 'signed'} link</button>
    ${smallButton(Download, 'Download', 'id="download"')}</div>
    <div class="line"></div>
    <div class="buttons wrap"><button id="change">${icon(isPublic ? LockKeyhole : Globe2)} Make ${isPublic ? 'private' : 'public'}</button>
    ${isPublic ? '' : `<button id="revoke">${icon(Unlink)} Revoke links</button>`}
    <button class="danger" id="delete">${icon(Trash2)} Delete</button></div>`,
  );
  if (canPreview) {
    const img = $('.preview img');
    guarded(async () => {
      img.src = f.publicUrl || (await sign(f, 300)).url;
    });
    img.onerror = () => (img.parentNode.hidden = true);
  }
  const lifetime = () => Number($('#ttl')?.value || me.linkTTL);
  if (f.preview)
    $('#open-preview').onclick = (e) => guarded(() => openPreview(f, lifetime()), e.currentTarget);
  $('#copylink').onclick = (e) =>
    guarded(() => copyURL(f, $('#linktype')?.value ?? 'shareUrl', lifetime()), e.currentTarget);
  $('#download').onclick = () => guarded(() => download(f));
  const act = (prompt, body) => {
    if (confirm(prompt))
      guarded(async () => {
        await api('objects/' + f.id, body ? 'PATCH' : 'DELETE', body);
        dialog.close();
        await load();
        await refreshUsage();
        toast(body ? 'Object updated' : 'Object deleted');
      });
  };
  const warning = ' Cached public copies may remain for up to ' + me.publicTTL + ' seconds.';
  $('#change').onclick = () =>
    act(
      isPublic
        ? 'Make this object private?' + warning
        : 'Anyone with the URL will be able to access this file. Publish it?',
      { visibility: isPublic ? 'private' : 'public' },
    );
  if (!isPublic)
    $('#revoke').onclick = () =>
      act('Invalidate every signed download link for this object?', { revokeLinks: true });
  $('#delete').onclick = () => act('Permanently delete ' + f.key + '?' + (isPublic ? warning : ''));
}
async function sendFile(file, key, visibility, update) {
  if (file.size > me.maxBytes) throw Error('Exceeds ' + bytes(me.maxBytes) + ' limit');
  const ticket = await api('uploads', 'POST', {
    key,
    visibility,
    expiresIn: 3600,
    maxBytes: Math.max(1, file.size),
  });
  const step = ticket.chunkBytes;
  for (let start = 0; start <= file.size; start += step) {
    const end = Math.min(file.size, start + step);
    const receipt = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', ticket.url);
      if (file.size > step)
        xhr.setRequestHeader('Content-Range', 'bytes ' + start + '-' + (end - 1) + '/' + file.size);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => update(start + e.loaded);
      xhr.onerror = () => reject(Error('Network error. Please retry.'));
      xhr.onload = () => {
        let payload = {};
        try {
          payload = JSON.parse(xhr.responseText);
        } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(payload);
        else reject(Error(payload.error || 'Upload failed (' + xhr.status + ')'));
      };
      xhr.send(file.slice(start, end));
    });
    if (end === file.size) return receipt;
  }
}

function uploader(files = [], picker = false) {
  show(
    title(
      'Upload files',
      'Up to ' + bytes(me.maxBytes) + ' per file. Existing objects are never overwritten.',
    ) +
      `
  <form id="batch"><input type="file" hidden multiple id="picker">
  <button type="button" class="drop" id="browse">${icon(CloudUpload, 28)} <b>Drop files or click to browse</b></button>
  <div id="queue"></div>
  <div id="options"><label for="prefix">Folder <span>optional</span></label><input id="prefix" placeholder="e.g. projects/images/">
  <label for="vis">Access</label><select id="vis"><option value="private">Private · signed links only</option><option value="public">Public · anyone with the URL</option></select></div>
  <div class="buttons right"><button type="button" data-close>Cancel</button><button id="send" class="primary" disabled>${icon(Upload)} Upload</button></div>
  </form>`,
  );
  const queue = [];
  const add = (items) => {
    if (uploading) return;
    for (const f of items) if (!queue.some((v) => v.name === f.name)) queue.push(f);
    $('#queue').innerHTML = queue
      .map(
        (f, i) =>
          `<div class="queued"><div class="pair"><b>${esc(f.name)}</b><small>${bytes(f.size)}</small>${smallButton(X, 'Remove file', 'data-remove="' + i + '"')}</div><progress max="${f.size || 1}" value="0" hidden></progress><div class="outcome"></div></div>`,
      )
      .join('');
    $('#send').disabled = !queue.length;
    $('#queue')
      .querySelectorAll('button')
      .forEach(
        (el) =>
          (el.onclick = () => {
            queue.splice(+el.dataset.remove, 1);
            add([]);
          }),
      );
  };
  $('#browse').onclick = () => $('#picker').click();
  $('#picker').onchange = (e) => {
    add(e.target.files);
    e.target.value = '';
  };
  $('#batch').ondrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    add(e.dataTransfer.files);
  };
  add(files);
  if (picker) $('#picker').click();
  $('#batch').onsubmit = async (e) => {
    e.preventDefault();
    if (!queue.length || uploading) return;
    uploading = true;
    const prefix = $('#prefix').value.trim().replace(/\/+$/, '');
    const access = $('#vis').value;
    dialog.querySelectorAll('input,button,select').forEach((el) => (el.disabled = true));
    dialog.oncancel = (e) => e.preventDefault();
    let done = 0;
    for (const [i, file] of queue.entries()) {
      const el = document.querySelectorAll('.queued')[i],
        out = el.querySelector('.outcome'),
        progress = el.querySelector('progress');
      progress.hidden = false;
      try {
        const result = await sendFile(
          file,
          (prefix ? prefix + '/' : '') + file.name,
          access,
          (v) => (progress.value = v),
        );
        done++;
        progress.value = progress.max;
        out.innerHTML = `<span class="ok">Uploaded</span>${result.previewUrl ? '<a class="view-upload" rel="noopener noreferrer" target="_blank" href="' + esc(result.previewUrl) + '">' + icon(Eye, 14) + ' Preview</a>' : ''}<button type="button" class="bare">${icon(Copy, 14)} Copy link</button>`;
        out.querySelector('button').onclick = () =>
          copy(
            result.shareUrl || result.url,
            result.expires ? 'Copied · expires ' + when(result.expires) : 'Public link copied',
          );
      } catch (e) {
        out.textContent = e.message;
        out.classList.add('error');
      }
    }
    uploading = false;
    dialog.oncancel = null;
    $('#options').hidden = true;
    $('#browse').hidden = true;
    dialog.querySelectorAll('[data-remove]').forEach((el) => (el.hidden = true));
    dialog.querySelector('[data-close]').disabled = false;
    $('#batch .buttons').innerHTML =
      `<b>${done} of ${queue.length} uploaded</b><button class="primary" type="button" id="done">Done ${icon(Check)}</button>`;
    $('#done').onclick = () => dialog.close();
    await guarded(async () => {
      await load();
      await refreshUsage();
    });
  };
}
document.addEventListener('dragover', (e) => {
  if (me && e.dataTransfer.types.includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  if (!me) return;
  e.preventDefault();
  if (!dialog.open && page === 'objects' && e.dataTransfer.files.length) uploader(e.dataTransfer.files);
});
document.addEventListener('paste', (e) => {
  if (me && !dialog.open && page === 'objects' && e.clipboardData.files.length)
    uploader(e.clipboardData.files);
});
async function renderKeys() {
  $('article').innerHTML =
    heading(
      'Access keys',
      'Give each app its own permissions and folder.',
      `<button class="primary" id="newkey">${icon(Plus)} Create key</button>`,
    ) + `<div id="keylist"></div>`;
  $('#newkey').onclick = () => keyForm();
  keys = await api('keys');
  if (page !== 'keys') return;
  $('#keylist').innerHTML = keys.length
    ? `<div class="table"><table><thead><tr><th>Name</th><th>Permissions</th><th class="optional">Expires</th><th></th></tr></thead><tbody>${keys
        .map(
          (k, i) => `<tr>
  <td><b>${esc(k.name)}</b><small class="mono">${esc(k.prefix || 'All folders')}</small></td>
  <td>${k.scopes.map((s) => `<span class="scope">${esc(s)}</span>`).join(' ')}</td>
  <td class="optional">${k.expires ? when(k.expires) : 'Never'}</td>
  <td class="actions">${smallButton(Trash2, 'Revoke key', 'data-revoke="' + i + '"')}</td></tr>`,
        )
        .join('')}</tbody></table></div>`
    : `<div class="empty">${icon(KeyRound, 36)}<h2>No access keys yet</h2><p>Create a key for your first agent or app.</p><a href="#integrations">Browse integrations →</a></div>`;
  document.querySelectorAll('[data-revoke]').forEach(
    (el) =>
      (el.onclick = () =>
        guarded(async () => {
          const k = keys[+el.dataset.revoke];
          if (
            !confirm(
              'Revoke ' +
                k.name +
                '? This stops API access and outstanding uploads. Existing download links remain valid until revoked or expired.',
            )
          )
            return;
          await api('keys/' + k.id, 'DELETE');
          await renderKeys();
          toast('Access key revoked');
        })),
  );
}
const scopeLabels = {
  read: 'List files and sign downloads',
  write: 'Create files and sign uploads',
  publish: 'Make files public or private and revoke links',
  delete: 'Permanently delete files',
};
function keyForm(kind = '') {
  const share = kind === 'sharex',
    mcp = kind === 'mcp';
  show(
    title(
      share ? 'Connect ShareX' : mcp ? 'Connect an agent' : 'Create access key',
      'Only share this key with the app that needs it.',
    ) +
      `
  <form id="keyform">
    <label for="keyname">Name</label><input required id="keyname" maxlength="60" placeholder="Build pipeline" value="${share ? 'ShareX' : mcp ? 'MCP agent' : ''}">
    <label for="scope">Folder <span>leave empty for all folders</span></label><input id="scope" placeholder="projects/" value="${share ? 'sharex/' : mcp ? 'agents/' : ''}">
    <label for="lifetime">Key lifetime</label><select id="lifetime"><option value="2592000">30 days</option><option value="7776000">90 days</option><option value="31536000">1 year</option><option value="0" ${share ? 'selected' : ''}>Until revoked</option></select>
    ${
      share
        ? `<label for="mode">ShareX links</label><select id="mode"><option value="private">Private · expire after ${me.linkTTL} seconds</option><option value="public">Public · permanent link</option></select>`
        : `<fieldset><legend>Permissions</legend>${Object.entries(scopeLabels)
            .map(
              ([s, desc]) =>
                `<label><input type="checkbox" name="scopes" value="${s}" ${['read', 'write'].includes(s) ? 'checked' : ''}><strong>${s}</strong><span>${desc}</span></label>`,
            )
            .join('')}</fieldset>`
    }
    <div class="buttons right"><button type="button" data-close>Cancel</button><button class="primary">${icon(KeyRound)} Create key</button></div>
  </form>`,
  );
  $('#keyform').onsubmit = (e) => {
    e.preventDefault();
    guarded(async () => {
      const pub = share && $('#mode').value === 'public';
      const scopes = share
        ? pub
          ? ['write', 'publish']
          : ['write']
        : new FormData($('#keyform')).getAll('scopes');
      if (!scopes.length) throw Error('Choose at least one permission');
      const expiresIn = +$('#lifetime').value;
      const p = $('#scope').value.trim().replace(/\/+$/, '');
      const k = await api('keys', 'POST', {
        name: $('#keyname').value.trim(),
        prefix: p ? p + '/' : '',
        scopes,
        ...(expiresIn ? { expiresIn } : {}),
      });
      show(
        title('Access key created', 'Save this key now. You won’t be able to view it again.') +
          `<div class="code"><code>${esc(k.token)}</code>${smallButton(Copy, 'Copy key', 'id="copykey"')}</div>
      ${share ? `<p>Import the downloaded file in ShareX. It contains this key, so keep it private.</p><button class="full primary" id="sxcu">${icon(Download)} Download FastTrack.sxcu</button>` : ''}
      ${mcp ? `<p>Connect to <code>${esc(me.origin)}/mcp</code> with this key as a bearer token. Your folder is <code>${esc(k.prefix || '/')}</code>.</p>` : ''}
      <div class="buttons right"><button data-close>Done</button></div>`,
      );
      $('#copykey').onclick = () => copy(k.token);
      if (share) $('#sxcu').onclick = () => sharex(k.token, pub);
      if (page === 'keys') await renderKeys();
    }, e.submitter);
  };
}
function sharex(token, pub) {
  const config = {
    Version: '16.1.0',
    Name: 'FastTrack',
    DestinationType: 'ImageUploader, FileUploader',
    RequestMethod: 'POST',
    RequestURL: me.origin + '/v1/upload?visibility=' + (pub ? 'public' : 'private'),
    Headers: { Authorization: 'Bearer ' + token },
    Body: 'MultipartFormData',
    FileFormName: 'file',
    URL: '{json:shareUrl}',
    ErrorMessage: '{json:error}',
  };
  const a = document.createElement('a');
  a.download = 'FastTrack.sxcu';
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function integrations() {
  const url = me.origin + '/mcp';
  const cmd = `curl -H "Authorization: Bearer $FASTTRACK_TOKEN" \\\n  -F "file=@./report.pdf" \\\n  "${me.origin}/v1/upload"`;
  const toml = `[mcp_servers.fasttrack]\nurl = "${url}"\nbearer_token_env_var = "FASTTRACK_TOKEN"`;
  const code = (s) =>
    `<div class="code"><code>${esc(s)}</code>${smallButton(Copy, 'Copy', 'data-copy')}</div>`;
  $('article').innerHTML =
    heading('Integrations', 'Connect agents, desktop tools and your own apps.') +
    `
  <div class="cards">
    <section class="card"><div class="cardtitle">${icon(Terminal, 22)}<h2>AI agents</h2></div><p>Use Streamable HTTP with a scoped bearer key, or run the local stdio bridge.</p>
    ${code(url)}<details><summary>Codex configuration</summary>${code(toml)}<p>Set FASTTRACK_TOKEN in your client environment.</p></details>
    <button class="primary" id="agent">${icon(Plus)} Create agent key</button></section>
    <section class="card"><div class="cardtitle">${icon(Camera, 22)}<h2>ShareX</h2></div><p>Upload screenshots and files from Windows. The custom uploader includes a separate key for your captures.</p>
    <ol><li>Choose a folder and link lifetime.</li><li>Download your private .sxcu file.</li><li>Double-click it to import into ShareX.</li></ol>
    <button class="primary" id="sharex">${icon(Download)} Set up ShareX</button></section>
    <section class="card"><div class="cardtitle">${icon(Code2, 22)}<h2>HTTP API</h2></div><p>Upload from a script or request a signed URL from an app backend.</p>${code(cmd)}
    <div class="buttons wrap"><button id="api">${icon(KeyRound)} Create API key</button><a class="action" href="/openapi.json" download="fasttrack.openapi.json">${icon(Download, 16)} OpenAPI</a></div></section>
    <section class="card"><div class="cardtitle">${icon(Database, 22)}<h2>Object storage</h2></div>
    <p>${me.storage === 's3' ? 'Files live in your private S3 bucket. Each object’s details include its native S3 key.' : 'This deployment stores file bytes on disk. You can also start a new instance with S3 storage.'}</p>
    <dl><dt>Backend</dt><dd>${me.storage === 's3' ? 'S3' : 'Local disk'}</dd><dt>Object limit</dt><dd>${bytes(me.maxBytes)}</dd><dt>Public cache</dt><dd>${me.publicTTL} seconds</dd></dl>
    <a class="action" href="${links}#deployment" target="_blank" rel="noreferrer">Deployment guide ${icon(ExternalLink, 16)}</a></section>
  </div>`;
  $('#agent').onclick = () => keyForm('mcp');
  $('#sharex').onclick = () => keyForm('sharex');
  $('#api').onclick = () => keyForm();
  document
    .querySelectorAll('[data-copy]')
    .forEach((el) => (el.onclick = () => copy(el.previousElementSibling.textContent)));
}
async function activity() {
  const rows = await api('activity');
  if (page !== 'activity') return;
  $('article').innerHTML =
    heading(
      'Activity',
      'The latest 100 management actions and uploads.',
      `<button id="refresh">${icon(RefreshCw)} Refresh</button>`,
    ) +
    (rows.length
      ? `<div class="table"><table><thead><tr><th>Action</th><th>Target</th><th class="optional">By</th><th class="date">When</th></tr></thead><tbody>${rows.map((a) => `<tr><td>${esc(a.action)}</td><td class="path">${esc(a.target)}</td><td class="optional">${esc(a.actor)}</td><td class="date">${when(a.created)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">' +
        icon(Activity, 32) +
        '<h2>No activity yet</h2><p>Uploads, links and key changes will appear here.</p></div>');
  $('#refresh').onclick = () => guarded(activity);
}
if (location.hash.startsWith('#login=')) {
  token = location.hash.slice(7);
  history.replaceState(null, '', location.pathname);
}
start();
