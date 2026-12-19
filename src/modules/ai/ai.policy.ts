/** Bumped whenever the system prompt or the answer rules change, so answers can be traced. */
export const PROMPT_VERSION = 'health-assistant-v1';

/** PatientConsent.purpose for the AI assistant, and the version of the consent text shown in the app. */
export const AI_CONSENT_PURPOSE = 'AI_ASSISTANT';
export const AI_CONSENT_VERSION = '2026-12-v1';

/** Earlier user/assistant pairs sent as context. Older turns are left out. */
export const HISTORY_TURNS = 4;
/** Passages handed to the model for one answer. */
export const MAX_PASSAGES = 5;
/** A cited quote shorter than this proves nothing and is dropped. */
export const MIN_QUOTE_CHARS = 12;
/** Longest text a patient can send in one message. */
export const MAX_MESSAGE_CHARS = 2000;
/** Target size of a knowledge chunk, in characters. */
export const CHUNK_TARGET_CHARS = 1200;
/** The in-memory search index is rebuilt at least this often, so other instances see approvals. */
export const INDEX_TTL_MS = 60_000;

/** National emergency number in Bangladesh (police, fire, ambulance). */
export const EMERGENCY_NUMBER = '999';
