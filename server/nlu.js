'use strict';

/**
 * Rule-based understanding of what the caller said.
 *
 * This is what runs when no AI model key is set, so the whole call works out
 * of the box. It looks for known words in English, Hindi (Devanagari and
 * Latin script), Tamil and Kannada. When a model key is set, llm.js adds a
 * second opinion on top of this (see understand() in dialogue.js).
 */

const catalogue = require('./data/catalogue.json');

/** Lower-case, unify Unicode forms and drop punctuation so matching is stable. */
function normalize(text) {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[​‌‍]/g, '') // zero-width characters vary between speech engines
    .replace(/़/g, '') // Devanagari nukta: "आवाज़" and "आवाज" should match
    .replace(/ँ/g, 'ं') // chandrabindu -> anusvara: "हाँ" and "हां" should match
    .replace(/[.,!?;:"'()\[\]{}।॥|\-–—_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const isAscii = (s) => /^[\x00-\x7f]+$/.test(s);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Build a matcher for one keyword. Latin-script keywords must match as whole
 * words ("ac" must not match "accident"). Indic keywords match as substrings,
 * because Tamil and Kannada attach endings to words ("பிரேக்கில்").
 */
function makeMatcher(keyword) {
  const k = normalize(keyword);
  if (!k) return () => false;
  if (isAscii(k)) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRe(k)}($|[^a-z0-9])`);
    return (norm) => re.test(norm);
  }
  return (norm) => norm.includes(k);
}

function makeList(keywords) {
  const items = keywords.map((raw) => ({ raw, match: makeMatcher(raw) }));
  return (norm) => {
    for (const item of items) if (item.match(norm)) return item.raw;
    return null;
  };
}

/* ---------- services, cars, areas ---------- */

const serviceMatchers = catalogue.services.map((s) => ({ id: s.id, find: makeList(s.keywords) }));

function detectService(norm) {
  // Order in the catalogue matters: specific services come before "general service".
  for (const s of serviceMatchers) if (s.find(norm)) return s.id;
  return null;
}

const carMatchers = catalogue.cars.map((c) => ({
  car: c,
  strong: makeList(c.aliases || []),
  weak: makeList(c.weakAliases || []),
}));

/** allowWeak: only when we have just asked "which car?", so "city" means Honda City. */
function detectCar(norm, allowWeak = false) {
  for (const m of carMatchers) {
    const hit = m.strong(norm) || (allowWeak ? m.weak(norm) : null);
    if (hit) return { name: m.car.name, segment: m.car.segment, known: true };
  }
  return null;
}

const areaMatchers = catalogue.areas.map((a) => ({ area: a, find: makeList(a.aliases) }));

function detectArea(norm) {
  for (const m of areaMatchers) if (m.find(norm)) return { name: m.area.name, known: true };
  return null;
}

/* ---------- call control: emergency, human, repeat ---------- */

const findEmergency = makeList([
  'accident', 'crash', 'crashed', 'breakdown', 'break down', 'broke down', 'broken down',
  'towing', 'tow', 'stranded', 'stuck', 'highway', 'emergency', 'urgent', 'fire',
  'brake fail', 'brakes fail', 'brake failed', 'brakes failed', 'brake failure',
  'beech raste', 'band pad', 'band ho gayi',
  'एक्सीडेंट', 'दुर्घटना', 'ब्रेकडाउन', 'ब्रेक डाउन', 'बंद पड', 'बीच रास्ते', 'हाईवे', 'टोइंग',
  'इमरजेंसी', 'आग लग', 'ब्रेक फेल',
  'விபத்து', 'ஆக்சிடென்ட்', 'ஆக்ஸிடென்ட்', 'பிரேக்டவுன்', 'பிரேக் டவுன்', 'நடுரோட்டில்', 'நடு ரோட்டில்',
  'ஹைவே', 'அவசரம்', 'டோயிங்', 'தீ பிடி', 'பிரேக் ஃபெயில்', 'பிரேக் பிடிக்க',
  'ಅಪಘಾತ', 'ಆಕ್ಸಿಡೆಂಟ್', 'ಬ್ರೇಕ್ಡೌನ್', 'ಬ್ರೇಕ್ ಡೌನ್', 'ಹೈವೇ', 'ತುರ್ತು', 'ಟೋಯಿಂಗ್', 'ಬೆಂಕಿ', 'ಬ್ರೇಕ್ ಫೇಲ್',
]);

const findHuman = makeList([
  'agent', 'human', 'manager', 'executive', 'real person', 'connect me',
  'talk to a person', 'speak to a person', 'talk to someone', 'speak to someone', 'talk to somebody', 'speak to somebody',
  'talk to a human', 'speak to a human', 'talk to a real', 'speak with someone', 'speak with a person',
  'customer care', 'representative', 'operator', 'kisi se baat', 'insaan', 'insan', 'aadmi se',
  'एजेंट', 'इंसान', 'आदमी से', 'किसी से बात', 'कस्टमर केयर', 'मैनेजर',
  'ஏஜென்ட்', 'ஏஜெண்ட்', 'ஆளிடம்', 'மனிதர்', 'யாராவது', 'கஸ்டமர் கேர்',
  'ಏಜೆಂಟ್', 'ಮನುಷ್ಯ', 'ಯಾರಾದರೂ', 'ಕಸ್ಟಮರ್ ಕೇರ್',
]);

const findRepeat = makeList([
  'repeat', 'again', 'once more', 'say that again', 'phir se', 'fir se', 'dobara',
  'फिर से', 'दोबारा', 'மறுபடி', 'திரும்ப', 'இன்னொரு தடவை', 'ಮತ್ತೊಮ್ಮೆ', 'ಮತ್ತೆ ಹೇಳಿ', 'ಇನ್ನೊಮ್ಮೆ',
]);

/* ---------- option one / two / three ---------- */

// Pass 1: ordinals, tier names and digits. These are unambiguous.
const optionStrong = [
  makeList(['1', 'first', '1st', 'budget', 'cheap', 'cheapest', 'lowest', 'local',
    'pehla', 'pahla', 'pehle', 'sasta', 'पहल', 'बजट', 'सस्ता', 'लोकल',
    'முதல்', 'பட்ஜெட்', 'லோக்கல்', 'ಮೊದಲ', 'ಬಜೆಟ್', 'ಲೋಕಲ್']),
  makeList(['2', 'second', '2nd', 'standard', 'middle', 'medium',
    'dusra', 'doosra', 'dusre', 'दूसर', 'स्टैंडर्ड', 'बीच वाला',
    'இரண்டாவது', 'ரெண்டாவது', 'ஸ்டாண்டர்ட்', 'ಎರಡನೇ', 'ಎರಡನೆ', 'ಸ್ಟ್ಯಾಂಡರ್ಡ್']),
  makeList(['3', 'third', '3rd', 'premium', 'genuine', 'original', 'best', 'company',
    'teesra', 'tisra', 'teesre', 'तीसर', 'प्रीमियम', 'असली', 'ओरिजिनल', 'कंपनी',
    'மூன்றாவது', 'மூணாவது', 'பிரீமியம்', 'ஒரிஜினல்', 'கம்பெனி', 'ಮೂರನೇ', 'ಮೂರನೆ', 'ಪ್ರೀಮಿಯಂ', 'ಒರಿಜಿನಲ್', 'ಕಂಪನಿ']),
];

// Pass 2: plain number words, matched per word so "दे दो" (give it) after
// "पहला" does not turn option one into option two.
const optionWordExact = [
  new Set(['one', 'won', 'ek', 'एक', 'ondu', 'onnu', 'onu']),
  new Set(['two', 'दो', 'eradu', 'yeradu', 'rendu', 'irandu']),
  new Set(['three', 'tree', 'teen', 'tin', 'तीन', 'mooru', 'muru', 'moonu', 'munu', 'moondru']),
];
const optionWordPrefix = [
  ['ஒன்ற', 'ஒண்ண', 'ஒன்ன', 'ಒಂದ'],
  ['இரண்ட', 'ரெண்ட', 'ಎರಡ'],
  ['மூன்ற', 'மூண', 'ಮೂರ'],
];

function detectOption(norm) {
  const strong = optionStrong.map((find) => !!find(norm));
  if (strong.filter(Boolean).length === 1) return strong.indexOf(true) + 1;
  if (strong.filter(Boolean).length > 1) return null; // caller named more than one: ask again

  const words = norm.split(' ');
  const hits = new Set();
  for (const word of words) {
    for (let i = 0; i < 3; i++) {
      if (optionWordExact[i].has(word) || optionWordPrefix[i].some((p) => word.startsWith(p))) hits.add(i + 1);
    }
  }
  // "do" is Hindi for two, but also a common English word, so only trust it in a short reply.
  if (words.length <= 3 && words.includes('do')) hits.add(2);
  return hits.size === 1 ? [...hits][0] : null;
}

/* ---------- yes / no ---------- */

// Precision matters more than recall here: a question such as "when will you
// send him?" must never be heard as "yes". Short words are matched as whole
// words only, because they hide inside longer ones ("हां" inside "कहां").
const findNo = makeList([
  'no', 'nope', 'not now', "don't", 'dont', 'do not', 'cancel', 'nahi', 'nahin', 'mat', 'rehne do',
  'नहीं', 'नही', 'कैंसिल', 'रहने दो', 'रहने दीजिए',
  'வேண்டாம்', 'வேணாம்', 'இல்லை', 'கேன்சல்',
  'ಬೇಡ', 'ಕ್ಯಾನ್ಸಲ್',
  'beda', 'venda', 'vendam', 'vendaam', 'illa', 'illai',
]);
const noWords = new Set(['मत', 'नो', 'இல்ல', 'நோ', 'ಇಲ್ಲ', 'ಇಲ್ಲಾ', 'ನೋ']);

const findYes = makeList([
  'yes', 'yeah', 'yep', 'ya', 'ok', 'okay', 'sure', 'confirm', 'confirmed', 'book it', 'please book', 'go ahead',
  'haan', 'han', 'ha', 'ji', 'theek', 'thik', 'kar do', 'bhej do',
  'ठीक है', 'बुक कर', 'भेज दो', 'भेज दीजिए', 'कर दो', 'कर दीजिए',
  'ஆமா', 'ஆமாம்', 'புக் பண்ண', 'புக் செய்', 'அனுப்புங்க',
  'ಹೌದು', 'ಬುಕ್ ಮಾಡಿ', 'ಕಳುಹಿಸಿ', 'ಕಳಿಸಿ',
  'houdu', 'haudu', 'howdu', 'sari', 'seri', 'aama', 'aamam', 'aamaa',
]);

// "Yes, one minute" or "wait" is not a yes: the caller is still deciding.
const findHold = makeList([
  'wait', 'hold on', 'one minute', 'one second', 'a minute', 'a second', 'let me think', 'let me check',
  'ek minute', 'ek min', 'ek second', 'ruko', 'rukiye', 'ruk jao', 'sochna', 'soch ke', 'baad mein',
  'एक मिनट', 'रुको', 'रुकिए', 'सोच', 'बाद में',
  'ஒரு நிமிஷம்', 'இருங்க', 'யோசி', 'oru nimisham', 'irunga',
  'ಒಂದು ನಿಮಿಷ', 'ಇರಿ', 'ಯೋಚನೆ', 'ondu nimisha', 'iri',
]);

// "I don't know" / "not sure": the caller cannot answer the question.
const findUnsure = makeList([
  "don't know", 'dont know', 'do not know', 'not sure', 'no idea', 'forgot', 'i forget', 'cannot remember', "can't remember",
  'pata nahi', 'pata nahin', 'maloom nahi', 'malum nahi', 'yaad nahi',
  'पता नहीं', 'मालूम नहीं', 'याद नहीं',
  'தெரியல', 'தெரியாது', 'ஞாபகம் இல்ல', 'theriyala', 'theriyadhu',
  'ಗೊತ್ತಿಲ್ಲ', 'ನೆನಪಿಲ್ಲ', 'gottilla', 'gothilla',
]);
const yesWords = new Set([
  'हां', 'हा', 'जी', 'हांजी', 'ठीक', 'यस', 'ओके',
  'ஆம்', 'சரி', 'ஓகே', 'எஸ்',
  'ಸರಿ', 'ಓಕೆ', 'ಯೆಸ್',
]);

function detectYesNo(norm) {
  const words = norm.split(' ');
  // A refusal always wins, so we never book by mistake.
  if (findNo(norm) || words.some((w) => noWords.has(w))) return 'no';
  if (findHold(norm)) return 'wait';
  if (findYes(norm) || words.some((w) => yesWords.has(w))) return 'yes';
  return null;
}

/* ---------- free-text clean-up for car and area ---------- */

const FILLERS = [
  // English
  /^(i am|i'm|im|we are|i live|i stay|it is|its|it's|my car is|i have|i drive|this is)\s+/,
  /^(in|at|a|an|the)\s+/,
  // Hindi
  /^(मैं|मेरी गाडी|मेरी कार|मेरे पास|हमारी गाडी)\s+/,
  /\s+(में हूं|में हूँ|में रहता हूं|में रहती हूं|में|है|हूं|से)$/,
  // Tamil
  /^(நான்|என் கார்|என்னோட கார்)\s+/,
  /\s+(இருக்கேன்|இருக்கிறேன்|இருக்கு|தான்)$/,
  // Kannada
  /^(ನಾನು|ನನ್ನ ಕಾರು|ನನ್ನ ಕಾರ್)\s+/,
  /\s+(ಇದ್ದೀನಿ|ಇದ್ದೇನೆ|ಇದೆ)$/,
];

/** Trim common lead-ins like "I am in ..." so read-back sounds natural. */
function cleanFreeText(text) {
  let out = normalize(text);
  for (let pass = 0; pass < 2; pass++) {
    for (const re of FILLERS) out = out.replace(re, '').trim();
  }
  out = out.slice(0, 40).trim();
  return out;
}

/**
 * Understand one caller utterance with rules only.
 * `step` is where the call is (problem, car, area, option, confirm).
 */
function ruleUnderstand(text, step) {
  const norm = normalize(text);
  return {
    norm,
    // Not on the car/area steps: "near the highway" is an address there, not an emergency.
    emergency: step !== 'car' && step !== 'area' && !!findEmergency(norm),
    wantsHuman: !!findHuman(norm),
    repeat: step !== 'problem' && !!findRepeat(norm),
    service: detectService(norm),
    car: detectCar(norm, step === 'car'),
    area: detectArea(norm),
    option: step === 'option' || step === 'confirm' ? detectOption(norm) : null,
    yesNo: step === 'confirm' ? detectYesNo(norm) : null,
    unsure: !!findUnsure(norm),
    source: 'rules',
  };
}

module.exports = {
  normalize,
  ruleUnderstand,
  detectService,
  detectCar,
  detectArea,
  detectOption,
  detectYesNo,
  cleanFreeText,
};
