// 整页的底：页面色上铺一层很淡的云纹，云纹图和颜色都跟着主题走。主界面和推入的详情页共用。
import type { ReactNode } from 'react';
import { ImageBackground } from 'react-native';

import { CLOUDS_OPACITY, colors, THEMES, useTheme } from './theme';

export function Clouds({ children }: { children: ReactNode }) {
  return <ImageBackground source={THEMES[useTheme()].clouds} resizeMode="cover" style={{ flex: 1, backgroundColor: colors.page }} imageStyle={{ opacity: CLOUDS_OPACITY }}>{children}</ImageBackground>;
}
