// radio-player.js

let audioPlayer = null;

// ── lifecycle ──
function createRadioPlayer() {
  if (audioPlayer) return audioPlayer;
  audioPlayer = document.createElement('audio');
  audioPlayer.preload = 'none';
  audioPlayer.style.display = 'none';
  document.body.appendChild(audioPlayer);
  return audioPlayer;
}

export function destroyRadioPlayer() {
  if (!audioPlayer) return;
  audioPlayer.oncanplay = null;
  audioPlayer.onerror = null;
  audioPlayer.onplay = null;
  audioPlayer.onpause = null;
  try {
    audioPlayer.pause();
    audioPlayer.removeAttribute('src');
    audioPlayer.load();
    audioPlayer.remove();
  } catch {}
  audioPlayer = null;
}

export function stopRadio() {
  destroyRadioPlayer();
}

// ── stream resolution ──
export async function resolveRadioUrl(ch) {
  const streamUrl = (ch.url || '').trim();
  if (!streamUrl) throw new Error('empty url');

  const controller = new AbortController();
  let res;
  try {
    res = await fetch(streamUrl, { method: 'GET', cache: 'no-cache', signal: controller.signal });
  } catch (err) {
    controller.abort();
    throw err;
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('mpegurl') || ct.includes('vnd.apple') || ct.includes('m3u8')) {
    try {
      const text = await res.text();
      const first = text.split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('#'));
      if (first) return { url: new URL(first, streamUrl).href, isHls: true };
      return { url: streamUrl, isHls: true };
    } catch {
      return { url: streamUrl, isHls: true };
    }
  }
  try { controller.abort(); } catch {}
  return { url: streamUrl, isHls: false };
}

// ── plain audio playback ──
export function playAudioStream(streamUrl, myIndex) {
  const ap = createRadioPlayer();
  ap.src = streamUrl;

  ap.oncanplay = () => {
    if (currentIndex !== myIndex) return;
    endLoading();
    showMenu();
    resetMenuTimer();
  };

  ap.onerror = () => {
    if (currentIndex !== myIndex) return;
    console.error('Radio stream error:', {
      url: ap.currentSrc || ap.src,
      code: ap.error?.code,
      message: ap.error?.message
    });
    endLoading();
    showMenu();
    destroyRadioPlayer();
  };

  ap.play().catch((err) => {
    if (currentIndex !== myIndex) return;
    console.warn('Radio play() rejected:', err);
    endLoading();
    showMenu();
  });
}

// ── cover grid ──
const COVER_COLS = 8;
const COVER_ROWS = 5;

function safeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try { return new URL(s, location.href).href; } catch { return ''; }
}
function logoForRender(raw) {
  const n = safeUrl(raw);
  return n || String(raw || '').trim();
}

export function clearRadioCover() {
  document.getElementById('radioCover')?.remove();
}

export function applyPosterForChannel(ch) {
  clearRadioCover();
  if (!ch.isRadio) return;
  const logo = logoForRender(ch.logo);
  if (!logo) return;

  const cover = document.createElement('div');
  cover.id = 'radioCover';
  cover.setAttribute('aria-hidden', 'true');

  const black = document.createElement('div');
  black.className = 'rc-black';
  const grid = document.createElement('div');
  grid.className = 'rc-grid';
  cover.appendChild(black);
  cover.appendChild(grid);

  if (menuBar && menuBar.parentNode === app) app.insertBefore(cover, menuBar);
  else app.appendChild(cover);

  const frag = document.createDocumentFragment();
  for (let i = 0; i < COVER_COLS * COVER_ROWS; i++) {
    const row = Math.floor(i / COVER_COLS);
    const col = i % COVER_COLS;
    const tile = document.createElement('div');
    tile.className = 'rc-tile';
    if ((row + col) % 2 === 0) {
      const img = document.createElement('img');
      img.src = logo;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      tile.appendChild(img);
    }
    frag.appendChild(tile);
  }
  grid.appendChild(frag);
}