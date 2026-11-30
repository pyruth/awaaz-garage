'use strict';

/**
 * Everything the assistant says, in each supported language.
 *
 * Replies are fixed templates on purpose: the assistant never invents a price
 * or a promise. Placeholders in {curly braces} are filled in by dialogue.js.
 */

const LANGUAGES = [
  {
    id: 'en',
    locale: 'en-IN',
    name: 'English',
    sample: "My Swift's brakes are making a noise",
  },
  {
    id: 'hi',
    locale: 'hi-IN',
    name: 'हिन्दी',
    sample: 'मेरी गाड़ी के ब्रेक से आवाज़ आ रही है',
  },
  {
    id: 'ta',
    locale: 'ta-IN',
    name: 'தமிழ்',
    sample: 'என் கார் பிரேக்கில் சத்தம் வருது',
  },
  {
    id: 'kn',
    locale: 'kn-IN',
    name: 'ಕನ್ನಡ',
    sample: 'ನನ್ನ ಕಾರಿನ ಬ್ರೇಕ್‌ನಲ್ಲಿ ಶಬ್ದ ಬರುತ್ತಿದೆ',
  },
];

const TIER_NAMES = {
  en: ['budget', 'standard', 'premium'],
  hi: ['बजट', 'स्टैंडर्ड', 'प्रीमियम'],
  ta: ['பட்ஜெட்', 'ஸ்டாண்டர்ட்', 'பிரீமியம்'],
  kn: ['ಬಜೆಟ್', 'ಸ್ಟ್ಯಾಂಡರ್ಡ್', 'ಪ್ರೀಮಿಯಂ'],
};

const PHRASES = {
  en: {
    greet: 'Hello, this is {brand}. Tell me, what is the problem with your car?',
    askProblemAgain:
      'Sorry, I did not understand. Please tell me again, what is wrong with your car? For example: brake noise, AC not cooling, or general service.',
    askCar: 'Okay, {service}. Which car do you have?',
    askArea: 'Got it, {car}. Which area and city are you in?',
    askAreaBoth: 'Okay, {service} for your {car}. Which area and city are you in?',
    quotes:
      'For {service} on your {car}, I have three options. Option one, budget, with local parts: {p1} rupees. Option two, standard, with factory-grade parts: {p2} rupees. Option three, premium, with genuine company parts: {p3} rupees. Which option do you want? Say one, two or three.',
    askOptionAgain: 'Please say one, two or three.',
    confirm:
      'Option {n}, {tier}, {price} rupees. Shall I book a mechanic to come to {area} tomorrow morning? Say yes or no.',
    askYesNoAgain: 'Please say yes to book, or no to cancel.',
    booked:
      'Done. Your booking is confirmed. Your booking number is {id}. The mechanic will come to {area} tomorrow between 9 and 11 in the morning. Thank you for calling {brand}.',
    notBooked:
      'No problem. I have not booked anything. Which option would you like? Say one, two or three. Or say agent to talk to a person.',
    handoffEmergency:
      'I understand this is urgent. I am connecting you to our team right now. Please stay on the line.',
    handoffHuman:
      'Sure. I am connecting you to our team. They already have your details, so you will not need to repeat them.',
    handoffUnsure:
      'I am sorry, I could not understand properly. I am connecting you to our team. They will have what you told me.',
    noInput: 'I could not hear you. Please say it again.',
    waitOk: 'Sure, take your time. When you are ready, say yes to book, or no to cancel.',
    unknownCar: 'car',
    carUnknown: 'No problem, the mechanic will check the car on the visit. Which area and city are you in?',
    askCarAgain: 'Sorry, I did not catch the car. Just say the car name, like Swift, i20 or Nexon.',
    askAreaAgain: 'Sorry, I did not catch the place. Just say your area and city, like Andheri, Mumbai.',
  },

  hi: {
    greet: 'नमस्ते, यह {brand} है। बताइए, आपकी गाड़ी में क्या दिक्कत है?',
    askProblemAgain:
      'माफ़ कीजिए, मैं समझ नहीं पाई। फिर से बताइए, गाड़ी में क्या दिक्कत है? जैसे ब्रेक से आवाज़, एसी ठंडा नहीं कर रहा, या सर्विस करानी है।',
    askCar: 'ठीक है, {service}। आपकी गाड़ी कौन सी है?',
    askArea: 'जी, {car}। आप किस शहर और इलाके में हैं?',
    askAreaBoth: 'ठीक है, {car} के लिए {service}। आप किस शहर और इलाके में हैं?',
    quotes:
      '{car} में {service} के लिए तीन विकल्प हैं। पहला, बजट, लोकल पार्ट्स के साथ: {p1} रुपये। दूसरा, स्टैंडर्ड, फ़ैक्टरी जैसे पार्ट्स के साथ: {p2} रुपये। तीसरा, प्रीमियम, कंपनी के असली पार्ट्स के साथ: {p3} रुपये। आपको कौन सा चाहिए? एक, दो या तीन बोलिए।',
    askOptionAgain: 'कृपया एक, दो या तीन बोलिए।',
    confirm:
      'विकल्प {n}, {tier}, {price} रुपये। क्या मैं कल सुबह {area} में मैकेनिक भेज दूँ? हाँ या नहीं बोलिए।',
    askYesNoAgain: 'बुक करने के लिए हाँ बोलिए, या रद्द करने के लिए नहीं बोलिए।',
    booked:
      'हो गया। आपकी बुकिंग पक्की है। आपका बुकिंग नंबर {id} है। मैकेनिक कल सुबह नौ से ग्यारह बजे के बीच {area} आएगा। {brand} को कॉल करने के लिए धन्यवाद।',
    notBooked:
      'कोई बात नहीं। मैंने कुछ बुक नहीं किया है। आपको कौन सा विकल्प चाहिए? एक, दो या तीन बोलिए। या किसी से बात करने के लिए एजेंट बोलिए।',
    handoffEmergency:
      'मैं समझ गई, यह ज़रूरी है। मैं आपको अभी हमारी टीम से जोड़ रही हूँ। कृपया लाइन पर बने रहिए।',
    handoffHuman:
      'ज़रूर। मैं आपको हमारी टीम से जोड़ रही हूँ। आपकी जानकारी उनके पास पहुँच गई है, आपको दोबारा बताना नहीं पड़ेगा।',
    handoffUnsure:
      'माफ़ कीजिए, मैं ठीक से समझ नहीं पाई। मैं आपको हमारी टीम से जोड़ रही हूँ। आपने जो बताया, वह उनके पास है।',
    noInput: 'आपकी आवाज़ नहीं आई। कृपया फिर से बोलिए।',
    waitOk: 'ज़रूर, आराम से सोचिए। तैयार हों तो बुक करने के लिए हाँ, या रद्द करने के लिए नहीं बोलिए।',
    unknownCar: 'गाड़ी',
    carUnknown: 'कोई बात नहीं, मैकेनिक आकर गाड़ी देख लेगा। आप किस शहर और इलाके में हैं?',
    askCarAgain: 'माफ़ कीजिए, गाड़ी का नाम समझ नहीं आया। बस नाम बताइए, जैसे स्विफ्ट, आई ट्वेंटी या नेक्सॉन।',
    askAreaAgain: 'माफ़ कीजिए, जगह समझ नहीं आई। बस इलाका और शहर बताइए, जैसे करोल बाग, दिल्ली।',
  },

  ta: {
    greet: 'வணக்கம், இது {brand}. சொல்லுங்க, உங்க காரில் என்ன பிரச்சனை?',
    askProblemAgain:
      'மன்னிக்கவும், எனக்குப் புரியவில்லை. மறுபடியும் சொல்லுங்க, காரில் என்ன பிரச்சனை? உதாரணமாக பிரேக் சத்தம், ஏசி கூலிங் இல்லை, அல்லது சர்வீஸ்.',
    askCar: 'சரி, {service}. உங்க கார் எது?',
    askArea: 'சரி, {car}. நீங்க எந்த ஊர், எந்த ஏரியாவில் இருக்கீங்க?',
    askAreaBoth: 'சரி, {car} காருக்கு {service}. நீங்க எந்த ஊர், எந்த ஏரியாவில் இருக்கீங்க?',
    quotes:
      '{car} காருக்கு {service} செய்ய மூன்று ஆப்ஷன் இருக்கு. ஒன்று, பட்ஜெட், லோக்கல் பார்ட்ஸ்: {p1} ரூபாய். இரண்டு, ஸ்டாண்டர்ட், ஃபேக்டரி தரமான பார்ட்ஸ்: {p2} ரூபாய். மூன்று, பிரீமியம், கம்பெனி ஒரிஜினல் பார்ட்ஸ்: {p3} ரூபாய். உங்களுக்கு எது வேண்டும்? ஒன்று, இரண்டு அல்லது மூன்று என்று சொல்லுங்க.',
    askOptionAgain: 'தயவுசெய்து ஒன்று, இரண்டு அல்லது மூன்று என்று சொல்லுங்க.',
    confirm:
      'ஆப்ஷன் {n}, {tier}, {price} ரூபாய். நாளை காலை {area} பகுதிக்கு மெக்கானிக்கை அனுப்பட்டுமா? ஆமா அல்லது வேண்டாம் என்று சொல்லுங்க.',
    askYesNoAgain: 'புக் செய்ய ஆமா என்று சொல்லுங்க, இல்லையென்றால் வேண்டாம் என்று சொல்லுங்க.',
    booked:
      'முடிந்தது. உங்க புக்கிங் உறுதியாகிவிட்டது. உங்க புக்கிங் எண் {id}. மெக்கானிக் நாளை காலை ஒன்பது முதல் பதினொரு மணிக்குள் {area} வருவார். {brand} அழைத்ததற்கு நன்றி.',
    notBooked:
      'பரவாயில்லை. நான் எதுவும் புக் செய்யவில்லை. உங்களுக்கு எந்த ஆப்ஷன் வேண்டும்? ஒன்று, இரண்டு அல்லது மூன்று என்று சொல்லுங்க. அல்லது ஒருவரிடம் பேச ஏஜென்ட் என்று சொல்லுங்க.',
    handoffEmergency:
      'புரிகிறது, இது அவசரம். இப்போதே உங்களை எங்கள் டீமுடன் இணைக்கிறேன். லைனில் இருங்க.',
    handoffHuman:
      'சரி. உங்களை எங்கள் டீமுடன் இணைக்கிறேன். உங்க விவரங்கள் அவர்களிடம் இருக்கு, மறுபடியும் சொல்ல வேண்டாம்.',
    handoffUnsure:
      'மன்னிக்கவும், எனக்குச் சரியாகப் புரியவில்லை. உங்களை எங்கள் டீமுடன் இணைக்கிறேன். நீங்க சொன்னது அவர்களிடம் இருக்கு.',
    noInput: 'உங்க குரல் கேட்கவில்லை. மறுபடியும் சொல்லுங்க.',
    waitOk: 'சரி, நிதானமா யோசிங்க. ரெடியானதும் புக் செய்ய ஆம், வேண்டாம்னா இல்லை சொல்லுங்க.',
    unknownCar: 'கார்',
    carUnknown: 'பரவாயில்ல, மெக்கானிக் வந்து காரைப் பார்ப்பார். நீங்க எந்த ஊர், எந்த ஏரியாவில் இருக்கீங்க?',
    askCarAgain: 'மன்னிக்கவும், கார் பெயர் புரியல. ஸ்விஃப்ட், ஐ ட்வென்டி, நெக்ஸான் மாதிரி பெயரை மட்டும் சொல்லுங்க.',
    askAreaAgain: 'மன்னிக்கவும், இடம் புரியல. அண்ணா நகர், சென்னை மாதிரி ஏரியாவும் ஊரும் சொல்லுங்க.',
  },

  kn: {
    greet: 'ನಮಸ್ಕಾರ, ಇದು {brand}. ಹೇಳಿ, ನಿಮ್ಮ ಕಾರಿನಲ್ಲಿ ಏನು ಸಮಸ್ಯೆ ಇದೆ?',
    askProblemAgain:
      'ಕ್ಷಮಿಸಿ, ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ, ಕಾರಿನಲ್ಲಿ ಏನು ಸಮಸ್ಯೆ? ಉದಾಹರಣೆಗೆ ಬ್ರೇಕ್ ಶಬ್ದ, ಎಸಿ ಕೂಲಿಂಗ್ ಇಲ್ಲ, ಅಥವಾ ಸರ್ವಿಸ್.',
    askCar: 'ಸರಿ, {service}. ನಿಮ್ಮ ಕಾರು ಯಾವುದು?',
    askArea: 'ಸರಿ, {car}. ನೀವು ಯಾವ ಊರು, ಯಾವ ಏರಿಯಾದಲ್ಲಿ ಇದ್ದೀರಿ?',
    askAreaBoth: 'ಸರಿ, {car} ಕಾರಿಗೆ {service}. ನೀವು ಯಾವ ಊರು, ಯಾವ ಏರಿಯಾದಲ್ಲಿ ಇದ್ದೀರಿ?',
    quotes:
      '{car} ಕಾರಿಗೆ {service} ಮಾಡಲು ಮೂರು ಆಯ್ಕೆಗಳಿವೆ. ಒಂದು, ಬಜೆಟ್, ಲೋಕಲ್ ಪಾರ್ಟ್ಸ್: {p1} ರೂಪಾಯಿ. ಎರಡು, ಸ್ಟ್ಯಾಂಡರ್ಡ್, ಫ್ಯಾಕ್ಟರಿ ಗುಣಮಟ್ಟದ ಪಾರ್ಟ್ಸ್: {p2} ರೂಪಾಯಿ. ಮೂರು, ಪ್ರೀಮಿಯಂ, ಕಂಪನಿಯ ಒರಿಜಿನಲ್ ಪಾರ್ಟ್ಸ್: {p3} ರೂಪಾಯಿ. ನಿಮಗೆ ಯಾವುದು ಬೇಕು? ಒಂದು, ಎರಡು ಅಥವಾ ಮೂರು ಎಂದು ಹೇಳಿ.',
    askOptionAgain: 'ದಯವಿಟ್ಟು ಒಂದು, ಎರಡು ಅಥವಾ ಮೂರು ಎಂದು ಹೇಳಿ.',
    confirm:
      'ಆಯ್ಕೆ {n}, {tier}, {price} ರೂಪಾಯಿ. ನಾಳೆ ಬೆಳಿಗ್ಗೆ {area} ಗೆ ಮೆಕ್ಯಾನಿಕ್ ಕಳುಹಿಸಲೇ? ಹೌದು ಅಥವಾ ಬೇಡ ಎಂದು ಹೇಳಿ.',
    askYesNoAgain: 'ಬುಕ್ ಮಾಡಲು ಹೌದು ಎಂದು ಹೇಳಿ, ಇಲ್ಲದಿದ್ದರೆ ಬೇಡ ಎಂದು ಹೇಳಿ.',
    booked:
      'ಆಯಿತು. ನಿಮ್ಮ ಬುಕಿಂಗ್ ಖಚಿತವಾಗಿದೆ. ನಿಮ್ಮ ಬುಕಿಂಗ್ ಸಂಖ್ಯೆ {id}. ಮೆಕ್ಯಾನಿಕ್ ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಒಂಬತ್ತರಿಂದ ಹನ್ನೊಂದು ಗಂಟೆಯೊಳಗೆ {area} ಗೆ ಬರುತ್ತಾರೆ. {brand} ಗೆ ಕರೆ ಮಾಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದ.',
    notBooked:
      'ಪರವಾಗಿಲ್ಲ. ನಾನು ಏನನ್ನೂ ಬುಕ್ ಮಾಡಿಲ್ಲ. ನಿಮಗೆ ಯಾವ ಆಯ್ಕೆ ಬೇಕು? ಒಂದು, ಎರಡು ಅಥವಾ ಮೂರು ಎಂದು ಹೇಳಿ. ಅಥವಾ ಒಬ್ಬರ ಜೊತೆ ಮಾತನಾಡಲು ಏಜೆಂಟ್ ಎಂದು ಹೇಳಿ.',
    handoffEmergency:
      'ಅರ್ಥವಾಯಿತು, ಇದು ತುರ್ತು. ಈಗಲೇ ನಿಮ್ಮನ್ನು ನಮ್ಮ ತಂಡಕ್ಕೆ ಸಂಪರ್ಕಿಸುತ್ತೇನೆ. ದಯವಿಟ್ಟು ಲೈನ್‌ನಲ್ಲಿ ಇರಿ.',
    handoffHuman:
      'ಖಂಡಿತ. ನಿಮ್ಮನ್ನು ನಮ್ಮ ತಂಡಕ್ಕೆ ಸಂಪರ್ಕಿಸುತ್ತೇನೆ. ನಿಮ್ಮ ವಿವರಗಳು ಅವರ ಬಳಿ ಇವೆ, ಮತ್ತೆ ಹೇಳಬೇಕಾಗಿಲ್ಲ.',
    handoffUnsure:
      'ಕ್ಷಮಿಸಿ, ನನಗೆ ಸರಿಯಾಗಿ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನಿಮ್ಮನ್ನು ನಮ್ಮ ತಂಡಕ್ಕೆ ಸಂಪರ್ಕಿಸುತ್ತೇನೆ. ನೀವು ಹೇಳಿದ್ದು ಅವರ ಬಳಿ ಇದೆ.',
    noInput: 'ನಿಮ್ಮ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.',
    waitOk: 'ಸರಿ, ನಿಧಾನವಾಗಿ ಯೋಚಿಸಿ. ಸಿದ್ಧವಾದಾಗ ಬುಕ್ ಮಾಡಲು ಹೌದು, ಬೇಡವಾದರೆ ಬೇಡ ಎಂದು ಹೇಳಿ.',
    unknownCar: 'ಕಾರು',
    carUnknown: 'ಪರವಾಗಿಲ್ಲ, ಮೆಕ್ಯಾನಿಕ್ ಬಂದು ಕಾರು ನೋಡುತ್ತಾರೆ. ನೀವು ಯಾವ ಊರು, ಯಾವ ಏರಿಯಾದಲ್ಲಿ ಇದ್ದೀರಿ?',
    askCarAgain: 'ಕ್ಷಮಿಸಿ, ಕಾರಿನ ಹೆಸರು ಅರ್ಥವಾಗಲಿಲ್ಲ. ಸ್ವಿಫ್ಟ್, ಐ ಟ್ವೆಂಟಿ, ನೆಕ್ಸಾನ್ ಹಾಗೆ ಹೆಸರು ಮಾತ್ರ ಹೇಳಿ.',
    askAreaAgain: 'ಕ್ಷಮಿಸಿ, ಸ್ಥಳ ಅರ್ಥವಾಗಲಿಲ್ಲ. ಜಯನಗರ, ಬೆಂಗಳೂರು ಹಾಗೆ ಏರಿಯಾ ಮತ್ತು ಊರು ಹೇಳಿ.',
  },
};

/** Fill {placeholders} in a phrase. Missing values become an empty string. */
function say(lang, key, values = {}) {
  const table = PHRASES[lang] || PHRASES.en;
  const template = table[key] || PHRASES.en[key] || '';
  return template.replace(/\{(\w+)\}/g, (_, name) => (values[name] ?? '').toString());
}

const getLanguage = (id) => LANGUAGES.find((l) => l.id === id) || LANGUAGES[0];

module.exports = { LANGUAGES, TIER_NAMES, PHRASES, say, getLanguage };
