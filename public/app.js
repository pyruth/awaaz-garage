/*
  Call screen. The browser does the listening and the speaking:
    - SpeechRecognition turns the caller's voice into text (Chrome, Edge)
    - speechSynthesis reads the assistant's reply aloud
  The server decides what to say next. No keys are needed for any of this.
*/
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  const rupees = new Intl.NumberFormat('en-IN');

  const els = {
    phone: $('phone'),
    brand: $('brand'),
    langs: $('langs'),
    sample: $('sample'),
    callBtn: $('callBtn'),
    callLabel: $('callLabel'),
    status: $('status'),
    talk: $('talk'),
    typeForm: $('typeForm'),
    typeInput: $('typeInput'),
    typeSend: $('typeSend'),
    notice: $('notice'),
    stamp: $('stamp'),
    quotes: $('quotes'),
    engine: $('engine'),
    voice: $('voice'),
  };

  const state = {
    languages: [],
    lang: 'en',
    locale: 'en-IN',
    callId: null,
    phase: 'idle', // idle | connecting | speaking | listening | thinking | ended
    callToken: 0, // changes when a call starts or is hung up
    turnToken: 0, // changes each time the caller's turn is sent
    recognition: null,
    typingOnly: !Recognition,
    interimLine: null,
    voiceWarned: new Set(),
    step: 'problem', // what the assistant just asked, to know how long a pause to allow
    lastSaid: '', // the assistant's last reply, to ignore it if the microphone hears it back
  };

  /* ---------- small UI helpers ---------- */

  function setPhase(phase, message) {
    state.phase = phase;
    els.phone.dataset.phase = phase;
    const inCall = phase !== 'idle' && phase !== 'ended';
    els.callLabel.textContent = inCall ? 'End call' : phase === 'ended' ? 'New call' : 'Start call';
    els.status.textContent = message;
    for (const input of els.langs.querySelectorAll('input')) input.disabled = inCall;
    const canType = phase === 'listening' || phase === 'speaking';
    els.typeInput.disabled = !canType;
    els.typeSend.disabled = !canType;
  }

  function showNotice(text) {
    els.notice.textContent = text;
    els.notice.hidden = !text;
  }

  function addLine(kind, text) {
    const li = document.createElement('li');
    li.className = kind;
    li.textContent = text;
    els.talk.appendChild(li);
    els.talk.scrollTop = els.talk.scrollHeight;
    return li;
  }

  function showInterim(text) {
    if (!text) return;
    if (!state.interimLine) state.interimLine = addLine('caller hearing', text);
    else state.interimLine.textContent = text;
    els.talk.scrollTop = els.talk.scrollHeight;
  }

  function clearInterim() {
    if (state.interimLine) state.interimLine.remove();
    state.interimLine = null;
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The server answered ${res.status}.`);
    return data;
  }

  /* ---------- job card ---------- */

  const STEP_LABEL = {
    problem: 'On the call. Asking what is wrong.',
    car: 'On the call. Asking which car.',
    area: 'On the call. Asking for the area.',
    option: 'On the call. Caller is choosing a quote.',
    confirm: 'On the call. Waiting for a yes or no.',
  };
  const HANDOFF_LABEL = {
    emergency: 'Transferred to the team. Emergency.',
    caller_asked: 'Transferred to the team. Caller asked for a person.',
    unsure: 'Transferred to the team. Assistant could not understand.',
  };

  const SIZE_LABEL = { hatchback: 'hatchback', sedan: 'sedan', suv: 'SUV' };

  /** Set a field and flash it once when its value changes. */
  function setField(id, value) {
    const el = $(id);
    const text = value == null ? '' : String(value);
    if (el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('fresh');
    if (text) {
      void el.offsetWidth; // restart the highlight animation
      el.classList.add('fresh');
    }
  }

  function renderCard(agent) {
    let status = STEP_LABEL[agent.step] || '';
    if (agent.status === 'booked') status = 'Booked by voice. No agent needed.';
    if (agent.status === 'handoff') status = HANDOFF_LABEL[agent.handoffReason] || 'Transferred to the team.';
    setField('f-status', status);
    setField('f-language', agent.language);
    setField('f-problem', agent.problem);
    setField('f-service', agent.service && capitalise(agent.service));
    setField('f-car', agent.car && (agent.carSize ? `${agent.car} (${SIZE_LABEL[agent.carSize] || agent.carSize})` : agent.car));
    setField('f-area', agent.area);

    const rows = els.quotes.querySelectorAll('li');
    rows.forEach((row, i) => {
      const quote = agent.quotes && agent.quotes[i];
      row.querySelector('.q-price').textContent = quote ? `₹${rupees.format(quote.price)}` : '';
      row.classList.toggle('chosen', agent.option === i + 1);
    });

    setField(
      'f-booking',
      agent.booking ? `${agent.booking.id}. ${agent.booking.slot}. ₹${rupees.format(agent.booking.price)}` : '',
    );

    if (agent.status === 'booked') stamp('Booked', false);
    else if (agent.status === 'handoff') stamp(agent.handoffReason === 'emergency' ? 'Urgent' : 'To agent', true);
  }

  function stamp(text, isHandoff) {
    els.stamp.textContent = text;
    els.stamp.classList.toggle('handoff', isHandoff);
    els.stamp.hidden = false;
  }

  function resetCard() {
    for (const id of ['f-language', 'f-problem', 'f-service', 'f-car', 'f-area', 'f-booking']) $(id).textContent = '';
    $('f-status').textContent = 'Connecting';
    els.stamp.hidden = true;
    els.quotes.querySelectorAll('li').forEach((row) => {
      row.querySelector('.q-price').textContent = '';
      row.classList.remove('chosen');
    });
  }

  const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /* ---------- speaking ---------- */

  /**
   * Chrome fills its voice list a moment after the page loads. Speaking before
   * that makes it use the default English voice, which cannot read Hindi, Tamil
   * or Kannada and says only the punctuation ("dot", "question mark").
   */
  function voicesReady() {
    if (!synth || synth.getVoices().length) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000);
      synth.addEventListener?.(
        'voiceschanged',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }

  /** A voice for this language only. Never another language's voice. */
  function pickVoice(locale) {
    const voices = synth ? synth.getVoices() : [];
    if (!voices.length) return { voice: null, known: false };
    const tag = (v) => v.lang.replace('_', '-').toLowerCase();
    const want = locale.toLowerCase();
    const base = want.split('-')[0];
    const matching = voices.filter((v) => tag(v) === want || tag(v).split('-')[0] === base);
    // Prefer the exact locale, then voices installed on the device: Chrome's
    // online "Google" voices can stop half-way through a sentence.
    const score = (v) => (tag(v) === want ? 2 : 0) + (v.localService ? 1 : 0);
    const voice = matching.sort((a, b) => score(b) - score(a))[0] || null;
    return { voice, known: true };
  }

  /** What the voice should say: no punctuation for it to read out ("dot"). */
  const forSpeech = (sentence) =>
    sentence
      .replace(/[.?!।॥…]+/g, ' ')
      .replace(/["“”'‘’()]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const readingTime = (text) => Math.min(9000, 1200 + text.length * 45);

  function speakSentence(text, locale, voice) {
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      // Some browsers never fire "end"; do not let the call hang on that.
      const timer = setTimeout(done, 4000 + text.length * 140);
      utterance.onend = done;
      utterance.onerror = done;
      synth.resume();
      synth.speak(utterance);
    });
  }

  /**
   * Read the reply aloud. Long replies are split into sentences because some
   * browser voices cut off after about 15 seconds of continuous speech.
   * `isCurrent` lets a hang-up or a typed interruption stop the reading.
   */
  async function speak(text, locale, isCurrent) {
    if (!text) return;
    if (!synth) return wait(readingTime(text));

    await voicesReady();
    const { voice } = pickVoice(locale);
    els.voice.textContent = voice ? `Voice: ${voice.name} (${voice.lang})` : 'Voice: none for this language, text only';
    if (!voice) {
      // This device has no voice for the language. Captions still carry the call.
      if (!state.voiceWarned.has(locale)) {
        state.voiceWarned.add(locale);
        showNotice(
          'This device has no installed voice for this language, so replies are shown as text only. Listening still works.',
        );
      }
      return wait(readingTime(text));
    }

    const sentences = text.match(/[^.?!।]+[.?!।]*/g) || [text];
    for (const sentence of sentences) {
      if (!isCurrent()) return;
      const clean = forSpeech(sentence);
      if (/[\p{L}\p{N}]/u.test(clean)) await speakSentence(clean, locale, voice);
    }
    // Do not open the microphone while the speaker is still playing, or it hears the assistant.
    for (let i = 0; i < 40 && synth.speaking && isCurrent(); i++) await wait(150);
    await wait(350);
  }

  /* ---------- listening ---------- */

  function stopListening() {
    const recognition = state.recognition;
    state.recognition = null;
    if (recognition) {
      recognition.onresult = recognition.onerror = recognition.onend = null;
      try {
        recognition.abort();
      } catch {
        /* already stopped */
      }
    }
  }

  function useTyping(reason) {
    state.typingOnly = true;
    showNotice(reason);
    setPhase('listening', 'Your turn. Type the reply below.');
    els.typeInput.focus();
  }

  /*
    Turn-taking, tuned for real callers. People pause, say "hmm", trail off
    with "wo..." and restart. Chrome's single-phrase mode ends at the first
    pause and sends half a sentence, so instead we keep the microphone open
    and decide ourselves when the caller has finished:
      - the turn ends after END_SILENCE_MS of quiet once real words are heard,
        or after a longer pause if the last word is a filler ("hmm", "uh", "wo");
      - punctuation-only results ("...") and filler-only speech are not a turn;
      - if Chrome drops the microphone on its own, it is quietly restarted;
      - nothing at all for NO_SPEECH_MS sends an empty turn ("I could not hear you");
      - words that just echo the assistant's own reply are ignored.
  */
  // How long a pause ends the turn. Describing a problem takes thought; "yes" does not.
  const END_SILENCE_MS = { problem: 2300, car: 1700, area: 1900, option: 1300, confirm: 1300 };
  const DEFAULT_END_SILENCE_MS = 1800;
  const TRAILING_FILLER_SILENCE_MS = 3200;
  const NO_SPEECH_MS = 9000;
  const MAX_TURN_MS = 25000;

  const FILLERS = new Set([
    'hmm', 'hm', 'hmmm', 'mm', 'um', 'umm', 'uh', 'uhh', 'ah', 'er', 'erm', 'eh', 'so', 'and', 'like', 'actually',
    'basically', 'wo', 'woh', 'vo', 'matlab', 'aur', 'yaar', 'arre', 'toh',
    'अं', 'हम्म', 'वो', 'मतलब', 'और', 'यार', 'अरे', 'तो',
    'அது', 'அப்புறம்', 'வந்து', 'ம்ம்', 'ಅದು', 'ಮತ್ತೆ', 'ಅಂದ್ರೆ', 'ಹ್ಮ್',
  ]);

  const wordsOf = (text) =>
    text
      .toLowerCase()
      .replace(/[.,!?;:"'…।()\-–—]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

  // A sentence that ends on these is not finished yet: "gaadi ka...", "when I...".
  const UNFINISHED = new Set([
    'ka', 'ki', 'ke', 'ko', 'mein', 'me', 'se', 'par', 'pe', 'jab', 'kyunki', 'lekin',
    'का', 'की', 'के', 'को', 'में', 'से', 'पर', 'जब', 'क्योंकि', 'लेकिन',
    'the', 'a', 'an', 'my', 'is', 'of', 'to', 'with', 'when', 'because', 'but', 'in', 'on', 'it', 'its', 'was', 'are',
  ]);

  /** True when the text has at least one word that is not a filler. */
  const hasRealWords = (text) => wordsOf(text).some((w) => !FILLERS.has(w));

  /** True when most of what was heard is the assistant's own last reply (speaker echo). */
  function isEcho(text) {
    const heard = wordsOf(text);
    if (heard.length < 3 || !state.lastSaid) return false;
    const said = new Set(wordsOf(state.lastSaid));
    const overlap = heard.filter((w) => said.has(w)).length;
    return overlap / heard.length >= 0.8;
  }

  function listen() {
    if (state.typingOnly) {
      setPhase('listening', 'Your turn. Type the reply below.');
      els.typeInput.focus();
      return;
    }

    setPhase('listening', 'Listening. Speak now, take your time.');
    const turnToken = state.turnToken;
    const startedAt = Date.now();
    let committed = ''; // final text from earlier recognition sessions in this turn
    let finalText = ''; // final text from the current session
    let interim = '';
    let lastHeardAt = 0;
    let blocked = false;
    let ticker = null;

    const stillMine = () => turnToken === state.turnToken && state.phase === 'listening';
    const heardSoFar = () => `${committed} ${finalText} ${interim}`.replace(/\s+/g, ' ').trim();

    function finish(text) {
      clearInterval(ticker);
      if (!stillMine()) return;
      sendTurn(text);
    }

    // Decide every 200 ms whether the caller has finished speaking.
    ticker = setInterval(() => {
      if (!stillMine()) return clearInterval(ticker);
      const now = Date.now();
      const text = heardSoFar();
      if (!lastHeardAt) {
        if (now - startedAt >= NO_SPEECH_MS) finish(''); // heard nothing at all
        return;
      }
      const quiet = now - lastHeardAt;
      const words = wordsOf(text);
      const lastWord = words[words.length - 1];
      const trailsOff = words.length && (FILLERS.has(lastWord) || UNFINISHED.has(lastWord));
      if (now - startedAt >= MAX_TURN_MS) return finish(text);
      if (!hasRealWords(text)) {
        // Only "hmm" or "..." so far: give them time, but do not wait forever.
        if (quiet >= NO_SPEECH_MS / 2) finish(text);
        return;
      }
      const endAfter = END_SILENCE_MS[state.step] || DEFAULT_END_SILENCE_MS;
      if (quiet >= (trailsOff ? TRAILING_FILLER_SILENCE_MS : endAfter)) finish(text);
    }, 200);

    function startSession() {
      if (!stillMine()) return;
      const recognition = new Recognition();
      state.recognition = recognition;
      recognition.lang = state.locale;
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.maxAlternatives = 1;
      finalText = '';
      interim = '';

      recognition.onresult = (event) => {
        let fin = '';
        let live = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0].transcript;
          if (result.isFinal) fin += ` ${transcript}`;
          else live += ` ${transcript}`;
        }
        // Drop what is only punctuation ("...") and what echoes the assistant.
        const clean = (t) => (/[\p{L}\p{N}]/u.test(t) && !isEcho(t) ? t.trim() : '');
        finalText = clean(fin);
        interim = clean(live);
        if (finalText || interim) lastHeardAt = Date.now();
        showInterim(heardSoFar());
      };

      recognition.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          blocked = true;
          useTyping('The microphone is blocked. Allow it in the address bar and start a new call, or type the reply.');
        } else if (event.error === 'audio-capture') {
          blocked = true;
          useTyping('No microphone was found. Plug one in and start a new call, or type the reply.');
        } else if (event.error === 'language-not-supported') {
          blocked = true;
          useTyping('Speech recognition does not support this language here. Type the reply to continue the call.');
        }
        // "no-speech", "aborted" and short "network" blips: onend restarts the microphone.
      };

      recognition.onend = () => {
        if (state.recognition !== recognition) return;
        state.recognition = null;
        if (blocked) return clearInterval(ticker);
        // Chrome stopped on its own (a pause, a network blip, its time limit).
        // Keep what we heard and open the microphone again: the ticker ends the turn.
        committed = `${committed} ${finalText} ${interim}`.trim();
        finalText = '';
        interim = '';
        if (stillMine()) setTimeout(startSession, 120);
      };

      try {
        recognition.start();
      } catch {
        state.recognition = null;
        clearInterval(ticker);
        useTyping('Speech recognition could not start. Type the reply to continue the call.');
      }
    }

    startSession();
  }

  /* ---------- the call ---------- */

  /** Show and speak one reply from the server, then listen or finish. */
  async function deliver(reply, callToken) {
    const turnToken = state.turnToken;
    const isCurrent = () => callToken === state.callToken && turnToken === state.turnToken;

    renderCard(reply.agent);
    state.step = reply.agent.step;
    if (reply.say) {
      addLine('assistant', reply.say);
      state.lastSaid = reply.say;
    }
    setPhase('speaking', 'Assistant is speaking.');
    await speak(reply.say, reply.locale, isCurrent);
    if (!isCurrent()) return;

    if (reply.ended) {
      setPhase(
        'ended',
        reply.agent.status === 'booked' ? 'Call ended. Booking confirmed.' : 'Call transferred to the service team.',
      );
    } else {
      listen();
    }
  }

  function fail(error) {
    stopListening();
    if (synth) synth.cancel();
    showNotice(`${error.message || 'Could not reach the server.'} Check that the app is running, then start a new call.`);
    setPhase('idle', 'Call dropped.');
  }

  async function startCall() {
    const callToken = ++state.callToken;
    state.turnToken += 1;
    stopListening();
    clearInterim();
    els.talk.textContent = '';
    showNotice(state.typingOnly && !Recognition ? NO_RECOGNITION : '');
    resetCard();
    setPhase('connecting', 'Connecting.');

    // Unlock speech inside the click, as some browsers only allow it after a tap.
    if (synth) {
      synth.cancel();
      const unlock = new SpeechSynthesisUtterance(' ');
      unlock.volume = 0;
      synth.speak(unlock);
    }
    if (Recognition) state.typingOnly = false; // give the microphone a fresh try on each call

    try {
      const reply = await post('/api/call/start', { lang: state.lang });
      if (callToken !== state.callToken) return;
      state.callId = reply.callId;
      state.locale = reply.locale;
      await deliver(reply, callToken);
    } catch (error) {
      if (callToken === state.callToken) fail(error);
    }
  }

  async function sendTurn(text) {
    if (!state.callId || (state.phase !== 'listening' && state.phase !== 'speaking')) return;
    const callToken = state.callToken;
    state.turnToken += 1;
    stopListening();
    if (synth) synth.cancel();
    clearInterim();
    if (text) addLine('caller', text);
    else addLine('note', 'No speech heard');
    setPhase('thinking', 'Understanding.');

    try {
      const reply = await post('/api/call/turn', { callId: state.callId, text });
      if (callToken !== state.callToken) return;
      await deliver(reply, callToken);
    } catch (error) {
      if (callToken === state.callToken) fail(error);
    }
  }

  function hangUp() {
    state.callToken += 1;
    state.turnToken += 1;
    stopListening();
    if (synth) synth.cancel();
    clearInterim();
    state.callId = null;
    if ($('f-status').textContent.startsWith('On the call') || $('f-status').textContent === 'Connecting') {
      $('f-status').textContent = 'Caller hung up before finishing.';
    }
    setPhase('idle', 'Call ended.');
  }

  /* ---------- set-up ---------- */

  const NO_RECOGNITION =
    'This browser cannot listen. Open the page in Chrome or Edge to speak, or type the caller’s replies here.';

  function buildLanguages(languages) {
    for (const language of languages) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'lang';
      input.value = language.id;
      input.checked = language.id === state.lang;
      input.addEventListener('change', () => chooseLanguage(language));
      const span = document.createElement('span');
      span.lang = language.id;
      span.textContent = language.name;
      label.append(input, span);
      els.langs.appendChild(label);
    }
  }

  function chooseLanguage(language) {
    state.lang = language.id;
    state.locale = language.locale;
    els.sample.lang = language.id;
    els.sample.textContent = language.sample;
    els.typeInput.lang = language.id;
  }

  els.callBtn.addEventListener('click', () => {
    const inCall = state.phase !== 'idle' && state.phase !== 'ended';
    if (inCall) hangUp();
    else startCall();
  });

  els.typeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = els.typeInput.value.trim();
    if (!text) return;
    els.typeInput.value = '';
    sendTurn(text);
  });

  // Chrome loads voices a moment after the page; asking early makes them ready by the first call.
  if (synth) {
    synth.getVoices();
    synth.addEventListener?.('voiceschanged', () => synth.getVoices());
  }

  async function init() {
    try {
      const res = await fetch('/api/config');
      const config = await res.json();
      state.languages = config.languages;
      els.brand.textContent = config.brand;
      document.title = `${config.brand}: car service by voice`;
      buildLanguages(config.languages);
      chooseLanguage(config.languages.find((l) => l.id === state.lang) || config.languages[0]);
      els.engine.textContent =
        config.understanding === 'ai'
          ? 'Understanding speech with an AI model, backed by built-in rules.'
          : 'Understanding speech with built-in rules. No AI key is set, and none is needed to try the call.';
    } catch {
      showNotice('Could not load the app settings. Check that the server is running and reload the page.');
      els.callBtn.disabled = true;
      return;
    }
    if (!Recognition) showNotice(NO_RECOGNITION);
  }

  init();
})();
