/**
 * Utility for securely storing and retrieving Gemini API keys in localStorage.
 * Uses reversible obfuscation/encryption to prevent plaintext exposure.
 */

const STORAGE_KEY = 'custom_gemini_key';
const MODEL_STORAGE_KEY = 'custom_gemini_model';
const MODEL_MIGRATION_KEY = 'custom_gemini_model_migrated_v4';
const SALT = 'AI_EXAM_SCHEDULE_SECURE_2026';

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';

export const SUPPORTED_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
];

function xorCipher(text: string, key: string): string {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += String.fromCharCode(text.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return result;
}

export function saveGeminiApiKey(rawKey: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = (rawKey || '').trim();
  if (!trimmed) {
    localStorage.removeItem(STORAGE_KEY);
    return;
  }
  try {
    const ciphered = xorCipher(trimmed, SALT);
    const encoded = btoa(encodeURIComponent(ciphered));
    localStorage.setItem(STORAGE_KEY, `enc_${encoded}`);
  } catch (err) {
    console.error('Failed to encrypt Gemini API key:', err);
    localStorage.setItem(STORAGE_KEY, `b64_${btoa(trimmed)}`);
  }
}

export function getGeminiApiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return '';

    if (stored.startsWith('enc_')) {
      const b64 = stored.slice(4);
      const ciphered = decodeURIComponent(atob(b64));
      return xorCipher(ciphered, SALT);
    }

    if (stored.startsWith('b64_')) {
      return atob(stored.slice(4));
    }

    if (stored.startsWith('AIzaSy')) {
      saveGeminiApiKey(stored);
      return stored;
    }

    try {
      const decoded = atob(stored);
      if (decoded.startsWith('AIzaSy')) {
        saveGeminiApiKey(decoded);
        return decoded;
      }
    } catch {}

    return stored;
  } catch (err) {
    console.warn('Could not decrypt Gemini API key:', err);
    return '';
  }
}

export function clearGeminiApiKey(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
}

export function saveGeminiModel(model: string): void {
  if (typeof window === 'undefined') return;
  const safeModel = SUPPORTED_GEMINI_MODELS.includes(model) ? model : DEFAULT_GEMINI_MODEL;
  localStorage.setItem(MODEL_STORAGE_KEY, safeModel);
  localStorage.setItem(MODEL_MIGRATION_KEY, '1');
}

export function getGeminiModel(): string {
  if (typeof window === 'undefined') return DEFAULT_GEMINI_MODEL;

  // One-time migration to Gemini 4 Hydrogen for existing browser sessions
  if (!localStorage.getItem(MODEL_MIGRATION_KEY)) {
    localStorage.setItem(MODEL_STORAGE_KEY, DEFAULT_GEMINI_MODEL);
    localStorage.setItem(MODEL_MIGRATION_KEY, '1');
    return DEFAULT_GEMINI_MODEL;
  }

  const stored = localStorage.getItem(MODEL_STORAGE_KEY);
  if (!stored || !SUPPORTED_GEMINI_MODELS.includes(stored)) {
    localStorage.setItem(MODEL_STORAGE_KEY, DEFAULT_GEMINI_MODEL);
    return DEFAULT_GEMINI_MODEL;
  }
  return stored;
}
