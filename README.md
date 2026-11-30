# Awaaz Garage

A voice-first call assistant for doorstep car service, for car owners across India. The caller describes the car problem in their own language, hears three repair quotes, and books a mechanic by saying yes. If it is an emergency, or the assistant cannot understand, the call goes to a human who already has the details.

Built for the Build for Bharat hackathon (Scaler x Wispr Flow), Round 2. Theme: Livelihoods and small business.

**Live:** https://awaaz-garage.onrender.com (open in Chrome and allow the microphone; on the free plan the first visit after a quiet spell can take about a minute to wake up)

## Run it

You need Docker. No keys, no `.env` file.

```bash
docker compose up
```

Open **http://localhost:3000** in **Chrome** (or Edge), pick a language, press **Start call**, allow the microphone, and speak.

To run without Docker (Node 18 or newer, no packages to install):

```bash
npm start
```

## The one flow it does

1. The assistant greets the caller and asks what is wrong with the car.
2. The caller says it in English, Hindi, Tamil or Kannada. Mixed speech such as "gaadi ka AC thanda nahi kar raha" works too.
3. The assistant asks only for what is missing: the car, then the area.
4. It reads out three quotes: budget, standard and premium parts.
5. The caller says "one", "two" or "three", then "yes" to confirm.
6. The booking is confirmed by voice, with a booking number.

The job card on the right is what the service team would see. It fills in while the caller speaks.

### When a human takes over

| Situation | What happens |
|---|---|
| Accident, breakdown on the road, brake failure, fire, towing | Transferred at once, marked urgent |
| Caller says "agent" or asks for a person | Transferred with everything collected so far |
| Assistant fails to understand twice, or hears nothing three times | Transferred, so the caller is never stuck in a loop |

### Things to try

- "My Swift's brakes are making a noise" (the car question is skipped, because the car was already said)
- "मेरी गाड़ी का एसी ठंडा नहीं कर रहा"
- "என் கார் பிரேக்கில் சத்தம் வருது"
- "ನನ್ನ ಕಾರಿನ ಬ್ರೇಕ್‌ನಲ್ಲಿ ಶಬ್ದ ಬರುತ್ತಿದೆ"
- At the quotes, say "repeat", or pick by price ("the 2,900 one")
- At the confirmation, say "no, the first one" to switch option
- Say "accident ho gaya" to see the urgent handover
- Describe it without naming it: "hot air is coming from the vents" (AC) or "gaadi garam ho rahi hai, jhatke lag rahe hain" (engine)
- At the car question, say "pata nahi": you still get quotes, and the mechanic checks the car on the visit
- At the confirmation, say "haan, ek minute": it waits instead of booking

## Why voice

People describe car trouble by sound and feeling ("brake dabane par awaaz aati hai"). That is hard to type, and harder in a regional script. Many callers are driving or stranded. Calling is already the habit, so nobody has to learn an app.

## How it works

```
Browser (Chrome)                          Server (Node, no dependencies)
----------------                          ------------------------------
microphone -> speech recognition  --->    understand the sentence
                                            1. built-in rules (always on)
                                            2. optional AI model (if a key is set)
                                          call state machine
                                            problem -> car -> area -> option -> confirm
speaker    <- speech synthesis    <---    fixed reply templates in 4 languages
job card   <- live call details   <---    quotes from the sample catalogue
```

- **Listening and speaking** use the browser's built-in Web Speech API, so no speech key is needed.
- **Understanding** is done by a rule engine that knows car-problem words in four languages (`server/nlu.js`).
- **Replies are templates** (`server/phrases.js`). The assistant never invents a price or a promise.
- **Prices** come from a sample catalogue (`server/data/catalogue.json`), scaled by car size.

### Optional AI model

Set these to let a chat model help with messy speech. Any OpenAI-compatible endpoint works.

```bash
cp .env.example .env
# then set LLM_API_KEY and LLM_MODEL in .env
docker compose up
```

The model only extracts facts (service, car, area, option, yes or no). It does not write replies or set prices. If it fails or is slow, the rules answer instead, and a clear "no" from the rules can never be turned into a booking by the model.

## Environment variables

All are optional. See `.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `BRAND_NAME` | `Awaaz Garage` | Name spoken by the assistant and shown on the page |
| `LLM_API_KEY` | empty | Key for an OpenAI-compatible chat model |
| `LLM_MODEL` | empty | Model name. The AI model is off unless this and the key are set |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Endpoint of the chat model provider |
| `LLM_TIMEOUT_MS` | `6000` | How long to wait for the AI model before the rules answer |
| `PORT` | `3000` | Port the server listens on |
| `TRUST_PROXY` | empty | Set to `1` behind a hosting proxy, so rate limits count real visitors |
| `RATE_CALLS_PER_10MIN` | `20` | New calls per visitor every 10 minutes |
| `RATE_TURNS_PER_MIN` | `60` | Replies per visitor per minute |

## Project layout

```
docker-compose.yml      one-command start
Dockerfile
.env.example            every variable, with placeholders
server/
  index.js              web server and API
  dialogue.js           the call: steps, quotes, booking, handover
  nlu.js                rule-based understanding in 4 languages
  llm.js                optional AI model, with safe fallback
  phrases.js            everything the assistant says
  data/catalogue.json   sample services, cars, areas and prices
public/
  index.html  styles.css  app.js     the call screen and job card
test/
  dialogue.test.js      whole calls played in each language
```

## Security on a public link

- **Rate limits** per visitor and for the whole server: a script cannot flood calls or run up an AI model bill (`server/security.js`).
- **Real callers are never cut off.** When all lines are full, only calls that went quiet are freed; otherwise new calls get "lines busy".
- **A call cannot loop forever.** After 40 turns it is handed to a person.
- **Security headers** on every response: the page cannot be framed by another site, runs only its own scripts and styles, and may use only its own microphone.
- **Small, JSON-only requests.** Bodies over 10 KB are dropped; plain cross-site form posts are refused.
- **Slow connections are timed out**, so a few slow clients cannot tie up the server.
- **No secrets in the browser or the repo.** The optional AI key stays on the server; nothing the caller says is logged or stored.
- The container runs as a non-root user and only `public/` is served.

## Tests

```bash
npm test
```

35 tests play full calls in English, Hindi, Hinglish, Tamil and Kannada, and check the handover and safety cases (for example, a question is never heard as "yes", and "haan, ek minute" never books). They also cover messy, real speech: callers who describe a symptom instead of naming the problem ("hot air from the vents", "gaadi garam ho rahi hai"), Kannada and Tamil said in English letters ("eradu", "houdu"), and background chatter at the car question.

## What this prototype does not do yet

- **No real phone line.** The call runs in a web page. A production version would sit behind a telephone number.
- **Speech depends on the browser.** Recognition needs Chrome or Edge and an internet connection. Other browsers fall back to typing.
- **Spoken replies need a voice on the device.** If the device has no Tamil or Kannada voice installed, replies appear as text and the call continues.
- **No interrupting.** The caller speaks after the assistant finishes. Typing a reply while it speaks does interrupt it.
- **Sample data only.** Prices, cars and areas are invented for the demo. Bookings are not saved, no SMS is sent, and prices are the same in every city.
- **Nine services, four languages to start.** English, Hindi, Tamil and Kannada today; each new language is a set of phrases and problem words, not new code. Anything else is handed to a human.
- **Any city.** The caller says their area and city in their own words, and it is kept as said for the mechanic. The sample neighbourhood list is from Bengaluru, but it is only a shortcut; places elsewhere are accepted as spoken.

## Data note

All prices in this repository are made up for the prototype. They are not quotes from any real company.
