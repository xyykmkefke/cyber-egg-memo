export type ThemePref = 'system' | 'light' | 'dark';
export type FontPref = 'small' | 'standard' | 'large';

export interface Prefs {
  theme: ThemePref;
  font: FontPref;
}

const KEY = 'cyber-egg-prefs';

const DEFAULTS: Prefs = { theme: 'system', font: 'standard' };

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw) as Partial<Prefs>;
    return {
      theme:
        data.theme === 'light' || data.theme === 'dark' || data.theme === 'system'
          ? data.theme
          : DEFAULTS.theme,
      font:
        data.font === 'small' || data.font === 'large' || data.font === 'standard'
          ? data.font
          : DEFAULTS.font
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function applyPrefs(prefs: Prefs): void {
  const root = document.documentElement;
  if (prefs.theme === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = prefs.theme;
  root.dataset.font = prefs.font;
}

export function savePrefs(prefs: Prefs): void {
  applyPrefs(prefs);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // 偏好写入失败不影响使用，只是下次启动回到默认
  }
}
