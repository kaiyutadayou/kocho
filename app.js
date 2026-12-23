(() => {
  "use strict";

  const IMAGE_PATHS = {
    close: "images/mouth_close.png",
    open: "images/mouth_open.png"
  };

  // 画像がまだフォルダに無いときの仮イラスト（SVG）
  const createFallbackSvg = (isOpen) => {
    const mouth = isOpen
      ? `<ellipse cx="140" cy="148" rx="18" ry="14" fill="#5e1f1c" stroke="#2f1c14" stroke-width="3"/>
         <ellipse cx="140" cy="154" rx="11" ry="6" fill="#d96b66"/>`
      : `<path d="M122 148 Q140 153 158 148" fill="none" stroke="#2f1c14" stroke-width="4" stroke-linecap="round"/>`;
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 300">
        <!-- スーツ -->
        <path d="M40 300 L56 218 Q140 185 224 218 L240 300 Z" fill="#2f3542"/>
        <path d="M108 205 L140 285 L172 205 Z" fill="#f7f5f0"/>
        <path d="M134 214 L146 214 L152 280 L140 296 L128 280 Z" fill="#7c2727"/>
        <!-- 首・頭 -->
        <rect x="122" y="172" width="36" height="40" rx="12" fill="#f0c7a0"/>
        <ellipse cx="140" cy="122" rx="58" ry="68" fill="#f3cfa9" stroke="#2f1c14" stroke-width="3"/>
        <!-- 髪（サイド） -->
        <path d="M84 114 Q82 82 96 76 Q92 106 94 128 Z" fill="#8b8e94"/>
        <path d="M196 114 Q198 82 184 76 Q188 106 186 128 Z" fill="#8b8e94"/>
        <!-- 眉 -->
        <path d="M102 98 Q116 92 128 99" fill="none" stroke="#6d7075" stroke-width="5" stroke-linecap="round"/>
        <path d="M152 99 Q164 92 178 98" fill="none" stroke="#6d7075" stroke-width="5" stroke-linecap="round"/>
        <!-- メガネと目 -->
        <circle cx="116" cy="116" r="15" fill="rgba(255,255,255,0.45)" stroke="#3b3532" stroke-width="3"/>
        <circle cx="164" cy="116" r="15" fill="rgba(255,255,255,0.45)" stroke="#3b3532" stroke-width="3"/>
        <line x1="131" y1="116" x2="149" y2="116" stroke="#3b3532" stroke-width="3"/>
        <circle cx="116" cy="117" r="4" fill="#222"/>
        <circle cx="164" cy="117" r="4" fill="#222"/>
        <!-- 鼻・口 -->
        <path d="M140 124 L135 136 L144 136" fill="none" stroke="#b98662" stroke-width="3" stroke-linecap="round"/>
        ${mouth}
      </svg>
    `.trim();
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  };

  // DOM 取得
  const el = {
    elapsedTime: document.getElementById("elapsedTime"),
    phaseBadge: document.getElementById("phaseBadge"),
    chaosPercent: document.getElementById("chaosPercent"),
    chaosBar: document.getElementById("chaosBar"),
    muteBtn: document.getElementById("muteBtn"),
    logToggleBtn: document.getElementById("logToggleBtn"),
    logCloseBtn: document.getElementById("logCloseBtn"),
    logDrawer: document.getElementById("logDrawer"),
    logList: document.getElementById("logList"),
    rateRange: document.getElementById("rateRange"),
    rateVal: document.getElementById("rateVal"),
    pitchRange: document.getElementById("pitchRange"),
    pitchVal: document.getElementById("pitchVal"),
    chaosSpeedSelect: document.getElementById("chaosSpeedSelect"),
    principalStage: document.getElementById("principalStage"),
    mouthCloseImg: document.getElementById("mouthCloseImg"),
    mouthOpenImg: document.getElementById("mouthOpenImg"),
    subtitleText: document.getElementById("subtitleText"),
    charCountBadge: document.getElementById("charCountBadge"),
    giveUpBtn: document.getElementById("giveUpBtn"),
    startOverlay: document.getElementById("startOverlay"),
    startBtn: document.getElementById("startBtn"),
    resultOverlay: document.getElementById("resultOverlay"),
    resTime: document.getElementById("resTime"),
    resSentences: document.getElementById("resSentences"),
    resChars: document.getElementById("resChars"),
    resChaos: document.getElementById("resChaos"),
    resQuote: document.getElementById("resQuote"),
    copyBtn: document.getElementById("copyBtn"),
    retryBtn: document.getElementById("retryBtn"),
    copyToast: document.getElementById("copyToast")
  };

  // 画像ロード失敗時は仮SVGに切り替える
  el.mouthCloseImg.addEventListener("error", () => {
    if (el.mouthCloseImg.dataset.fallback) return;
    el.mouthCloseImg.dataset.fallback = "1";
    el.mouthCloseImg.src = createFallbackSvg(false);
  });
  el.mouthOpenImg.addEventListener("error", () => {
    if (el.mouthOpenImg.dataset.fallback) return;
    el.mouthOpenImg.dataset.fallback = "1";
    el.mouthOpenImg.src = createFallbackSvg(true);
  });
  el.mouthCloseImg.src = IMAGE_PATHS.close;
  el.mouthOpenImg.src = IMAGE_PATHS.open;

  // --- マルコフ連鎖モデル構築 ---
  const END_PUNCT = new Set(["。", "！", "？"]);
  const PAUSE_PUNCT = new Set(["、", "，", "…", " ", " "]);

  function tokenize(str) {
    return str.trim().split(/\s+/).filter(Boolean);
  }

  function buildMarkovModel(sentences) {
    const tri = new Map(); // "w1\tw2" -> string[]
    const bi = new Map();  // "w1" -> string[]
    const starts = [];

    for (const sentence of sentences) {
      const tokens = tokenize(sentence);
      if (tokens.length < 2) continue;
      starts.push(tokens.slice(0, 2));

      for (let i = 0; i < tokens.length; i++) {
        const w1 = tokens[i];
        if (i + 1 < tokens.length) {
          const w2 = tokens[i + 1];
          if (!bi.has(w1)) bi.set(w1, []);
          bi.get(w1).push(w2);

          if (i + 2 < tokens.length) {
            const key = `${w1}\t${w2}`;
            if (!tri.has(key)) tri.set(key, []);
            tri.get(key).push(tokens[i + 2]);
          }
        }
      }
    }
    return { tri, bi, starts };
  }

  const corpus = window.KOCHO_CORPUS;
  const normalModel = buildMarkovModel(corpus.normal);
  const chaosModel = buildMarkovModel(corpus.chaos);
  const bridgeTokensList = corpus.bridges.map(tokenize).filter((t) => t.length > 0);
  const openingList = corpus.openings.map((s) => tokenize(s).join(""));

  const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // 状態管理
  const state = {
    running: false,
    sessionId: 0,
    startTime: 0,
    timerId: null,
    muted: false,
    rate: 1.0,
    pitch: 0.8,
    chaosSpeed: 1.0,
    sentenceCount: 0,
    charCount: 0,
    maxChaosReached: 0,
    bestQuote: "",
    bestQuoteScore: -1,
    lastSentence: "",
    voices: [],
    pendingResolvers: new Set(),
    activeUtterance: null
  };

  // --- 音声関連 ---
  function loadVoices() {
    if (!("speechSynthesis" in window)) return;
    state.voices = window.speechSynthesis.getVoices();
  }

  function pickJapaneseVoice() {
    if (!state.voices.length) loadVoices();
    const ja = state.voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("ja"));
    if (!ja.length) return null;
    // 男性・落ち着いた声を優先
    const preferred = ja.find((v) => /keita|ichiro|otoya|daichi|naoki|male/i.test(v.name));
    return preferred || ja[0];
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  // --- 脱線度計算（0.0〜1.0） ---
  function getChaosLevel(elapsedSec) {
    const t = elapsedSec * state.chaosSpeed;
    if (t <= 15) return (t / 15) * 0.12;
    if (t <= 55) return 0.12 + ((t - 15) / 40) * 0.36;
    if (t <= 115) return 0.48 + ((t - 55) / 60) * 0.37;
    const extra = Math.min(1, (t - 115) / 90);
    return Math.min(1, 0.85 + extra * 0.15);
  }

  function getPhaseLabel(chaos) {
    if (chaos < 0.18) return "フェーズ1：いたって真面目な訓話";
    if (chaos < 0.45) return "フェーズ2：少し雲行きが怪しい";
    if (chaos < 0.75) return "フェーズ3：何の話をしているのか";
    return "フェーズ4：完全に脱線（終わりなし）";
  }

  function formatTime(ms) {
    const totalSec = ms / 1000;
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = Math.floor(totalSec % 60);
    const d = Math.floor((ms % 1000) / 100);
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}.${d}`;
  }

  // --- 文生成 ---
  function chooseNextToken(w1, w2, chaos, usedTriples, minLenReached) {
    const preferChaos = Math.random() < Math.min(0.95, Math.pow(chaos, 0.85));
    const primary = preferChaos ? chaosModel : normalModel;
    const secondary = preferChaos ? normalModel : chaosModel;

    // 脱線度が上がるほど 3-gram から 2-gram（1語ジャンプ）へ崩しやすくなる
    const jumpToBiProb = 0.08 + chaos * 0.58;
    const keyTri = w1 && w2 ? `${w1}\t${w2}` : null;

    let candidates = [];

    if (keyTri && Math.random() > jumpToBiProb) {
      candidates = primary.tri.get(keyTri) || [];
      if (!candidates.length && chaos > 0.12) {
        candidates = secondary.tri.get(keyTri) || [];
      }
    }

    if (!candidates.length && w2) {
      candidates = primary.bi.get(w2) || [];
      if (!candidates.length) {
        candidates = secondary.bi.get(w2) || [];
      }
    }

    if (!candidates.length) return null;

    // 同じ3語連鎖のループを抑制しつつ、短すぎる文の終了も避ける
    const filtered = candidates.filter((next) => {
      if (!minLenReached && END_PUNCT.has(next)) return false;
      if (keyTri && usedTriples.has(`${keyTri}\t${next}`)) return false;
      return true;
    });

    const pool = filtered.length ? filtered : candidates;
    return pickRandom(pool);
  }

  function generateNextSentence(chaos) {
    // 1文目は定番の挨拶
    if (state.sentenceCount === 0) {
      return pickRandom(openingList);
    }

    // 2文目は確実に真面目寄りで安心させる
    const effectiveChaos = state.sentenceCount === 1 ? 0.0 : chaos;

    let result = "";
    for (let attempt = 0; attempt < 5; attempt++) {
      const tokens = [];
      const usedTriples = new Set();

      // 序盤は長くなりすぎず、後半はダラダラ長引く
      const minLen = effectiveChaos < 0.25 ? 8 : 12;
      const maxLen = Math.round(24 + effectiveChaos * 30 + Math.random() * 10);

      // 脱線してきたら繋ぎ言葉から始める確率を上げる
      if (effectiveChaos > 0.2 && Math.random() < 0.18 + effectiveChaos * 0.25) {
        tokens.push(...pickRandom(bridgeTokensList));
      } else {
        const useChaosStart = Math.random() < effectiveChaos;
        const startModel = useChaosStart ? chaosModel : normalModel;
        tokens.push(...pickRandom(startModel.starts));
      }

      while (tokens.length < maxLen) {
        const w2 = tokens[tokens.length - 1];
        const w1 = tokens.length >= 2 ? tokens[tokens.length - 2] : null;
        const next = chooseNextToken(
          w1,
          w2,
          effectiveChaos,
          usedTriples,
          tokens.length >= minLen
        );

        if (!next) {
          // 行き止まりになったら時々繋ぎ言葉で延命する
          if (tokens.length < minLen && Math.random() < 0.65) {
            if (!PAUSE_PUNCT.has(w2) && !END_PUNCT.has(w2)) tokens.push("、");
            tokens.push(...pickRandom(bridgeTokensList));
            continue;
          }
          break;
        }

        if (w1 && w2) {
          usedTriples.add(`${w1}\t${w2}\t${next}`);
        }
        tokens.push(next);

        if (END_PUNCT.has(next)) {
          // 高脱線時は「。」で終わらずそのまま話し続けることがある
          const keepGoing = effectiveChaos > 0.4 && tokens.length < maxLen - 6 && Math.random() < effectiveChaos * 0.35;
          if (keepGoing) {
            tokens.push(...pickRandom(bridgeTokensList));
            continue;
          }
          break;
        }
      }

      // 文末を整える
      const last = tokens[tokens.length - 1];
      if (!END_PUNCT.has(last)) {
        if (PAUSE_PUNCT.has(last)) tokens.pop();
        tokens.push(effectiveChaos > 0.78 && Math.random() < 0.25 ? "…… ？" : "。");
      }

      result = tokens.join("").replace(/^([、。！？]+)/, "");
      if (result && result !== state.lastSentence) break;
    }

    state.lastSentence = result;
    return result;
  }

  // --- 口パク・タイマー制御 ---
  function setMouth(isOpen) {
    el.principalStage.classList.toggle("is-mouth-open", isOpen);
  }

  function sleep(ms, sessionId) {
    if (ms <= 0) return Promise.resolve(state.running && state.sessionId === sessionId);
    return new Promise((resolve) => {
      let finished = false;
      const done = (ok) => {
        if (finished) return;
        finished = true;
        clearTimeout(id);
        state.pendingResolvers.delete(cancel);
        resolve(ok);
      };
      const cancel = () => done(false);
      const id = setTimeout(() => done(state.running && state.sessionId === sessionId), ms);
      state.pendingResolvers.add(cancel);
    });
  }

  function clearPendingSleeps() {
    for (const cancel of Array.from(state.pendingResolvers)) {
      cancel();
    }
    state.pendingResolvers.clear();
  }

  function speakText(text, sessionId, onFinishFlag) {
    if (state.muted || !("speechSynthesis" in window)) {
      onFinishFlag.done = true;
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyId);
        onFinishFlag.done = true;
        state.activeUtterance = null;
        resolve();
      };

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "ja-JP";
      const voice = pickJapaneseVoice();
      if (voice) utter.voice = voice;
      utter.rate = state.rate;
      utter.pitch = state.pitch;

      utter.onend = finish;
      utter.onerror = finish;

      // 一部ブラウザで onend が返らないケースの安全タイマー
      const safetyMs = Math.max(4500, (text.length * 420) / state.rate + 3000);
      const safetyId = setTimeout(finish, safetyMs);

      if (!state.running || state.sessionId !== sessionId) {
        finish();
        return;
      }

      state.activeUtterance = utter;
      try {
        window.speechSynthesis.speak(utter);
      } catch (_err) {
        finish();
      }
    });
  }

  // 1文字につき口開け1回 → 口閉じ1回
  async function animateSubtitleAndMouth(text, sessionId, speechStatus) {
    el.subtitleText.textContent = "";
    const chars = Array.from(text);

    for (let i = 0; i < chars.length; i++) {
      if (!state.running || state.sessionId !== sessionId) return false;

      const ch = chars[i];
      el.subtitleText.textContent += ch;
      state.charCount += 1;
      el.charCountBadge.textContent = `${state.charCount}文字 / ${state.sentenceCount}文`;

      let charMs;
      if (PAUSE_PUNCT.has(ch)) {
        charMs = 260 / state.rate;
        setMouth(false);
        if (speechStatus.done) charMs = Math.min(charMs, 40);
        const ok = await sleep(charMs, sessionId);
        if (!ok) return false;
      } else if (END_PUNCT.has(ch)) {
        charMs = 320 / state.rate;
        setMouth(false);
        if (speechStatus.done) charMs = Math.min(charMs, 40);
        const ok = await sleep(charMs, sessionId);
        if (!ok) return false;
      } else {
        // 音声が先に終わっていたら字幕だけサッと追いつかせる
        charMs = speechStatus.done ? 42 : 160 / state.rate;
        setMouth(true);
        const okOpen = await sleep(charMs * 0.52, sessionId);
        if (!okOpen) return false;

        setMouth(false);
        const okClose = await sleep(charMs * 0.48, sessionId);
        if (!okClose) return false;
      }
    }

    setMouth(false);
    return true;
  }

  function updateHud() {
    if (!state.running) return;
    const elapsedMs = performance.now() - state.startTime;
    const chaos = getChaosLevel(elapsedMs / 1000);
    if (chaos > state.maxChaosReached) state.maxChaosReached = chaos;

    el.elapsedTime.textContent = formatTime(elapsedMs);
    const pct = Math.round(chaos * 100);
    el.chaosPercent.textContent = `脱線度 ${pct}%`;
    el.chaosBar.style.width = `${pct}%`;
    el.phaseBadge.textContent = getPhaseLabel(chaos);
  }

  function appendLog(sentence) {
    const li = document.createElement("li");
    li.textContent = sentence;
    el.logList.appendChild(li);
    el.logDrawer.scrollTop = el.logDrawer.scrollHeight;
  }

  async function runSpeechLoop(sessionId) {
    while (state.running && state.sessionId === sessionId) {
      const elapsedSec = (performance.now() - state.startTime) / 1000;
      const chaos = getChaosLevel(elapsedSec);
      const sentence = generateNextSentence(chaos);

      state.sentenceCount += 1;
      appendLog(sentence);

      // 結果表示用の「本日の迷言」を更新
      const score = chaos * 100 + sentence.length * 0.4;
      if (state.sentenceCount > 1 && score > state.bestQuoteScore) {
        state.bestQuoteScore = score;
        state.bestQuote = sentence;
      }

      const speechStatus = { done: false };
      const speakPromise = speakText(sentence, sessionId, speechStatus);
      const typePromise = animateSubtitleAndMouth(sentence, sessionId, speechStatus);

      await Promise.all([speakPromise, typePromise]);
      setMouth(false);

      if (!state.running || state.sessionId !== sessionId) break;

      // 文と文の間のちょっとした間（校長先生が息を吸う間）
      const pauseMs = Math.max(280, (420 + Math.random() * 380) / state.rate);
      const ok = await sleep(pauseMs, sessionId);
      if (!ok) break;
    }
  }

  // --- 開始 / 終了 ---
  function startSpeech() {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    clearPendingSleeps();

    state.sessionId += 1;
    state.running = true;
    state.startTime = performance.now();
    state.sentenceCount = 0;
    state.charCount = 0;
    state.maxChaosReached = 0;
    state.bestQuote = "";
    state.bestQuoteScore = -1;
    state.lastSentence = "";

    el.logList.innerHTML = "";
    el.charCountBadge.textContent = "0文字 / 0文";
    el.elapsedTime.textContent = "00:00.0";
    el.chaosBar.style.width = "0%";
    el.chaosPercent.textContent = "脱線度 0%";
    el.phaseBadge.textContent = getPhaseLabel(0);
    el.copyToast.textContent = "";

    el.startOverlay.classList.add("hidden");
    el.resultOverlay.classList.add("hidden");
    el.giveUpBtn.disabled = false;
    el.principalStage.classList.add("is-speaking");
    setMouth(false);

    if (state.timerId) clearInterval(state.timerId);
    state.timerId = setInterval(updateHud, 100);

    // クリックイベント内で即座に最初の発話を開始する（スマホ等の音声制限回避）
    runSpeechLoop(state.sessionId);
  }

  function stopSpeech() {
    if (!state.running) return;
    const elapsedMs = performance.now() - state.startTime;

    state.running = false;
    state.sessionId += 1;
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
    clearPendingSleeps();

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setMouth(false);
    el.principalStage.classList.remove("is-speaking");
    el.giveUpBtn.disabled = true;

    const finalChaos = Math.round(state.maxChaosReached * 100);
    el.resTime.textContent = formatTime(elapsedMs);
    el.resSentences.textContent = `${state.sentenceCount}文`;
    el.resChars.textContent = `${state.charCount}文字`;
    el.resChaos.textContent = `${finalChaos}%`;
    el.resQuote.textContent = state.bestQuote || el.subtitleText.textContent;
    el.resultOverlay.classList.remove("hidden");
  }

  // --- イベント登録 ---
  el.startBtn.addEventListener("click", startSpeech);
  el.retryBtn.addEventListener("click", startSpeech);
  el.giveUpBtn.addEventListener("click", stopSpeech);

  el.muteBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    el.muteBtn.textContent = state.muted ? "🔇 音声OFF" : "🔊 音声ON";
    if (state.muted && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  });

  el.rateRange.addEventListener("input", () => {
    state.rate = parseFloat(el.rateRange.value);
    el.rateVal.textContent = state.rate.toFixed(2);
  });

  el.pitchRange.addEventListener("input", () => {
    state.pitch = parseFloat(el.pitchRange.value);
    el.pitchVal.textContent = state.pitch.toFixed(2);
  });

  el.chaosSpeedSelect.addEventListener("change", () => {
    state.chaosSpeed = parseFloat(el.chaosSpeedSelect.value);
  });

  el.logToggleBtn.addEventListener("click", () => {
    el.logDrawer.classList.toggle("hidden");
  });

  el.logCloseBtn.addEventListener("click", () => {
    el.logDrawer.classList.add("hidden");
  });

  el.copyBtn.addEventListener("click", async () => {
    const shareText = [
      "【校長先生の長い話シミュレーター】",
      `耐え抜いた時間：${el.resTime.textContent}`,
      `聞いた量：${el.resSentences.textContent} / ${el.resChars.textContent}`,
      `最終脱線度：${el.resChaos.textContent}`,
      `本日の迷言：「${el.resQuote.textContent}」`
    ].join("\n");

    try {
      await navigator.clipboard.writeText(shareText);
      el.copyToast.textContent = "結果をクリップボードにコピーしました！";
    } catch (_err) {
      el.copyToast.textContent = "コピーできませんでした。画面のテキストを手動で選択してください。";
    }
  });
})();