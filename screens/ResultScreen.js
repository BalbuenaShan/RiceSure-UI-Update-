// screens/ResultScreen.js
import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  View, Text, Image, StyleSheet, TouchableOpacity,
  ActivityIndicator, Alert, ScrollView, Share, Modal, Animated, Easing,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { MaterialIcons } from '@expo/vector-icons';
import { ANALYZE_URL } from '../utils/config';
import { useApp } from '../context/AppContext';
import Svg, { G, Path } from 'react-native-svg';

const DEFAULT_COLORS = {
  bg: '#F8F9F8',
  card: '#FFFFFF',
  brand: '#2F6C3F',
  ink: '#101D12',
  inkMuted: '#6A756F',
  line: '#E6EAE7',
  subtle: '#F3F6F4',
  softGreen: '#EFF7F1',
  softWarn: '#FFE9EA',
};
const DEFAULT_T = (k) =>
  ({
    verdict: 'Verdict',
    purity: 'Purity',
    grains: 'Grains',
    detections: 'Detections',
    varietyBreakdown: 'Variety breakdown',
    analyzeImage: 'Analyzing image…',
    reAnalyze: 'Re-Analyze',
    newScan: 'New Scan',
  }[k] ?? k);

/* Helpers */
const RAD = Math.PI / 180;
function pct(v) { return `${Number(v).toFixed(1)}%`; }
function polarToCartesian(cx, cy, r, angle) {
  const a = (angle - 90) * RAD;
  return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
}
function describeArc(cx, cy, r, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`;
}

export default function ResultScreen({ route, navigation }) {
  const app = typeof useApp === 'function' ? useApp() : null;
  const colors = app?.colors ?? DEFAULT_COLORS;
  const t = app?.t ?? DEFAULT_T;
  const insets = useSafeAreaInsets();
  const params = route?.params ?? {};
  const image = params.image ?? null;
  const initialRaw = params.raw ?? null;
  const fallbackPrediction = params.prediction ?? null;

  const [loading, setLoading] = useState(false);
  const [payload, setPayload] = useState(initialRaw);
  const [showOverlay, setShowOverlay] = useState(true);
  const [imgModal, setImgModal] = useState(false);

  // Animations
  const appear = useRef(new Animated.Value(0)).current;         // fade-in

  const overlayUrl = payload?.debug_overlay_url || null;
  const totalAll = Number.isFinite(payload?.total_grains) ? payload.total_grains : 0;
  const counts = payload?.counts_per_class || null;

  const purity = Number.isFinite(payload?.purity_percent) ? payload.purity_percent : null;
  const threshold = Number.isFinite(payload?.threshold) ? payload.threshold : 92;

  const entries = useMemo(() => {
    if (!counts) return [];
    return Object.entries(counts)
      .filter(([, cnt]) => Number(cnt) > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [counts]);
  const detectedTotal = useMemo(
    () => entries.reduce((acc, [, cnt]) => acc + Number(cnt || 0), 0),
    [entries]
  );
  const nothingDetected = detectedTotal === 0;
  const backendVerdict = payload?.verdict || fallbackPrediction || '—';
  const displayVerdict = nothingDetected ? 'NO RESULT' : backendVerdict;
  const attention = !nothingDetected && Number.isFinite(purity) ? purity < threshold : false;
  const dominantVariety = !nothingDetected && entries.length ? entries[0][0] : null;

  const purityArc = useMemo(() => {
  if (!Number.isFinite(purity)) return null;
  const v = Math.max(0, Math.min(100, purity));
  // draw from 0° to v% of 360° (slightly less than 360 to avoid SVG join)
  return describeArc(25, 25, 18, 0, (v / 100) * 359.999);
  }, [purity]);

  useEffect(() => {
    // animate when payload first available or updates
    Animated.parallel([
      Animated.timing(appear, { toValue: 1, duration: 450, useNativeDriver: true, easing: Easing.out(Easing.cubic) }),
    ]).start();
  }, [payload]);

  async function analyzeImage() {
    if (!image) { Alert.alert('No image', 'Please select or capture an image first.'); return; }
    setLoading(true);
    try {
      const filename = image.split('/').pop() || 'photo.jpg';
      const ext = (/\.(\w+)$/.exec(filename)?.[1] || 'jpg').toLowerCase();
      const mimeType = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`;

      const formData = new FormData();
      formData.append('file', { uri: image, name: filename, type: mimeType });

      const res = await fetch(ANALYZE_URL, { method: 'POST', body: formData, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`Server ${res.status}: ${(await res.text()) || 'Request failed'}`);
      setPayload(await res.json());
    } catch (e) {
      Alert.alert('Analyze error', e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }

  async function shareReport() {
    const lines = [
      'RiceSure Analysis',
      displayVerdict ? `• ${t('verdict')}: ${displayVerdict}` : null,
      purity != null ? `• ${t('purity')}: ${pct(purity)}` : null,
      totalAll ? `• ${t('grains')}: ${totalAll}` : null,
      dominantVariety ? `• Dominant: ${dominantVariety}` : null,
    ].filter(Boolean).join('\n');
    try { await Share.share({ message: lines }); }
    catch (e) { Alert.alert('Share failed', String(e?.message || e)); }
  }

  // Pie chart paths (simple)
  const pieColors = ['#2F6C3F', '#4BA55B', '#86C58F', '#B4DDB8', '#D8EFDA', '#7BAFAD', '#C9E6F0'];
  const pie = useMemo(() => {
    if (!entries.length) return [];
    const total = detectedTotal || 1;
    let start = 0;
    return entries.slice(0, 6).map(([label, value], i) => {
      const angle = (value / total) * 360;
      const end = start + angle;
      const d = describeArc(50, 50, 40, start, end);
      start = end;
      return { label, value, d, color: pieColors[i % pieColors.length] };
    });
  }, [entries, detectedTotal]);


  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.bg }]}>
      <StatusBar style="dark" backgroundColor={colors.bg} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={[styles.iconBtn, { backgroundColor: colors.subtle }]} onPress={() => navigation.goBack()}>
          <MaterialIcons name="arrow-back" size={22} color={colors.ink} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.ink }]}>RiceSure</Text>
        <TouchableOpacity style={[styles.iconBtn, { backgroundColor: colors.subtle }]} onPress={shareReport}>
          <MaterialIcons name="share" size={18} color={colors.ink} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 }}>
        {/* Image */}
        <TouchableOpacity
          activeOpacity={0.9}
          onPress={() => setImgModal(true)}
          style={[styles.imageCard, { borderColor: colors.line, backgroundColor: colors.subtle }]}
        >
          {overlayUrl && showOverlay ? (
            <Image source={{ uri: overlayUrl }} style={styles.mainImage} />
          ) : image ? (
            <Image source={{ uri: image }} style={styles.mainImage} />
          ) : (
            <View style={[styles.mainImage, { alignItems: 'center', justifyContent: 'center' }]}>
              <Text style={{ color: colors.inkMuted }}>No image</Text>
            </View>
          )}
          <View style={styles.imageTopBar}>
            <TouchableOpacity
              onPress={() => overlayUrl && setShowOverlay(v => !v)}
              style={[
                styles.toggle,
                { borderColor: colors.line, backgroundColor: '#fff', opacity: overlayUrl ? 1 : 0.5 },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: showOverlay && overlayUrl ? colors.brand : colors.line }]} />
              <Text style={[styles.toggleText, { color: colors.ink }]}>{t('detections')}</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>

        {/* Metrics (animated appear) */}
        <Animated.View style={{ opacity: appear }}>
          <View style={styles.grid}>
            {/* Verdict */}
            <View style={[
              styles.tile,
              {
                backgroundColor: attention ? colors.softWarn : colors.softGreen,
                borderColor: attention ? '#FFD2D5' : '#D6E6DA',
              }
            ]}>
              <View style={styles.tileHeader}>
                <Text style={[styles.tileValue, { color: attention ? '#E33B3B' : '#1E7A3B' }]}>
                  {String(displayVerdict).toUpperCase()}
                </Text>
                <MaterialIcons
                  name={attention ? 'error-outline' : 'verified'}
                  size={16}
                  color={attention ? '#E33B3B' : '#1E7A3B'}
                />
              </View>
              <Text style={[styles.tileLabel, { color: attention ? '#E33B3B' : '#1E7A3B', marginTop: 29}]}>{t('verdict')}</Text>
            </View>

            {/* Purity ring */}
            <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.line }]}>
              <View style={styles.purityRow}>
                {/* Texts on left */}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.tileCaption, { color: colors.inkMuted }]}>
                    Threshold {pct(threshold)}
                  </Text>
                  <Text style={[styles.tileValueBig, { color: colors.ink }]} numberOfLines={1}>
                    {Number.isFinite(purity) ? pct(purity) : '—'}
                  </Text>
                  <Text style={[styles.tileLabel, { color: colors.inkMuted }]}>{t('purity')}</Text>
                </View>

                {/* Small donut on right */}
                <Svg width={40} height={40} viewBox="0 0 50 50" style={{ marginRight: 7 }}>
                  {/* base ring */}
                  <Path
                    d={describeArc(25, 25, 18, 0, 359.999)}
                    fill="none"
                    stroke={colors.subtle}
                    strokeWidth={8}
                    strokeLinecap="butt"
                  />
                  {/* value arc */}
                  {purity && (
                    <Path
                      d={describeArc(25, 25, 18, 0, (Math.min(purity, 100) / 100) * 359.999)}
                      fill="none"
                      stroke={colors.brand}
                      strokeWidth={8}
                      strokeLinecap="round"
                    />
                  )}
                </Svg>
              </View>
            </View>

            {/* Grains */}
            <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.line }]}>
              <View style={styles.tileHeader}>
                <Text style={[styles.tileValueBigSm, { color: colors.ink }]}>
                  {String(totalAll)}
                </Text>
              </View>
              <Text style={[styles.tileLabel, { color: colors.inkMuted, marginTop: 11 }]}>{t('grains')}</Text>
            </View>

            {/* Dominant variety */}
            <View style={[styles.tile, { backgroundColor: colors.card, borderColor: colors.line }]}>
              <View style={styles.tileHeader}>
                <Text style={[styles.tileValue, { color: colors.ink }]} numberOfLines={1}>
                  {dominantVariety ? String(dominantVariety).toUpperCase() : '—'}
                </Text>
                <MaterialIcons name="spa" size={16} color={colors.brand} />
              </View>
              <Text style={[styles.tileLabel, { color: colors.inkMuted, marginTop: 26 }]}>Variety</Text>
            </View>
          </View>
        </Animated.View>

        {/* Variety breakdown + Pie */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.line }]}>
        <Text style={[styles.cardTitle, { color: colors.ink }]}>{t('varietyBreakdown')}</Text>
        <View style={styles.divider} />

        {entries.length ? (
          <View style={styles.pieRow}>
            {/* Pie only */}
            <Svg width={120} height={120} viewBox="0 0 100 100">
              {pie.map((s, idx) => (
                <Path key={idx} d={s.d} fill="none" stroke={s.color} strokeWidth={20} />
              ))}
            </Svg>

            {/* Legend (keep this; remove if you truly want only the pie graphic) */}
            <View style={{ flex: 1 }}>
              {pie.map((s, idx) => (
                <View key={idx} style={styles.legendRow}>
                  <View style={[styles.legendSwatch, { backgroundColor: s.color }]} />
                  <Text style={{ fontWeight: '700', flex: 1, color: colors.ink }}>{s.label}</Text>
                  <Text style={{ color: colors.ink }}>
                    {s.value} ({((s.value / (detectedTotal || 1)) * 100).toFixed(1)}%)
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : (
          <Text style={{ color: colors.inkMuted }}>
            No varieties detected. Try a clearer photo with more grains and even lighting.
          </Text>
        )}
      </View>


        {loading && (
          <View style={{ marginTop: 14, alignItems: 'center' }}>
            <ActivityIndicator size="large" color={colors.brand} />
            <Text style={{ marginTop: 6, color: colors.inkMuted }}>{t('analyzeImage')}</Text>
          </View>
        )}
      </ScrollView>

      {/* Footer actions */}
      <View style={[styles.actionBar, { backgroundColor: colors.card, borderTopColor: colors.line, paddingBottom: Math.max(10, insets.bottom + 8) }]}>
        <TouchableOpacity
          style={[styles.btn, { backgroundColor: colors.brand, flex: 1 }]}
          onPress={analyzeImage}
          disabled={loading}
        >
          <MaterialIcons name="autorenew" size={20} color="#fff" style={{ marginRight: 8 }} />
          <Text style={styles.btnPrimaryText}>{t('reAnalyze')}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.btn, { backgroundColor: '#fff', borderWidth: 1.5, borderColor: colors.line, flex: 1 }]}
          onPress={() => navigation.replace('ImageUpload')}
        >
          <MaterialIcons name="photo-camera" size={20} color={colors.brand} style={{ marginRight: 8 }} />
          <Text style={[styles.btnSecondaryText, { color: colors.brand }]}>{t('newScan')}</Text>
        </TouchableOpacity>
      </View>

      {/* Fullscreen image modal */}
      <Modal visible={imgModal} animationType="fade" transparent onRequestClose={() => setImgModal(false)}>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center' }}>
            <TouchableOpacity style={styles.modalIconBtn} onPress={() => setImgModal(false)}>
              <MaterialIcons name="close" size={22} color="#fff" />
            </TouchableOpacity>
            <View style={{ flex: 1 }} />
            <TouchableOpacity
              onPress={() => overlayUrl && setShowOverlay(v => !v)}
              style={[styles.toggle, { backgroundColor: 'rgba(255,255,255,0.18)', borderColor: 'transparent' }]}
              activeOpacity={overlayUrl ? 0.85 : 1}
            >
              <View style={[styles.dot, { backgroundColor: overlayUrl && showOverlay ? '#fff' : 'rgba(255,255,255,0.5)' }]} />
              <Text style={[styles.toggleText, { color: '#fff' }]}>{t('detections')}</Text>
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            {overlayUrl && showOverlay ? (
              <Image source={{ uri: overlayUrl }} style={{ width: '100%', height: '100%', resizeMode: 'contain' }} />
            ) : image ? (
              <Image source={{ uri: image }} style={{ width: '100%', height: '100%', resizeMode: 'contain' }} />
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* Styles (kept close to your design) */
const styles = StyleSheet.create({
  safe: { flex: 1 },

  header: {
    paddingHorizontal: 16, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontWeight: '900' },

  imageCard: { marginTop: 4, borderRadius: 16, overflow: 'hidden', borderWidth: 1 },
  mainImage: { width: '100%', aspectRatio: 4 / 3 },
  imageTopBar: { position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', justifyContent: 'space-between' },

  toggle: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, paddingVertical: 6, paddingHorizontal: 10, borderWidth: 1 },
  dot: { width: 10, height: 10, borderRadius: 6, marginRight: 8 },
  toggleText: { fontWeight: '800', fontSize: 12 },

  grid: { marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  tile: {
    flexBasis: '48%',
    minHeight: 85,                 // was 110
    marginTop: 10,                  // was 12
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,            // was 12
    justifyContent: 'flex-start',  // keep content together at the top                       // small space between inner elements
  },
  tileHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  tileValue: { fontSize: 17, fontWeight: '900'},
  tileValueBig: { fontSize: 26, fontWeight: '900', marginTop: 2 },
  tileValueBigSm: { fontSize: 30, fontWeight: '900'},
  tileLabel: { fontSize: 13},
  tileCaption: { fontSize: 11, marginTop: 2 },

  card: { borderRadius: 16, borderWidth: 1, padding: 12, marginTop: 10 }, // tighter card
  cardTitle: { fontWeight: '900', fontSize: 16 },
  divider: { height: 1, marginVertical: 6 },

  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 6 },
  rowLabel: { fontSize: 14 },
  rowValue: { fontWeight: '800' },
  barTrack: { width: '100%', height: 8, borderRadius: 6, borderWidth: 1 },
  barFill: { height: '100%', borderRadius: 6 },

  actionBar: {
    position: 'absolute', left: 0, right: 0, bottom: 0,
    borderTopWidth: 1, paddingHorizontal: 16, paddingTop: 10,
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  btn: { height: 48, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  btnPrimaryText: { color: '#fff', fontWeight: '900', fontSize: 15 },
  btnSecondaryText: { fontWeight: '900', fontSize: 15 },

  modalIconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },

  pieRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  legendRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  legendSwatch: { width: 10, height: 10, marginRight: 8, borderRadius: 2 },

  purityRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },

});
