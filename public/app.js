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

  function pickVoice(locale) {
    const voices = synth ? synth.getVoices() : [];
    if (!voices.length) return { voice: null, known: false };
    const tag = (v) => v.lang.replace('_', '-').toLowerCase();
    const want = locale.toLowerCase();
    const base = want.split('-')[0];
    const voice = voices.find((v) => tag(v) === want) || voices.find((v) => tag(v).split('-')[0] === base) || null;
    return { voice, known: true };
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const readingTime = (text) => Math.min(9000, 1200 + text.length * 45);

  function speakSentence(text, locale, voice) {
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = locale;
      if (voice) utterance.voice = voice;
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

    const { voice, known } = pickVoice(locale);
    if (known && !voice) {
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
      const clean = sentence.trim();
      if (clean) await speakSentence(clean, locale, voice);
    }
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

  function listen() {
    if (state.typingOnly) {
      setPhase('listening', 'Your turn. Type the reply below.');
      els.typeInput.focus();
      return;
    }

    setPhase('listening', 'Listening. Speak now.');
    const recognition = new Recognition();
    state.recognition = recognition;
    recognition.lang = state.locale;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    let finalText = '';
    let blocked = false;

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      showInterim((finalText + ' ' + interim).trim());
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        blocked = true;
        useTyping('The microphone is blocked. Allow it in the address bar and start a new call, or type the reply.');
      } else if (event.error === 'audio-capture') {
        blocked = true;
        useTyping('No microphone was found. Plug one in and start a new call, or type the reply.');
      } else if (event.error === 'network' || event.error === 'language-not-supported') {
        blocked = true;
        useTyping('Speech recognition is not available right now. Type the reply to continue the call.');
      }
      // "no-speech" and "aborted" fall through to onend.
    };

    recognition.onend = () => {
      if (state.recognition !== recognition) return;
      state.recognition = null;
      if (blocked) return;
      sendTurn(finalText.trim()); // an empty string tells the server we heard nothing
    };

    try {
      recognition.start();
    } catch {
      state.recognition = null;
      useTyping('Speech recognition could not start. Type the reply to continue the call.');
    }
  }

  /* ---------- the call ---------- */

  /** Show and speak one reply from the server, then listen or finish. */
  async function deliver(reply, callToken) {
    const turnToken = state.turnToken;
    const isCurrent = () => callToken === state.callToken && turnToken === state.turnToken;

    renderCard(reply.agent);
    if (reply.say) addLine('assistant', reply.say);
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
