// 仿微信的图片裁剪/旋转界面：黑底 contain 显示图片，叠加可拖动/缩放的裁剪框，底部旋转、还原、完成。
// 旋转时从原图按累计角度生成临时图，裁剪框重置为整图，保证裁剪坐标始终对应当前显示的图。
import Ionicons from '@expo/vector-icons/Ionicons';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, type LayoutChangeEvent, PanResponder, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { showDialog } from '../dialog';
import { colors, photo, themed } from '../theme';
import { Text } from '../ui';

type Box = { x: number; y: number; w: number; h: number };
type Size = { w: number; h: number };
type Corner = 'tl' | 'tr' | 'bl' | 'br';

const MIN = 60; // 裁剪框最小边长
const HIT = 48; // 角把手触控区
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Crop({ uri, onDone, onCancel }: { uri: string; onDone: (newUri: string) => void; onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  const [area, setArea] = useState<Size | null>(null); // 图片可用区域
  const [cur, setCur] = useState(uri); // 当前显示的图（可能是旋转后的临时图）
  const [natural, setNatural] = useState<Size | null>(null); // 当前图原始像素尺寸
  const [angle, setAngle] = useState(0); // 累计逆时针角度
  const [box, setBoxState] = useState<Box | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // 图片显示矩形（相对可用区域）与缩放比
  const disp = useMemo(() => {
    if (!area || !natural) return null;
    const scale = Math.min(area.w / natural.w, area.h / natural.h);
    const w = natural.w * scale, h = natural.h * scale;
    return { x: (area.w - w) / 2, y: (area.h - h) / 2, w, h, scale };
  }, [area, natural]);

  // 手势回调里读最新值，避免闭包过期
  const boxRef = useRef<Box | null>(null);
  const dispRef = useRef(disp);
  dispRef.current = disp;
  const setBox = (b: Box) => { boxRef.current = b; setBoxState(b); };

  // 初次加载原图尺寸；失败要报
  useEffect(() => {
    let dead = false;
    Image.getSize(uri, (w, h) => { if (!dead) setNatural({ w, h }); },
      e => { if (!dead) showDialog('图片加载失败', errMsg(e)); });
    return () => { dead = true; };
  }, [uri]);

  // 图片或区域变化时，裁剪框重置为整图
  useEffect(() => { if (disp) setBox({ x: disp.x, y: disp.y, w: disp.w, h: disp.h }); }, [disp]);

  const run = async (fn: () => Promise<void>, title: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try { await fn(); } catch (e) { showDialog(title, errMsg(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  // 从原图按累计角度生成旋转图
  const applyAngle = (a: number) => run(async () => {
    if (a % 360 === 0) { // 回到原图
      const s = await new Promise<Size>((res, rej) => Image.getSize(uri, (w, h) => res({ w, h }), rej));
      setCur(uri); setNatural(s); setAngle(0);
      return;
    }
    const ref = await ImageManipulator.manipulate(uri).rotate(-a).renderAsync();
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
    setCur(out.uri); setNatural({ w: out.width, h: out.height }); setAngle(a);
  }, '旋转失败');

  const rotate = () => applyAngle((angle + 90) % 360);
  const reset = () => {
    if (angle !== 0) { applyAngle(0); return; }
    if (disp) setBox({ x: disp.x, y: disp.y, w: disp.w, h: disp.h });
  };

  const done = () => run(async () => {
    if (!disp || !natural || !box) throw new Error('图片尚未加载完成');
    const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
    const ox = clamp(Math.round((box.x - disp.x) / disp.scale), 0, natural.w - 1);
    const oy = clamp(Math.round((box.y - disp.y) / disp.scale), 0, natural.h - 1);
    const w = clamp(Math.round(box.w / disp.scale), 1, natural.w - ox);
    const h = clamp(Math.round(box.h / disp.scale), 1, natural.h - oy);
    if (ox === 0 && oy === 0 && w === natural.w && h === natural.h) { onDone(cur); return; } // 未旋转且整图即原图
    const ref = await ImageManipulator.manipulate(cur).crop({ originX: ox, originY: oy, width: w, height: h }).renderAsync();
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
    onDone(out.uri);
  }, '裁剪失败');

  // 手势：移动整个框 + 四角缩放（一次创建，通过 ref 读取最新状态）
  const start = useRef<Box>({ x: 0, y: 0, w: 0, h: 0 });
  const pans = useMemo(() => {
    const make = (onMove: (dx: number, dy: number, s: Box, d: NonNullable<typeof disp>) => Box) => PanResponder.create({
      onStartShouldSetPanResponder: () => !busyRef.current && !!boxRef.current && !!dispRef.current,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => { if (boxRef.current) start.current = { ...boxRef.current }; },
      onPanResponderMove: (_, g) => { const d = dispRef.current; if (d) setBox(onMove(g.dx, g.dy, start.current, d)); },
    });
    const move = make((dx, dy, s, d) => ({
      ...s,
      x: Math.min(Math.max(s.x + dx, d.x), d.x + d.w - s.w),
      y: Math.min(Math.max(s.y + dy, d.y), d.y + d.h - s.h),
    }));
    const corner = (c: Corner) => make((dx, dy, s, d) => {
      const minW = Math.min(MIN, d.w), minH = Math.min(MIN, d.h);
      let l = s.x, t = s.y, r = s.x + s.w, b = s.y + s.h;
      if (c === 'tl' || c === 'bl') l = Math.min(Math.max(s.x + dx, d.x), r - minW);
      else r = Math.max(Math.min(r + dx, d.x + d.w), l + minW);
      if (c === 'tl' || c === 'tr') t = Math.min(Math.max(s.y + dy, d.y), b - minH);
      else b = Math.max(Math.min(b + dy, d.y + d.h), t + minH);
      return { x: l, y: t, w: r - l, h: b - t };
    });
    return { move, tl: corner('tl'), tr: corner('tr'), bl: corner('bl'), br: corner('br') };
  }, []);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setArea(a => (a && a.w === width && a.h === height ? a : { w: width, h: height }));
  }, []);

  return (
    <View style={styles.root}>
      <View style={[styles.top, { paddingTop: insets.top }]}>
        <Pressable onPress={onCancel} hitSlop={10} style={styles.topBtn}>
          <Text style={styles.txt}>取消</Text>
        </Pressable>
      </View>

      <View style={styles.area} onLayout={onLayout}>
        {disp && <Image source={{ uri: cur }} resizeMode="stretch"
          style={{ position: 'absolute', left: disp.x, top: disp.y, width: disp.w, height: disp.h }} />}
        {disp && box && (
          <>
            {/* 框外遮罩：四块 */}
            <View pointerEvents="none" style={[styles.mask, { left: 0, top: 0, right: 0, height: box.y }]} />
            <View pointerEvents="none" style={[styles.mask, { left: 0, top: box.y + box.h, right: 0, bottom: 0 }]} />
            <View pointerEvents="none" style={[styles.mask, { left: 0, top: box.y, width: box.x, height: box.h }]} />
            <View pointerEvents="none" style={[styles.mask, { left: box.x + box.w, top: box.y, right: 0, height: box.h }]} />
            {/* 框：拖动内部移动 */}
            <View {...pans.move.panHandlers} style={[styles.box, { left: box.x, top: box.y, width: box.w, height: box.h }]}>
              <View pointerEvents="none" style={[styles.gridV, { left: '33.333%' }]} />
              <View pointerEvents="none" style={[styles.gridV, { left: '66.666%' }]} />
              <View pointerEvents="none" style={[styles.gridH, { top: '33.333%' }]} />
              <View pointerEvents="none" style={[styles.gridH, { top: '66.666%' }]} />
            </View>
            {/* 四角 L 形把手 */}
            {(['tl', 'tr', 'bl', 'br'] as Corner[]).map(c => {
              const left = c === 'tl' || c === 'bl';
              const top = c === 'tl' || c === 'tr';
              return (
                <View key={c} {...pans[c].panHandlers} style={[styles.hit, {
                  left: (left ? box.x : box.x + box.w) - HIT / 2,
                  top: (top ? box.y : box.y + box.h) - HIT / 2,
                }]}>
                  <View pointerEvents="none" style={[styles.corner, {
                    [left ? 'left' : 'right']: HIT / 2 - 3,
                    [top ? 'top' : 'bottom']: HIT / 2 - 3,
                    [left ? 'borderLeftWidth' : 'borderRightWidth']: 4,
                    [top ? 'borderTopWidth' : 'borderBottomWidth']: 4,
                  }]} />
                </View>
              );
            })}
          </>
        )}
        {!disp && <ActivityIndicator color={photo.text} />}
      </View>

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 12 }]}>
        <Pressable onPress={rotate} disabled={busy} hitSlop={10} style={styles.sideBtn}>
          <Ionicons name="refresh" size={26} color={photo.text} style={styles.flip} />
        </Pressable>
        <Pressable onPress={reset} disabled={busy} hitSlop={10}>
          <Text style={styles.txt}>还原</Text>
        </Pressable>
        <Pressable onPress={done} disabled={busy} style={[styles.ok, busy && { opacity: 0.6 }]}>
          {busy ? <ActivityIndicator color={colors.onStrong} size="small" /> : <Text style={styles.okTxt}>完成</Text>}
        </Pressable>
      </View>
    </View>
  );
}

// 黑底白字是例外（照片要放在纯黑底上看）；「完成」按钮跟主题走，所以用 themed
const styles = themed(() => ({
  root: { flex: 1, backgroundColor: photo.bg },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  topBtn: { paddingHorizontal: 12, paddingVertical: 12 },
  txt: { color: photo.text, fontSize: 16 },
  area: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mask: { position: 'absolute', backgroundColor: photo.cropMask },
  box: { position: 'absolute', borderWidth: 1, borderColor: photo.cropFrame },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: photo.cropGrid },
  gridH: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: photo.cropGrid },
  hit: { position: 'absolute', width: HIT, height: HIT },
  corner: { position: 'absolute', width: 22, height: 22, borderColor: photo.cropFrame },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 12 },
  sideBtn: { width: 64, alignItems: 'flex-start' },
  flip: { transform: [{ scaleX: -1 }] }, // 让图标箭头指向逆时针
  ok: { minWidth: 64, height: 34, borderRadius: 6, backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  okTxt: { color: colors.onStrong, fontSize: 15, fontWeight: '600' },
}));
