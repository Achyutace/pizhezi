// 全屏看图（仿微信）：黑底，左右滑切换，顶部「← 第几张/共几张」，点图片或按返回键关闭。
// 用法：viewImages(图片地址列表, 从第几张开始)；App 根部挂一个 <ImageViewerHost />。
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { FlatList, Image, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { photo } from './theme';
import { Text } from './ui';

type Req = { uris: string[]; index: number };
let current: Req | null = null;
const listeners = new Set<(r: Req | null) => void>();
const set = (r: Req | null) => { current = r; listeners.forEach(f => f(r)); };

export const viewImages = (uris: string[], index = 0) => { if (uris.length) set({ uris, index: Math.min(Math.max(index, 0), uris.length - 1) }); };

export function ImageViewerHost() {
  const [req, setReq] = useState(current);
  const [at, setAt] = useState(0);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => { listeners.add(setReq); return () => { listeners.delete(setReq); }; }, []);
  useEffect(() => { if (req) setAt(req.index); }, [req]);
  const close = () => set(null);
  return (
    <Modal visible={!!req} transparent={false} animationType="fade" statusBarTranslucent onRequestClose={close}>
      <View style={styles.bg}>
        {req && <FlatList
          data={req.uris} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
          keyExtractor={(u, i) => `${i}-${u}`} initialScrollIndex={req.index}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          onMomentumScrollEnd={e => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => (
            <Pressable onPress={close} style={{ width, height, justifyContent: 'center' }} accessibilityLabel="关闭">
              <Image source={{ uri: item }} style={{ width, height }} resizeMode="contain" />
            </Pressable>
          )}
        />}
        <View style={[styles.bar, { paddingTop: insets.top + 6 }]} pointerEvents="box-none">
          <Pressable onPress={close} hitSlop={12} style={styles.back} accessibilityRole="button" accessibilityLabel="返回">
            <Ionicons name="chevron-back" size={26} color={photo.text} />
          </Pressable>
          {req && req.uris.length > 1 ? <Text style={styles.count}>{at + 1}/{req.uris.length}</Text> : null}
          <View style={styles.back} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bg: { flex: 1, backgroundColor: photo.bg },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingBottom: 10, backgroundColor: photo.bar },
  back: { width: 40, height: 36, justifyContent: 'center' },
  count: { color: photo.text, fontSize: 17, fontFamily: undefined },
});
