'use strict';

// Run with: npm test   (uses Node's built-in test runner, no packages needed)
// These tests play whole calls through the rule engine, with no AI key set.

const test = require('node:test');
const assert = require('node:assert/strict');

delete process.env.LLM_API_KEY;
delete process.env.LLM_MODEL;

const { startCall, handleTurn, buildQuotes } = require('../server/dialogue');
const nlu = require('../server/nlu');
const { PHRASES, LANGUAGES } = require('../server/phrases');
const llm = require('../server/llm');

/** Play a list of caller lines and return the last reply. */
async function play(lang, lines) {
  const first = startCall(lang);
  let last = first;
  for (const line of lines) last = await handleTurn(first.callId, line);
  return last;
}

test('English: full call ends in a booking with the right price', async () => {
  const r = await play('en', [
    'The brakes are making a noise',
    'I have a Creta',
    'I am in Koramangala',
    'two',
    'yes',
  ]);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.service, 'brake repair');
  assert.equal(r.agent.car, 'Hyundai Creta');
  assert.equal(r.agent.area, 'Koramangala');
  assert.equal(r.agent.option, 2);
  assert.equal(r.agent.booking.price, buildQuotes('brake', 'suv')[1].price);
  assert.equal(r.ended, true);
  assert.match(r.say, /AG\d{4}/);
});

test('English: car named in the first sentence skips the car question', async () => {
  const r = await play('en', ["My Swift's AC is not cooling"]);
  assert.equal(r.agent.step, 'area');
  assert.equal(r.agent.car, 'Maruti Swift');
  assert.equal(r.agent.service, 'AC service');
});

test('Hindi: full call in Devanagari', async () => {
  const r = await play('hi', [
    'मेरी गाड़ी के ब्रेक से आवाज़ आ रही है',
    'स्विफ्ट',
    'इंदिरानगर में हूँ',
    'दूसरा वाला',
    'हाँ जी',
  ]);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.service, 'brake repair');
  assert.equal(r.agent.car, 'Maruti Swift');
  assert.equal(r.agent.area, 'Indiranagar');
  assert.equal(r.agent.option, 2);
});

test('Hinglish typed in Latin script works on the Hindi line', async () => {
  const r = await play('hi', ['gaadi ka AC thanda nahi kar raha', 'baleno', 'HSR layout', 'teen', 'haan']);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.service, 'AC service');
  assert.equal(r.agent.option, 3);
});

test('Tamil: full call', async () => {
  const r = await play('ta', [
    'என் கார் பிரேக்கில் சத்தம் வருது',
    'இன்னோவா',
    'கோரமங்கலா',
    'மூணு',
    'ஆமா',
  ]);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.service, 'brake repair');
  assert.equal(r.agent.car, 'Toyota Innova');
  assert.equal(r.agent.option, 3);
});

test('Kannada: full call', async () => {
  const r = await play('kn', [
    'ನನ್ನ ಕಾರಿನ ಬ್ರೇಕ್‌ನಲ್ಲಿ ಶಬ್ದ ಬರುತ್ತಿದೆ',
    'ಕ್ರೆಟಾ',
    'ಜಯನಗರ',
    'ಒಂದು',
    'ಹೌದು',
  ]);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.service, 'brake repair');
  assert.equal(r.agent.car, 'Hyundai Creta');
  assert.equal(r.agent.option, 1);
});

test('An unknown car and area are still accepted as spoken', async () => {
  const r = await play('en', ['need a general service', 'I have a Skoda Rapid', 'I am in Kengeri', 'one', 'yes']);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.car, 'Skoda Rapid');
  assert.equal(r.agent.area, 'Kengeri');
});

test('Emergency goes straight to a human with the problem attached', async () => {
  const r = await play('hi', ['मेरा एक्सीडेंट हो गया है हाईवे पर']);
  assert.equal(r.agent.status, 'handoff');
  assert.equal(r.agent.handoffReason, 'emergency');
  assert.ok(r.agent.problem.includes('एक्सीडेंट'));
  assert.equal(r.ended, true);
});

test('Brake failure is treated as an emergency, not a brake quote', async () => {
  const r = await play('en', ['my brakes failed on the road']);
  assert.equal(r.agent.handoffReason, 'emergency');
});

test('Asking for a person hands over at any step', async () => {
  const r = await play('ta', ['ஏசி கூலிங் இல்லை', 'ஸ்விஃப்ட்', 'ஏஜென்ட் கிட்ட பேசணும்']);
  assert.equal(r.agent.status, 'handoff');
  assert.equal(r.agent.handoffReason, 'caller_asked');
  assert.equal(r.agent.car, 'Maruti Swift');
});

test('Plain English request for a person at the car question hands over, not saved as the car', async () => {
  for (const ask of ['I want to talk to a person', 'can I speak to someone', 'connect me to your manager']) {
    const r = await play('en', ['my AC is not cooling', ask]);
    assert.equal(r.agent.status, 'handoff', ask);
    assert.equal(r.agent.handoffReason, 'caller_asked', ask);
    assert.equal(r.agent.car, null, ask);
  }
});

test('Two failed attempts to understand the problem hand over to a human', async () => {
  const once = await play('en', ['umm hello']);
  assert.equal(once.agent.status, 'in_progress');
  const twice = await play('en', ['umm hello', 'I am not sure what to say']);
  assert.equal(twice.agent.status, 'handoff');
  assert.equal(twice.agent.handoffReason, 'unsure');
});

test('"Near the highway" as an address is not an emergency', async () => {
  const r = await play('en', ['battery is dead', 'Alto', 'near the highway in Hebbal']);
  assert.equal(r.agent.status, 'in_progress');
  assert.equal(r.agent.step, 'option');
  assert.equal(r.agent.area, 'Near The Highway In Hebbal'); // the landmark helps the mechanic
});

test('Places across India keep the city the caller said', async () => {
  const places = [
    ['Andheri West, Mumbai', 'Andheri West Mumbai'],
    ['Indira Nagar Lucknow', 'Indira Nagar Lucknow'], // not Bengaluru's Indiranagar
    ['Koramangala', 'Koramangala'],
    ['अंधेरी, मुंबई', 'अंधेरी मुंबई'],
  ];
  for (const [said, area] of places) {
    const r = await play('en', ['my AC is not cooling', 'Swift', said]);
    assert.equal(r.agent.area, area, said);
    assert.equal(r.agent.step, 'option', said);
  }
});

test('Saying no at confirmation books nothing and goes back to the options', async () => {
  const r = await play('en', ['clutch is hard', 'Verna', 'Whitefield', 'three', 'no']);
  assert.equal(r.agent.status, 'in_progress');
  assert.equal(r.agent.step, 'option');
  assert.equal(r.agent.booking, null);
});

test('Changing the option at confirmation asks to confirm the new one', async () => {
  const r = await play('hi', ['टायर पंचर है', 'नेक्सॉन', 'व्हाइटफील्ड', 'तीन', 'नहीं, पहला वाला दे दो']);
  assert.equal(r.agent.step, 'confirm');
  assert.equal(r.agent.option, 1);
  assert.equal(r.agent.booking, null);
});

test('A question at confirmation is never heard as yes', async () => {
  const r = await play('hi', ['सर्विस करानी है', 'ऑल्टो', 'जयनगर', 'एक', 'मैकेनिक कहां से आएगा']);
  assert.equal(r.agent.status, 'in_progress');
  assert.equal(r.agent.booking, null);
});

test('Picking a quote by its price works', async () => {
  const start = await play('en', ['engine noise', 'Swift', 'Jayanagar']);
  const price = start.agent.quotes[1].price;
  const r = await handleTurn(start.callId, `the ${price.toLocaleString('en-IN')} one`);
  assert.equal(r.agent.option, 2);
});

test('"Repeat" replays the quotes', async () => {
  const quotes = await play('en', ['need a car wash', 'Polo', 'BTM']);
  const again = await handleTurn(quotes.callId, 'repeat please');
  assert.equal(again.say, quotes.say);
  assert.equal(again.agent.step, 'option');
});

test('Silence is re-prompted, then handed over after three times', async () => {
  const first = startCall('en');
  const a = await handleTurn(first.callId, '');
  assert.equal(a.agent.status, 'in_progress');
  await handleTurn(first.callId, '');
  const c = await handleTurn(first.callId, '');
  assert.equal(c.agent.status, 'handoff');
});

test('Unknown call id returns null', async () => {
  assert.equal(await handleTurn('nope', 'hello'), null);
});

test('Option and yes/no matching on tricky phrases', () => {
  const opt = (t) => nlu.detectOption(nlu.normalize(t));
  const yn = (t) => nlu.detectYesNo(nlu.normalize(t));
  assert.equal(opt('पहला वाला दे दो'), 1);
  assert.equal(opt('option 2'), 2);
  assert.equal(opt('இரண்டாவது'), 2);
  assert.equal(opt('ಮೂರನೇ ಆಯ್ಕೆ'), 3);
  assert.equal(opt('the genuine one'), 3);
  assert.equal(opt('one or two'), null);
  assert.equal(yn('कहां भेजोगे'), null);
  assert.equal(yn('कीमत क्या है'), null);
  assert.equal(yn('ಇಲ್ಲಿಗೆ ಬನ್ನಿ'), null);
  assert.equal(yn('வேண்டாம்'), 'no');
  assert.equal(yn('ಬೇಡ'), 'no');
  assert.equal(yn('ठीक है बुक कर दो'), 'yes');
  assert.equal(yn('சரி'), 'yes');
});

test('Every language has every phrase', () => {
  const keys = Object.keys(PHRASES.en);
  for (const lang of LANGUAGES) {
    for (const key of keys) assert.ok(PHRASES[lang.id][key], `${lang.id} is missing "${key}"`);
  }
});

test('AI model is off without a key, and its reply parser is strict', async () => {
  assert.equal(llm.isEnabled(), false);
  assert.equal(await llm.llmUnderstand('hello', 'problem'), null);
  const parsed = llm.parseJsonObject('```json\n{"service":"brake","option":"2","yes_no":"maybe","emergency":true}\n```');
  assert.deepEqual(llm.sanitize(parsed), {
    service: 'brake',
    car: null,
    area: null,
    option: 2,
    yesNo: null,
    emergency: true,
    wantsHuman: false,
    repeat: false,
  });
});

/* ---------- real, messy callers ---------- */

test('Callers who describe symptoms instead of naming the problem', async () => {
  const cases = [
    ['en', 'the car shakes when I press the pedal to stop', 'brake repair'],
    ['en', 'car takes long to stop', 'brake repair'],
    ['en', 'hot air coming from the vents', 'AC service'],
    ['en', 'the car is dead, nothing happens when I turn the key', 'battery replacement'],
    ['en', 'car pulls to the left side while driving', 'tyre replacement'],
    ['en', 'somebody hit my car in parking and the door is pressed in', 'dent and paint work'],
    ['en', 'burning smell coming from the front', 'engine check-up'],
    ['hi', 'gaadi garam ho rahi hai aur jhatke lag rahe hain', 'engine check-up'],
    ['hi', 'gaadi start hi nahi ho rahi', 'battery replacement'],
    ['hi', 'गाड़ी बहुत गरम हो जाती है', 'engine check-up'],
    ['ta', 'கார் ரொம்ப சூடாகுது', 'engine check-up'],
    ['kn', 'ಕಾರು ತುಂಬಾ ಬಿಸಿ ಆಗ್ತಿದೆ', 'engine check-up'],
  ];
  for (const [lang, said, service] of cases) {
    const r = await play(lang, [said]);
    assert.equal(r.agent.service, service, said);
  }
});

test('"Haan, ek minute" or "wait" never books; a later yes does', async () => {
  const lines = ['AC kaam nahi kar raha', 'Swift', 'Koramangala', 'do'];
  for (const hold of ['haan ek minute ruko', 'yes wait', 'hold on let me check']) {
    const r = await play('hi', [...lines, hold]);
    assert.equal(r.agent.status, 'in_progress', hold);
    assert.equal(r.agent.step, 'confirm', hold);
  }
  const r = await play('hi', [...lines, 'haan ek minute', 'haan theek hai']);
  assert.equal(r.agent.status, 'booked');
});

test('Kannada and Tamil said in English letters', async () => {
  const kn = await play('kn', ['nanna car AC cooling agtilla', 'Swift', 'Jayanagar', 'eradu', 'houdu']);
  assert.equal(kn.agent.status, 'booked');
  assert.equal(kn.agent.booking.price, kn.agent.quotes[1].price);
  const ta = await play('ta', ['en car la AC cooling aagala', 'Swift', 'Whitefield', 'moonu', 'aama']);
  assert.equal(ta.agent.status, 'booked');
});

test('Background chatter is not saved as the car, and a car is not saved as the area', async () => {
  const r = await play('en', ['my AC is not cooling', 'and that is a huge six over long on and the crowd goes wild', 'Swift', 'Indiranagar']);
  assert.equal(r.agent.car, 'Maruti Swift');
  assert.equal(r.agent.area, 'Indiranagar');
});

test('"I don\'t know" the car still gets quotes; the mechanic checks on the visit', async () => {
  const r = await play('hi', ['AC kaam nahi kar raha', 'pata nahi', 'Koramangala', 'ek', 'haan']);
  assert.equal(r.agent.status, 'booked');
  assert.equal(r.agent.car, 'गाड़ी');
});
