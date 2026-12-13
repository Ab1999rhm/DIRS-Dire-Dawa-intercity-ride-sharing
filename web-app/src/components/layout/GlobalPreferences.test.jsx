import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import GlobalPreferences from './GlobalPreferences';

const mockSetLanguage = jest.fn();
const mockToggleTheme = jest.fn();

jest.mock('../../context/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en',
    setLanguage: mockSetLanguage,
    availableLanguages: [
      { code: 'en', name: 'English', flag: '🇬🇧' },
      { code: 'am', name: 'አማርኛ', flag: '🇪🇹' }
    ]
  })
}));

jest.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: mockToggleTheme })
}));

describe('GlobalPreferences', () => {
  let container;
  let root;

  beforeEach(() => {
    jest.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  test('exposes theme switching and language selection', async () => {
    await act(async () => {
      root.render(<GlobalPreferences />);
    });

    await act(async () => {
      container.querySelector('[aria-label="Switch to dark theme"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(mockToggleTheme).toHaveBeenCalledTimes(1);

    await act(async () => {
      container.querySelector('[aria-label="Change language. Current language: English"]')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const amharicOption = [...container.querySelectorAll('[role="option"]')]
      .find(option => option.textContent.includes('አማርኛ'));
    expect(amharicOption).toBeTruthy();

    await act(async () => {
      amharicOption.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(mockSetLanguage).toHaveBeenCalledWith('am');
  });
});
