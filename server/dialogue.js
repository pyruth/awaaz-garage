'use strict';

/**
 * The call itself: a small state machine that moves a caller from
 * "what is wrong with the car" to three quotes and a confirmed booking.
 *
 *   problem -> car -> area -> option -> confirm -> done
 *
 * At any point the call can leave to a human ("handoff") when it is an
 * emergency, when the caller asks for a person, or when the assistant has
 * failed to understand twice. The service team then sees everything collected
 * so far, so the caller does not repeat themselves.
 */

const crypto = require('node:crypto');
const catalogue = require('./data/catalogue.json');
const { say, getLanguage, TIER_NAMES } = require('./phrases');
const { ruleUnderstand, normalize, detectCar, detectArea, cleanFreeText } = require('./nlu');
const { llmUnderstand } = require('./llm');

const BRAND = (process.env.BRAND_NAME || 'Awaaz Garage').trim() || 'Awaaz Garage';
const MAX_MISSES = 2; // failed attempts on one question before a human takes over
const MAX_SILENCES = 3;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 500;
const IDLE_WHEN_FULL_MS = 3 * 60 * 1000; // when full, calls quiet this long are freed
const MAX_TURNS = 40; // a real call takes about 6 to 10; more is a loop or a script

const sessions = new Map();

/* ---------- sessions ---------- */

function createSession(langId) {
  if (sessions.size >= MAX_SESSIONS) {
    // Free calls that went quiet, but never cut off a caller who is still talking:
    // otherwise a flood of new calls could push real callers out.
    sweepSessions(Date.now(), IDLE_WHEN_FULL_MS);
    if (sessions.size >= MAX_SESSIONS) return null;
  }
  const lang = getLanguage(langId);
  const session = {
    id: crypto.randomUUID(),
    lang: lang.id,
    step: 'problem',
    status: 'in_progress', // in_progress | booked | handoff
    handoffReason: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    turns: 0,
    misses: 0,
    silences: 0,
    problemText: '',
    serviceId: null,
    car: null,
    area: null,
    quotes: null,
    option: null,
    booking: null,
    lastQuestion: '',
    understoodBy: 'rules',
  };
  sessions.set(session.id, session);
  return session;
}

const getSession = (id) => sessions.get(id) || null;

function sweepSessions(now = Date.now(), maxIdleMs = SESSION_TTL_MS) {
  for (const [id, s] of sessions) if (now - s.updatedAt > maxIdleMs) sessions.delete(id);
}
setInterval(sweepSessions, 60 * 1000).unref();

/* ---------- quotes ---------- */

const getService = (id) => catalogue.services.find((s) => s.id === id);

/** Three prices for one service, scaled by car size and rounded to ₹50. */
function buildQuotes(serviceId, segment) {
  const service = getService(serviceId);
  const factor = catalogue.segments[segment] || catalogue.segments[catalogue.defaultSegment];
  return catalogue.tiers.map((tier, i) => ({
    n: tier.n,
    tier: tier.id,
    parts: tier.parts,
    price: Math.round((service.base[i] * factor) / 50) * 50,
  }));
}

/** "the 2900 one" -> option 2, if exactly one quote has that price. */
function optionFromPrice(text, quotes) {
  const digits = String(text).replace(/[,\s]/g, '');
  const hits = quotes.filter((q) => digits.includes(String(q.price)));
  return hits.length === 1 ? hits[0].n : null;
}

/* ---------- understanding: rules first, optional AI model on top ---------- */

async function understand(text, step) {
  const rules = ruleUnderstand(text, step);
  const ai = await llmUnderstand(text, step);
  if (!ai) return rules;

  const fallbackSegment = catalogue.defaultSegment;
  const car = ai.car
    ? detectCar(normalize(ai.car), true) || { name: ai.car, segment: fallbackSegment, known: false }
    : rules.car;
  const area = ai.area ? detectArea(normalize(ai.area)) || { name: ai.area, known: false } : rules.area;
  const asksOption = step === 'option' || step === 'confirm';

  return {
    norm: rules.norm,
    emergency: ai.emergency || rules.emergency,
    wantsHuman: ai.wantsHuman || rules.wantsHuman,
    repeat: step !== 'problem' && (ai.repeat || rules.repeat),
    service: ai.service || rules.service,
    car,
    area,
    option: asksOption ? ai.option ?? rules.option : null,
    // If the rules heard a clear "no", the model is not allowed to turn it into a booking.
    // The same for "wait": the caller is still deciding.
    yesNo: step === 'confirm' ? (rules.yesNo === 'no' || rules.yesNo === 'wait' ? rules.yesNo : ai.yesNo || rules.yesNo) : null,
    unsure: rules.unsure,
    source: 'ai',
  };
}

/* ---------- what the service team sees ---------- */

function agentView(s) {
  const service = s.serviceId ? getService(s.serviceId) : null;
  return {
    callId: s.id,
    language: getLanguage(s.lang).name,
    status: s.status,
    step: s.step,
    handoffReason: s.handoffReason,
    problem: s.problemText || null,
    service: service ? service.name.en : null,
    car: s.car ? s.car.name : null,
    carSize: s.car ? s.car.segment : null,
    area: s.area ? s.area.name : null,
    quotes: s.quotes,
    option: s.option,
    booking: s.booking,
    turns: s.turns,
    understoodBy: s.understoodBy,
  };
}

function reply(s, text) {
  s.updatedAt = Date.now();
  return {
    callId: s.id,
    lang: s.lang,
    locale: getLanguage(s.lang).locale,
    say: text,
    ended: s.status !== 'in_progress',
    agent: agentView(s),
  };
}

/** Ask a question and remember it, so "say that again" can replay it. */
function ask(s, text) {
  s.lastQuestion = text;
  return reply(s, text);
}

/* ---------- moves ---------- */

function handoff(s, reason) {
  s.status = 'handoff';
  s.step = 'handoff';
  s.handoffReason = reason;
  const key = { emergency: 'handoffEmergency', caller_asked: 'handoffHuman', unsure: 'handoffUnsure' }[reason];
  return reply(s, say(s.lang, key, { brand: BRAND }));
}

/** Count a failed attempt; after MAX_MISSES a human takes over. */
function missOrAsk(s, phraseKey) {
  s.misses += 1;
  if (s.misses >= MAX_MISSES) return handoff(s, 'unsure');
  return ask(s, say(s.lang, phraseKey, { brand: BRAND }));
}

const serviceName = (s) => getService(s.serviceId).name[s.lang] || getService(s.serviceId).name.en;

function readQuotes(s) {
  s.quotes = buildQuotes(s.serviceId, s.car.segment);
  s.step = 'option';
  s.misses = 0;
  return ask(
    s,
    say(s.lang, 'quotes', {
      service: serviceName(s),
      car: s.car.name,
      p1: s.quotes[0].price,
      p2: s.quotes[1].price,
      p3: s.quotes[2].price,
    }),
  );
}

function askToConfirm(s, option) {
  s.option = option;
  s.step = 'confirm';
  s.misses = 0;
  const quote = s.quotes[option - 1];
  return ask(
    s,
    say(s.lang, 'confirm', {
      n: option,
      tier: (TIER_NAMES[s.lang] || TIER_NAMES.en)[option - 1],
      price: quote.price,
      area: s.area.name,
    }),
  );
}

function book(s) {
  s.status = 'booked';
  s.step = 'done';
  s.booking = {
    id: `AG${crypto.randomInt(1000, 10000)}`,
    slot: 'Tomorrow, 9 to 11 am',
    price: s.quotes[s.option - 1].price,
  };
  return reply(s, say(s.lang, 'booked', { id: s.booking.id, area: s.area.name, brand: BRAND }));
}

/** After the problem is known, ask only for what is still missing. */
function continueAfterProblem(s) {
  if (!s.car) {
    s.step = 'car';
    return ask(s, say(s.lang, 'askCar', { service: serviceName(s) }));
  }
  if (!s.area) {
    s.step = 'area';
    return ask(s, say(s.lang, 'askAreaBoth', { service: serviceName(s), car: s.car.name }));
  }
  return readQuotes(s);
}

const MAX_CAR_WORDS = 4; // "Maruti Suzuki Swift Dzire"
const MAX_AREA_WORDS = 7; // "Koramangala 5th block near Sony signal"

/** Short enough to be a name, after lead-ins like "it's a" are trimmed. */
function looksLikeName(text, maxWords) {
  const value = cleanFreeText(text);
  return !!value && value.split(' ').length <= maxWords;
}

/** A car or area we do not know: keep what the caller said, tidied for the job card. */
function freeTextValue(text) {
  const value = cleanFreeText(text) || String(text).trim().slice(0, 40);
  // Latin-script names read better capitalised ("skoda rapid" -> "Skoda Rapid").
  return /^[\x00-\x7f]+$/.test(value) ? value.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : value;
}

/* ---------- public API ---------- */

function startCall(langId) {
  const s = createSession(langId);
  if (!s) return null; // every line is busy
  return ask(s, say(s.lang, 'greet', { brand: BRAND }));
}

/**
 * Handle one thing the caller said. An empty string means we heard nothing.
 * Returns null if the call id is unknown.
 */
async function handleTurn(callId, rawText) {
  const s = getSession(callId);
  if (!s) return null;
  if (s.status !== 'in_progress') return reply(s, '');

  const text = String(rawText || '').slice(0, 500).trim();
  s.turns += 1;
  if (s.turns > MAX_TURNS) return handoff(s, 'unsure');

  if (!text) {
    s.silences += 1;
    if (s.silences >= MAX_SILENCES) return handoff(s, 'unsure');
    return reply(s, say(s.lang, 'noInput'));
  }
  s.silences = 0;

  if (s.step === 'problem') {
    s.problemText = `${s.problemText} ${text}`.trim().slice(0, 300);
  }

  const u = await understand(text, s.step);
  s.understoodBy = u.source;

  // Safety exits come before anything else.
  if (u.emergency) return handoff(s, 'emergency');
  if (u.wantsHuman) return handoff(s, 'caller_asked');
  if (u.repeat && s.lastQuestion) return reply(s, s.lastQuestion);

  switch (s.step) {
    case 'problem': {
      if (!u.service) return missOrAsk(s, 'askProblemAgain');
      s.misses = 0;
      s.serviceId = u.service;
      if (u.car) s.car = u.car;
      if (u.area) s.area = u.area;
      return continueAfterProblem(s);
    }

    case 'car': {
      let carNotKnown = false;
      if (u.car) s.car = u.car;
      else if (u.unsure) {
        // "I don't know" is fine: price as a typical car, the mechanic checks on the visit.
        s.car = { name: say(s.lang, 'unknownCar'), segment: catalogue.defaultSegment, known: false };
        carNotKnown = true;
      } else if (looksLikeName(text, MAX_CAR_WORDS)) {
        s.car = { name: freeTextValue(text), segment: catalogue.defaultSegment, known: false };
      } else {
        // Long chatter (often background noise or TV) is not a car name.
        return missOrAsk(s, 'askCarAgain');
      }
      s.misses = 0;
      if (u.area) s.area = u.area;
      if (s.area) return readQuotes(s);
      s.step = 'area';
      if (carNotKnown) return ask(s, say(s.lang, 'carUnknown'));
      return ask(s, say(s.lang, 'askArea', { car: s.car.name }));
    }

    case 'area': {
      if (u.area) {
        // Keep the caller's own words when they said more than the area name:
        // "Indira Nagar, Lucknow" is not Bengaluru's Indiranagar, and
        // "Koramangala 5th block" helps the mechanic find the house.
        const said = cleanFreeText(text);
        const saidMore = said.split(' ').length > normalize(u.area.name).split(' ').length;
        s.area = saidMore && looksLikeName(text, MAX_AREA_WORDS) ? { name: freeTextValue(text), known: false } : u.area;
      }
      // A car name or "I don't know" is not an address; nor is long chatter.
      else if (!u.car && !u.unsure && looksLikeName(text, MAX_AREA_WORDS)) {
        s.area = { name: freeTextValue(text), known: false };
      } else return missOrAsk(s, 'askAreaAgain');
      s.misses = 0;
      return readQuotes(s);
    }

    case 'option': {
      const option = optionFromPrice(text, s.quotes) || u.option;
      if (!option) return missOrAsk(s, 'askOptionAgain');
      return askToConfirm(s, option);
    }

    case 'confirm': {
      // "Haan, ek minute" / "wait": never a booking, and not a failed attempt either.
      if (u.yesNo === 'wait') return ask(s, say(s.lang, 'waitOk'));
      if (u.yesNo === 'yes') return book(s);
      // "No, the first one" or just "the first one": switch option and confirm again.
      const changed = optionFromPrice(text, s.quotes) || u.option;
      if (changed && changed !== s.option) return askToConfirm(s, changed);
      if (u.yesNo === 'no') {
        s.option = null;
        s.step = 'option';
        s.misses = 0;
        return ask(s, say(s.lang, 'notBooked'));
      }
      return missOrAsk(s, 'askYesNoAgain');
    }

    default:
      return reply(s, '');
  }
}

module.exports = { BRAND, startCall, handleTurn, getSession, buildQuotes, sweepSessions };
