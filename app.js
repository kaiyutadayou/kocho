(() => {
  "use strict";

  const IMAGE_PATHS = {
    close: "images/mouth_close.png",
    open: "images/mouth_open.png"
  };

  // 音声は常に等倍で統一
  const SPEECH_RATE = 1.0;
  const SPEECH_PITCH = 1.0;

  // 1文字あたりの表示時間（ミリ秒）— 音声OFF時もこの速度を保つ
  const CHAR_MS = 160;
  const PAUSE_MS = 260;
  const END_MS = 320;
  const CATCH_UP_CHAR_MS = 42;
  const CATCH_UP_PUNCT_MS = 40;

  // マルコフ連鎖の混ざり具合（最初から最後まで一定）
  const BI_JUMP_PROB = 0.30;           // 直前2語(3-gram)から直前1語(2-gram)へ飛び移る確率
  const BRIDGE_START_PROB = 0.22;      // 文頭を繋ぎ言葉にする確率
  const CONTINUE_PAST_END_PROB = 0.20; // 「。」で終わらずそのまま話を続ける確率

  // 文の長さ制御（強制切断せず、ソフトリミット後に敬体で自然に着地させる）
  const MIN_TOKENS = 10;
  const SOFT_MAX_MIN = 28;
  const SOFT_MAX_RANGE = 14;
  const HARD_MAX_TOKENS = 68;
  const MAX_GEN_ATTEMPTS = 40;

  // 画像が読み込めないときの仮イラスト（SVG）
  const createFallbackSvg = (isOpen) => {
    const mouth = isOpen
      ? `<ellipse cx="140" cy="148" rx="18" ry="14" fill="#5e1f1c" stroke="#2f1c14" stroke-width="3"/>
         <ellipse cx="140" cy="154" rx="11" ry="6" fill="#d96b66"/>`
      : `<path d="M122 148 Q140 153 158 148" fill="none" stroke="#2f1c14" stroke-width="4" stroke-linecap="round"/>`;
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 300">
        <path d="M40 300 L56 218 Q140 185 224 218 L240 300 Z" fill="#2f3542"/>
        <path d="M108 205 L140 285 L172 205 Z" fill="#f7f5f0"/>
        <path d="M134 214 L146 214 L152 280 L140 296 L128 280 Z" fill="#7c2727"/>
        <rect x="122" y="172" width="36" height="40" rx="12" fill="#f0c7a0"/>
        <ellipse cx="140" cy="122" rx="58" ry="68" fill="#f3cfa9" stroke="#2f1c14" stroke-width="3"/>
        <path d="M84 114 Q82 82 96 76 Q92 106 94 128 Z" fill="#8b8e94"/>
        <path d="M196 114 Q198 82 184 76 Q188 106 186 128 Z" fill="#8b8e94"/>
        <path d="M102 98 Q116 92 128 99" fill="none" stroke="#6d7075" stroke-width="5" stroke-linecap="round"/>
        <path d="M152 99 Q164 92 178 98" fill="none" stroke="#6d7075" stroke-width="5" stroke-linecap="round"/>
        <circle cx="116" cy="116" r="15" fill="rgba(255,255,255,0.45)" stroke="#3b3532" stroke-width="3"/>
        <circle cx="164" cy="116" r="15" fill="rgba(255,255,255,0.45)" stroke="#3b3532" stroke-width="3"/>
        <line x1="131" y1="116" x2="149" y2="116" stroke="#3b3532" stroke-width="3"/>
        <circle cx="116" cy="117" r="4" fill="#222"/>
        <circle cx="164" cy="117" r="4" fill="#222"/>
        <path d="M140 124 L135 136 L144 136" fill="none" stroke="#b98662" stroke-width="3" stroke-linecap="round"/>
        ${mouth}
      </svg>
    `.trim();
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
  };

  // DOM 取得
  const el = {
    elapsedTime: document.getElementById("elapsedTime"),
    sentenceCount: document.getElementById("sentenceCount"),
    charCount: document.getElementById("charCount"),
    muteBtn: document.getElementById("muteBtn"),
    logToggleBtn: document.getElementById("logToggleBtn"),
    logCloseBtn: document.getElementById("logCloseBtn"),
    logDrawer: document.getElementById("logDrawer"),
    logList: document.getElementById("logList"),
    principalStage: document.getElementById("principalStage"),
    mouthCloseImg: document.getElementById("mouthCloseImg"),
    mouthOpenImg: document.getElementById("mouthOpenImg"),
    subtitleText: document.getElementById("subtitleText"),
    giveUpBtn: document.getElementById("giveUpBtn"),
    startOverlay: document.getElementById("startOverlay"),
    startBtn: document.getElementById("startBtn"),
    resultOverlay: document.getElementById("resultOverlay"),
    resTime: document.getElementById("resTime"),
    resSentences: document.getElementById("resSentences"),
    resChars: document.getElementById("resChars"),
    resQuote: document.getElementById("resQuote"),
    copyBtn: document.getElementById("copyBtn"),
    retryBtn: document.getElementById("retryBtn"),
    copyToast: document.getElementById("copyToast")
  };

  // 画像の読み込み（エラーイベントを取り逃がさないよう先に登録してから src を設定）
  function attachPortrait(imgEl, path, isOpen) {
    imgEl.addEventListener("error", () => {
      if (imgEl.dataset.fallback) return;
      imgEl.dataset.fallback = "1";
      imgEl.src = createFallbackSvg(isOpen);
    });
    imgEl.src = path;
  }

  attachPortrait(el.mouthCloseImg, IMAGE_PATHS.close, false);
  attachPortrait(el.mouthOpenImg, IMAGE_PATHS.open, true);

  // --- 敬体判定 ---
  const END_PUNCT = new Set(["。", "！", "？"]);
  const PAUSE_PUNCT = new Set(["、", "，", "…", " ", " "]);
  const POLITE_END_WORDS = new Set([
    "です",
    "でした",
    "でしょう",
    "ます",
    "ました",
    "ましょう",
    "ください",
    "ございます",
    "いたします",
    "おります",
    "存じます"
  ]);
  const SENTENCE_FINAL_PARTICLES = new Set(["か", "ね", "よ"]);

  function endsWithPolite(rawTokens) {
    let len = rawTokens.length;
    while (len > 0 && (END_PUNCT.has(rawTokens[len - 1]) || PAUSE_PUNCT.has(rawTokens[len - 1]))) {
      len -= 1;
    }
    if (len === 0) return false;

    if (SENTENCE_FINAL_PARTICLES.has(rawTokens[len - 1])) {
      len -= 1;
      if (len === 0) return false;
    }

    const last1 = rawTokens[len - 1];
    const last2 = len >= 2 ? rawTokens[len - 2] : "";

    if (POLITE_END_WORDS.has(last1)) return true;
    if (last2 === "ませ" && last1 === "ん") return true;
    if (last2 === "まし" && last1 === "た") return true;
    if (last2 === "でしょ" && last1 === "う") return true;
    if (last2 === "でし" && last1 === "た") return true;

    return false;
  }

  // --- マルコフ連鎖モデル構築（単一モデルで常に一定） ---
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

  const corpus = window.KOCHO_CORPUS || {};
  const allSentences = Array.isArray(corpus.sentences)
    ? corpus.sentences
    : [...(corpus.normal || []), ...(corpus.chaos || [])];

  const model = buildMarkovModel(allSentences);
  const bridgeTokensList = (corpus.bridges || []).map(tokenize).filter((t) => t.length > 0);
  const openingList = (corpus.openings || []).map((s) => s.trim()).filter(Boolean);

  // 最終フォールバック用に「敬体で終わる元文」だけ抽出しておく
  const politeFallbackSentences = allSentences
    .map((s) => tokenize(s))
    .filter((toks) => toks.length >= 2 && endsWithPolite(toks))
    .map((toks) => {
      const cleaned = [...toks];
      if (!END_PUNCT.has(cleaned[cleaned.length - 1])) {
        cleaned.push("。");
      }
      return cleaned.join("");
    });

  const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // 状態管理
  const state = {
    running: false,
    sessionId: 0,
    startTime: 0,
    timerId: null,
    muted: false,
    sentenceCount: 0,
    charCount: 0,
    bestQuote: "",
    lastSentence: "",
    voices: [],
    pendingResolvers: new Set(),
    activeUtterance: null,
    activeSpeechStatus: null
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
    const preferred = ja.find((v) => /keita|ichiro|otoya|daichi|naoki|male/i.test(v.name));
    return preferred || ja[0];
  }

  if ("speechSynthesis" in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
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

  // --- 文生成（必ず敬体で終わる） ---
  function getModelNextCandidates(w1, w2) {
    const keyTri = w1 && w2 ? `${w1}\t${w2}` : null;
    if (keyTri && model.tri.has(keyTri)) {
      return model.tri.get(keyTri);
    }
    return w2 ? model.bi.get(w2) || [] : [];
  }

  function isImmediatePoliteClose(tokens, next) {
    return END_PUNCT.has(next) && endsWithPolite(tokens);
  }

  function canClosePolitelyNextStep(tokens, next) {
    if (END_PUNCT.has(next)) return false;
    const w2 = tokens[tokens.length - 1];
    const w1 = tokens.length >= 2 ? tokens[tokens.length - 2] : "";
    if (!endsWithPolite([w1, w2, next])) return false;

    const afterNext = getModelNextCandidates(w2, next);
    return afterNext.some((n) => END_PUNCT.has(n));
  }

  function chooseNextToken(tokens, usedTriples, minLenReached, preferFinish) {
    const w2 = tokens[tokens.length - 1];
    const w1 = tokens.length >= 2 ? tokens[tokens.length - 2] : null;
    const keyTri = w1 && w2 ? `${w1}\t${w2}` : null;
    let candidates = [];

    if (keyTri && Math.random() > BI_JUMP_PROB) {
      candidates = model.tri.get(keyTri) || [];
    }

    if (!candidates.length && w2) {
      candidates = model.bi.get(w2) || [];
    }

    if (!candidates.length) return null;

    // 敬体でない状態での文末句点は常に除外
    const baseAllowed = candidates.filter((next) => {
      if (END_PUNCT.has(next)) {
        if (!minLenReached) return false;
        if (!endsWithPolite(tokens)) return false;
      }
      return true;
    });

    if (!baseAllowed.length) return null;

    // ソフトリミット到達後は、1〜2手以内で敬体に閉じられる候補を最優先にする
    if (preferFinish) {
      const immediateCloses = baseAllowed.filter((next) =>
        isImmediatePoliteClose(tokens, next)
      );
      if (immediateCloses.length) {
        return pickRandom(immediateCloses);
      }

      const nextStepCloses = baseAllowed.filter((next) =>
        canClosePolitelyNextStep(tokens, next)
      );
      if (nextStepCloses.length) {
        return pickRandom(nextStepCloses);
      }
    }

    // 同じ3語ループを避ける
    const nonLoop = baseAllowed.filter((next) => {
      if (keyTri && usedTriples.has(`${keyTri}\t${next}`)) return false;
      return true;
    });

    const pool = nonLoop.length ? nonLoop : baseAllowed;
    return pickRandom(pool);
  }

  function generateNextSentence() {
    // 最初の1文は必ず定型文（openings が空の場合のみそのまま自動生成）
    if (state.sentenceCount === 0 && openingList.length > 0) {
      const opening = pickRandom(openingList);
      state.lastSentence = opening;
      return opening;
    }

    if (!model.starts.length) {
      return "えー、ただいま話の原稿を探しております。";
    }

    for (let attempt = 0; attempt < MAX_GEN_ATTEMPTS; attempt++) {
      const tokens = [];
      const usedTriples = new Set();
      const softMaxLen = Math.round(SOFT_MAX_MIN + Math.random() * SOFT_MAX_RANGE);
      let bridgeRecoverCount = 0;

      if (bridgeTokensList.length > 0 && Math.random() < BRIDGE_START_PROB) {
        tokens.push(...pickRandom(bridgeTokensList));
      } else {
        tokens.push(...pickRandom(model.starts));
      }

      while (tokens.length < HARD_MAX_TOKENS) {
        const minLenReached = tokens.length >= MIN_TOKENS;
        const preferFinish = tokens.length >= softMaxLen;
        const next = chooseNextToken(tokens, usedTriples, minLenReached, preferFinish);

        if (!next) {
          // 既に敬体で終わっていて最低長を満たしているならここで自然に閉じる
          if (minLenReached && endsWithPolite(tokens)) {
            break;
          }
          // まだ短くて敬体でない場合は1回だけ繋ぎ言葉で復帰を試みる
          if (
            bridgeTokensList.length > 0 &&
            bridgeRecoverCount < 1 &&
            tokens.length < softMaxLen - 4
          ) {
            const w2 = tokens[tokens.length - 1];
            if (!PAUSE_PUNCT.has(w2) && !END_PUNCT.has(w2)) tokens.push("、");
            tokens.push(...pickRandom(bridgeTokensList));
            bridgeRecoverCount += 1;
            continue;
          }
          break;
        }

        const w2 = tokens[tokens.length - 1];
        const w1 = tokens.length >= 2 ? tokens[tokens.length - 2] : null;
        if (w1 && w2) {
          usedTriples.add(`${w1}\t${w2}\t${next}`);
        }
        tokens.push(next);

        if (END_PUNCT.has(next)) {
          const keepGoing =
            !preferFinish &&
            bridgeTokensList.length > 0 &&
            tokens.length < softMaxLen - 8 &&
            Math.random() < CONTINUE_PAST_END_PROB;
          if (keepGoing) {
            tokens.push(...pickRandom(bridgeTokensList));
            continue;
          }
          break;
        }
      }

      // 敬体で終わっていない試行は絶対に採用せずリトライ
      if (!endsWithPolite(tokens)) continue;

      const last = tokens[tokens.length - 1];
      if (!END_PUNCT.has(last)) {
        if (PAUSE_PUNCT.has(last)) tokens.pop();
        tokens.push("。");
      }

      const result = tokens.join("").replace(/^([、。！？]+)/, "");
      if (result && result !== state.lastSentence) {
        state.lastSentence = result;
        return result;
      }
    }

    // 万が一40回の試行がすべて条件外なら、コーパスの敬体文からランダムに採用
    if (politeFallbackSentences.length > 0) {
      const diff = politeFallbackSentences.filter((s) => s !== state.lastSentence);
      const fallback = pickRandom(diff.length ? diff : politeFallbackSentences);
      state.lastSentence = fallback;
      return fallback;
    }

    const emergency = "えー、引き続きよろしくお願いいたします。";
    state.lastSentence = emergency;
    return emergency;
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

  function speakText(text, sessionId, speechStatus) {
    if (state.muted || !("speechSynthesis" in window)) {
      speechStatus.done = true;
      speechStatus.silent = true;
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const utter = new SpeechSynthesisUtterance(text);
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyId);
        speechStatus.done = true;
        if (state.activeSpeechStatus === speechStatus) {
          state.activeSpeechStatus = null;
        }
        if (state.activeUtterance === utter) {
          state.activeUtterance = null;
        }
        resolve();
      };

      utter.lang = "ja-JP";
      const voice = pickJapaneseVoice();
      if (voice) utter.voice = voice;
      utter.rate = SPEECH_RATE;
      utter.pitch = SPEECH_PITCH;

      utter.onend = finish;
      utter.onerror = finish;

      const safetyMs = Math.max(4500, text.length * 420 + 3000);
      const safetyId = setTimeout(finish, safetyMs);

      if (!state.running || state.sessionId !== sessionId) {
        finish();
        return;
      }

      state.activeSpeechStatus = speechStatus;
      state.activeUtterance = utter;
      try {
        window.speechSynthesis.speak(utter);
      } catch (_err) {
        finish();
      }
    });
  }

  // 1文字につき口開け1回 → 口閉じ1回（音声OFF時は通常速度を維持）
  async function animateSubtitleAndMouth(text, sessionId, speechStatus) {
    el.subtitleText.textContent = "";
    const chars = Array.from(text);

    for (let i = 0; i < chars.length; i++) {
      if (!state.running || state.sessionId !== sessionId) return false;

      const ch = chars[i];
      el.subtitleText.textContent += ch;
      state.charCount += 1;
      el.charCount.textContent = String(state.charCount);

      const shouldCatchUp = speechStatus.done && !speechStatus.silent;
      let charMs;

      if (PAUSE_PUNCT.has(ch)) {
        charMs = shouldCatchUp ? CATCH_UP_PUNCT_MS : PAUSE_MS;
        setMouth(false);
        const ok = await sleep(charMs, sessionId);
        if (!ok) return false;
      } else if (END_PUNCT.has(ch)) {
        charMs = shouldCatchUp ? CATCH_UP_PUNCT_MS : END_MS;
        setMouth(false);
        const ok = await sleep(charMs, sessionId);
        if (!ok) return false;
      } else {
        charMs = shouldCatchUp ? CATCH_UP_CHAR_MS : CHAR_MS;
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
    el.elapsedTime.textContent = formatTime(elapsedMs);
  }

  function appendLog(sentence) {
    const li = document.createElement("li");
    li.textContent = sentence;
    el.logList.appendChild(li);
    el.logDrawer.scrollTop = el.logDrawer.scrollHeight;
  }

  async function runSpeechLoop(sessionId) {
    while (state.running && state.sessionId === sessionId) {
      const sentence = generateNextSentence();

      state.sentenceCount += 1;
      el.sentenceCount.textContent = String(state.sentenceCount);
      appendLog(sentence);

      // 定型文（1文目）以外のなかで一番長かった一文を「本日の迷言」にする
      if (state.sentenceCount > 1 && sentence.length >= state.bestQuote.length) {
        state.bestQuote = sentence;
      }

      const speechStatus = { done: false, silent: false };
      const speakPromise = speakText(sentence, sessionId, speechStatus);
      const typePromise = animateSubtitleAndMouth(sentence, sessionId, speechStatus);

      await Promise.all([speakPromise, typePromise]);
      setMouth(false);

      if (!state.running || state.sessionId !== sessionId) break;

      const pauseMs = 420 + Math.random() * 360;
      const ok = await sleep(pauseMs, sessionId);
      if (!ok) break;
    }
  }

  // --- 開始 / 終了 ---
  function startSpeech() {
    state.activeSpeechStatus = null;
    state.activeUtterance = null;
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    clearPendingSleeps();

    state.sessionId += 1;
    state.running = true;
    state.startTime = performance.now();
    state.sentenceCount = 0;
    state.charCount = 0;
    state.bestQuote = "";
    state.lastSentence = "";

    el.logList.innerHTML = "";
    el.sentenceCount.textContent = "0";
    el.charCount.textContent = "0";
    el.elapsedTime.textContent = "00:00.0";
    el.copyToast.textContent = "";

    el.startOverlay.classList.add("hidden");
    el.resultOverlay.classList.add("hidden");
    el.giveUpBtn.disabled = false;
    setMouth(false);

    if (state.timerId) clearInterval(state.timerId);
    state.timerId = setInterval(updateHud, 100);

    runSpeechLoop(state.sessionId);
  }

  function stopSpeech() {
    if (!state.running) return;
    const elapsedMs = performance.now() - state.startTime;

    state.running = false;
    state.sessionId += 1;
    state.activeSpeechStatus = null;
    state.activeUtterance = null;

    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
    clearPendingSleeps();

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setMouth(false);
    el.giveUpBtn.disabled = true;

    el.resTime.textContent = formatTime(elapsedMs);
    el.resSentences.textContent = `${state.sentenceCount}文`;
    el.resChars.textContent = `${state.charCount}文字`;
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
      if (state.activeSpeechStatus) {
        state.activeSpeechStatus.silent = true;
      }
      window.speechSynthesis.cancel();
    }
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
