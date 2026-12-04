import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import es from '../../../locales/es.json';
import en from '../../../locales/en.json';

export function initI18n(lang: 'es' | 'en') {
  void i18n.use(initReactI18next).init({
    resources: { es: { translation: es }, en: { translation: en } },
    lng: lang,
    fallbackLng: 'es',
    interpolation: { escapeValue: false },
  });
  document.documentElement.lang = lang;
  return i18n;
}
