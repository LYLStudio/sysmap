import {
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components';

const primary = '#0F766E';

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '');
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function mix(color: [number, number, number], target: number, amount: number): string {
  const channels = color.map((channel) => Math.round(channel + (target - channel) * amount));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

function makeBrandRamp(): BrandVariants {
  const base = hexToRgb(primary);
  const stops = Array.from({ length: 16 }, (_, index) => {
    if (index < 7) return mix(base, 255, (7 - index) / 8);
    if (index === 7) return primary;
    return mix(base, 0, (index - 7) / 9);
  });
  return Object.fromEntries(
    stops.map((color, index) => [(index + 1) * 10, color]),
  ) as BrandVariants;
}

export const brandRamp = makeBrandRamp();
const typography = { fontFamilyBase: '"IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif' };

export const lightTheme: Theme = { ...createLightTheme(brandRamp), ...typography };
export const darkTheme: Theme = { ...createDarkTheme(brandRamp), ...typography };
