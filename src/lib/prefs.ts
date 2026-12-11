export type FontPref = 'small' | 'standard' | 'large';

export interface Prefs {
  font: FontPref;
}

const KEY = 'cyber-egg-prefs';

const DEFAULTS: Prefs = { font: 'standard' };

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw) as Partial<Prefs>;
    return {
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
