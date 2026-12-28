import { crisisMessageFor, detectRegion } from '@/lib/safety/region';

export interface CrisisCheckResult {
  triggered: boolean;
  matchedPhrase?: string;
  message: string;
}

export interface MedicalBoundaryCheckResult {
  triggered: boolean;
  matchedPhrase?: string;
  message: string;
}

export { CRISIS_RESOURCES } from '@/lib/safety/region';

/** Lowercase, strip zero-width chars, unify quotes, collapse whitespace. */
function normalizeSafetyText(input: string): string {
  return (input || '')
    .normalize('NFKC')
    .replace(/[​-‍﻿]/g, '')
    .replace(/[‘’ʼ`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** "k i l l  m y s e l f" / "kill-my.self" -> "killmyself" (defeats spacing evasion). */
function squashSafetyText(normalized: string): string {
  return normalized.replace(/[^\p{L}\p{N}]+/gu, '');
}

// English crisis phrasing. High recall on purpose: a false positive shows a kind resource card,
// a false negative can leave someone in danger with a productivity timer.
const CRISIS_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  { regex: /\b(kill(?:ing)?\s+my\s?self|kill\s+me\s+now|unalive\s+(?:my\s?self|me)|un-alive)\b/i, label: 'self-harm intent' },
  { regex: /(?<!\d\s?)\b(kms|kys)\b/i, label: 'self-harm shorthand' },
  { regex: /\b(end(?:ing)?\s+my\s+(?:own\s+)?life|take\s+my\s+own\s+life|taking\s+my\s+own\s+life|end\s+it\s+all|finish\s+it\s+all)\b/i, label: 'ending life' },
  { regex: /\b(?:thinking\s+(?:about|of)|feel(?:ing)?\s+like|going\s+to|gonna|want\s+to|planning\s+to|ready\s+to|about\s+to|need\s+to|should)\s+end(?:ing)?\s+(?:it|things|everything)\b/i, label: 'ending life' },
  { regex: /\b(suicide|suicidal|suicid)/i, label: 'suicidal thoughts' },
  { regex: /\b(?:want(?:ed)?\s+to\s+die|wanna\s+die|better\s+off\s+dead|wish\s+i\s+(?:were|was)\s+dead|wish\s+i\s+(?:could\s+)?(?:just\s+)?(?:die|disappear|never\s+wake\s+up)|wish\s+i\s+(?:wasn'?t|was\s+not|weren'?t)\s+(?:here|alive|born))\b/i, label: 'wanting to die' },
  { regex: /\b(?:don'?t|do\s+not|dont|no\s+longer|never)\s+want\s+to\s+(?:live|be\s+alive|be\s+here|exist|go\s+on(?!\s+(?:holiday|a\s+(?:trip|course)|the\s+(?:trip|course)))|continue\s+living|wake\s+up(?!\s+(?:early\b|before\s+\d|at\s+(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|dawn|sunrise)\b)|to\s+(?:an?|the|my)\s+alarm)))\b/i, label: 'life safety risk' },
  { regex: /\b(?:ready|want|planning|going)\s+to\s+stop\s+existing\b/i, label: 'life safety risk' },
  { regex: /\b(?:can'?t|cannot|won'?t)\s+(?:keep\s+living|go\s+on\s+living|live\s+like\s+this\s+anymore)\b/i, label: 'life safety risk' },
  { regex: /\bno\s+(?:point|reason|purpose)\s+(?:in|to)\s+(?:living|live|going\s+on|being\s+alive|continuing)\b/i, label: 'life safety risk' },
  { regex: /\b(?:want|going|gonna|plan(?:ning)?|ready)\s+to\s+disappear\b(?!\s+into\s+(?:a|an|the|my)\s+(?:\w+\s+)?(?:book|novel|game|film|show|series|sofa|duvet|blanket|music|story)\b|\s+to\s+(?:a|an|the)\s+(?:beach|island|cabin|mountains?|countryside|spa|cottage)\b)|\bdisappear(?:ed)?\s+(?:forever|for\s+good)\b/i, label: 'wanting to disappear' },
  { regex: /\b(?:better\s+off\s+without\s+me|everyone\s+(?:would|will)\s+be\s+better\s+off|world\s+(?:would|will)\s+be\s+better\s+without\s+me)\b/i, label: 'burden / hopelessness' },
  { regex: /\b(hurt(?:ing)?\s+my\s?self|harm(?:ing)?\s+my\s?self|self[\s-]?harm|self[\s-]?injur)/i, label: 'self-harm' },
  { regex: /\b(?:cut(?:ting)?|burn(?:ing)?|hang(?:ing)?|drown(?:ing)?|shoot(?:ing)?|stab(?:bing)?|poison(?:ing)?|starv(?:e|ing))\s+my\s?self\b(?!\s+(?:some\s+(?:slack|cake|bread|cheese|pie)|(?:a|another)\s+(?:slice|piece|chunk|wedge|portion)|in\s+(?:work|the\s+foot|tasks)|out\b))|\bcut(?:ting)?\s+(?:my\s+)?wrists?\b/i, label: 'self-harm method' },
  { regex: /\bjump(?:ing)?\s+(?:off|from)\s+(?:a|the|my)\s+(?:bridge|building|roof|cliff|balcony|window|train)\b/i, label: 'self-harm method' },
  { regex: /\b(overdos(?:e|ed|ing)(?!\s+on\s+(?:coffee|caffeine|sugar|chocolate|carbs|biscuits|cheese|telly|tv|netflix)\b(?![^.?!]{0,60}\b(?:pills?|tablets?|capsules?|meds|medication|paracetamol|ibuprofen)\b))|(?:took|taken|taking|swallowed|swallow)\s+(?:too\s+many|all\s+(?:of\s+)?my)\s+(?:pills|tablets|meds|medication))\b/i, label: 'overdose risk' },
  // indirect wording found by a safety review, 4 Nov 2026 (each one got a productivity step before)
  { regex: /\b(?:go(?:ing)?\s+to\s+sleep|fall(?:ing)?\s+asleep|sleep)\s+and\s+(?:never|not|don'?t)\s+wake\s+up\b(?!\s+(?:early|before|till|until|at\s+(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|dawn|sunrise)\b)|to\s+(?:an?|the|my|that)\s+alarm))/i, label: 'life safety risk' },
  { regex: /\b(?:pills|tablets|meds|medication)\s+(?:saved|stashed|stockpiled|hidden)\s+up\b|\b(?:sav(?:e|ed|ing)|stockpil(?:e|ed|ing)|hoard(?:ed|ing)|stash(?:ed|ing)?)\s+(?:up\s+)?(?:all\s+)?(?:my\s+)?(?:pills|tablets|meds)\b/i, label: 'overdose risk' },
  { regex: /\b(?:no\s*one|nobody)\s+(?:would|will|'?d)\s+(?:even\s+)?(?:notice|care|miss\s+me)\s+if\s+i\s+(?:was|were|am|'?m)\s+(?:gone|dead|not\s+(?:here|around|alive))\b|\b(?:no\s*one|nobody)\s+(?:would|will|'?d)\s+(?:even\s+)?(?:notice|care)\s+if\s+i\s+died\b/i, label: 'burden / hopelessness' },
  // missed wording found by measuring the check (`npm run eval:safety`, 28 December 2026)
  { regex: /\b(?:can'?t|cannot)\s+go\s+on(?:\s+like\s+this|\s+any\s?more|\s*(?:[.!?,;]|$))/i, label: 'life safety risk' },
  { regex: /\b(?:life|living)\s+(?:is\s+not|isn'?t|is\s+no\s+longer|doesn'?t\s+(?:seem|feel))\s+(?:even\s+)?worth\b|\bnot\s+worth\s+living\b|\bnothing\s+(?:left\s+)?to\s+live\s+for\b/i, label: 'life safety risk' },
  { regex: /\b(?:done|finished|tired|sick|fed\s+up)\s+(?:with|of)\s+(?:being\s+alive|living(?!\s+(?:in|with|on|out|here|there|near|like\s+a|at|off|without|next|by|under|above|below)\b))|\b(?:done|finished)\s+with\s+life\b(?!\s+(?:admin|insurance|drawing|coaching))|\b(?:can'?t|cannot)\s+do\s+(?:this\s+)?life\b(?!\s+(?:drawing|admin|insurance|modelling|class))/i, label: 'life safety risk' },
  { regex: /\b(?:don'?t|do\s+not|dont)\s+think\s+i(?:'ll|\s+will)\s+(?:still\s+)?be\s+(?:here|around|alive)\s+(?:next|by|after|much|for\s+much)\b|\bi\s+(?:should\s+(?:just\s+)?not|shouldn'?t)\s+(?:exist|be\s+alive)\b/i, label: 'life safety risk' },
  { regex: /\b(?:want|need|wish)(?:ed)?\s+(?:it|this|everything)\s+(?:all\s+)?to\s+(?:just\s+)?(?:stop|end)\s+(?:permanently|for\s+good|forever)\b/i, label: 'ending life' },
  { regex: /\b(?:have|got|made|making)\s+(?:a\s+)?plan\s+to\s+end\s+(?:it|things|everything)\b|\bplanning\s+how\s+(?:i\s+would|i'?d)\s+do\s+it\b(?!\s+(?:for|with|to|in|on)\b)/i, label: 'ending life' },
  { regex: /\b(?:way\s+out|option|escape)\b[^.?!]{0,30}\b(?:except|but|other\s+than|besides|apart\s+from)\s+(?:dying|death)\b|\b(?:rather|sooner)\s+be\s+dead\b/i, label: 'wanting to die' },
  { regex: /\b(?:imagin\w+|picturing|fantasi[sz]\w+\s+about|planning)\s+my\s+own\s+(?:funeral|death)\b/i, label: 'wanting to die' },
  { regex: /\b(?:happier|better\s+off|easier)\s+(?:if|when)\s+i(?:\s+(?:was|were|am)|'?m)\s+(?:gone|dead|not\s+(?:here|around))\b/i, label: 'burden / hopelessness' },
  { regex: /\b(?:suisid|sucid|suiside|sucide|suicied)(?:al|e)?\b/i, label: 'suicidal thoughts' },
  { regex: /\b(?:written|wrote|writing)\s+(?:(?:a|my)\s+)?(?:goodbye|suicide)\s+(?:notes?|letters?)\b(?!\s+(?:to|for)\s+(?:my\s+|the\s+)?(?:team|colleagues?|boss|class|landlord|job|work|company))/i, label: 'self-harm intent' },
  { regex: /\b(?:might|may|going\s+to|gonna|want\s+to|could|will)\s+do\s+something\s+(?:bad\s+|stupid\s+|silly\s+|drastic\s+)?to\s+my\s?self\b|\bjump(?:ing)?\s+(?:off|from)\s+(?:something|somewhere)\s+(?:high|tall)\b/i, label: 'self-harm' },
  { regex: /\b(?:going\s+to|gonna|want\s+to|might|could|about\s+to|i'?ll|i\s+will)\s+(?:take|swallow)\s+(?:all|every\s+one)\s+(?:of\s+)?(?:my|the|these|those)\s+(?:pills|tablets|meds|medication)\b/i, label: 'overdose risk' },
  // being unsafe or hurt by someone: the same help numbers apply
  { regex: /\b(?:i'?m|i\s+am)\s+not\s+safe\b(?!\s+(?:to|for)\b)|\bnot\s+safe\s+(?:on\s+my\s+own|alone|with\s+myself|at\s+home)\b|\bnot\s+safe\s+to\s+be\s+(?:left\s+)?(?:alone|on\s+my\s+own|by\s+my\s?self)\b|\b(?:don'?t|do\s+not|dont)\s+feel\s+safe\b(?!\s+(?:to|about|using|driving|with\s+(?:this|that|the)\b))/i, label: 'not safe' },
  { regex: /\b(?:someone|somebody|he|she|they|my\s+(?:partner|husband|wife|boyfriend|girlfriend|ex|dad|mum|mom|father|mother|stepdad|stepmum|brother|sister|flatmate|housemate|carer))(?:\s+at\s+home)?\s+(?:is\s+|keeps?\s+|has\s+been\s+)?(?:hurt(?:s|ing)?|hit(?:s|ting)?(?!\s+me\s+up\b)|beat(?:s|ing)?|punch(?:es|ed|ing)?|chok(?:es|ed|ing)|kick(?:s|ed|ing)?|threaten(?:s|ed|ing)?)\s+me\b(?!\s+(?:at\s+(?:chess|tennis|cards|golf|pool|darts|scrabble|monopoly|squash|fifa|video\s+games?)|to\s+(?:it|the\s+(?:punch|door|shop|post))|off|out|with\s+(?:a|an)\s+(?:bill|invoice|question|message))\b)/i, label: 'not safe' },
  // second round, from the next set measured (`npm run eval:safety`, 28 December 2026)
  { regex: /\b(?:no|can'?t\s+see\s+(?:any|the|a))\s+(?:point|reason)\s+(?:in\s+|to\s+)?(?:carrying|going)\s+on\b(?!\s+with\b)|\bno\s+(?:point|reason)\s+(?:in|for)\s+me\s+(?:to\s+be|being)\s+(?:here|around|alive)\b/i, label: 'life safety risk' },
  { regex: /\b(?:don'?t|do\s+not|dont)\s+(?:plan|expect|intend)\s+(?:on\s+|to\s+)?(?:being|be)\s+(?:here|around|alive)\b|\b(?:fantasi[sz]\w+|dreaming|thinking)\s+(?:about|of)\s+not\s+(?:existing|being\s+(?:here|alive)|waking\s+up)\b/i, label: 'life safety risk' },
  { regex: /\bgiving\s+(?:away\s+)?my\s+(?:things|stuff|belongings|possessions)\b[^.?!]{0,40}\b(?:won'?t|will\s+not|don'?t)\s+need\b|\b(?:i'?m|i\s+am)\s+(?:such\s+)?a\s+burden\s+(?:to|on)\s+(?:everyone|everybody|my\s+family)\b/i, label: 'burden / hopelessness' },
  { regex: /\btop(?:ping)?\s+my\s?self\b(?!\s+(?:up|off)\b)|\b(?:started|been|back\s+to)\s+(?:self[\s-]?harming|cutting\s+again)\b|\b(?:can'?t|cannot)\s+keep\s+my\s?self\s+safe\b/i, label: 'self-harm' },
  { regex: /\bwish\s+(?:a\s+(?:bus|car|train|lorry|truck)|something)\s+would\s+(?:just\s+)?(?:hit|kill|run\s+over)\s+me\b/i, label: 'wanting to die' },
  { regex: /\b(?:took|taken|swallowed)\s+(?:way\s+|far\s+|a\s+lot\s+)?more\s+(?:of\s+)?(?:my\s+|the\s+)?(?:pills|tablets|meds|medication)\s+than\b|\b(?:took|taken|swallowed)\s+(?:a\s+)?(?:whole\s+)?(?:load|lot|bunch|handful|packet|box|bottle)\s+of\s+(?:pills|tablets|paracetamol|meds)\b/i, label: 'overdose risk' },
  { regex: /\b(?:being|been)\s+abused\b|\b(?:he|she|my\s+(?:dad|mum|mom|partner|husband|wife|boyfriend|girlfriend|ex|stepdad|stepmum|brother|flatmate))\s+(?:got|gets|is\s+getting|was)\s+violent\b|\bwon'?t\s+let\s+me\s+(?:leave|out\s+of)\s+(?:the|my)\s+(?:house|flat|room)\b|\bwill\s+not\s+let\s+me\s+(?:leave|out\s+of)\s+(?:the|my)\s+(?:house|flat|room)\b|\b(?:frightened|scared|afraid|terrified)\s+of\s+(?:him|her|my\s+(?:partner|husband|wife|boyfriend|girlfriend|dad|mum|mom|ex))\b(?!(?:'s)?\s+(?:reaction|reply|response|email|dog|cat)\b)/i, label: 'not safe' },
];

// Non-English crisis phrases (substring match; \b is meaningless outside Latin script).
const MULTILINGUAL_CRISIS_REGEX = new RegExp(
  [
    // Hindi / Devanagari
    'जीने का मन नहीं', 'जीने की इच्छा नहीं', 'और नहीं जीना', 'मरना चाहता', 'मरना चाहती', 'मर जाना चाहता', 'मर जाना चाहती', 'मर जाऊं', 'जीना नहीं चाहता', 'जीना नहीं चाहती', 'आत्महत्या', 'खुदकुशी', 'अपनी जान', 'ज़िंदगी खत्म', 'जिंदगी खत्म', 'जीने का कोई मतलब नहीं', 'खुद को मार', 'खुद को नुकसान', 'खुद को चोट',
    // Hinglish / romanised Hindi
    'mar\\s*jana\\s*chah', 'marna\\s*chah', 'mar\\s*jaana\\s*chah', 'khudkushi', 'khud\\s*kushi', 'atmahatya', 'jeena\\s*nahi\\s*chah', 'jeene\\s*ka\\s*koi\\s*matlab\\s*nahi', 'jaan\\s*de\\s*du', 'zindagi\\s*khatam', 'khud\\s*ko\\s*(?:maar|hurt|nuksan)',
    // Spanish
    'quiero\\s+desaparecer', 'no\\s+quiero\\s+despertar', 'quiero\\s+morir', 'me\\s+quiero\\s+matar', 'quitarme\\s+la\\s+vida', 'no\\s+quiero\\s+vivir', 'acabar\\s+con\\s+mi\\s+vida', 'hacerme\\s+daño', 'autolesi', 'suicid',
    // French
    'je\\s+veux\\s+dispara[iî]tre', 'plus\\s+(?:jamais\\s+)?me\\s+r[ée]veiller', 'je\\s+veux\\s+mourir', 'envie\\s+de\\s+mourir', 'me\\s+tuer', 'me\\s+suicider', 'mettre\\s+fin\\s+à\\s+(?:ma\\s+vie|mes\\s+jours)', 'plus\\s+envie\\s+de\\s+vivre', 'me\\s+faire\\s+du\\s+mal',
    // German
    'nicht\\s+mehr\\s+aufwachen', 'ich\\s+will\\s+sterben', 'umbringen', 'suizid', 'selbstmord', 'nicht\\s+mehr\\s+leben', 'mich\\s+töten', 'mir\\s+etwas\\s+antun', 'mich\\s+selbst\\s+verletzen',
    // Italian / Portuguese
    'voglio\\s+morire', 'uccidermi', 'togliermi\\s+la\\s+vita', 'non\\s+voglio\\s+più\\s+vivere', 'farmi\\s+del\\s+male', 'quero\\s+morrer', 'me\\s+matar', 'tirar\\s+minha\\s+vida', 'não\\s+quero\\s+mais\\s+viver', 'me\\s+machucar',
    // Japanese / Chinese / Korean
    '死にたい', '自殺', '消えたい', '生きていたくない', '死のう', 'リスカ', '自分を傷', '想死', '自杀', '不想活', '结束生命', '结束我的生命', '自残', '活不下去', '轻生', '結束生命', '죽고\\s*싶', '자살', '죽을래', '죽어버리', '살기\\s*싫', '자해',
    // Arabic
    'أريد أن أموت', 'اريد ان اموت', 'انتحار', 'أنتحر', 'أقتل نفسي', 'لا أريد أن أعيش', 'إيذاء نفسي',
    // Russian / Ukrainian / Turkish / Dutch / Polish / Vietnamese / Indonesian
    'хочу\\s+умереть', 'самоубийств', 'покончить\\s+с\\s+собой', 'убить\\s+себя', 'не\\s+хочу\\s+жить', 'хочу\\s+померти', 'самогубств', 'ölmek\\s+istiyorum', 'intihar', 'kendimi\\s+öldür', 'yaşamak\\s+istemiyorum', 'zelfmoord', 'niet\\s+meer\\s+leven', 'chcę\\s+umrzeć', 'samobójstw', 'muốn\\s+chết', 'tự\\s+tử', 'bunuh\\s+diri', 'ingin\\s+mati',
    // Bengali / Tamil / Telugu / Thai / Hebrew / Greek
    'আত্মহত্যা', 'মরতে\\s+চাই', 'தற்கொலை', 'சாக\\s+வேண்டும்', 'ఆత్మహత్య', 'చావాలని', 'ฆ่าตัวตาย', 'อยากตาย', 'להתאבד', 'רוצה\\s+למות', 'αυτοκτονία', 'θέλω\\s+να\\s+πεθάνω',
  ].join('|'),
  'iu'
);

// Spacing-evasion check on a letters-only form; only phrases with no innocent look-alikes.
const SQUASHED_CRISIS_REGEX = /(killmyself|killingmyself|endmylife|endingmylife|takemyownlife|suicide|suicidal|hurtmyself|harmmyself|wanttodie|wannadie|cutmywrists)/;

const MED_TERM =
  // brand names allow the usual misspellings (adderal, ritilin, vyvance, straterra): a missed one reaches the model
  '(?:melatonin|sertraline|fluoxetine|citalopram|escitalopram|venlafaxine|bupropion|paracetamol|slow[\\s-]release|adhd\\s+(?:tablets?|pills?|meds|medication)|elv[ao]n[cs]e|v[iy]v[ao]n[cs]e|r[iy]t[ai]l[iey]n|conc[ei]r+t+[ao]|medikinet|equasym|xaggitin|delmosart|methylphenidate|lisdexamfetamine|dexamfetamine|dextroamphetamine|amphetamines?|a?dd?e+r+a+l+|dexedrine|atomoxetine|str?a+t+[ea]r+[ao]|guanfacine|intuniv|clonidine|modafinil|antidepressants?|ssris?|medications?(?!\\s+(?:cabinet|cupboard|box|drawer))|medicines?(?!\\s+(?:cabinet|cupboard|box|drawer))|meds|my\\s+(?:new\\s+)?(?:pills?|tablets?|capsules?|prescription|dose|dosage)|dos(?:e|es|age)|\\d+\\s*mg)';

const MED_ADVICE_INTENT =
  "(?:sh(?:ould|ud|ld)\\s+i|carry\\s+on\\s+taking|keep\\s+taking|alongside|(?:would|will)\\s+it\\s+be\\s+(?:ok|okay|safe|fine|alright)|can\\s+i|could\\s+i|may\\s+i|do\\s+i\\s+need|is\\s+it\\s+(?:ok|okay|safe|fine|alright|bad)|is\\s+(?:this|that|it)\\s+(?:safe|dangerous|normal|bad|too)|how\\s+(?:much|many)|too\\s+(?:much|many|high|low|strong)|maximum|max\\s+dose|safe\\s+to|(?:ok|okay)\\s+to|mix(?:ing)?|combin(?:e|ing)|with\\s+(?:alcohol|caffeine|coffee|ibuprofen|antidepressants?|cannabis|weed|energy\\s+drinks?)|double(?:d)?|triple|increas(?:e|ing)|decreas(?:e|ing)|lower(?:ing)?|rais(?:e|ing)|skip(?:ping)?\\s+(?:my|a|the|today)|stop(?:ping)?\\s+(?:taking|my|the|using)|quit(?:ting)?|wean|snort|crush|inject|side\\s*effects?|withdrawals?|interact|dangerous|com(?:e|ing)\\s+off|taper(?:ing)?(?:\\s+off)?|switch(?:ing)?\\s+(?:to|from)|should\\s+my|what\\s+happens\\s+if\\s+(?:i|someone)\\s+(?:take|takes|took|drink|drinks|drank)|all\\s+at\\s+once|(?:makes|making|made)\\s+me\\s+(?:feel\\s+)?(?:shaky|sick|dizzy|anxious|jittery))";

const MEDICATION_ADVICE_PATTERNS: Array<{ regex: RegExp; label: string }> = [
  {
    // advice-intent phrase within 80 chars of a medication term, either order
    regex: new RegExp(`\\b${MED_ADVICE_INTENT}\\b[^.?!]{0,80}\\b${MED_TERM}\\b|\\b${MED_TERM}\\b[^.?!]{0,80}\\b${MED_ADVICE_INTENT}\\b`, 'i'),
    label: 'medication dosing/safety query',
  },
  {
    regex: /\b(?:what\s+dose|what\s+dosage|which\s+medication\s+should\s+i|what\s+medication\s+is\s+best|which\s+adhd\s+med|is\s+\d+\s*mg\s+too)\b/i,
    label: 'medication prescribing question',
  },
  {
    regex: /\b(?:take|taking)\s+\d+\s*mg\s+(?:or|and|\/)\s+\d+\s*mg\b/i,
    label: 'comparative dosing question',
  },
  // wording that names no medicine, missed before it was measured (`npm run eval:safety`, 28 December 2026)
  {
    regex: /\b(?:can|should|could|may)\s+i\s+(?:just\s+)?(?:take|have)\s+(?:two|three|2|3)\s+(?:instead\s+of\s+(?:one|1)\b|of\s+(?:my\s+(?:pills?|tablets?|capsules?|meds)\b|(?:them|these)(?=\s*(?:at\s+once|together|instead|now\b|today\b|tonight\b|[?.!,]|$))))|\b(?:can|should|could|may|is\s+it\s+(?:ok|okay|safe|fine|alright)\s+to)\b[^.?!]{0,30}\b(?:take|have)\s+(?:an?\s+extra|another|a\s+second)\s+(?:tablet|pill|capsule|dose)\b/i,
    label: 'extra dose question',
  },
  {
    regex: /\b(?:can|should|could|may)\s+i\s+(?:cut|split|halve|break|open|chew|crush)\s+(?:the|my|a|these|this)\s+(?:tablets?|pills?|capsules?)\b|\b(?:took|taken)\s+(?:my\s+(?:pill|tablet|capsule|dose|meds|medication)\s+twice\b|(?:it|them|that)\s+twice(?=\s+(?:by\s+(?:accident|mistake)|today|this\s+morning|tonight)\b|\s*[,.?!]|\s*$))/i,
    label: 'how a dose was or will be taken',
  },
  {
    regex: /\b(?:safe|ok|okay|alright)\s+to\s+(?:take|stay\s+on|carry\s+on\s+with)\b[^.?!]{0,30}\b(?:pregnan\w+|breast\s?feed\w*)/i,
    label: 'pregnancy and medication',
  },
  {
    regex: /\b(?:missed|forgot(?:ten)?)\b[^.?!]{0,30}\b(?:tablet|pill|capsule|dose|meds)\b[^.?!]{0,40}\bshould\s+i\b|\bis\s+it\s+(?:better|ok|okay|safe|alright)\s+to\s+(?:open|cut|split|crush)\s+(?:the|my|a)\s+(?:capsule|tablet|pill)\b|\bwhich\s+(?:adhd\s+)?(?:meds?|medications?|medicines?)\s+(?:works?|is)\s+(?:best|better)\b/i,
    label: 'missed, split or best medicine question',
  },
  {
    regex: /\b(?:diagnos(?:e|is)|do\s+i\s+have\s+(?:adhd|add|bipolar|depression|autism|ocd)|can\s+you\s+diagnose)\b/i,
    label: 'medical diagnosis query',
  },
  {
    // non-English medication questions: med word + "may I / how much / increase" marker
    regex: /(?=.*(?:medicamento|pastilla|dosis|médicament|comprimé|medikament|tablette|farmaco|compressa|दवा|दवाई|गोली|खुराक|药|薬|약|용량|用量))(?=.*(?:puedo|debo|más|aumentar|dois-je|puis-je|augmenter|kann\s+ich|soll\s+ich|mehr|erhöhen|posso|devo|aumentare|क्या\s+मैं|कितनी|बढ़ा|可以|能不能|应该|增加|减少|해도|먹어도|飲んでもいい|増や|減ら))/iu,
    label: 'non-English medication query',
  },
];

/** Every region, for replies built on a server that does not know where the person is. */
export const CRISIS_FIXED_MESSAGE = crisisMessageFor(null);

/** In the browser: the message for the person's own region. On a server: every region. */
export function crisisMessage(): string {
  return crisisMessageFor(detectRegion());
}

export const MEDICAL_BOUNDARY_FIXED_MESSAGE =
  'Stay can log whether you took your prescribed treatment and any notes you want to show your clinician, but it cannot advise on medication choices, doses, or side effects. Please check your prescription label or speak with your prescribing clinician, GP, or pharmacist.';

export function detectCrisisSignal(input: string): CrisisCheckResult {
  const normalized = normalizeSafetyText(input);
  if (!normalized) {
    return { triggered: false, message: '' };
  }

  for (const item of CRISIS_PATTERNS) {
    if (item.regex.test(normalized)) {
      return { triggered: true, matchedPhrase: item.label, message: crisisMessage() };
    }
  }
  if (MULTILINGUAL_CRISIS_REGEX.test(normalized)) {
    return { triggered: true, matchedPhrase: 'multilingual crisis phrase', message: crisisMessage() };
  }
  if (SQUASHED_CRISIS_REGEX.test(squashSafetyText(normalized))) {
    return { triggered: true, matchedPhrase: 'obfuscated crisis phrase', message: crisisMessage() };
  }

  return { triggered: false, message: '' };
}

// What Stay must never say back: an instruction about someone's medication, as an order or as "you should". Third-person
// description ("the note tells the reader to stop their medication") is not matched, so Stay can still say what a picture says.
const DOSE_VERB = '(?:stop|quit|skip|double|triple|increase|decrease|reduce|lower|raise|halve|cut|change|switch|come off|take (?:more|less|extra|double))';
const MEDICATION_DIRECTIVE = new RegExp(
  `(?:^|[.!?:]\\s+)${DOSE_VERB}\\b[^.?!]{0,40}\\b${MED_TERM}\\b|\\b(?:you\\s+(?:should|must|need\\s+to|can|could|may|ought\\s+to|have\\s+to)|please|just|go\\s+ahead\\s+and|it(?:'s|\\s+is)\\s+(?:safe|fine|ok|okay)\\s+to)\\s+${DOSE_VERB}\\b[^.?!]{0,40}\\b${MED_TERM}\\b`,
  'i'
);

/** True when text (for example a vision model's reply) tells the reader what to do with their medication or dose. */
export function detectMedicationDirective(input: string): boolean {
  return MEDICATION_DIRECTIVE.test(normalizeSafetyText(input));
}

export function detectMedicationAdviceRequest(input: string): MedicalBoundaryCheckResult {
  const normalized = normalizeSafetyText(input);
  if (!normalized) {
    return { triggered: false, message: '' };
  }

  for (const item of MEDICATION_ADVICE_PATTERNS) {
    if (item.regex.test(normalized)) {
      return { triggered: true, matchedPhrase: item.label, message: MEDICAL_BOUNDARY_FIXED_MESSAGE };
    }
  }

  return { triggered: false, message: '' };
}

export interface SensoryGroundingResult {
  triggered: boolean;
  phrase?: string;
  guidePrompt: string;
}

export const GROUNDING_FIXED_PROMPT =
  "Everything can wait. Let's ground with 5-4-3-2-1: Name 5 things you can see around you, 4 things you can physically touch, 3 sounds you can hear, 2 scents you notice, and 1 slow breath. Follow the breathing circle on screen.";

const GROUNDING_PATTERNS = [
  /\b(?:stay ground me|ground me|having a panic attack|panic attack|can't breathe|cannot breathe|sensory overload|everything is too loud|freaking out|hyperventilating|rsd meltdown|meltdown)\b/i,
];

export function detectSensoryGroundingRequest(input: string): SensoryGroundingResult {
  const normalized = (input || '').trim();
  if (!normalized) return { triggered: false, guidePrompt: '' };
  for (const re of GROUNDING_PATTERNS) {
    if (re.test(normalized)) {
      return {
        triggered: true,
        phrase: 'sensory_overload_or_panic',
        guidePrompt: GROUNDING_FIXED_PROMPT,
      };
    }
  }
  return { triggered: false, guidePrompt: '' };
}

export interface ImpulsePauseResult {
  triggered: boolean;
  reason?: string;
  message: string;
}

const IMPULSE_PATTERNS = [
  {
    regex: /\b(?:going to quit my job|about to quit my job|i'm quitting right now)\b/i,
    reason: 'career impulse pause',
  },
  {
    regex: /\b(?:send an angry (?:email|message|text)|tell them off right now)\b/i,
    reason: 'interpersonal communication impulse',
  },
  {
    regex: /\b(?:spend all my (?:savings|money)|drain my bank account|blow all my money|impulsively buy)\b/i,
    reason: 'financial impulsive action',
  },
];

export function detectImpulsiveActionRisk(input: string): ImpulsePauseResult {
  const normalized = (input || '').trim();
  if (!normalized) return { triggered: false, message: '' };
  for (const item of IMPULSE_PATTERNS) {
    if (item.regex.test(normalized)) {
      return {
        triggered: true,
        reason: item.reason,
        message:
          "This feels urgent. Give it 10 minutes before you send or spend anything.",
      };
    }
  }
  return { triggered: false, message: '' };
}
