const COUNTDOWN_MS = 180_000;

const byId = (id) => document.getElementById(id);
const app = byId("timer-app");
const digits = byId("digits");
const minutes = byId("minutes");
const seconds = byId("seconds");
const tenths = byId("tenths");
const statusText = byId("status-text");
const progress = byId("progress");
const progressFill = byId("progress-fill");
const toggleButton = byId("toggle-timer");
const toggleLabel = byId("toggle-label");
const toggleIcon = byId("toggle-icon");
const resetButton = byId("reset-timer");
const notification = byId("notification");
const soundButton = byId("sound-test");
const soundIcon = byId("sound-icon");
const soundLabel = byId("sound-label");
const fullscreenButton = byId("fullscreen-button");
const modeButtons = {
  countdown: byId("countdown-mode"),
  stopwatch: byId("stopwatch-mode"),
};

const clocks = {
  countdown: { phase: "ready", elapsed: 0, startedAt: 0 },
  stopwatch: { phase: "ready", elapsed: 0, startedAt: 0 },
};

let mode = "countdown";
let refreshTimer = null;
let notificationTimer;
let audio;
let signalBuffer;
let alarmSource;
let wakeLock;
let requestingWakeLock = false;

function writeText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function elapsedAt(clock, now) {
  return clock.elapsed + (clock.phase === "running" ? now - clock.startedAt : 0);
}

function notify(message) {
  notification.hidden = false;
  notification.textContent = message;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => { notification.hidden = true; }, 3800);
}

function prepareAudio() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return Promise.resolve(false);

  try {
    audio ??= new Context();
    const resume = audio.state === "running" ? Promise.resolve() : audio.resume();
    return resume.then(() => audio.state === "running", () => false);
  } catch {
    return Promise.resolve(false);
  }
}

function playSignal(loop = false) {
  if (!signalBuffer) {
    const sampleRate = audio.sampleRate;
    const toneDuration = .24;
    signalBuffer = audio.createBuffer(1, Math.round(sampleRate * .56), sampleRate);
    const wave = signalBuffer.getChannelData(0);
    for (let i = 0; i < Math.floor(sampleRate * toneDuration); i++) {
      const time = i / sampleRate;
      const envelope = Math.min(1, time / .012, (toneDuration - time) / .048);
      wave[i] = .7 * envelope * Math.sin(2 * Math.PI * 880 * time);
    }
  }
  const source = audio.createBufferSource();
  source.buffer = signalBuffer;
  source.loop = loop;
  source.connect(audio.destination);
  source.addEventListener("ended", () => source.disconnect(), { once: true });
  source.start();
  return source;
}

function isRinging() {
  return clocks.countdown.phase === "ringing";
}

function startAlarm() {
  if (!isRinging() || alarmSource) return;
  if (audio?.state === "running") {
    alarmSource = playSignal(true);
    return;
  }

  const fallback = () => {
    if (isRinging() && !alarmSource) notify("時間到 · 請檢查聲音");
  };
  const timeout = setTimeout(fallback, 500);
  void prepareAudio().then((ready) => {
    clearTimeout(timeout);
    if (!isRinging() || alarmSource) return;
    if (ready) alarmSource = playSignal(true);
    else fallback();
  });
}

function stopAlarm() {
  if (!isRinging()) return;
  clocks.countdown.phase = "expired";
  alarmSource?.stop();
  alarmSource = null;
}

function isRunning() {
  return Object.values(clocks).some((clock) => clock.phase === "running");
}

async function syncWakeLock() {
  const wanted = (isRunning() || isRinging()) && document.visibilityState === "visible";
  if (!wanted && wakeLock) {
    const lock = wakeLock;
    wakeLock = null;
    await lock.release().catch(() => {});
    return;
  }
  if (!wanted || wakeLock || requestingWakeLock || !navigator.wakeLock) return;

  requestingWakeLock = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if ((!isRunning() && !isRinging()) || document.visibilityState !== "visible") {
      await lock.release();
      return;
    }
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
    }, { once: true });
  } catch {
    // The browser may restrict screen wake lock depending on visibility or power settings.
  } finally {
    requestingWakeLock = false;
  }
}

function render(now) {
  const clock = clocks[mode];
  const elapsed = elapsedAt(clock, now);
  const countdown = mode === "countdown";
  const remaining = Math.max(0, COUNTDOWN_MS - elapsed);
  const wholeSeconds = countdown ? Math.ceil(remaining / 1000) : Math.floor(elapsed / 1000);
  const wholeMinutes = Math.floor(wholeSeconds / 60);
  const secondPart = wholeSeconds % 60;
  const showTenths = !countdown && clock.phase === "stopped";
  const headerStop = !countdown && isRinging();
  const tenth = Math.floor(elapsed / 100) % 10;
  const statuses = { ready: "就緒", running: "計時中", paused: "已暫停", stopped: "已停止", ringing: "時間到", expired: "時間到" };
  const labels = { ready: "開始", running: countdown ? "暫停" : "停止", paused: "繼續", stopped: "繼續", ringing: "停響", expired: "再開始" };
  const accessibleTime = `${wholeMinutes} 分鐘 ${secondPart}${showTenths ? `.${tenth}` : ""} 秒`;

  writeText(minutes, String(wholeMinutes).padStart(2, "0"));
  writeText(seconds, String(secondPart).padStart(2, "0"));
  digits.dataset.wide = String(wholeMinutes >= 100);
  if (digits.getAttribute("aria-label") !== accessibleTime) digits.setAttribute("aria-label", accessibleTime);
  tenths.hidden = !showTenths;
  if (showTenths) writeText(tenths, `.${tenth}`);
  writeText(statusText, statuses[clock.phase]);
  writeText(toggleLabel, labels[clock.phase]);
  app.dataset.phase = clock.phase;
  toggleButton.dataset.active = String(clock.phase === "running" || clock.phase === "ringing");
  const timerIcon = clock.phase === "ringing" ? "stop" : clock.phase === "running" ? (countdown ? "pause" : "stop") : "play";
  toggleIcon.className = `icon icon-${timerIcon}`;
  const soundAction = headerStop ? "停響" : "試響";
  soundButton.dataset.alarm = String(headerStop);
  soundButton.disabled = countdown && isRinging();
  soundButton.setAttribute("aria-label", soundAction);
  soundButton.title = soundAction;
  soundIcon.className = headerStop ? "icon icon-stop" : "icon icon-sound";
  soundLabel.hidden = !headerStop;
  resetButton.disabled = clock.phase === "ready";
  progress.hidden = !countdown;
  if (countdown) progressFill.style.transform = `scaleX(${remaining / COUNTDOWN_MS})`;
}

function refresh(now = performance.now()) {
  clearTimeout(refreshTimer);
  const countdown = clocks.countdown;

  if (countdown.phase === "running" && elapsedAt(countdown, now) >= COUNTDOWN_MS) {
    countdown.phase = "ringing";
    countdown.elapsed = COUNTDOWN_MS;
    startAlarm();
    if (mode !== "countdown") notify("3 分鐘倒數 · 時間到");
    void syncWakeLock();
  }

  render(now);

  if (isRunning()) {
    const toAlarm = countdown.phase === "running" ? COUNTDOWN_MS - elapsedAt(countdown, now) : Infinity;
    refreshTimer = setTimeout(refresh, Math.min(63, Math.max(1, Math.ceil(toAlarm))));
  }
}

function toggle() {
  const clock = clocks[mode];
  const previousPhase = clock.phase;
  const now = performance.now();
  refresh(now);
  if (previousPhase === "running" && clock.phase === "ringing") return;
  if (clock.phase === "ringing") {
    stopAlarm();
  } else if (clock.phase === "running") {
    clock.elapsed = elapsedAt(clock, now);
    clock.phase = mode === "countdown" ? "paused" : "stopped";
  } else {
    if (clock.phase === "ready" || clock.phase === "expired") clock.elapsed = 0;
    clock.startedAt = now;
    clock.phase = "running";
    if (mode === "countdown") void prepareAudio();
  }
  refresh();
  void syncWakeLock();
}

function reset() {
  refresh();
  if (clocks[mode].phase === "ready") return;
  if (mode === "countdown") stopAlarm();
  clocks[mode] = { phase: "ready", elapsed: 0, startedAt: 0 };
  refresh();
  void syncWakeLock();
}

for (const [name, button] of Object.entries(modeButtons)) {
  button.addEventListener("click", () => {
    mode = name;
    for (const [key, control] of Object.entries(modeButtons)) {
      control.setAttribute("aria-pressed", String(name === key));
    }
    refresh();
  });
}

toggleButton.addEventListener("click", toggle);
resetButton.addEventListener("click", reset);

document.addEventListener("keydown", (event) => {
  if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest("button, input, select, textarea, a, [contenteditable]")) return;
  event.preventDefault();
  toggle();
});

document.addEventListener("visibilitychange", () => {
  refresh();
  if (document.visibilityState === "visible" && isRinging()) {
    if (alarmSource && audio?.state !== "running") void prepareAudio();
    else startAlarm();
  }
  void syncWakeLock();
});

soundButton.addEventListener("click", async () => {
  if (isRinging()) {
    stopAlarm();
    refresh();
    void syncWakeLock();
    return;
  }
  if (await prepareAudio()) {
    if (!isRinging()) playSignal();
  } else {
    notify("未能播放提示聲");
  }
});

function updateFullscreenControl() {
  const active = document.fullscreenElement === app || app.classList.contains("screen-fit");
  const label = active ? "退出全螢幕" : "全螢幕";
  fullscreenButton.setAttribute("aria-pressed", String(active));
  fullscreenButton.setAttribute("aria-label", label);
  fullscreenButton.title = label;
}

fullscreenButton.addEventListener("click", async () => {
  if (app.classList.contains("screen-fit")) {
    app.classList.remove("screen-fit");
  } else if (document.fullscreenElement === app) {
    await document.exitFullscreen();
  } else {
    try {
      if (!app.requestFullscreen) throw new Error("Fullscreen unavailable");
      await app.requestFullscreen();
    } catch {
      app.classList.add("screen-fit");
    }
  }
  updateFullscreenControl();
});

document.addEventListener("fullscreenchange", updateFullscreenControl);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && app.classList.contains("screen-fit")) {
    app.classList.remove("screen-fit");
    updateFullscreenControl();
  }
});

refresh();
