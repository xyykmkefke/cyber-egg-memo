export type FontPref = 'small' | 'standard' | 'large';

/** 账簿行密度：std=标准留白 / compact=紧凑（只收行列的垂直留白，不动字号与触屏命中区） */
export type DensityPref = 'std' | 'compact';

/** 动效：auto=跟随系统 prefers-reduced-motion / reduce=强制减少（不管系统偏好） */
export type MotionPref = 'auto' | 'reduce';

export interface Prefs {
  font: FontPref;
  density: DensityPref;
  motion: MotionPref;
}

const KEY = 'cyber-egg-prefs';

const DEFAULTS: Prefs = { font: 'standard', density: 'std', motion: 'auto' };

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const data = JSON.parse(raw) as Partial<Prefs>;
    return {
      font:
        data.font === 'small' || data.font === 'large' || data.font === 'standard'
          ? data.font
          : DEFAULTS.font,
      density: data.density === 'compact' || data.density === 'std' ? data.density : DEFAULTS.density,
      motion: data.motion === 'reduce' || data.motion === 'auto' ? data.motion : DEFAULTS.motion
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function applyPrefs(prefs: Prefs): void {
  const root = document.documentElement;
  root.dataset.font = prefs.font;
  root.dataset.density = prefs.density;
  root.dataset.motion = prefs.motion;
}

export function savePrefs(prefs: Prefs): void {
  applyPrefs(prefs);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // 偏好写入失败不影响使用，只是下次启动回到默认
  }
}
