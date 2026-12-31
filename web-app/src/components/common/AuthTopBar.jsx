import React, { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { FaHome, FaGlobe, FaSun, FaMoon, FaCar } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';

const AuthTopBar = () => {
  const { t, language, setLanguage, availableLanguages = [] } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [langOpen, setLangOpen] = useState(false);
  const langRef = useRef(null);

  useEffect(() => {
    const onOutside = (e) => {
      if (langRef.current && !langRef.current.contains(e.target)) {
        setLangOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const currentLang = availableLanguages.find(l => l.code === language);

  return (
    <header className="auth-topbar">
      <div className="auth-topbar-left">
        <Link to="/" className="auth-topbar-brand">
          <span className="auth-topbar-logo"><FaCar /></span>
          <span>DIRS</span>
        </Link>
        <Link to="/" className="auth-topbar-pill">
          <FaHome /> <span>{t('auth.navHome')}</span>
        </Link>
      </div>

      <div className="auth-topbar-right">
        <div className="auth-lang-wrap" ref={langRef}>
          <button
            type="button"
            className="auth-topbar-pill"
            onClick={() => setLangOpen(o => !o)}
            aria-label={t('auth.selectLanguage')}
          >
            <FaGlobe />
            <span>{currentLang?.name || (language ? language.toUpperCase() : 'EN')}</span>
          </button>
          {langOpen && availableLanguages.length > 0 && (
            <div className="auth-lang-menu">
              {availableLanguages.map(lang => (
                <button
                  key={lang.code}
                  type="button"
                  className={`auth-lang-item ${language === lang.code ? 'active' : ''}`}
                  onClick={() => {
                    setLanguage?.(lang.code);
                    setLangOpen(false);
                  }}
                >
                  <span>{lang.flag}</span>
                  <span>{lang.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="auth-topbar-pill"
          onClick={toggleTheme}
          aria-label={t('auth.toggleTheme')}
        >
          {theme === 'dark' ? <><FaSun /> <span>{t('auth.themeLight')}</span></> : <><FaMoon /> <span>{t('auth.themeDark')}</span></>}
        </button>
      </div>
    </header>
  );
};

export default AuthTopBar;
