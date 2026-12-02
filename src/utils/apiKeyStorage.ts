/**
 * Utility for securely storing and retrieving Gemini API keys in localStorage.
 * Uses reversible obfuscation/encryption to prevent plaintext exposure.
 */

const STORAGE_KEY = 'custom_gemini_key';
const MODEL_STORAGE_KEY = 'custom_gemini_model';
const SALT = 'AI_EXAM_SCHEDULE_SECURE_2026';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const SUPPORTED_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
  'gemini-3.1-pro-preview',
];

function xorCipher(text: string, key: string): string {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    result += String.fromCharCode(text.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return result;
}

/**
 * Encrypts and saves the Gemini API Key to localStorage.
 */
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

/**
 * Retrieves and decrypts the Gemini API Key from localStorage.
 */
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

/**
 * Removes the stored Gemini API Key.
 */
export function clearGeminiApiKey(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Saves preferred Gemini Model
 */
export function saveGeminiModel(model: string): void {
  if (typeof window === 'undefined') return;
  const safeModel = SUPPORTED_GEMINI_MODELS.includes(model) ? model : DEFAULT_GEMINI_MODEL;
  localStorage.setItem(MODEL_STORAGE_KEY, safeModel);
}

/**
 * Retrieves preferred Gemini Model with automatic migration from deprecated models
 */
export function getGeminiModel(): string {
  if (typeof window === 'undefined') return DEFAULT_GEMINI_MODEL;
  const stored = localStorage.getItem(MODEL_STORAGE_KEY);
  if (!stored || !SUPPORTED_GEMINI_MODELS.includes(stored)) {
    localStorage.setItem(MODEL_STORAGE_KEY, DEFAULT_GEMINI_MODEL);
    return DEFAULT_GEMINI_MODEL;
  }
  return stored;
}
