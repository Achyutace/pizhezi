// 仿微信的图片涂鸦：单指画线、选色、撤销，完成后把「图片+笔画」截成新图。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { captureRef } from 'react-native-view-shot';

import { showDialog } from '../dialog';
import { colors, PEN_COLORS, photo, themed } from '../theme';
import { Text } from '../ui';

const STROKE_WIDTH = 4;
const MAX_SIDE = 2560;

type Stroke = { color: string; pts: { x: number; y: number }[] };
type Size = { w: number; h: number };

// 点列转 SVG 路径；只有一个点时补一个同点线段，圆头会画出一个圆点
const toPath = (pts: Stroke['pts']) => {
  if (!pts.length) return '';
  const head = `M${pts[0].x} ${pts[0].y}`;
  if (pts.length === 1) return `${head} L${pts[0].x} ${pts[0].y}`;
  return head + pts.slice(1).map(p => ` L${p.x} ${p.y}`).join('');
};

export function Doodle({ uri, onDone, onCancel }: { uri: string; onDone: (newUri: string) => void; onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  const [natural, setNatural] = useState<Size | null>(null); // 图片原始像素
  const [area, setArea] = useState<Size | null>(null); // 中间可用区域
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cur, setCur] = useState<Stroke | null>(null);
  const [color, setColor] = useState(PEN_COLORS[2]);
  const [saving, setSaving] = useState(false);
  const shotRef = useRef<View>(null);
  const colorRef = useRef(color);
  colorRef.current = color;
  const curRef = useRef<Stroke | null>(null);

  useEffect(() => {
    let alive = true;
    Image.getSize(
      uri,
      (w, h) => { if (alive) setNatural({ w, h }); },
      e => { if (alive) showDialog('读取图片失败', String(e?.message ?? e)); },
    );
    return () => { alive = false; };
  }, [uri]);

  // contain 后的实际显示尺寸
  const shown = useMemo<Size | null>(() => {
    if (!natural || !area) return null;
    const k = Math.min(area.w / natural.w, area.h / natural.h);
    return { w: natural.w * k, h: natural.h * k };
  }, [natural, area]);

  const pan = useMemo(() => {
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    const point = (e: any) => ({ x: clamp(e.nativeEvent.locationX, shownRef.current.w), y: clamp(e.nativeEvent.locationY, shownRef.current.h) });
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: e => {
        curRef.current = { color: colorRef.current, pts: [point(e)] };
        setCur(curRef.current);
      },
      onPanResponderMove: e => {
        if (!curRef.current) return;
        curRef.current = { ...curRef.current, pts: [...curRef.current.pts, point(e)] };
        setCur(curRef.current);
      },
      onPanResponderRelease: () => finish(),
      onPanResponderTerminate: () => finish(),
    });
    function finish() {
      const s = curRef.current;
      curRef.current = null;
      setCur(null);
      if (s) setStrokes(a => [...a, s]);
    }
  }, []);
  const shownRef = useRef<Size>({ w: 0, h: 0 });
  shownRef.current = shown ?? { w: 0, h: 0 };

  const done = async () => {
    if (saving) return;
    if (!strokes.length) { onDone(uri); return; }
    if (!natural || !shotRef.current) return;
    setSaving(true);
    try {
      const k = Math.min(1, MAX_SIDE / Math.max(natural.w, natural.h));
      const out = await captureRef(shotRef, {
        format: 'jpg',
        quality: 0.9,
        result: 'tmpfile',
        width: Math.round(natural.w * k),
        height: Math.round(natural.h * k),
      });
      onDone(out);
    } catch (e: any) {
      showDialog('保存涂鸦失败', String(e?.message ?? e));
      setSaving(false);
    }
  };

  const canUndo = strokes.length > 0 && !saving;
  const all = cur ? [...strokes, cur] : strokes;

  return (
    <View style={st.root}>
      <View style={[st.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={onCancel} hitSlop={10} disabled={saving}>
          <Text style={st.cancel}>取消</Text>
        </Pressable>
        <Pressable onPress={done} disabled={saving} style={[st.done, saving && { opacity: 0.5 }]}>
          <Text style={st.doneText}>完成</Text>
        </Pressable>
      </View>

      <View style={st.mid} onLayout={e => setArea({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {shown && (
          <View ref={shotRef} collapsable={false} style={{ width: shown.w, height: shown.h }}>
            <Image source={{ uri }} style={{ width: shown.w, height: shown.h }} resizeMode="contain" />
            <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
              <Svg width={shown.w} height={shown.h} pointerEvents="none">
                {all.map((s, i) => (
                  <Path key={i} d={toPath(s.pts)} stroke={s.color} strokeWidth={STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                ))}
              </Svg>
            </View>
          </View>
        )}
      </View>

      <View style={[st.bottom, { paddingBottom: insets.bottom + 12 }]}>
        <View style={st.colors}>
          {PEN_COLORS.map(c => (
            <Pressable key={c} onPress={() => setColor(c)} hitSlop={4}>
              {/* 不画描边：外层垫一块底色，黑色笔在黑底上也看得见；选中的外层换亮色并变大 */}
              <View style={[st.dotRing, c === color && st.dotRingOn]}>
                <View style={[st.dot, { backgroundColor: c }, c === color && st.dotOn]} />
              </View>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => setStrokes(a => a.slice(0, -1))} disabled={!canUndo} hitSlop={10}>
          <Ionicons name="arrow-undo" size={26} color={photo.text} style={{ opacity: canUndo ? 1 : 0.3 }} />
        </Pressable>
      </View>
    </View>
  );
}

const st = themed(() => ({
  root: { flex: 1, backgroundColor: photo.bg },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8 },
  cancel: { color: photo.text, fontSize: 16 },
  done: { backgroundColor: colors.primaryDark, borderRadius: 6, paddingHorizontal: 14, paddingVertical: 6 },
  doneText: { color: colors.onStrong, fontSize: 15 },
  mid: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 12 },
  colors: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dotRing: { padding: 2, borderRadius: 16, backgroundColor: photo.cropGrid, alignItems: 'center', justifyContent: 'center' },
  dotRingOn: { padding: 3, backgroundColor: photo.text },
  dot: { width: 22, height: 22, borderRadius: 11 },
  dotOn: { width: 28, height: 28, borderRadius: 14 },
}));
