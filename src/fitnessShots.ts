// 健身卡片的照片：从相册 / 相机选好后，转成 JPEG（不缩小，要拿来比较皮肤变化）存进 App 自己的目录（选图返回的是缓存地址，系统会清），
// 手机里留一份；同时逐张传到数据频道，再请 Mac 把它们存进健身文件夹（按日期和部位命名，Mac 拿内容去重，整组重传是安全的）。
import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import type { FitShot } from './data';
import { showDialog } from './dialog';
import { askMac, uploadFile, type Ntfy } from './ntfy';

export type Pic = { part: string; uri: string; /** Mac 已经存好的 */ up?: boolean };

const dir = () => {
  if (!FileSystem.documentDirectory) throw new Error('拿不到 App 的文件目录');
  return `${FileSystem.documentDirectory}fit-shots/`;
};

/** 打开相机拍一张，返回临时地址；取消返回 null；没权限 / 出错抛异常 */
export async function takeOne(): Promise<string | null> {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('没有相机权限，请在系统设置里允许批折子使用相机');
  }
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  return r.canceled ? null : r.assets[0].uri;
}

/** 一张照片和它的拍摄时间；when = null 表示照片里和文件名里都没有时间 */
export type Shot1 = { uri: string; when: Date | null };
const EXIF_TIME = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/; // 照片自带的拍摄信息：2026:12:19 07:32:10
const NAME_TIME = /(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[-_. T]?(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})?/; // 文件名里的时间：IMG_20261219_073210.jpg、2026-12-19 07.32.10.jpg
/** 照片的拍摄时间：先看照片自带的拍摄信息，没有再看文件名；都没有返回 null（调用方改用记录时的时间）。时间不合理（月份 13、还没到的时间）的不算 */
export function photoTime(a: { exif?: Record<string, unknown> | null; fileName?: string | null }): Date | null {
  const ok = (m: RegExpExecArray | null) => {
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(x => Number(x ?? 0));
    const t = new Date(y, mo - 1, d, h, mi, s);
    return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d && t.getHours() === h && t.getMinutes() === mi && t.getTime() <= Date.now() + 86400000 ? t : null;
  };
  for (const k of ['DateTimeOriginal', 'DateTimeDigitized', 'DateTime']) {
    const v = a.exif?.[k];
    const t = typeof v === 'string' ? ok(EXIF_TIME.exec(v)) : null;
    if (t) return t;
  }
  return a.fileName ? ok(NAME_TIME.exec(a.fileName)) : null;
}
/** 拍一张或从相册选一张，带上拍摄时间；取消返回 null */
export async function oneShot(from: 'camera' | 'album'): Promise<Shot1 | null> {
  if (from === 'camera' && Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('没有相机权限，请在系统设置里允许批折子使用相机');
  }
  const opt = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 1, exif: true };
  const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opt) : await ImagePicker.launchImageLibraryAsync(opt);
  if (r.canceled) return null;
  const a = r.assets[0];
  return { uri: a.uri, when: from === 'camera' ? photoTime(a) ?? new Date() : photoTime(a) }; // 刚拍的照片就是现在
}

/** 从相册选最多 max 张，保持用户选的顺序；取消返回 null */
export async function pickMany(max: number): Promise<string[] | null> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, orderedSelection: true, selectionLimit: max, quality: 1 });
  return r.canceled ? null : r.assets.slice(0, max).map(a => a.uri);
}

/** 转成 JPEG（Mac 只收 JPEG；顺带转正方向、去掉定位信息），存进 App 自己的 fit-shots 目录；网页端没有文件目录，返回转好的临时地址 */
export async function keepPics(pics: Pic[]): Promise<Pic[]> {
  const at = Date.now();
  if (Platform.OS !== 'web') await FileSystem.makeDirectoryAsync(dir(), { intermediates: true });
  const kept: Pic[] = [];
  for (const [i, p] of pics.entries()) { // 一张一张转：原图很大，同时解开几张可能把内存撑爆
    const ref = await ImageManipulator.manipulate(p.uri).renderAsync();
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
    ref.release();
    if (Platform.OS === 'web') { kept.push({ part: p.part, uri: out.uri }); continue; }
    const to = `${dir()}${at}-${i}.jpg`;
    await FileSystem.moveAsync({ from: out.uri, to });
    kept.push({ part: p.part, uri: to });
  }
  return kept;
}

/** 删掉不再用的照片文件；只删自己存的那个目录里的 */
export function dropShots(uris: string[]) {
  uris = uris.filter(u => !u.startsWith('data:')); // 多台手机同步来的缩略图是 data: 地址，不是文件，没有可删的
  if (Platform.OS === 'web' || !uris.length) return;
  const bad = uris.filter(u => !u.startsWith(dir()));
  if (bad.length) { showDialog('照片没删', `这些照片不在批折子自己的目录里，没有删：\n${bad.join('\n')}`); return; }
  Promise.all(uris.map(u => FileSystem.deleteAsync(u, { idempotent: true })))
    .catch(e => showDialog('旧照片没删掉', e instanceof Error ? e.message : String(e)));
}

// 正在传的照片组，键 = 第一张的地址（只有字没有照片的饮食记录用 sid）；模块级，离开页面也不丢
const sending = new Set<string>();
/** 一组照片的身份：第一张的地址；只有字没有照片时是 sid */
export const shotId = (shot: FitShot) => shot.pics[0]?.uri ?? shot.sid ?? '';
const keyOf = shotId;
/** 这组照片是不是正在传 */
export const isSending = (shot: FitShot) => sending.has(keyOf(shot));

/** 这组里还要传的：Mac 没存过的原图（多台手机同步来的缩略图是 data: 地址，原图在拍照的那台手机和 Mac 上，不用传） */
export const unsent = (shot: FitShot) => shot.pics.filter(p => !p.up && !p.uri.startsWith('data:'));

/** 把还没传的逐张上传，再请 Mac 存进健身文件夹（饮食带字的话连字一起交给 Mac，存成这一栏的 .txt，空字 = 删掉那个 .txt）；成功才 resolve，失败抛带原因的异常。
 *  返回 kg：体重秤照片时 Mac 读出的公斤数（Mac 读不出会直接报错，照片已存，重试不会重复存）；
 *  meal / mealErr：饮食照片时 Mac 估的这一餐的热量，或没估出来的原因（照片已经存好，不算上传失败）；别的照片都没有 */
export type Meal1 = { kcal: number; food: string };
export type Sent = { kg?: number; meal?: Meal1; mealErr?: string };
const checkMeal = (m: unknown): Meal1 => {
  const o = m as Partial<Meal1> | null;
  if (!o || typeof o.kcal !== 'number' || typeof o.food !== 'string') throw new Error(`Mac 估的热量格式不对：${JSON.stringify(m).slice(0, 80)}`);
  return { kcal: o.kcal, food: o.food };
};
/** 请 Mac 重新估这一天这一餐的热量（看它那边存的这一餐的全部照片） */
export const askCalories = async (n: Ntfy, kind: string, date: string, part: string): Promise<Meal1> =>
  checkMeal((await askMac<{ meal: unknown }>(n, { op: 'calories', kind, date, part }, 150000)).meal);
export async function sendShots(n: Ntfy, shot: FitShot, date: string): Promise<Sent> {
  const key = keyOf(shot);
  if (!key) throw new Error('这组照片是空的');
  const todo = unsent(shot);
  if (!todo.length && !shot.note) throw new Error('这组照片里没有要传的');
  if (sending.has(key)) throw new Error('这组照片正在上传');
  if (Platform.OS === 'web' && todo.length) throw new Error('网页端不能上传照片，请在手机上用批折子上传');
  sending.add(key);
  try {
    const photos: { part: string; url: string; time?: string }[] = [];
    for (let i = 0; i < todo.length; i++) {
      const p = todo[i];
      const up = await uploadFile(n, p.uri, `${shot.kind}-${i + 1}.jpg`, 'img');
      photos.push({ part: p.part, url: up.url, ...(shot.time ? { time: shot.time } : {}) });
    }
    const r = await askMac<{ saved: string[]; kg?: unknown; meal?: unknown; meal_error?: unknown }>(n, { op: 'photos', kind: shot.kind, date, photos, ...(shot.note ? { part: shot.note.part, note: shot.note.text } : {}) }, 180000); // 体重秤照片 Mac 还要看图读数，多等一会儿
    if (!Array.isArray(r.saved) || r.saved.length !== photos.length)
      throw new Error(`Mac 只存好了 ${Array.isArray(r.saved) ? r.saved.length : 0} 张，应该是 ${photos.length} 张`);
    if (r.meal !== undefined) return { meal: checkMeal(r.meal) };
    if (r.meal_error !== undefined) return { mealErr: String(r.meal_error) };
    if (r.kg === undefined) return {};
    if (typeof r.kg !== 'number') throw new Error(`Mac 读出的体重不是数字：${JSON.stringify(r.kg)}`);
    return { kg: r.kg };
  } finally {
    sending.delete(key);
  }
}
