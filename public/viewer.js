import {
  createElement,
  Link2,
  Download,
  Minus,
  Plus,
  PanelLeft,
  WrapText,
  MoveHorizontal,
  Scan,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  FileX2,
  LockKeyhole,
  Globe2,
  Check,
} from 'lucide';

const $ = (selector) => document.querySelector(selector);
const svg = (icon, size = 17) =>
  createElement(icon, { width: size, height: size, 'aria-hidden': 'true', 'stroke-width': 1.85 });
const icons = {
  Link2,
  Download,
  Minus,
  Plus,
  PanelLeft,
  WrapText,
  MoveHorizontal,
  Scan,
  ChevronLeft,
  ChevronRight,
  Maximize,
};
document.querySelectorAll('i[data-icon]').forEach((el) => el.replaceWith(svg(icons[el.dataset.icon])));
const { kind, size } = document.body.dataset;
const viewport = $('#viewport'),
  pages = $('#pages'),
  side = $('#sidebar');
const mobile = matchMedia('(max-width:650px)');
const clamp = (n, lo, hi) => Math.min(Math.max(n, lo), hi);
const pressed = (sel, on) => $(sel).setAttribute('aria-pressed', String(on));
const bytes = (n) =>
  n >= 1048576
    ? (n / 1048576).toFixed(1) + ' MiB'
    : n >= 1024
      ? Math.round(n / 1024) + ' KiB'
      : n + ' B';
const url = (route) => {
  const u = new URL(location.href);
  u.pathname = u.pathname.replace(/^\/view\//, '/' + route + '/');
  u.hash = '';
  return u;
};
const expires = Number(url('view').searchParams.get('expires'));
let toastTime;
function toast(message) {
  clearTimeout(toastTime);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTime = setTimeout(() => ($('#toast').hidden = true), 2800);
}
function error(message, detail, retry = false) {
  $('#state').hidden = false;
  $('.statusicon').replaceChildren(svg(FileX2, 36));
  $('#message').textContent = message;
  $('#detail').textContent = detail;
  $('#retry').hidden = !retry;
  $('#retry').onclick = () => location.reload();
  $('nav').hidden = true;
}
function unavailable() {
  $('.actions').hidden = true;
  error(
    'This link is unavailable',
    'It may have expired or been revoked. Ask the sender for a fresh link.',
  );
}
function ready() {
  $('#state').hidden = true;
  $('nav').hidden = false;
}
function configureHeader() {
  const name = decodeURIComponent(location.pathname.split('/').at(-1));
  $('#name').textContent = $('#name').title = name;
  document.title = name + ' · FastTrack';
  const meta = $('#meta');
  const access = expires
    ? 'Expires ' +
      new Date(expires * 1000).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
    : 'Public';
  const label = document.createElement('span');
  label.textContent = access;
  label.title = access;
  const format = document.createElement('span');
  format.className = 'format';
  format.textContent = name.split('.').at(-1).toUpperCase() + ' ·';
  const weight = document.createElement('span');
  weight.className = 'weight';
  weight.textContent = bytes(+size) + ' ·';
  meta.append(format, weight, svg(expires ? LockKeyhole : Globe2, 12), label);
  $('.actions').hidden = false;
  $('#download').href = url('download');
  $('#download').download = name;
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(url('view').href);
      $('#copy svg').replaceWith(svg(Check));
      toast('Preview link copied');
      setTimeout(() => $('#copy svg').replaceWith(svg(Link2)), 2000);
    } catch {
      window.prompt('Copy preview link', url('view').href);
    }
  };
  $('#full').hidden = !document.fullscreenEnabled;
  $('#full').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast('Full screen is unavailable in this browser.');
    }
  };
  document.addEventListener('fullscreenchange', () => {
    const full = !!document.fullscreenElement;
    $('#full').replaceChildren(svg(full ? Minimize : Maximize));
    $('#full').setAttribute(
      'aria-label',
      ($('#full').title = full ? 'Exit full screen' : 'Full screen'),
    );
  });
}
function zoomButtons(factor, min, max) {
  $('#scale').textContent = Math.round(factor * 100) + '%';
  $('#less').disabled = factor <= min;
  $('#more').disabled = factor >= max;
}
async function load(route) {
  const response = await fetch(url(route), { credentials: 'omit', redirect: 'error' });
  if (!response.ok) throw Object.assign(new Error('File unavailable'), { status: response.status });
  return response;
}
async function showText() {
  for (const selector of ['#pager', '.fit', '#thumbs']) $(selector).hidden = true;
  $('#wrap').hidden = false;
  const pre = document.createElement('pre');
  pre.dir = 'auto';
  pre.textContent = (await (await load('f')).text()) || 'This file is empty.';
  pages.append(pre);
  let zoom = 1;
  const change = (value) => {
    zoom = clamp(value, 0.6, 3);
    pre.style.fontSize = 15 * zoom + 'px';
    zoomButtons(zoom, 0.6, 3);
  };
  $('#wrap').onclick = () => pressed('#wrap', !pre.classList.toggle('nowrap'));
  $('#less').onclick = () => change(zoom - 0.1);
  $('#more').onclick = () => change(zoom + 0.1);
  $('#scale').onclick = () => change(1);
  ready();
}
async function showDocument() {
  const office = kind === 'office';
  $('#message').textContent = office ? 'Preparing document…' : 'Opening PDF…';
  $('#detail').textContent = office ? 'The first preview may take a moment.' : '';
  const [lib, source] = await Promise.all([
    import('/pdfjs/pdf.min.mjs'),
    office
      ? load('render')
          .then((r) => r.arrayBuffer())
          .then((data) => ({ data: new Uint8Array(data) }))
      : { url: url('f').href, rangeChunkSize: 524288, disableAutoFetch: true, disableStream: true },
  ]);
  lib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
  const task = lib.getDocument({
    ...source,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
    disableWorkerRendering: true,
    enableXfa: false,
    maxImageSize: 48 * 1024 * 1024,
    withCredentials: false,
  });
  task.onProgress = ({ loaded, total }) => {
    if (total && !office && loaded < total)
      $('#detail').textContent = Math.floor((100 * loaded) / total) + '% loaded';
  };
  const pdf = await task.promise;
  const first = await pdf.getPage(1);
  const count = pdf.numPages;
  if (count > 5000)
    return error(
      'This document is too long to preview',
      'Download the original to read all ' + count.toLocaleString() + ' pages.',
    );
  const dims = (p) => p.getViewport({ scale: 4 / 3 });
  const base = dims(first);
  const entries = [];
  const visible = new Set();
  let zoom = 1,
    mode = 'auto',
    current = 1,
    frame = null;
  const min = 0.1,
    max = 4;
  const gutter = () => parseFloat(getComputedStyle(pages).paddingLeft);
  const widthZoom = () => Math.max(0.02, (viewport.clientWidth - 2 * gutter()) / base.width);
  const pageZoom = () =>
    Math.min(widthZoom(), Math.max(0.02, (viewport.clientHeight - 2 * gutter()) / base.height));
  function sizePage(e) {
    const w = e.w * zoom,
      h = e.h * zoom;
    e.el.style.width = Math.max(1, Math.floor(w)) + 'px';
    e.el.style.height = Math.max(1, Math.floor(h)) + 'px';
    const factor = Math.min(112 / e.w, 158 / e.h);
    e.box.style.width = Math.max(1, Math.floor(e.w * factor)) + 'px';
    e.box.style.height = Math.max(1, Math.floor(e.h * factor)) + 'px';
  }
  function clear(e) {
    e.render?.cancel();
    e.layer?.cancel();
    e.layer = e.render = e.draw = null;
    e.el.replaceChildren();
  }
  function pageNumber(n, follow) {
    const old = entries[current - 1];
    old?.thumb.removeAttribute('aria-current');
    current = n;
    const e = entries[n - 1];
    e.thumb.setAttribute('aria-current', 'page');
    if (document.activeElement !== $('#page')) $('#page').value = n;
    $('#prev').disabled = n === 1;
    $('#next').disabled = n === count;
    if (!side.hidden && follow) {
      const r = e.thumb.getBoundingClientRect(),
        s = side.getBoundingClientRect();
      if (r.top < s.top || r.bottom > s.bottom) e.thumb.scrollIntoView({ block: 'nearest' });
    }
  }
  function position(n) {
    return (
      entries[n - 1].el.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      viewport.scrollTop
    );
  }
  function go(n) {
    n = clamp(Math.round(Number(n)) || current, 1, count);
    viewport.scrollTop = position(n) - gutter();
    pageNumber(n, true);
    $('#page').value = n;
  }
  function updateCurrent() {
    frame = null;
    const target = viewport.getBoundingClientRect().top + viewport.clientHeight * 0.37;
    let best = null,
      distance = Infinity;
    for (const e of visible) {
      const rect = e.el.getBoundingClientRect();
      const d = Math.max(0, rect.top - target, target - rect.bottom);
      if (d < distance) {
        best = e;
        distance = d;
      }
    }
    if (
      viewport.scrollTop > 0 &&
      viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1
    )
      best = entries.at(-1);
    if (best && best.n !== current) pageNumber(best.n, true);
  }
  function requestCurrent() {
    if (!frame) frame = requestAnimationFrame(updateCurrent);
  }
  function handleError(err) {
    if (err?.name === 'RenderingCancelledException' || err?.name === 'AbortException') return;
    if (err?.status === 403 || err?.status === 404 || (expires && expires * 1000 <= Date.now()))
      return unavailable();
    error(
      'Couldn’t show this page',
      'Try opening the preview again, or download the original document.',
      true,
    );
  }
  const renderOptions = (canvas, pageView, ratio) => {
    const s = Math.min(
      ratio,
      Math.sqrt(8400000 / (pageView.width * pageView.height)),
      8192 / Math.max(pageView.width, pageView.height),
    );
    canvas.width = Math.max(1, Math.floor(pageView.width * s));
    canvas.height = Math.max(1, Math.floor(pageView.height * s));
    return {
      canvas,
      viewport: pageView,
      transform: [s, 0, 0, s, 0, 0],
      annotationMode: lib.AnnotationMode.ENABLE,
    };
  };
  async function drawPage(e) {
    if (e.draw) return;
    const token = (e.draw = {});
    const p = await pdf.getPage(e.n);
    if (token !== e.draw) return;
    e.page = p;
    const natural = dims(p);
    if (e.w !== natural.width || e.h !== natural.height) {
      e.w = natural.width;
      e.h = natural.height;
      sizePage(e);
    }
    const view = p.getViewport({ scale: (zoom * 4) / 3 });
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const render = (e.render = p.render(renderOptions(canvas, view, Math.max(1.6, devicePixelRatio))));
    await render.promise;
    if (token !== e.draw) return;
    e.render = null;
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    layer.style.setProperty('--total-scale-factor', String(view.scale * view.userUnit));
    e.el.replaceChildren(canvas, layer);
    if (!$('#state').hidden && !$('.spinner')) return;
    $('#state').hidden = true;
    // Keep text selectable without running PDF actions, scripts or form widgets.
    try {
      const textLayer = (e.layer = new lib.TextLayer({
        container: layer,
        viewport: view,
        textContentSource: p.streamTextContent(),
      }));
      await textLayer.render();
    } catch {
      layer.remove();
    }
  }
  async function drawThumb(e) {
    if (e.box.firstChild || e.drawingThumb) return;
    e.drawingThumb = true;
    try {
      const p = await pdf.getPage(e.n);
      if (!e.near || side.hidden) return;
      const v = dims(p);
      const view = p.getViewport({ scale: (4 / 3) * Math.min(112 / v.width, 158 / v.height) });
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      await p.render(renderOptions(canvas, view, 2)).promise;
      if (e.near && !side.hidden) e.box.replaceChildren(canvas);
    } finally {
      e.drawingThumb = false;
    }
  }
  const observePages = new IntersectionObserver(
    (items) => {
      for (const { isIntersecting, target } of items) {
        const e = entries[Number(target.dataset.n) - 1];
        if (isIntersecting) {
          visible.add(e);
          void drawPage(e).catch(handleError);
        } else {
          visible.delete(e);
          clear(e);
          e.page?.cleanup();
        }
      }
      requestCurrent();
    },
    { root: viewport, rootMargin: '320px 0px' },
  );
  const observeThumbs = new IntersectionObserver(
    (items) => {
      for (const { isIntersecting, target } of items) {
        const e = entries[Number(target.dataset.n) - 1];
        e.near = isIntersecting;
        if (isIntersecting && !side.hidden) void drawThumb(e).catch(() => {});
        else e.box.replaceChildren();
      }
    },
    { root: side, rootMargin: '200px 0px' },
  );
  for (let n = 1; n <= count; n++) {
    const el = document.createElement('section'),
      thumb = document.createElement('button'),
      box = document.createElement('span');
    el.className = 'sheet';
    thumb.className = 'thumb';
    el.dataset.n = thumb.dataset.n = String(n);
    el.setAttribute('aria-label', 'Page ' + n);
    thumb.setAttribute('aria-label', 'Go to page ' + n);
    thumb.append(box, String(n));
    thumb.onclick = () => {
      go(n);
      if (mobile.matches) sidebar(false);
    };
    entries.push({ n, el, thumb, box, w: base.width, h: base.height });
    side.append(thumb);
    pages.append(el);
  }
  function layout(nextMode = mode, value = zoom, initial = false) {
    const relative = initial
      ? 0
      : (viewport.scrollTop + gutter() - position(current)) / Math.max(1, zoom * entries[current - 1].h);
    mode = nextMode;
    let factor = value;
    if (mode === 'width') factor = widthZoom();
    if (mode === 'fit') factor = pageZoom();
    if (mode === 'auto') factor = base.width > base.height ? pageZoom() : Math.min(widthZoom(), 1.1);
    zoom = clamp(factor, mode === 'fixed' ? min : 0.02, max);
    for (const e of entries) sizePage(e);
    zoomButtons(zoom, min, max);
    pressed('#width', mode === 'width');
    pressed('#fit', mode === 'fit');
    viewport.scrollTop = position(current) + relative * zoom * entries[current - 1].h - gutter();
    viewport.scrollLeft = Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2);
    for (const e of visible) {
      clear(e);
      void drawPage(e).catch(handleError);
    }
  }
  function sidebar(open) {
    side.hidden = !open;
    pressed('#thumbs', open);
    $('#thumbs').setAttribute('aria-label', open ? 'Hide page thumbnails' : 'Show page thumbnails');
    if (open) {
      pageNumber(current, true);
      for (const e of entries) if (e.near) void drawThumb(e).catch(() => {});
    }
  }
  $('#total').textContent = '/ ' + count;
  $('#page').style.width = Math.max(34, String(count).length * 9 + 14) + 'px';
  $('#page').onfocus = (e) => e.target.select();
  $('#page').onchange = (e) => go(e.target.value);
  $('#page').onkeydown = (e) => {
    if (e.key === 'Enter') {
      go(e.target.value);
      e.target.blur();
    }
    if (e.key === 'Escape') {
      e.target.value = current;
      e.target.blur();
    }
  };
  $('#prev').onclick = () => go(current - 1);
  $('#next').onclick = () => go(current + 1);
  $('#more').onclick = () => layout('fixed', zoom * 1.2);
  $('#less').onclick = () => layout('fixed', zoom / 1.2);
  $('#scale').onclick = () => layout('fixed', 1);
  $('#width').onclick = () => layout('width');
  $('#fit').onclick = () => layout('fit');
  $('#thumbs').onclick = () => sidebar(side.hidden);
  viewport.addEventListener('pointerdown', () => {
    if (mobile.matches && !side.hidden) sidebar(false);
  });
  viewport.addEventListener('scroll', requestCurrent, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input')) return;
    const action = {
      ArrowLeft: '#prev',
      ArrowRight: '#next',
      '+': '#more',
      '=': '#more',
      '-': '#less',
      0: '#scale',
    }[e.key];
    if (action) {
      e.preventDefault();
      $(action).click();
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      go(e.key === 'Home' ? 1 : count);
    }
    if (e.key === 'Escape' && !side.hidden) sidebar(false);
  });
  $('nav').hidden = false;
  if (count === 1) $('#thumbs').hidden = true;
  sidebar(count > 1 && innerWidth > 1080);
  layout('auto', 1, true);
  pageNumber(1, false);
  for (const e of entries) {
    observePages.observe(e.el);
    observeThumbs.observe(e.thumb);
  }
  let width = viewport.clientWidth,
    height = viewport.clientHeight;
  const resize = new ResizeObserver(() => {
    if (width === viewport.clientWidth && height === viewport.clientHeight) return;
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    if (mode !== 'fixed') layout();
  });
  resize.observe(viewport);
  mobile.addEventListener('change', (e) => {
    if (e.matches) sidebar(false);
  });
}
async function main() {
  if (kind === 'unavailable') return unavailable();
  configureHeader();
  try {
    if (kind === 'text') await showText();
    else await showDocument();
  } catch (e) {
    if (e.status === 403 || e.status === 404 || (expires && expires * 1000 <= Date.now())) unavailable();
    else if (e.status === 503)
      error('The preview service is busy', 'Try again shortly or download the original.', true);
    else if (e.name === 'PasswordException')
      error('Password-protected PDF', 'Download the original and open it with your PDF reader.');
    else if (e.status === 422 || e.name === 'InvalidPDFException')
      error(
        'Can’t preview this document',
        'It may be damaged, protected, or in an unsupported format. You can still download the original.',
      );
    else error('Preview unavailable', 'Try again or download the original document.', true);
  }
}
void main();
