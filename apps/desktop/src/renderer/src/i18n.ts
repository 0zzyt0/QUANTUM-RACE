import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import es from '@locales/es.json';
import en from '@locales/en.json';

export const LANGUAGES = ['es', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem('qr.lang');
    if (saved === 'es' || saved === 'en') return saved;
  } catch {
    /* storage unavailable */
  }
  return 'es'; // owner decision: Spanish UI by default
}

void i18n.use(initReactI18next).init({
  resources: { es: { translation: es }, en: { translation: en } },
  lng: initialLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React already escapes
});

/** Tell the main process which language to use for native confirmation dialogs. */
export function syncLanguageToMain(lang: Language) {
  void window.quantum.invoke('app.setLanguage', { lang });
}

export function setLanguage(lang: Language) {
  void i18n.changeLanguage(lang);
  syncLanguageToMain(lang);
  document.documentElement.lang = lang;
  try {
    localStorage.setItem('qr.lang', lang);
  } catch {
    /* ignore */
  }
}

export default i18n;
