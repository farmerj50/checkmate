import type { SpaceConfig, SpaceTheme } from './types';

export const themes: Record<
  SpaceTheme,
  {
    name: string;
    description: string;
    background: string;
    second: string;
    accent: string;
    font: SpaceConfig['font'];
  }
> = {
  retro: {
    name: 'Retro',
    description: 'A little internet nostalgia',
    background: '#17112b',
    second: '#382353',
    accent: '#c084fc',
    font: 'mono',
  },
  neon: {
    name: 'Neon',
    description: 'After-hours energy',
    background: '#071b22',
    second: '#20312b',
    accent: '#5eead4',
    font: 'sans',
  },
  scrapbook: {
    name: 'Scrapbook',
    description: 'Collected moments',
    background: '#e7d9bd',
    second: '#f2e7d6',
    accent: '#9a442a',
    font: 'serif',
  },
  minimal: {
    name: 'Minimal',
    description: 'Room to breathe',
    background: '#e8ecef',
    second: '#f7f8fa',
    accent: '#3156a0',
    font: 'sans',
  },
  dark: {
    name: 'Dark',
    description: 'Quietly expressive',
    background: '#11151c',
    second: '#262d3c',
    accent: '#f9a8d4',
    font: 'sans',
  },
  pastel: {
    name: 'Pastel',
    description: 'Soft colors, good company',
    background: '#ecdff5',
    second: '#d8eee5',
    accent: '#76519a',
    font: 'sans',
  },
};
export function applyTheme(config: SpaceConfig, theme: SpaceTheme): SpaceConfig {
  const preset = themes[theme];
  return {
    ...config,
    theme,
    font: preset.font,
    accent: preset.accent,
    background: {
      ...config.background,
      kind: 'gradient',
      color: preset.background,
      secondColor: preset.second,
    },
  };
}
