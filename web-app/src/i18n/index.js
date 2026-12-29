import translations from './translations.json';

let currentLanguage = localStorage.getItem('language') || 'en';

export const setLanguage = (lang) => {
  currentLanguage = lang;
  localStorage.setItem('language', lang);
};

export const getLanguage = () => currentLanguage;

const lookupKey = (lang, key) => {
  const keys = key.split('.');
  let value = translations[lang];

  for (const k of keys) {
    if (value && value[k]) {
      value = value[k];
    } else {
      return undefined;
    }
  }

  return value;
};

export const t = (key, params = {}) => {
  let value = lookupKey(currentLanguage, key);

  if (value === undefined && currentLanguage !== 'en') {
    value = lookupKey('en', key);
  }

  if (value === undefined) {
    return key;
  }

  if (typeof value === 'string') {
    return Object.entries(params).reduce(
      (str, [param, val]) => str.replace(`{{${param}}}`, val),
      value
    );
  }

  return value;
};

const normalizeDbKey = (raw) => String(raw || '')
  .trim()
  .toLowerCase()
  .replace(/,.*$/, '')
  .replace(/[^a-z0-9]+/g, '_')
  .replace(/^_+|_+$/g, '');

export const translateCity = (cityName) => {
  if (!cityName) return '';
  const key = normalizeDbKey(cityName);
  const translated = lookupKey(currentLanguage, `db.cities.${key}`);
  if (translated) return translated;
  return cityName;
};

export const translateVehicleType = (vehicleType) => {
  if (!vehicleType) return '';
  const key = normalizeDbKey(vehicleType);
  const translated = lookupKey(currentLanguage, `db.vehicles.${key}`);
  if (translated) return translated;
  const fallback = lookupKey('en', `db.vehicles.${key}`);
  if (fallback) return fallback;
  return String(vehicleType).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

export const translateStatus = (status) => {
  if (!status) return '';
  const key = normalizeDbKey(status);
  const translated = lookupKey(currentLanguage, `db.statuses.${key}`);
  if (translated) return translated;
  const fallback = lookupKey('en', `db.statuses.${key}`);
  if (fallback) return fallback;
  return String(status).replace(/_/g, ' ');
};

export const localizeField = (value, fallback = '') => {
  if (value == null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    return value[currentLanguage] || value.en || Object.values(value).find((v) => typeof v === 'string') || fallback;
  }
  return String(value);
};

export const getAvailableLanguages = () => [
  { code: 'en', name: 'English', flag: '🇬🇧' },
  { code: 'am', name: 'አማርኛ', flag: '🇪🇹' },
  { code: 'om', name: 'Afaan Oromoo', flag: '🇪🇹' },
  { code: 'so', name: 'Af Soomaali', flag: '🇸🇴' }
];
