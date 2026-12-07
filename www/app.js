const video = document.getElementById('cameraFeed');
const canvas = document.getElementById('renderCanvas');
const ctx = canvas.getContext('2d');

let stream = null;
let facingMode = 'environment';
const MODES = ['cinematic', 'video', 'photo', 'night', 'pro'];
const MODE_LABELS = {
  cinematic: 'SINEMATIK',
  video: 'VIDEO HD',
  photo: 'FOTO HD',
  night: 'MODE MALAM',
  pro: 'PRO RAW'
};
let currentModeIndex = 2; // default: 'photo'
let currentMode = MODES[currentModeIndex];

let isLivePhotoOn = true;
let isActionStabilizerOn = true;
let isFlashOn = false;
let isHdrOn = true;
let activeFilter = 'standard';
let ratioIndex = 0;
const RATIOS = ['4:3', '16:9', '1:1'];

// Multi-lensa 0.5x Ultra-Wide
let backCameras = [];
let ultraWideDeviceId = null;
let mainBackDeviceId = null;
let isUsingUltraWideLens = false;

// Zoom & Action Mode Stabilizer
let currentZoom = 1.0;
let targetZoom = 1.0;
let stabX = 0, stabY = 0, stabAngle = 0;
let targetStabX = 0, targetStabY = 0, targetStabAngle = 0;

// Live Photo HD Buffer
let liveFrameBuffer = [];
const LIVE_FPS = 15;
const MAX_BUFFER_FRAMES = 22;
let lastPhotoDataUrl = '';
let lastLiveVideoUrl = '';

// Video Recording State
let isRecording = false;
let mediaRecorder = null;
let recordedChunks = [];
let recTimerInt = null;
let recSec = 0;

const pro = { ev: 0, iso: 400, wb: 5500, shutter: 60 };

const IOS_STYLES = {
  standard: 'contrast(1.04) saturate(1.06)',
  rich: 'contrast(1.24) brightness(0.96) saturate(1.12)',
  vibrant: 'contrast(1.15) saturate(1.38) brightness(1.03)',
  warm: 'sepia(0.22) saturate(1.2) brightness(1.04)',
  cool: 'hue-rotate(14deg) saturate(1.08) brightness(1.03)',
  cinematic: 'contrast(1.22) saturate(1.15) sepia(0.16) hue-rotate(-10deg)',
  dramatic: 'contrast(1.35) brightness(0.92) saturate(0.85)',
  mono: 'grayscale(1) contrast(1.18)',
  noir: 'grayscale(1) contrast(1.48) brightness(0.9)'
};

// Deteksi Lensa Fisik 0.5x
async function detectCameraLenses() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter(d => d.kind === 'videoinput');
    backCameras = videoInputs.filter(d =>
      d.label.toLowerCase().includes('back') ||
      d.label.toLowerCase().includes('rear') ||
      d.label.toLowerCase().includes('0') ||
      d.label.toLowerCase().includes('wide')
    );

    if (backCameras.length > 0) {
      mainBackDeviceId = backCameras[0].deviceId;
      const uw = backCameras.find(d =>
        d.label.toLowerCase().includes('ultra') ||
        d.label.toLowerCase().includes('0.5') ||
        d.label.toLowerCase().includes('wide angle')
      ) || (backCameras.length > 1 ? backCameras[backCameras.length - 1] : null);

      if (uw && uw.deviceId !== mainBackDeviceId) {
        ultraWideDeviceId = uw.deviceId;
      }
    }
  } catch (e) {
    console.warn('Deteksi multi-lensa dilewati:', e);
  }
}

// 1. Inisialisasi Kamera HD
async function initCamera(useUltraWide = false) {
  if (stream) {
    stream.getTracks().forEach(t => t.stop());
  }

  isUsingUltraWideLens = useUltraWide && facingMode === 'environment';

  const videoConstraints = {
    width: { ideal: isUsingUltraWideLens ? 2560 : 1920 },
    height: { ideal: isUsingUltraWideLens ? 1080 : 1080 },
    frameRate: { ideal: 60 }
  };

  if (facingMode === 'user') {
    videoConstraints.facingMode = 'user';
  } else if (isUsingUltraWideLens && ultraWideDeviceId) {
    videoConstraints.deviceId = { exact: ultraWideDeviceId };
  } else if (mainBackDeviceId) {
    videoConstraints.deviceId = { exact: mainBackDeviceId };
  } else {
    videoConstraints.facingMode = 'environment';
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: videoConstraints
    });
    video.srcObject = stream;
    await detectCameraLenses();
    updateFilters();
  } catch (err) {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } }
    });
    video.srcObject = stream;
    updateFilters();
  }
}

// 2. Engine Stabilizer iOS + Animasi Zoom Spring 60fps
function renderEngineLoop() {
  currentZoom += (targetZoom - currentZoom) * 0.16;

  stabX += (targetStabX - stabX) * 0.12;
  stabY += (targetStabY - stabY) * 0.12;
  stabAngle += (targetStabAngle - stabAngle) * 0.12;

  let visualScale = currentZoom < 1.0
    ? 1.0 + (1.0 - currentZoom) * 0.04
    : currentZoom;

  const actionCrop = isActionStabilizerOn ? 1.10 : 1.0;
  const finalScale = visualScale * actionCrop;
  const mirror = facingMode === 'user' ? -1 : 1;

  video.style.transform = `scale(${mirror * finalScale}, ${finalScale}) translate(${stabX.toFixed(2)}px, ${stabY.toFixed(2)}px) rotate(${stabAngle.toFixed(2)}deg)`;
  document.getElementById('zoomReadout').textContent = `${currentZoom.toFixed(1)}×`;

  requestAnimationFrame(renderEngineLoop);
}
requestAnimationFrame(renderEngineLoop);

// Sensor Gyroscope untuk Action Mode Stabilizer
window.addEventListener('deviceorientation', (e) => {
  if (!isActionStabilizerOn) {
    targetStabX = 0;
    targetStabY = 0;
    targetStabAngle = 0;
    return;
  }
  const gamma = Math.max(-18, Math.min(18, e.gamma || 0));
  const beta = Math.max(-18, Math.min(18, (e.beta || 45) - 45));
  targetStabX = -gamma * 0.65;
  targetStabY = -beta * 0.65;
  targetStabAngle = -gamma * 0.08;
});

// 3. Sliding Glass Air Bubble Mode Switcher (Tap & Swipe Gesture)
const modeItems = document.querySelectorAll('.m-item');
const modeSlidingBubble = document.getElementById('modeSlidingBubble');
const modeTrack = document.getElementById('modeTrack');
const shutterBtn = document.getElementById('shutterBtn');
const modeVeil = document.getElementById('modeVeil');
const modeVeilLabel = document.getElementById('modeVeilLabel');
let veilTimeout = null;

function positionModeBubble(index) {
  const activeBtn = modeItems[index];
  if (!activeBtn) return;
  const offsetLeft = activeBtn.offsetLeft - 4;
  const width = activeBtn.offsetWidth;
  modeSlidingBubble.style.width = `${width}px`;
  modeSlidingBubble.style.transform = `translateX(${offsetLeft}px)`;
}

function selectModeByIndex(newIndex, showBlurVeil = true) {
  if (isRecording) return;
  const clamped = Math.max(0, Math.min(MODES.length - 1, newIndex));
  if (clamped === currentModeIndex && showBlurVeil) return;

  currentModeIndex = clamped;
  currentMode = MODES[currentModeIndex];

  modeItems.forEach((btn, idx) => btn.classList.toggle('active', idx === currentModeIndex));
  positionModeBubble(currentModeIndex);

  // Animasi transisi lensa blur singkat ala iOS saat pindah mode
  if (showBlurVeil) {
    modeVeilLabel.textContent = MODE_LABELS[currentMode];
    modeVeil.classList.add('active');
    clearTimeout(veilTimeout);
    veilTimeout = setTimeout(() => modeVeil.classList.remove('active'), 260);
  }

  shutterBtn.classList.toggle('video-style', currentMode === 'video' || currentMode === 'cinematic');
  document.getElementById('cinematicFrame').classList.toggle('active', currentMode === 'cinematic');
  document.getElementById('nightPill').classList.toggle('show', currentMode === 'night');

  if (currentMode === 'pro') {
    document.getElementById('iosDrawer').classList.add('open');
    switchDrawerTab('pro');
  }
  updateFilters();
}

modeItems.forEach((item, idx) => {
  item.addEventListener('click', () => selectModeByIndex(idx, true));
});

// Inisialisasi posisi gelembung mode saat halaman dimuat
window.addEventListener('load', () => positionModeBubble(currentModeIndex));
window.addEventListener('resize', () => positionModeBubble(currentModeIndex));

// Swipe Kiri/Kanan di Bilah Mode maupun di Layar Viewfinder untuk Ganti Mode
let swipeStartX = 0;
let swipeStartY = 0;

function handleSwipeStart(e) {
  if (e.touches.length !== 1) return;
  swipeStartX = e.touches[0].clientX;
  swipeStartY = e.touches[0].clientY;
}

function handleSwipeEnd(e) {
  if (!swipeStartX) return;
  const endX = e.changedTouches[0].clientX;
  const endY = e.changedTouches[0].clientY;
  const diffX = endX - swipeStartX;
  const diffY = endY - swipeStartY;

  // Pastikan gestur adalah geseran horizontal yang jelas
  if (Math.abs(diffX) > 48 && Math.abs(diffX) > Math.abs(diffY) * 1.4) {
    if (diffX < 0) {
      selectModeByIndex(currentModeIndex + 1, true); // Geser ke kiri -> mode berikutnya
    } else {
      selectModeByIndex(currentModeIndex - 1, true); // Geser ke kanan -> mode sebelumnya
    }
  }
  swipeStartX = 0;
}

modeTrack.addEventListener('touchstart', handleSwipeStart, { passive: true });
modeTrack.addEventListener('touchend', handleSwipeEnd, { passive: true });

// 4. Kontrol Zoom Air Bubble (0.5x, 1x, 2x, 5x + Sliding Bubble)
const zoomSlider = document.getElementById('zoomSlider');
const zPills = document.querySelectorAll('.z-pill');
const zoomActiveBubble = document.getElementById('zoomActiveBubble');
const viewfinder = document.getElementById('viewfinder');

function moveZoomBubble(index) {
  const step = 38; // 32px width + 6px gap
  zoomActiveBubble.style.transform = `translateX(${index * step}px)`;
}

async function setZoomTarget(val) {
  const newZoom = Math.max(0.5, Math.min(5.0, parseFloat(val)));
  const wasBelowOne = targetZoom < 0.95;
  const isNowBelowOne = newZoom < 0.95;

  targetZoom = newZoom;
  zoomSlider.value = targetZoom;

  let closestIdx = 1;
  let minDiff = Infinity;
  zPills.forEach((p, idx) => {
    const zVal = parseFloat(p.dataset.zoom);
    const diff = Math.abs(zVal - targetZoom);
    if (diff < minDiff) {
      minDiff = diff;
      closestIdx = idx;
    }
    p.classList.toggle('active', diff < 0.25);
  });
  moveZoomBubble(closestIdx);

  if (wasBelowOne !== isNowBelowOne && facingMode === 'environment' && !isRecording) {
    viewfinder.classList.toggle('ultrawide-active', isNowBelowOne);
    await initCamera(isNowBelowOne);
  }
}

zoomSlider.addEventListener('input', (e) => setZoomTarget(e.target.value));
zPills.forEach((pill, idx) => {
  pill.addEventListener('click', () => {
    moveZoomBubble(idx);
    setZoomTarget(pill.dataset.zoom);
  });
});

// Pinch-to-Zoom & Swipe Viewfinder
let pinchStartDist = 0;
let pinchStartZoom = 1;
let isPinching = false;

viewfinder.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) {
    isPinching = true;
    pinchStartDist = Math.hypot(
      e.touches[0].pageX - e.touches[1].pageX,
      e.touches[0].pageY - e.touches[1].pageY
    );
    pinchStartZoom = targetZoom;
  } else if (e.touches.length === 1) {
    isPinching = false;
    handleSwipeStart(e);
  }
});

viewfinder.addEventListener('touchmove', (e) => {
  if (e.touches.length === 2 && pinchStartDist > 0) {
    const dist = Math.hypot(
      e.touches[0].pageX - e.touches[1].pageX,
      e.touches[0].pageY - e.touches[1].pageY
    );
    setZoomTarget(pinchStartZoom * (dist / pinchStartDist));
  }
});

viewfinder.addEventListener('touchend', (e) => {
  if (!isPinching && e.changedTouches.length === 1) {
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const distMoved = Math.hypot(endX - swipeStartX, endY - swipeStartY);
    if (distMoved < 12) {
      triggerIosFocusBox(endX, endY);
    } else {
      handleSwipeEnd(e);
    }
  }
});

function triggerIosFocusBox(clientX, clientY) {
  const rect = viewfinder.getBoundingClientRect();
  const box = document.getElementById('focusBox');
  box.style.left = `${clientX - rect.left - 37}px`;
  box.style.top = `${clientY - rect.top - 37}px`;
  box.classList.remove('active');
  void box.offsetWidth;
  box.classList.add('active');
  setTimeout(() => box.classList.remove('active'), 1800);
}

// 5. Live Photo HD Rolling Ring Buffer
const bufferCanvas = document.createElement('canvas');
const bufferCtx = bufferCanvas.getContext('2d');

setInterval(() => {
  if (currentMode !== 'photo' || !isLivePhotoOn || video.readyState < 2) return;

  const w = 720;
  const h = Math.round((video.videoHeight / video.videoWidth) * w) || 960;
  bufferCanvas.width = w;
  bufferCanvas.height = h;

  bufferCtx.save();
  bufferCtx.filter = getActiveFilterCSS();
  const effectiveZoom = Math.max(1.0, currentZoom);
  const cropW = video.videoWidth / effectiveZoom;
  const cropH = video.videoHeight / effectiveZoom;
  const cropX = (video.videoWidth - cropW) / 2;
  const cropY = (video.videoHeight - cropH) / 2;

  if (facingMode === 'user') {
    bufferCtx.translate(w, 0);
    bufferCtx.scale(-1, 1);
  }
  bufferCtx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, w, h);
  bufferCtx.restore();

  liveFrameBuffer.push(bufferCanvas.toDataURL('image/jpeg', 0.82));
  if (liveFrameBuffer.length > MAX_BUFFER_FRAMES) {
    liveFrameBuffer.shift();
  }
}, 1000 / LIVE_FPS);

// 6. Filter & Pro Controls
function getActiveFilterCSS() {
  let base = IOS_STYLES[activeFilter] || IOS_STYLES.standard;
  const evFactor = 1 + pro.ev * 0.16;
  const isoFactor = 1 + (pro.iso - 400) / 6500;
  const warm = pro.wb > 5500 ? (pro.wb - 5500) / 9000 : 0;
  const cool = pro.wb < 5500 ? (5500 - pro.wb) / 28 : 0;

  let extra = `brightness(${(evFactor * isoFactor).toFixed(2)}) sepia(${warm.toFixed(2)}) hue-rotate(-${cool.toFixed(0)}deg)`;
  if (currentMode === 'night') extra += ' brightness(1.34) contrast(1.14)';
  if (isHdrOn) extra += ' contrast(1.05)';
  return `${base} ${extra}`;
}

function updateFilters() {
  video.style.filter = getActiveFilterCSS();
}

// 7. Top Bar Controls
document.getElementById('btnLive').addEventListener('click', (e) => {
  isLivePhotoOn = !isLivePhotoOn;
  e.currentTarget.classList.toggle('active', isLivePhotoOn);
  const pill = document.getElementById('livePill');
  pill.textContent = isLivePhotoOn ? 'LIVE' : 'LIVE OFF';
  pill.classList.add('show');
  setTimeout(() => pill.classList.remove('show'), 1400);
});

document.getElementById('btnActionStabilizer').addEventListener('click', (e) => {
  isActionStabilizerOn = !isActionStabilizerOn;
  e.currentTarget.classList.toggle('active', isActionStabilizerOn);
  document.getElementById('actionPill').classList.toggle('active', isActionStabilizerOn);
});

document.getElementById('btnChevron').addEventListener('click', (e) => {
  const drawer = document.getElementById('iosDrawer');
  drawer.classList.toggle('open');
  e.currentTarget.textContent = drawer.classList.contains('open') ? '⌄' : '⌃';
});

document.getElementById('btnRatio').addEventListener('click', (e) => {
  ratioIndex = (ratioIndex + 1) % RATIOS.length;
  const r = RATIOS[ratioIndex];
  e.currentTarget.textContent = r;
  viewfinder.classList.remove('ratio-square', 'ratio-full');
  if (r === '1:1') viewfinder.classList.add('ratio-square');
  if (r === '16:9') viewfinder.classList.add('ratio-full');
});

document.getElementById('btnFlash').addEventListener('click', async (e) => {
  isFlashOn = !isFlashOn;
  e.currentTarget.classList.toggle('active', isFlashOn);
  const track = stream?.getVideoTracks()[0];
  if (track?.getCapabilities()?.torch) {
    await track.applyConstraints({ advanced: [{ torch: isFlashOn }] });
  }
});

document.getElementById('btnFlip').addEventListener('click', () => {
  facingMode = facingMode === 'environment' ? 'user' : 'environment';
  liveFrameBuffer = [];
  targetZoom = 1;
  zoomSlider.value = 1;
  moveZoomBubble(1);
  zPills.forEach((p, i) => p.classList.toggle('active', i === 1));
  initCamera(false);
});

function switchDrawerTab(tabName) {
  document.querySelectorAll('.d-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.drawer-content').forEach(c => c.classList.toggle('active', c.id === `tab-${tabName}`));
}
document.querySelectorAll('.d-tab').forEach(tab => {
  tab.addEventListener('click', () => switchDrawerTab(tab.dataset.tab));
});

document.querySelectorAll('.style-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.style-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    activeFilter = chip.dataset.filter;
    updateFilters();
  });
});

document.getElementById('inEv').addEventListener('input', e => {
  pro.ev = parseFloat(e.target.value);
  document.getElementById('lblEv').textContent = pro.ev.toFixed(1);
  updateFilters();
});
document.getElementById('inIso').addEventListener('input', e => {
  pro.iso = parseInt(e.target.value);
  document.getElementById('lblIso').textContent = pro.iso;
  updateFilters();
});
document.getElementById('inWb').addEventListener('input', e => {
  pro.wb = parseInt(e.target.value);
  document.getElementById('lblWb').textContent = `${pro.wb}K`;
  updateFilters();
});
document.getElementById('inShutter').addEventListener('input', e => {
  pro.shutter = parseInt(e.target.value);
  document.getElementById('lblShutter').textContent = `1/${pro.shutter}`;
});

document.getElementById('btnToggleGrid').addEventListener('click', e => {
  e.currentTarget.classList.toggle('active');
  document.getElementById('iosGrid').classList.toggle('active');
});

// 8. Shutter Capture
shutterBtn.addEventListener('click', () => {
  if (currentMode === 'video' || currentMode === 'cinematic') {
    toggleVideoRecording();
  } else if (currentMode === 'night') {
    captureNightModeHD();
  } else {
    capturePhotoWithLiveHD();
  }
});

function blackoutShutterEffect() {
  const flash = document.getElementById('shutterFlash');
  flash.style.opacity = '0.85';
  setTimeout(() => flash.style.opacity = '0', 110);
}

async function capturePhotoWithLiveHD() {
  blackoutShutterEffect();

  const vw = video.videoWidth || 1920;
  const vh = video.videoHeight || 1080;
  canvas.width = vw;
  canvas.height = vh;

  ctx.save();
  ctx.filter = getActiveFilterCSS();

  const effectiveZoom = Math.max(1.0, currentZoom);
  const cropW = vw / effectiveZoom;
  const cropH = vh / effectiveZoom;
  const cropX = (vw - cropW) / 2;
  const cropY = (vh - cropH) / 2;

  if (facingMode === 'user') {
    ctx.translate(vw, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, vw, vh);
  ctx.restore();

  lastPhotoDataUrl = canvas.toDataURL('image/jpeg', 0.96);
  document.getElementById('thumbImg').src = lastPhotoDataUrl;
  downloadFile(lastPhotoDataUrl, `IMG_${currentZoom < 1 ? '05x_' : 'HD_'}${Date.now()}.jpg`);

  if (isLivePhotoOn && currentMode === 'photo') {
    document.getElementById('livePill').textContent = 'LIVE •';
    document.getElementById('livePill').classList.add('show');

    const preFrames = [...liveFrameBuffer];
    const postFrames = [];

    for (let i = 0; i < 16; i++) {
      await new Promise(r => setTimeout(r, 1000 / LIVE_FPS));
      if (liveFrameBuffer.length > 0) {
        postFrames.push(liveFrameBuffer[liveFrameBuffer.length - 1]);
      }
    }

    document.getElementById('livePill').classList.remove('show');
    lastLiveVideoUrl = await buildLiveVideoFromFrames([...preFrames, ...postFrames]);
    document.getElementById('miniLiveBadge').classList.add('show');
  } else {
    lastLiveVideoUrl = '';
    document.getElementById('miniLiveBadge').classList.remove('show');
  }
}

async function buildLiveVideoFromFrames(frames) {
  if (!frames.length) return '';
  const vidCanvas = document.createElement('canvas');
  vidCanvas.width = 720;
  vidCanvas.height = 960;
  const vCtx = vidCanvas.getContext('2d');

  const liveStream = vidCanvas.captureStream(LIVE_FPS);
  const recorder = new MediaRecorder(liveStream, { mimeType: 'video/webm' });
  const chunks = [];
  recorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };

  const donePromise = new Promise(resolve => {
    recorder.onstop = () => resolve(URL.createObjectURL(new Blob(chunks, { type: 'video/webm' })));
  });

  recorder.start();
  for (const frameSrc of frames) {
    await new Promise(res => {
      const img = new Image();
      img.onload = () => {
        vCtx.drawImage(img, 0, 0, vidCanvas.width, vidCanvas.height);
        setTimeout(res, 1000 / LIVE_FPS);
      };
      img.src = frameSrc;
    });
  }
  recorder.stop();
  return donePromise;
}

async function captureNightModeHD() {
  const pill = document.getElementById('nightPill');
  pill.textContent = '🌙 Memproses Cahaya...';
  const vw = video.videoWidth || 1920;
  const vh = video.videoHeight || 1080;
  canvas.width = vw;
  canvas.height = vh;
  ctx.clearRect(0, 0, vw, vh);

  const effectiveZoom = Math.max(1.0, currentZoom);

  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.globalAlpha = i === 0 ? 1.0 : 0.42;
    ctx.globalCompositeOperation = i === 0 ? 'source-over' : 'screen';
    ctx.filter = getActiveFilterCSS();
    const cropW = vw / effectiveZoom;
    const cropH = vh / effectiveZoom;
    ctx.drawImage(video, (vw - cropW) / 2, (vh - cropH) / 2, cropW, cropH, 0, 0, vw, vh);
    ctx.restore();
    await new Promise(r => setTimeout(r, 240));
  }

  blackoutShutterEffect();
  pill.textContent = '🌙 2.0s';
  lastPhotoDataUrl = canvas.toDataURL('image/jpeg', 0.96);
  document.getElementById('thumbImg').src = lastPhotoDataUrl;
  downloadFile(lastPhotoDataUrl, `NIGHT_HD_${Date.now()}.jpg`);
}

function toggleVideoRecording() {
  if (!isRecording) {
    isRecording = true;
    shutterBtn.classList.add('recording');
    document.getElementById('recPill').classList.add('show');
    recSec = 0;
    document.getElementById('recTimer').textContent = '00:00';

    recTimerInt = setInterval(() => {
      recSec++;
      const m = String(Math.floor(recSec / 60)).padStart(2, '0');
      const s = String(recSec % 60).padStart(2, '0');
      document.getElementById('recTimer').textContent = `${m}:${s}`;
    }, 1000);

    const vw = video.videoWidth || 1920;
    const vh = video.videoHeight || 1080;
    canvas.width = vw;
    canvas.height = vh;

    function drawVideoFrame() {
      if (!isRecording) return;
      ctx.save();
      ctx.filter = getActiveFilterCSS();
      const effectiveZoom = Math.max(1.0, currentZoom);
      const actionFactor = isActionStabilizerOn ? 1.10 : 1.0;
      const totalZ = effectiveZoom * actionFactor;
      const cropW = vw / totalZ;
      const cropH = vh / totalZ;
      const offsetX = Math.max(0, Math.min(vw - cropW, (vw - cropW) / 2 + (stabX * 1.5)));
      const offsetY = Math.max(0, Math.min(vh - cropH, (vh - cropH) / 2 + (stabY * 1.5)));

      ctx.drawImage(video, offsetX, offsetY, cropW, cropH, 0, 0, vw, vh);
      ctx.restore();

      if (currentMode === 'cinematic') {
        ctx.fillStyle = '#000';
        const bar = vh * 0.1;
        ctx.fillRect(0, 0, vw, bar);
        ctx.fillRect(0, vh - bar, vw, bar);
      }
      requestAnimationFrame(drawVideoFrame);
    }
    drawVideoFrame();

    const outStream = canvas.captureStream(currentMode === 'cinematic' ? 24 : 60);
    const audio = stream.getAudioTracks()[0];
    if (audio) outStream.addTrack(audio);

    recordedChunks = [];
    mediaRecorder = new MediaRecorder(outStream, { mimeType: 'video/webm' });
    mediaRecorder.ondataavailable = e => { if (e.data.size > 0) recordedChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      const url = URL.createObjectURL(new Blob(recordedChunks, { type: 'video/webm' }));
      downloadFile(url, `IOS_VIDEO_${Date.now()}.webm`);
    };
    mediaRecorder.start();
  } else {
    isRecording = false;
    shutterBtn.classList.remove('recording');
    document.getElementById('recPill').classList.remove('show');
    clearInterval(recTimerInt);
    mediaRecorder.stop();
  }
}

function downloadFile(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
}

// 9. Live Photo HD Player Modal
const liveModal = document.getElementById('liveModal');
const modalMediaBox = document.getElementById('modalMediaBox');
const modalLiveVideo = document.getElementById('modalLiveVideo');

document.getElementById('galleryBtn').addEventListener('click', () => {
  if (!lastPhotoDataUrl) return;
  document.getElementById('modalPhoto').src = lastPhotoDataUrl;
  liveModal.classList.add('open');

  if (lastLiveVideoUrl) {
    modalLiveVideo.src = lastLiveVideoUrl;
    document.getElementById('modalLiveTag').style.display = 'inline-block';
    document.getElementById('btnDownloadLive').style.display = 'block';
    document.getElementById('modalHint').style.display = 'block';
  } else {
    document.getElementById('modalLiveTag').style.display = 'none';
    document.getElementById('btnDownloadLive').style.display = 'none';
    document.getElementById('modalHint').style.display = 'none';
  }
});

modalMediaBox.addEventListener('touchstart', () => {
  if (!lastLiveVideoUrl) return;
  modalMediaBox.classList.add('playing');
  modalLiveVideo.currentTime = 0;
  modalLiveVideo.play();
});
modalMediaBox.addEventListener('touchend', () => {
  modalMediaBox.classList.remove('playing');
  modalLiveVideo.pause();
});
modalMediaBox.addEventListener('mousedown', () => {
  if (!lastLiveVideoUrl) return;
  modalMediaBox.classList.add('playing');
  modalLiveVideo.currentTime = 0;
  modalLiveVideo.play();
});
modalMediaBox.addEventListener('mouseup', () => {
  modalMediaBox.classList.remove('playing');
  modalLiveVideo.pause();
});

document.getElementById('closeModal').addEventListener('click', () => {
  liveModal.classList.remove('open');
  modalLiveVideo.pause();
});

document.getElementById('btnDownloadPhoto').addEventListener('click', () => {
  if (lastPhotoDataUrl) downloadFile(lastPhotoDataUrl, `LIVE_STILL_HD_${Date.now()}.jpg`);
});
document.getElementById('btnDownloadLive').addEventListener('click', () => {
  if (lastLiveVideoUrl) downloadFile(lastLiveVideoUrl, `LIVE_MOTION_HD_${Date.now()}.webm`);
});

moveZoomBubble(1);
initCamera(false);