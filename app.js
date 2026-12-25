(function () {
  "use strict";

  const QUESTIONS = Array.isArray(window.HKU_QUESTIONS) ? window.HKU_QUESTIONS : [];
  const Engine = window.ScoreEngine;
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;

  const PREP_SECONDS = 60;
  const TRANSITION_SECONDS = 3;
  const RECORD_SECONDS = 120;
  const PREP_MS = PREP_SECONDS * 1000;
  const RECORD_MS = RECORD_SECONDS * 1000;
  const WAVE_BARS = 42;
  const LAST_KEY = "oralLabLastV1";
  const DIMENSIONS = [
    { key: "fluency", chinese: "流利与连贯" },
    { key: "lexical", chinese: "词汇资源" },
    { key: "grammar", chinese: "语法多样性与准确性" },
    { key: "pronunciation", chinese: "发音" }
  ];

  const E = {};
  document.querySelectorAll("[id]").forEach((el) => { E[el.id] = el; });
  E.stepItems = Array.from(document.querySelectorAll(".step-track li"));
  E.modeButtons = Array.from(document.querySelectorAll("[data-start-mode]"));

  const state = {
    mode: null,
    question: null,
    phase: "landing",
    sessionToken: 0,
    used: { easy: new Set(), hard: new Set() },
    stream: null,
    audioContext: null,
    analyser: null,
    source: null,
    recorder: null,
    chunks: [],
    audioBlob: null,
    audioUrl: null,
    audioMime: "",
    recognition: null,
    recognitionShouldRun: false,
    recognitionUnavailable: false,
    recognitionRestartTimer: null,
    speechErrorNotified: false,
    stopRequested: false,
    finalTranscript: "",
    interimTranscript: "",
    confidenceSamples: [],
    vadSamples: [],
    vadTimer: null,
    waveRaf: null,
    clockTimer: null,
    phaseTimeout: null,
    transitionTimer: null,
    prepEndsAt: 0,
    recordEndsAt: 0,
    recordStartedAt: 0,
    recordingDuration: RECORD_SECONDS,
    meta: null,
    result: null,
    transcript: "",
    toastTimer: null
  };

  function $(id) { return document.getElementById(id); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value) || 0)); }
  function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
  function cap(text) { return text ? text.charAt(0).toUpperCase() + text.slice(1) : ""; }
  function pad(number, size) { return String(number).padStart(size, "0"); }
  function formatTime(seconds) {
    const value = Math.max(0, Math.ceil(Number(seconds) || 0));
    return pad(Math.floor(value / 60), 2) + ":" + pad(value % 60, 2);
  }
  function formatBytes(bytes) {
    if (!bytes) return "0 KB";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  }
  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    } catch (error) {
      return "";
    }
  }
  function mimeExtension(mime) {
    const value = String(mime || "").toLowerCase();
    if (value.includes("mp4") || value.includes("m4a")) return "m4a";
    if (value.includes("ogg")) return "ogg";
    return "webm";
  }

  function showToast(message) {
    if (!E.toast) return;
    E.toast.textContent = message;
    E.toast.classList.add("show");
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => E.toast.classList.remove("show"), 5200);
  }

  function setView(name) {
    state.phase = name === "session" ? state.phase : name === "results" ? "results" : "landing";
    document.body.dataset.view = name;
    E.viewLanding.hidden = name !== "landing";
    E.viewSession.hidden = name !== "session";
    E.viewResults.hidden = name !== "results";
    document.title = name === "session"
      ? "Session · Oral Practice"
      : name === "results"
        ? "Feedback · Oral Practice"
        : "Oral Practice — HKU Multi-faceted Excellence Speaking Simulator";
    window.scrollTo(0, 0);
  }

  function setStep(active) {
    const order = ["prep", "record", "review"];
    const activeIndex = order.indexOf(active);
    E.stepItems.forEach((item) => {
      const index = order.indexOf(item.dataset.step);
      item.classList.toggle("active", item.dataset.step === active);
      item.classList.toggle("done", activeIndex > -1 && index >= 0 && index < activeIndex);
    });
  }

  function isCapturing() {
    return ["prep", "transition", "record", "finishing"].includes(state.phase);
  }

  function chooseQuestion(mode) {
    const pool = QUESTIONS.filter((item) => item.difficulty === mode);
    let available = pool.filter((item) => !state.used[mode].has(item.id));
    if (!available.length) {
      state.used[mode].clear();
      available = pool;
    }
    const question = available[Math.floor(Math.random() * available.length)];
    if (question) state.used[mode].add(question.id);
    return question;
  }

  function clearTimers() {
    if (state.clockTimer) clearInterval(state.clockTimer);
    if (state.phaseTimeout) clearTimeout(state.phaseTimeout);
    if (state.transitionTimer) clearInterval(state.transitionTimer);
    if (state.recognitionRestartTimer) clearTimeout(state.recognitionRestartTimer);
    state.clockTimer = null;
    state.phaseTimeout = null;
    state.transitionTimer = null;
    state.recognitionRestartTimer = null;
  }

  function stopVad() {
    if (state.vadTimer) clearInterval(state.vadTimer);
    state.vadTimer = null;
  }

  function stopWaveform() {
    if (state.waveRaf) cancelAnimationFrame(state.waveRaf);
    state.waveRaf = null;
  }

  function stopRecognition() {
    state.stopRequested = true;
    if (state.recognitionRestartTimer) {
      clearTimeout(state.recognitionRestartTimer);
      state.recognitionRestartTimer = null;
    }
    if (state.recognition) {
      try { state.recognition.stop(); } catch (error) { /* ignore */ }
    }
  }

  function stopCaptureDevices() {
    state.stopRequested = true;
    if (state.recognition) {
      try { state.recognition.onend = null; state.recognition.stop(); } catch (error) { /* ignore */ }
    }
    state.recognition = null;
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
    }
    if (state.audioContext) {
      try { state.audioContext.close(); } catch (error) { /* ignore */ }
    }
    state.audioContext = null;
    state.analyser = null;
    state.source = null;
    state.recognitionShouldRun = false;
  }

  function cleanupAttempt() {
    state.sessionToken += 1;
    clearTimers();
    stopVad();
    stopWaveform();
    stopRecognition();
    stopCaptureDevices();
    if (state.recorder && state.recorder.state !== "inactive") {
      try { state.recorder.stop(); } catch (error) { /* ignore */ }
    }
    state.recorder = null;
    state.chunks = [];
    state.vadSamples = [];
    state.confidenceSamples = [];
    state.finalTranscript = "";
    state.interimTranscript = "";
    state.audioBlob = null;
    state.audioMime = "";
    state.meta = null;
    state.result = null;
    state.transcript = "";
    state.recordingDuration = RECORD_SECONDS;
    state.phase = "landing";
    if (state.audioUrl) {
      URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = null;
    }
    if (E.audioPlayer) {
      try { E.audioPlayer.pause(); } catch (error) { /* ignore */ }
      E.audioPlayer.removeAttribute("src");
      try { E.audioPlayer.load(); } catch (error) { /* ignore */ }
      E.audioPlayer.hidden = true;
    }
    if (E.downloadAudio) {
      E.downloadAudio.removeAttribute("href");
      E.downloadAudio.hidden = true;
    }
    if (E.audioDuration) E.audioDuration.textContent = "00:00";
    if (E.audioMeta) E.audioMeta.textContent = "Recording stays in this browser tab.";
    if (E.transcriptDisplay) {
      E.transcriptDisplay.textContent = "";
      E.transcriptDisplay.classList.remove("empty");
      E.transcriptDisplay.hidden = false;
    }
    if (E.transcriptEdit) E.transcriptEdit.hidden = true;
    if (E.dimensionGrid) {
      E.dimensionGrid.innerHTML = "";
      E.dimensionGrid.hidden = false;
    }
    if (E.referenceCard) E.referenceCard.open = false;
    if (E.audioPlayer) E.audioPlayer.hidden = false;
  }

  function showLanding() {
    cleanupAttempt();
    setView("landing");
    setStep(null);
    renderLastSession();
  }

  function prepareQuestion(question) {
    if (!question) return;
    cleanupAttempt();
    state.sessionToken += 1;
    state.mode = question.difficulty;
    state.question = question;
    state.phase = "ready";

    E.sessionLevel.textContent = question.difficulty.toUpperCase();
    E.sessionLevel.classList.toggle("hard", question.difficulty === "hard");
    E.sessionTag.textContent = question.tag.toUpperCase();
    E.questionKicker.textContent = "QUESTION " + pad(question.id, 3) + " · " + question.difficulty.toUpperCase();
    E.questionTag.textContent = question.tag.toUpperCase();
    E.questionText.textContent = question.question;

    E.readyCard.hidden = false;
    E.questionCard.hidden = true;
    E.transitionCard.hidden = true;
    E.recordingCard.hidden = true;
    E.questionCard.classList.remove("is-hiding");
    E.readyTitle.textContent = "Your prompt is ready.";
    E.beginPrep.disabled = false;
    E.beginPrep.innerHTML = 'Enable microphone &amp; begin <span aria-hidden="true">→</span>';
    E.speechSupportNote.textContent = browserSupportMessage();

    E.timerRing.style.setProperty("--p", "1");
    E.timerValue.textContent = "01:00";
    E.timerLabel.textContent = "PREPARATION";
    E.phaseHint.textContent = "The prompt appears once you begin. Use the minute to plan.";
    E.promptStateText.textContent = "Waiting";
    E.liveTranscript.innerHTML = '<span class="transcript-placeholder">Start speaking. Your words will appear here.</span>';
    E.transcriptStatus.textContent = "Waiting";
    E.recordingTimer.textContent = "02:00";

    setStep(null);
    setView("session");
    state.phase = "ready";
  }

  function browserSupportMessage() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return "This browser cannot access the microphone. Open the page over localhost or HTTPS in a modern browser.";
    }
    if (!window.isSecureContext) {
      return "Microphone access needs localhost or HTTPS. Open the page from the local server, not as a file.";
    }
    if (!SpeechRecognition) {
      return "Live transcription is not supported in this browser. The recording will still work; you can type the transcript after your answer.";
    }
    return "For the most reliable live transcription, use Chrome or Edge. Live transcription is handled by your browser; the recording and scoring stay in this tab.";
  }

  function startMode(mode) {
    if (!QUESTIONS.length) {
      showToast("The question bank did not load. Please refresh the page.");
      return;
    }
    if (!Engine) {
      showToast("The scoring engine did not load. Please refresh the page.");
      return;
    }
    const question = chooseQuestion(mode);
    if (!question) {
      showToast("No question was found for that level.");
      return;
    }
    prepareQuestion(question);
  }

  async function ensureMicrophone() {
    if (state.stream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("This browser cannot access the microphone.");
    }
    if (!window.isSecureContext) {
      throw new Error("Microphone access requires localhost or HTTPS.");
    }
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
        channelCount: 1
      }
    });

    if (AudioContextClass) {
      try {
        state.audioContext = new AudioContextClass();
        if (state.audioContext.state === "suspended") await state.audioContext.resume();
        state.source = state.audioContext.createMediaStreamSource(state.stream);
        state.analyser = state.audioContext.createAnalyser();
        state.analyser.fftSize = 1024;
        state.analyser.smoothingTimeConstant = 0.8;
        state.source.connect(state.analyser);
      } catch (error) {
        state.analyser = null;
      }
    }
  }

  function micErrorMessage(error) {
    const name = error && error.name ? error.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      return "Microphone permission was denied. Allow microphone access in the browser’s site settings, then try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found. Connect or select a microphone and try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
      return "The microphone is busy or unavailable. Close the other app using it and try again.";
    }
    if (error && error.message && error.message.includes("localhost")) {
      return "Open the site from http://localhost, not as a local file, so the browser can access the microphone.";
    }
    return "We could not start the microphone. Check your browser permissions and audio settings.";
  }

  async function beginPrep() {
    if (state.phase !== "ready" || !state.question) return;
    const token = state.sessionToken;
    E.beginPrep.disabled = true;
    E.beginPrep.textContent = "Checking microphone…";
    try {
      await ensureMicrophone();
    } catch (error) {
      E.beginPrep.disabled = false;
      E.beginPrep.innerHTML = 'Enable microphone &amp; begin <span aria-hidden="true">→</span>';
      showToast(micErrorMessage(error));
      return;
    }
    if (token !== state.sessionToken || state.phase !== "ready" || !state.question) {
      stopCaptureDevices();
      return;
    }
    E.beginPrep.disabled = false;
    startPrep();
  }

  function startPrep() {
    state.sessionToken += 1;
    const token = state.sessionToken;
    state.phase = "prep";
    state.stopRequested = false;
    E.readyCard.hidden = true;
    E.questionCard.hidden = false;
    E.transitionCard.hidden = true;
    E.recordingCard.hidden = true;
    E.questionCard.classList.remove("is-hiding");
    E.questionText.textContent = state.question.question;
    E.questionKicker.textContent = "QUESTION " + pad(state.question.id, 3) + " · " + state.question.difficulty.toUpperCase();
    E.questionTag.textContent = state.question.tag.toUpperCase();
    E.timerLabel.textContent = "PREPARATION";
    E.phaseHint.textContent = "Read once. Choose a position, two reasons and one example.";
    E.promptStateText.textContent = "Visible";
    E.timerRing.style.setProperty("--p", "1");
    E.timerValue.textContent = "01:00";
    setStep("prep");

    state.prepEndsAt = performance.now() + PREP_MS;
    startClock("prep");
    state.phaseTimeout = setTimeout(() => handlePrepEnd(token), PREP_MS);
  }

  function startClock(mode) {
    if (state.clockTimer) clearInterval(state.clockTimer);
    const update = () => updateClock(mode);
    update();
    state.clockTimer = setInterval(update, 100);
  }

  function updateClock(mode) {
    let remaining;
    let total;
    if (mode === "prep") {
      remaining = (state.prepEndsAt - performance.now()) / 1000;
      total = PREP_SECONDS;
    } else if (mode === "record") {
      remaining = (state.recordEndsAt - performance.now()) / 1000;
      total = RECORD_SECONDS;
      E.recordingTimer.textContent = formatTime(remaining);
    } else {
      return;
    }
    remaining = clamp(remaining, 0, total);
    E.timerValue.textContent = formatTime(remaining);
    E.timerRing.style.setProperty("--p", String(remaining / total));
  }

  function handlePrepEnd(token) {
    if (token !== state.sessionToken || state.phase !== "prep") return;
    clearTimers();
    state.phase = "transition";
    E.questionText.textContent = "";
    E.questionCard.hidden = true;
    E.questionCard.classList.remove("is-hiding");
    E.readyCard.hidden = true;
    E.transitionCard.hidden = false;
    E.recordingCard.hidden = true;
    E.timerLabel.textContent = "GET READY";
    E.timerValue.textContent = "00:03";
    E.timerRing.style.setProperty("--p", "1");
    E.phaseHint.textContent = "The prompt has been removed. Recording begins in three seconds.";
    E.promptStateText.textContent = "Hidden";
    E.transitionCount.textContent = "3";
    setStep("record");
    startTransition(token);
  }

  function startTransition(token) {
    let remaining = TRANSITION_SECONDS;
    if (state.transitionTimer) clearInterval(state.transitionTimer);
    state.transitionTimer = setInterval(() => {
      if (token !== state.sessionToken || state.phase !== "transition") {
        clearInterval(state.transitionTimer);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(state.transitionTimer);
        state.transitionTimer = null;
        E.transitionCount.textContent = "0";
        startRecording(token);
        return;
      }
      E.transitionCount.textContent = String(remaining);
      E.timerValue.textContent = "00:0" + remaining;
      E.timerRing.style.setProperty("--p", String(remaining / TRANSITION_SECONDS));
    }, 1000);
  }

  function startRecording(token) {
    if (token !== state.sessionToken || state.phase !== "transition") return;
    state.phase = "record";
    state.stopRequested = false;
    state.recognitionUnavailable = !SpeechRecognition;
    state.speechErrorNotified = false;
    state.finalTranscript = "";
    state.interimTranscript = "";
    state.confidenceSamples = [];
    state.vadSamples = [];
    state.chunks = [];
    state.audioBlob = null;
    state.recordingDuration = RECORD_SECONDS;
    state.recordStartedAt = performance.now();
    state.recordEndsAt = performance.now() + RECORD_MS;

    E.transitionCard.hidden = true;
    E.recordingCard.hidden = false;
    E.liveTranscript.innerHTML = '<span class="transcript-placeholder">Start speaking. Your words will appear here.</span>';
    E.transcriptStatus.textContent = SpeechRecognition ? "Listening…" : "Transcription unavailable";
    E.recordingTimer.textContent = "02:00";
    E.timerValue.textContent = "02:00";
    E.timerLabel.textContent = "RECORDING";
    E.phaseHint.textContent = "Speak to the empty screen. The recorder stops itself at 00:00.";
    E.promptStateText.textContent = "Hidden";
    E.timerRing.style.setProperty("--p", "1");
    setStep("record");

    startMediaRecorder();
    if (SpeechRecognition) startRecognition();
    startVad();
    startWaveform();
    startClock("record");
    state.phaseTimeout = setTimeout(() => finishRecording(token), RECORD_MS);
  }

  function startMediaRecorder() {
    if (!state.stream || typeof window.MediaRecorder === "undefined") {
      E.transcriptStatus.textContent = SpeechRecognition ? "Listening…" : "Transcription unavailable";
      return;
    }
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus"
    ];
    let mime = "";
    if (typeof MediaRecorder.isTypeSupported === "function") {
      mime = candidates.find((type) => {
        try { return MediaRecorder.isTypeSupported(type); } catch (error) { return false; }
      }) || "";
    }
    try {
      state.recorder = mime ? new MediaRecorder(state.stream, { mimeType: mime }) : new MediaRecorder(state.stream);
      state.audioMime = state.recorder.mimeType || mime || "audio/webm";
      state.recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) state.chunks.push(event.data);
      };
      state.recorder.onerror = () => {
        showToast("The audio recorder reported an error. The transcript may still be available.");
      };
      state.recorder.start(1000);
    } catch (error) {
      state.recorder = null;
      state.audioMime = "";
    }
  }

  function startRecognition() {
    if (!SpeechRecognition || state.recognitionUnavailable || state.stopRequested) return;
    state.recognitionShouldRun = true;
    const recognition = new SpeechRecognition();
    recognition.lang = "en-GB";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      if (state.phase === "record") E.transcriptStatus.textContent = "Listening…";
    };
    recognition.onresult = (event) => {
      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result || !result[0]) continue;
        const alternative = result[0];
        if (result.isFinal) {
          finalChunk += " " + alternative.transcript;
          if (alternative.confidence && alternative.confidence > 0.05) {
            state.confidenceSamples.push(alternative.confidence);
          }
        } else {
          interimChunk += " " + alternative.transcript;
        }
      }
      if (finalChunk.trim()) {
        state.finalTranscript = (state.finalTranscript + " " + finalChunk).replace(/\s+/g, " ").trim();
      }
      state.interimTranscript = interimChunk.trim();
      renderLiveTranscript();
    };
    recognition.onerror = (event) => {
      const code = event && event.error ? event.error : "";
      if (code === "no-speech" || code === "aborted") return;
      if (code === "not-allowed" || code === "service-not-allowed" || code === "language-not-supported") {
        state.recognitionUnavailable = true;
        E.transcriptStatus.textContent = "Transcription unavailable";
        if (!state.speechErrorNotified) {
          state.speechErrorNotified = true;
          showToast("Live transcription was blocked. You can type your answer after the recording.");
        }
      } else if (code === "network") {
        state.recognitionUnavailable = true;
        E.transcriptStatus.textContent = "Transcription offline";
        if (!state.speechErrorNotified) {
          state.speechErrorNotified = true;
          showToast("Live transcription is offline. The audio is still being recorded.");
        }
      }
    };
    recognition.onend = () => {
      if (state.phase === "record" && !state.stopRequested && !state.recognitionUnavailable) {
        state.recognitionRestartTimer = setTimeout(() => {
          if (state.phase === "record" && !state.stopRequested && !state.recognitionUnavailable) startRecognition();
        }, 280);
      }
    };
    state.recognition = recognition;
    try {
      recognition.start();
    } catch (error) {
      state.recognitionRestartTimer = setTimeout(() => {
        if (state.phase === "record" && !state.stopRequested && !state.recognitionUnavailable) startRecognition();
      }, 350);
    }
  }

  function renderLiveTranscript() {
    const finalText = state.finalTranscript.trim();
    const interimText = state.interimTranscript.trim();
    E.liveTranscript.innerHTML = "";
    if (!finalText && !interimText) {
      const placeholder = document.createElement("span");
      placeholder.className = "transcript-placeholder";
      placeholder.textContent = "Start speaking. Your words will appear here.";
      E.liveTranscript.appendChild(placeholder);
      return;
    }
    if (finalText) {
      E.liveTranscript.appendChild(document.createTextNode(finalText + (interimText ? " " : "")));
    }
    if (interimText) {
      const span = document.createElement("span");
      span.className = "transcript-interim";
      span.textContent = interimText;
      E.liveTranscript.appendChild(span);
    }
    E.liveTranscript.scrollTop = E.liveTranscript.scrollHeight;
  }

  function setupWaveform() {
    if (!E.waveform) return;
    E.waveform.innerHTML = "";
    for (let i = 0; i < WAVE_BARS; i += 1) {
      const bar = document.createElement("span");
      bar.className = "wave-bar";
      bar.style.height = "4%";
      E.waveform.appendChild(bar);
    }
  }

  function startWaveform() {
    stopWaveform();
    if (!state.analyser || !E.waveform) return;
    const bars = Array.from(E.waveform.children);
    const frequency = new Uint8Array(state.analyser.frequencyBinCount);
    const draw = () => {
      if (state.phase !== "record" || !state.analyser) return;
      state.analyser.getByteFrequencyData(frequency);
      const step = Math.max(1, Math.floor(frequency.length / bars.length));
      bars.forEach((bar, index) => {
        let sum = 0;
        for (let i = 0; i < step; i += 1) sum += frequency[index * step + i] || 0;
        const average = sum / step;
        const height = 6 + Math.pow(average / 255, 0.78) * 94;
        bar.style.height = clamp(height, 4, 100) + "%";
      });
      state.waveRaf = requestAnimationFrame(draw);
    };
    draw();
  }

  function startVad() {
    stopVad();
    if (!state.analyser) return;
    state.vadSamples = [];
    const buffer = new Float32Array(state.analyser.fftSize);
    state.vadTimer = setInterval(() => {
      if (state.phase !== "record" || !state.analyser) return;
      state.analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i += 1) sum += buffer[i] * buffer[i];
      const rms = Math.sqrt(sum / buffer.length);
      state.vadSamples.push({ t: (performance.now() - state.recordStartedAt) / 1000, rms });
    }, 100);
  }

  function percentile(sorted, fraction) {
    if (!sorted.length) return 0;
    const index = clamp(Math.floor((sorted.length - 1) * fraction), 0, sorted.length - 1);
    return sorted[Math.floor(index)] || 0;
  }

  function analyzeVad(samples) {
    if (!samples || !samples.length) {
      return { speechRatio: 0, longPauses: 0, snrDb: 18, clarity: null };
    }
    const sorted = samples.map((sample) => sample.rms).sort((a, b) => a - b);
    const noise = percentile(sorted, 0.2);
    const speech = percentile(sorted, 0.8);
    const threshold = Math.max(noise * 1.9, speech * 0.15, 0.004);
    let voiced = 0;
    let voiceSum = 0;
    const segments = [];
    let start = null;
    samples.forEach((sample) => {
      const isVoice = sample.rms >= threshold;
      if (isVoice) {
        voiced += 1;
        voiceSum += sample.rms;
        if (start === null) start = sample.t;
      } else if (start !== null) {
        if (sample.t - start >= 0.14) segments.push({ start, end: sample.t });
        start = null;
      }
    });
    if (start !== null) segments.push({ start, end: samples[samples.length - 1].t });
    const merged = [];
    segments.forEach((segment) => {
      const last = merged[merged.length - 1];
      if (last && segment.start - last.end < 0.6) last.end = segment.end;
      else merged.push({ start: segment.start, end: segment.end });
    });
    let longPauses = 0;
    for (let i = 1; i < merged.length; i += 1) {
      if (merged[i].start - merged[i - 1].end > 1.2) longPauses += 1;
    }
    const meanVoice = voiced ? voiceSum / voiced : 0;
    const snrDb = meanVoice > 0 ? 20 * Math.log10(meanVoice / Math.max(noise, 0.0001)) : 0;
    return {
      speechRatio: voiced / samples.length,
      longPauses,
      snrDb,
      clarity: clamp((snrDb - 4) / 24, 0, 1)
    };
  }

  function stopRecorder() {
    return new Promise((resolve) => {
      const recorder = state.recorder;
      if (!recorder || recorder.state === "inactive") {
        resolve();
        return;
      }
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (state.chunks.length) {
          state.audioBlob = new Blob(state.chunks, { type: recorder.mimeType || state.audioMime || "audio/webm" });
        }
        resolve();
      };
      recorder.addEventListener("stop", finish, { once: true });
      try { recorder.stop(); } catch (error) { finish(); }
      setTimeout(finish, 1800);
    });
  }

  async function finishRecording(token) {
    if (token !== state.sessionToken || state.phase !== "record") return;
    state.phase = "finishing";
    state.recordingDuration = clamp((performance.now() - state.recordStartedAt) / 1000, 1, 180);
    clearTimers();
    stopVad();
    stopWaveform();
    E.timerRing.style.setProperty("--p", "0");
    E.timerValue.textContent = "00:00";
    E.timerLabel.textContent = "TIME";
    E.recordingTimer.textContent = "00:00";
    E.phaseHint.textContent = "Time is up. Finalising your feedback.";
    E.transcriptStatus.textContent = "Finalising…";
    const blobPromise = stopRecorder();
    stopRecognition();

    await Promise.all([blobPromise, sleep(700)]);
    if (token !== state.sessionToken || state.phase !== "finishing") return;
    const vad = analyzeVad(state.vadSamples);
    stopCaptureDevices();
    finalizeAttempt(vad);
  }

  function average(values) {
    if (!values || !values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function finalizeAttempt(vad) {
    const transcript = (state.finalTranscript + " " + state.interimTranscript).replace(/\s+/g, " ").trim();
    state.transcript = transcript;
    const wordCount = Engine.tokenize(transcript).length;
    let speechRatio = vad.speechRatio;
    if (wordCount > 0 && speechRatio < 0.05) speechRatio = clamp(wordCount / 160, 0.25, 0.95);
    const confidence = average(state.confidenceSamples);
    const meta = {
      durationSeconds: state.recordingDuration,
      speechRatio,
      longPauses: vad.longPauses || 0,
      snrDb: vad.snrDb || 18,
      clarity: vad.clarity,
      confidence
    };
    state.meta = meta;
    state.result = Engine.score(state.question, state.transcript, meta);
    state.phase = "results";
    showResults();
  }

  function showResults() {
    setView("results");
    setStep("review");
    E.resultQuestionMeta.textContent = cap(state.mode) + " · " + state.question.sectionTitle + " · Question " + pad(state.question.id, 3);
    E.referenceQuestion.textContent = state.question.question;
    E.referencePoints.innerHTML = "";
    state.question.points.forEach((point) => {
      const item = document.createElement("li");
      item.textContent = point;
      E.referencePoints.appendChild(item);
    });
    E.modelAnswer.innerHTML = "";
    state.question.model.forEach((paragraph) => {
      const p = document.createElement("p");
      p.textContent = paragraph;
      E.modelAnswer.appendChild(p);
    });
    E.referenceCard.open = false;
    E.transcriptDisplay.hidden = false;
    E.transcriptInput.value = state.transcript;
    E.transcriptEdit.hidden = true;
    setupAudio();
    renderResult();
    saveLast();
    renderLastSession();
    if (state.result.metrics.words === 0) {
      window.setTimeout(() => {
        if (state.phase === "results") openEditor();
      }, 320);
    }
  }

  function setupAudio() {
    if (state.audioPlayer) {
      E.audioPlayer.hidden = false;
      E.audioPlayer.pause();
      E.audioPlayer.removeAttribute("src");
      try { E.audioPlayer.load(); } catch (error) { /* ignore */ }
    }
    if (!state.audioBlob) {
      if (E.audioPlayer) E.audioPlayer.hidden = true;
      if (E.downloadAudio) E.downloadAudio.hidden = true;
      E.audioDuration.textContent = "—";
      E.audioMeta.textContent = "The browser did not provide an audio file for this take. The transcript and feedback are still available.";
      return;
    }
    if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
    state.audioUrl = URL.createObjectURL(state.audioBlob);
    E.audioPlayer.src = state.audioUrl;
    E.audioPlayer.hidden = false;
    E.audioPlayer.load();
    E.downloadAudio.hidden = false;
    E.downloadAudio.href = state.audioUrl;
    const extension = mimeExtension(state.audioBlob.type || state.audioMime);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    E.downloadAudio.download = "oral-lab-" + state.mode + "-q" + pad(state.question.id, 3) + "-" + stamp + "." + extension;
    E.audioDuration.textContent = formatTime(state.recordingDuration);
    E.audioMeta.textContent = formatTime(state.recordingDuration) + " · " + formatBytes(state.audioBlob.size) + " · " + (state.audioBlob.type || "audio recording");
  }

  function renderResult() {
    const result = state.result;
    if (!result) return;
    const words = result.metrics.words;
    const hasWords = words > 0;
    const enoughWords = words >= 15;

    if (!hasWords) {
      E.overallScore.textContent = "—";
      E.overallLabel.textContent = "No transcript";
      E.overallRing.style.setProperty("--p", "0");
      E.summaryText.textContent = "The audio was captured, but the browser did not produce a transcript. Type what you said below to generate content and grammar feedback. The audio download is still available.";
      E.summaryMetrics.innerHTML = '<span class="summary-metric"><strong>0</strong> words</span><span class="summary-metric"><strong>' + formatTime(state.recordingDuration) + "</strong> recorded</span>";
      E.dimensionGrid.hidden = true;
    } else {
      E.overallScore.textContent = enoughWords ? result.overall.toFixed(1) : "0.0";
      E.overallLabel.textContent = enoughWords ? result.bandLabel : "Too little speech";
      E.overallRing.style.setProperty("--p", String(result.overall / 9));
      E.summaryText.textContent = enoughWords ? result.summary : "Only a very short response was captured. Aim to keep speaking for the full two minutes, with two developed reasons.";
      E.summaryMetrics.innerHTML =
        '<span class="summary-metric"><strong>' + words + "</strong> words</span>" +
        '<span class="summary-metric"><strong>' + Math.round(result.metrics.wpm) + "</strong> wpm</span>" +
        '<span class="summary-metric"><strong>' + result.metrics.hesitations + "</strong> hesitations</span>" +
        '<span class="summary-metric"><strong>' + result.metrics.longPauses + "</strong> long pauses</span>" +
        '<span class="summary-metric"><strong>' + Math.round(result.metrics.topicCoverage * 100) + "%</strong> topic coverage</span>";
      E.dimensionGrid.hidden = false;
      renderDimensions(result);
    }
    renderTranscript(result);
  }

  function renderDimensions(result) {
    const order = DIMENSIONS;
    E.dimensionGrid.innerHTML = order.map((item) => {
      const dimension = result.dimensions[item.key];
      const band = dimension.band;
      const level = band >= 7 ? "strong" : band < 5.5 ? "low" : "mid";
      const width = clamp((dimension.raw / 9) * 100, 0, 100).toFixed(1);
      return '<article class="dimension-card" data-level="' + level + '" data-dimension="' + item.key + '">' +
        '<div class="dimension-top">' +
          "<div><h3>" + dimension.label + "</h3><small>" + item.chinese + "</small></div>" +
          '<div class="dimension-score">' + band.toFixed(1) + '<span>/ 9</span></div>' +
        "</div>" +
        '<div class="dimension-bar"><i style="width:' + width + '%"></i></div>' +
        "<p>" + dimension.comment + "</p>" +
      "</article>";
    }).join("");
  }

  function renderTranscript(result) {
    const hasSpeech = result.metrics.words > 0;
    if (hasSpeech) {
      E.transcriptDisplay.textContent = state.transcript;
      E.transcriptDisplay.classList.remove("empty");
    } else {
      E.transcriptDisplay.textContent = "No transcript was captured. If live transcription failed, type what you said in the editor.";
      E.transcriptDisplay.classList.add("empty");
    }
    E.transcriptInput.value = state.transcript;
  }

  function openEditor() {
    E.transcriptEdit.hidden = false;
    E.transcriptDisplay.hidden = true;
    E.transcriptInput.value = state.transcript;
    E.transcriptInput.focus();
  }

  function closeEditor() {
    E.transcriptEdit.hidden = true;
    E.transcriptDisplay.hidden = false;
  }

  function rescoreTranscript() {
    const text = E.transcriptInput.value.replace(/\s+/g, " ").trim();
    state.transcript = text;
    if (!state.meta) {
      state.meta = { durationSeconds: state.recordingDuration, speechRatio: 0, longPauses: 0, snrDb: 18, confidence: null };
    }
    state.result = Engine.score(state.question, text, state.meta);
    renderResult();
    if (state.result.metrics.words === 0) {
      openEditor();
    } else {
      closeEditor();
      saveLast();
      renderLastSession();
    }
  }

  function renderLastSession() {
    if (!E.lastSession) return;
    try {
      const raw = localStorage.getItem(LAST_KEY);
      if (!raw) {
        E.lastSession.hidden = true;
        return;
      }
      const data = JSON.parse(raw);
      if (!data || typeof data.band !== "number") {
        E.lastSession.hidden = true;
        return;
      }
      E.lastSession.hidden = false;
      E.lastSessionTitle.textContent = cap(data.mode || "session") + " · " + data.band.toFixed(1);
      E.lastSessionMeta.textContent = (data.date ? formatDate(data.date) + " · " : "") + (data.words || 0) + " words";
      E.lastSessionScore.textContent = data.band.toFixed(1);
    } catch (error) {
      E.lastSession.hidden = true;
    }
  }

  function saveLast() {
    if (!state.result || !state.result.metrics || state.result.metrics.words < 1) return;
    try {
      localStorage.setItem(LAST_KEY, JSON.stringify({
        band: state.result.overall,
        mode: state.mode,
        date: new Date().toISOString(),
        words: state.result.metrics.words
      }));
    } catch (error) { /* storage can be unavailable */ }
  }

  function requestLeave() {
    if (!isCapturing()) return true;
    return window.confirm("Leave this session? Your recording and feedback will be lost.");
  }

  function bindEvents() {
    E.modeButtons.forEach((button) => {
      button.addEventListener("click", () => startMode(button.dataset.startMode));
    });
    E.beginPrep.addEventListener("click", beginPrep);
    E.exitSession.addEventListener("click", () => {
      if (requestLeave()) showLanding();
    });
    E.brandHome.addEventListener("click", (event) => {
      event.preventDefault();
      if (requestLeave()) showLanding();
    });
    E.nextQuestion.addEventListener("click", () => startMode(state.mode || "easy"));
    E.retryQuestion.addEventListener("click", () => prepareQuestion(state.question));
    E.changeLevel.addEventListener("click", showLanding);
    E.editTranscript.addEventListener("click", openEditor);
    E.cancelEdit.addEventListener("click", closeEditor);
    E.rescoreTranscript.addEventListener("click", rescoreTranscript);
    window.addEventListener("beforeunload", (event) => {
      if (isCapturing()) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
  }

  function init() {
    if (!QUESTIONS.length || !Engine) {
      E.viewLanding.hidden = false;
      E.viewSession.hidden = true;
      E.viewResults.hidden = true;
      showToast("The question bank or scoring engine did not load. Please refresh.");
      return;
    }
    setupWaveform();
    renderLastSession();
    bindEvents();
    setStep(null);
    setView("landing");
    state.phase = "landing";
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
