'use strict';

/**
 * Optional AI model for understanding messy speech.
 *
 * The app works fully without this. If LLM_API_KEY and LLM_MODEL are set, each
 * caller utterance is also sent to a chat model that returns the same fields
 * the rule engine produces. Any OpenAI-compatible chat completions endpoint
 * works (set LLM_BASE_URL). The model only *understands*; it never writes the
 * reply and never sets a price. If the call fails or times out we fall back to
 * the rules, so a provider outage cannot break a call.
 */

const catalogue = require('./data/catalogue.json');

const config = {
  apiKey: (process.env.LLM_API_KEY || '').trim(),
  baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
  model: (process.env.LLM_MODEL || '').trim(),
  timeoutMs: Number(process.env.LLM_TIMEOUT_MS) || 6000,
};

const isEnabled = () => Boolean(config.apiKey && config.model);

const SERVICE_IDS = catalogue.services.map((s) => s.id);

function buildSystemPrompt(step) {
  const serviceList = catalogue.services.map((s) => `- ${s.id}: ${s.name.en}`).join('\n');
  return [
    'You extract facts from one thing a caller said on a phone call to a doorstep car service company in India.',
    'The caller may speak English, Hindi, Tamil, Kannada, or a mix, and the text comes from speech recognition so it can contain mistakes.',
    `The call is currently at this step: "${step}" (problem, car, area, option or confirm).`,
    'Reply with one JSON object only, no other text, using exactly these keys:',
    '{"service": string|null, "car": string|null, "area": string|null, "option": 1|2|3|null, "yes_no": "yes"|"no"|null, "emergency": boolean, "wants_human": boolean, "repeat": boolean}',
    'service must be one of these ids, or null if none fits:',
    serviceList,
    'car is the car model in English letters (for example "Maruti Swift"). area is the locality in English letters.',
    'option is which of three quotes the caller picked (1 budget, 2 standard, 3 premium).',
    'yes_no is only for a clear yes or no. A question is not a yes.',
    'emergency is true for an accident, a breakdown on the road, brake failure, fire, or a request for towing.',
    'wants_human is true if the caller asks to talk to a person or agent. repeat is true if they ask you to say it again.',
    'Use null or false when the caller did not say it. Never guess.',
  ].join('\n');
}

/** Pull the first JSON object out of a model reply (handles ```json fences). */
function parseJsonObject(content) {
  if (typeof content !== 'string') return null;
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(content.slice(start, end + 1));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

/** Keep only well-formed fields, so a strange model reply cannot corrupt the call. */
function sanitize(raw) {
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : null);
  return {
    service: SERVICE_IDS.includes(raw.service) ? raw.service : null,
    car: str(raw.car),
    area: str(raw.area),
    option: [1, 2, 3].includes(Number(raw.option)) ? Number(raw.option) : null,
    yesNo: raw.yes_no === 'yes' || raw.yes_no === 'no' ? raw.yes_no : null,
    emergency: raw.emergency === true,
    wantsHuman: raw.wants_human === true,
    repeat: raw.repeat === true,
  };
}

/**
 * Ask the model what the caller meant. Returns null when the model is not
 * configured, fails, times out or returns something unusable.
 */
async function llmUnderstand(text, step) {
  if (!isEnabled() || !text) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        messages: [
          { role: 'system', content: buildSystemPrompt(step) },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) {
      console.warn(`[llm] provider answered ${res.status}; using rules for this turn`);
      return null;
    }
    const data = await res.json();
    const parsed = parseJsonObject(data?.choices?.[0]?.message?.content);
    return parsed ? sanitize(parsed) : null;
  } catch (err) {
    console.warn(`[llm] request failed (${err.name}); using rules for this turn`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { isEnabled, llmUnderstand, parseJsonObject, sanitize };
