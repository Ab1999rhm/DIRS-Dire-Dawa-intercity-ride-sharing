import React, { useEffect, useRef, useState } from 'react';
import { FaCheck, FaGlobe, FaMoon, FaSun } from 'react-icons/fa';
import { useLanguage } from '../../context/LanguageContext';
import { useTheme } from '../../context/ThemeContext';
import './GlobalPreferences.css';

const GlobalPreferences = () => {
  const { language, setLanguage, availableLanguages } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false);
  const languageMenuRef = useRef(null);
  const selectedLanguage = availableLanguages.find(item => item.code === language);

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (!languageMenuRef.current?.contains(event.target)) setLanguageMenuOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setLanguageMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div className="global-preferences">
      <button
        className="global-preferences__button"
        type="button"
        onClick={toggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      >
        {theme === 'dark' ? <FaSun /> : <FaMoon />}
      </button>
      <div className="global-preferences__language" ref={languageMenuRef}>
        <button
          className="global-preferences__button global-preferences__language-trigger"
          type="button"
          onClick={() => setLanguageMenuOpen(open => !open)}
          aria-label={`Change language. Current language: ${selectedLanguage?.name || language}`}
          aria-expanded={languageMenuOpen}
          aria-haspopup="listbox"
        >
          <FaGlobe />
          <span>{selectedLanguage?.name || language}</span>
        </button>
        {languageMenuOpen && (
          <div className="global-preferences__menu" role="listbox" aria-label="Choose language">
            {availableLanguages.map(item => (
              <button
                key={item.code}
                className={`global-preferences__option ${language === item.code ? 'active' : ''}`}
                type="button"
                role="option"
                aria-selected={language === item.code}
                onClick={() => {
                  setLanguage(item.code);
                  setLanguageMenuOpen(false);
                }}
              >
                <span aria-hidden="true">{item.flag}</span>
                <span>{item.name}</span>
                {language === item.code && <FaCheck aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default GlobalPreferences;
