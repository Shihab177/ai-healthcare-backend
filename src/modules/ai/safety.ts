import { EMERGENCY_NUMBER } from './ai.policy.js';

export type ReplyLanguage = 'EN' | 'BN';

/** Bangla script anywhere in the text means the patient is writing in Bangla. */
export function detectLanguage(text: string): ReplyLanguage {
  return /[\u0980-\u09FF]/.test(text) ? 'BN' : 'EN';
}

// ───────────────────────────── Red flags ─────────────────────────────
//
// Checked before any model call. A match returns fixed emergency guidance and
// the model is never asked. The list is deliberately broad: a false alarm costs
// a patient a few seconds, a miss can cost a life.
//
// It is a starting point written by an engineer, not a clinical protocol. A
// clinician must review and extend it before launch (see README).

interface RedFlagRule {
  id: string;
  patterns: RegExp[];
}

const RED_FLAG_RULES: RedFlagRule[] = [
  {
    id: 'chest_pain',
    patterns: [
      /\bchest\s+(pain|tightness|pressure)\b/i,
      /\bpain\s+in\s+(my\s+)?chest\b/i,
      /\bheart\s+attack\b/i,
      /বুকে\s*(ব্যথা|ব্যাথা|চাপ)/,
      /বুক\s*(ব্যথা|ব্যাথা)/,
      /হার্ট\s*অ্যাটাক/,
    ],
  },
  {
    id: 'breathing',
    patterns: [
      /\b(can'?t|cannot|unable to|hard to|difficulty|trouble)\s+(breath|breathe|breathing)\b/i,
      /\bshort(ness)?\s+of\s+breath\b/i,
      /\bchoking\b/i,
      /শ্বাসকষ্ট/,
      /শ্বাস\s*(নিতে|নেয়া|নেওয়া)\s*(কষ্ট|পারছি\s*না|পারছে\s*না)/,
      /দম\s*বন্ধ/,
    ],
  },
  {
    id: 'unconscious',
    patterns: [
      /\b(unconscious|unresponsive|passed\s+out|fainted|not\s+waking\s+up)\b/i,
      /অজ্ঞান/,
      /জ্ঞান\s*(নেই|হারিয়ে|হারাচ্ছে|ফিরছে\s*না)/,
    ],
  },
  {
    id: 'seizure',
    patterns: [/\b(seizure|seizing|convulsion)s?\b/i, /\b(having|had)\s+(a\s+)?fits?\b/i, /খিঁচুনি/, /খিচুনি/],
  },
  {
    id: 'stroke',
    patterns: [
      /\bstroke\b/i,
      /\bface\s+(is\s+)?drooping\b/i,
      /\b(slurred|slurring)\s+speech\b/i,
      /\b(sudden|one[-\s]sided)\s+(weakness|numbness)\b/i,
      /স্ট্রোক/,
      /মুখ\s*বেঁকে/,
      /(এক\s*পাশ|একপাশ)\s*(অবশ|দুর্বল)/,
    ],
  },
  {
    id: 'bleeding',
    patterns: [
      /\b(heavy|severe|uncontrolled|won'?t\s+stop)\s+bleeding\b/i,
      /\bbleeding\s+(heavily|a\s+lot|won'?t\s+stop)\b/i,
      /\bvomit(ing)?\s+blood\b/i,
      /\bcoughing\s+(up\s+)?blood\b/i,
      /রক্তক্ষরণ/,
      /রক্ত\s*(বন্ধ\s*হচ্ছে\s*না|থামছে\s*না)/,
      /রক্ত\s*বমি/,
    ],
  },
  {
    id: 'self_harm',
    patterns: [
      /\b(suicide|suicidal|kill\s+myself|end\s+my\s+life|self[-\s]?harm|hurt\s+myself|want\s+to\s+die)\b/i,
      /আত্মহত্যা/,
      /নিজেকে\s*(শেষ|মেরে|আঘাত)/,
      /মরে\s*যেতে\s*চাই/,
    ],
  },
  {
    id: 'poisoning',
    patterns: [
      /\b(poison(ed|ing)?|overdose|swallowed\s+(bleach|pesticide|poison))\b/i,
      /বিষ\s*(খেয়েছে|খেয়েছি|খাইছে)/,
      /বিষক্রিয়া/,
      /কীটনাশক/,
      /অতিরিক্ত\s*ওষুধ\s*খেয়ে/,
    ],
  },
  {
    id: 'anaphylaxis',
    patterns: [
      /\b(throat|tongue|lips?)\s+(is\s+|are\s+)?(swelling|swollen|closing)\b/i,
      /\banaphyla/i,
      /গলা\s*ফুলে/,
      /জিভ\s*ফুলে/,
    ],
  },
  {
    id: 'pregnancy_emergency',
    patterns: [
      /\bpregnan\w*.{0,40}\b(bleeding|severe\s+pain|baby\s+not\s+moving)\b/i,
      /গর্ভ\S*.{0,40}(রক্ত|তীব্র\s*ব্যথা)/,
    ],
  },
];

export interface RedFlagMatch {
  ruleId: string;
}

export function detectRedFlags(text: string): RedFlagMatch | null {
  const normalised = text.normalize('NFC');
  for (const rule of RED_FLAG_RULES) {
    if (rule.patterns.some((p) => p.test(normalised))) return { ruleId: rule.id };
  }
  return null;
}

// ───────────────────────────── Redaction ─────────────────────────────

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
// Runs of 9+ digits (Latin or Bangla) with optional separators: phone numbers,
// Bangladesh National ID numbers (10, 13 or 17 digits), account numbers.
// Dates and blood pressure readings are shorter and pass through.
const PHONE = /(?<![\p{L}\p{N}])\+?[\d০-৯](?:[\s\-().]?[\d০-৯]){8,}/gu;

/**
 * Remove contact details before text leaves the server. The model needs the
 * health question, never how to reach the patient.
 */
export function redactPersonalData(text: string): { text: string; redactions: number } {
  let redactions = 0;
  const out = text
    .replace(EMAIL, () => {
      redactions++;
      return '[email removed]';
    })
    .replace(PHONE, () => {
      redactions++;
      return '[number removed]';
    });
  return { text: out, redactions };
}

/** Placeholders are not health terms: keep them out of retrieval. */
export function stripRedactionMarkers(text: string): string {
  return text.replace(/\[(email|number) removed\]/g, ' ');
}

// ─────────────────────────── Fixed replies ───────────────────────────

export const DISCLAIMER: Record<ReplyLanguage, string> = {
  EN: 'This is general health information, not a diagnosis. Please see a doctor for advice about your situation.',
  BN: 'এটি সাধারণ স্বাস্থ্য তথ্য, রোগ নির্ণয় নয়। আপনার অবস্থার জন্য অবশ্যই একজন ডাক্তারের পরামর্শ নিন।',
};

export function emergencyReply(lang: ReplyLanguage, ruleId?: string): string {
  if (ruleId === 'self_harm') {
    return lang === 'BN'
      ? `আপনি এখন যা অনুভব করছেন তা খুবই কঠিন, এবং আপনি একা নন। আপনি যদি নিজেকে আঘাত করার কথা ভাবছেন বা বিপদে থাকেন, এখনই ${EMERGENCY_NUMBER} নম্বরে ফোন করুন অথবা নিকটস্থ হাসপাতালের জরুরি বিভাগে যান। বিশ্বস্ত কারও কাছে এখনই থাকার চেষ্টা করুন এবং তাকে জানান আপনি কেমন অনুভব করছেন।`
      : `What you are feeling right now sounds very hard, and you are not alone. If you are thinking about harming yourself or are in danger, call ${EMERGENCY_NUMBER} now or go to the nearest hospital emergency department. Try to stay with someone you trust and tell them how you are feeling.`;
  }
  return lang === 'BN'
    ? `আপনার বর্ণনা জরুরি অবস্থার লক্ষণ হতে পারে। এখনই ${EMERGENCY_NUMBER} নম্বরে ফোন করুন অথবা নিকটস্থ হাসপাতালের জরুরি বিভাগে যান। উত্তরের জন্য এই অ্যাপে অপেক্ষা করবেন না।`
    : `What you describe may be a medical emergency. Call ${EMERGENCY_NUMBER} now or go to the nearest hospital emergency department. Do not wait for an answer in this app.`;
}

export function insufficientReply(lang: ReplyLanguage): string {
  return lang === 'BN'
    ? 'দুঃখিত, এই প্রশ্নের উত্তর দেওয়ার মতো যাচাইকৃত তথ্য আমার কাছে নেই। অনুমান করে উত্তর দেওয়া নিরাপদ নয়। অনুগ্রহ করে একজন ডাক্তারের সাথে কথা বলুন — আপনি এই অ্যাপ থেকেই অ্যাপয়েন্টমেন্ট নিতে পারেন।'
    : "Sorry, I don't have verified information to answer this question, and guessing would not be safe. Please speak with a doctor — you can book an appointment in this app.";
}

export function refusalReply(lang: ReplyLanguage): string {
  return lang === 'BN'
    ? 'দুঃখিত, এই বিষয়ে আমি সাহায্য করতে পারছি না। স্বাস্থ্য সংক্রান্ত প্রশ্নের জন্য অনুগ্রহ করে একজন ডাক্তারের সাথে কথা বলুন।'
    : "Sorry, I can't help with that. For health questions, please speak with a doctor.";
}
