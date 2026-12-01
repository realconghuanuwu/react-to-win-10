import type { CSSProperties } from 'react';
import type { BackgroundFit, BackgroundType, PersonalizationSettings } from '../db/types';

export const DEFAULT_PERSONALIZATION_SETTINGS: PersonalizationSettings = {
  backgroundType: 'picture',
  wallpaper: '/assets/wallpapers/win10-hero.jpg',
  customWallpapers: [],
  backgroundFit: 'fill',
  solidColor: '#0078d7',
  accentColor: '#0078d7',
};

export function getActiveWallpaper(settings: PersonalizationSettings, accountWallpaper?: string | null): string {
  return settings.useAccountWallpaper !== false && accountWallpaper ? accountWallpaper : settings.wallpaper;
}

export function getWallpaperCssProps(
  backgroundType: BackgroundType,
  wallpaper: string,
  backgroundFit: BackgroundFit,
  solidColor: string,
): CSSProperties {
  if (backgroundType === 'solid') {
    return {
      backgroundColor: solidColor,
      backgroundImage: 'none',
    };
  }

  const fitStyles: Record<BackgroundFit, CSSProperties> = {
    fill: { backgroundSize: 'cover', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' },
    fit: { backgroundSize: 'contain', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' },
    stretch: { backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' },
    tile: { backgroundSize: 'auto', backgroundRepeat: 'repeat', backgroundPosition: 'top left' },
    center: { backgroundSize: 'auto', backgroundRepeat: 'no-repeat', backgroundPosition: 'center' },
  };

  return {
    backgroundColor: solidColor,
    backgroundImage: `url("${wallpaper}")`,
    ...fitStyles[backgroundFit],
  };
}
