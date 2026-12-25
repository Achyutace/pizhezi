import { type NativeModule, requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

/**
 * 应用内下载并安装新版 APK（原生在 android/…/pzinstall，流程见 docs/自动更新.md）。
 * 没有这个原生模块的安装包（旧版 / 非安卓）：isSupported 为 false。
 */

export type DownloadProgress = { received: number; total: number };

declare class PzInstallModule extends NativeModule<{ onProgress: (p: DownloadProgress) => void }> {
  canInstall(): boolean;
  openInstallSettings(): void;
  cancelDownload(): void;
  download(url: string, sha256: string, size: number): Promise<void>;
  install(): void;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<PzInstallModule>('PzInstall') : null;

export const isSupported = native !== null;

const need = (): PzInstallModule => {
  if (!native) throw new Error('当前安装包不支持应用内安装更新。');
  return native;
};

/** 系统是否已允许本 App 安装未知应用。 */
export function canInstall(): boolean { return need().canInstall(); }

/** 打开系统「安装未知应用」授权页。 */
export function openInstallSettings(): void { need().openInstallSettings(); }

export function cancelDownload(): void { need().cancelDownload(); }

/** 下载到应用私有目录并校验大小与 SHA-256；失败抛出带原因的错误（文件已删除）。 */
export async function downloadApk(url: string, sha256: string, size: number, onProgress?: (p: DownloadProgress) => void): Promise<void> {
  const mod = need();
  const sub = onProgress ? mod.addListener('onProgress', onProgress) : null;
  try { await mod.download(url, sha256, size); } finally { sub?.remove(); }
}

/** 调起系统安装器（需已 downloadApk 成功）。 */
export function installApk(): void { need().install(); }
