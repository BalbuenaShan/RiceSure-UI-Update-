// screens/ImageUploadScreen.js
import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  Linking,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system/legacy';
import * as Haptics from 'expo-haptics';
import { MaterialIcons } from '@expo/vector-icons';
import { ANALYZE_URL } from '../utils/config';

const COLOR = {
  bg: '#F8F9F8',
  card: '#FFFFFF',
  brand: '#2F6C3F',
  ink: '#101D12',
  inkMuted: '#69756D',
  line: '#E6EAE7',
  subtle: '#F3F6F4',
};

// centralized logo sizes
const LOGO = {
  header: 23,  // header logo size
  overlay: 52, // loading overlay logo size
};

const MAX_BYTES = 10 * 1024 * 1024;
const TARGET_MAX_DIM = 1400;
const UPLOAD_TIMEOUT_MS = 60000;

const getMediaTypes = () =>
  (ImagePicker?.MediaType && ImagePicker.MediaType.Images) ||
  (ImagePicker?.MediaTypeOptions && ImagePicker.MediaTypeOptions.Images);

export default function ImageUploadScreen({ navigation }) {
  const [image, setImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);

  const controllerRef = useRef(null);

  useEffect(() => {
    return () => {
      try { controllerRef.current?.abort?.(); } catch {}
    };
  }, []);

  const withAbortableTimeout = (controller, ms) => {
    const timer = setTimeout(() => {
      try { controller.abort(); } catch {}
    }, ms);
    return () => clearTimeout(timer);
  };

  const compressIfNeeded = async (uri) => {
    try {
      const out = await ImageManipulator.manipulateAsync(
        uri,
        [{ resize: { width: TARGET_MAX_DIM } }],
        { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG }
      );
      return out.uri;
    } catch {
      return uri;
    }
  };

  const ensureUnderSizeLimit = async (uri) => {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) throw new Error('File not found.');
    if (typeof info.size === 'number' && info.size > MAX_BYTES) {
      throw new Error('Image is too large. Please select a smaller image (<10 MB).');
    }
  };

  const sendImageToBackend = async (uri, mimeType, fileName) => {
    if (loading) return;
    setLoading(true);
    setStatus('Preparing image…');

    try {
      const compressedUri = await compressIfNeeded(uri);
      await ensureUnderSizeLimit(compressedUri);

      const filename = fileName || compressedUri.split('/').pop() || 'photo.jpg';
      let type = mimeType || 'image/jpeg';
      if (!mimeType) {
        const match = /\.(\w+)$/.exec(filename);
        const ext = (match?.[1] || 'jpg').toLowerCase();
        type = ext === 'png' ? 'image/png' : 'image/jpeg';
      }
      if (type === 'image/jpg') type = 'image/jpeg';

      const formData = new FormData();
      formData.append('file', { uri: compressedUri, name: filename, type });

      setStatus('Uploading…');

      const controller = new AbortController();
      controllerRef.current = controller;
      const clearTimeoutFn = withAbortableTimeout(controller, UPLOAD_TIMEOUT_MS);

      const res = await fetch(ANALYZE_URL, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      }).finally(clearTimeoutFn);

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Server error: ${res.status} ${text || ''}`);
      }

      setStatus('Analyzing…');
      const data = await res.json();
      const summary = data.message ?? data.prediction ?? 'No result';

      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      navigation.navigate('ResultScreen', {
        image: compressedUri,
        prediction: summary,
        raw: data,
        from: 'upload',
      });
    } catch (e) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const msg = e?.name === 'AbortError'
        ? 'Request timed out (client aborted)'
        : e?.message || String(e);
      Alert.alert('Upload Failed', `${msg}\n\nServer: ${ANALYZE_URL}`);
    } finally {
      setLoading(false);
      setStatus('');
      controllerRef.current = null;
    }
  };

  const ensureCameraPermission = async () => {
    const current = await ImagePicker.getCameraPermissionsAsync();
    if (current.status === 'granted') return true;
    const req = await ImagePicker.requestCameraPermissionsAsync();
    if (req.status === 'granted') return true;

    Alert.alert('Camera blocked', 'Enable camera permission in Settings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
    return false;
  };

  const ensureLibraryPermission = async () => {
    const current = await ImagePicker.getMediaLibraryPermissionsAsync();
    if (current.status === 'granted') return true;
    const req = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (req.status === 'granted') return true;

    Alert.alert('Photos blocked', 'Enable Photos/Media permission in Settings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Open Settings', onPress: () => Linking.openSettings() },
    ]);
    return false;
  };

  const takePhoto = async () => {
    if (loading) return;
    const ok = await ensureCameraPermission();
    if (!ok) return;

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: getMediaTypes(),
      allowsEditing: false,
      quality: 1,
    });

    if (result?.canceled) return;
    const asset = result.assets?.[0];
    if (!asset) return;

    setImage(asset.uri);
    await sendImageToBackend(asset.uri, asset.mimeType, asset.fileName);
  };

  const pickFromGallery = async () => {
    if (loading) return;
    const ok = await ensureLibraryPermission();
    if (!ok) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: getMediaTypes(),
      allowsEditing: false,
      quality: 1,
      selectionLimit: 1,
    });

    if (result?.canceled) return;
    const asset = result.assets?.[0];
    if (!asset) return;

    setImage(asset.uri);
    await sendImageToBackend(asset.uri, asset.mimeType, asset.fileName);
  };

  const handleCancel = () => {
    try { controllerRef.current?.abort?.(); } catch {}
    setLoading(false);
    setStatus('');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="dark" backgroundColor={COLOR.bg} />

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerSide}>
          <Image
            source={require('../assets/RICESURE.png')}
            style={styles.headerLogo}
          />
        </View>

        <Text style={styles.headerTitle}>RiceSure</Text>

        <TouchableOpacity style={styles.iconBtn} onPress={() => setHelpOpen(true)}>
          <MaterialIcons name="help-outline" size={22} color={COLOR.ink} />
        </TouchableOpacity>
      </View>

      {/* Main content */}
      <ScrollView contentContainerStyle={styles.container} pointerEvents={loading ? 'none' : 'auto'}>
        <View style={styles.card}>
          <Text style={styles.title}>Upload for Analysis</Text>
          <Text style={styles.subtitle}>
            Use a plain background and good lighting for best results.
          </Text>

          {image ? (
            <View style={styles.previewWrap}>
              <Image source={{ uri: image }} style={styles.preview} />
              <TouchableOpacity onPress={() => setImage(null)} style={styles.previewClose}>
                <MaterialIcons name="close" size={20} color="#fff" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.dropzone}>
              <MaterialIcons name="image" size={48} color={COLOR.inkMuted} />
              <Text style={styles.dropHint}>No image selected</Text>
              <Text style={styles.dropSub}>Tap a button below to capture or pick a photo.</Text>
            </View>
          )}

          <View style={{ marginTop: 16 }}>
            <ButtonPrimary
              label={loading ? 'Working…' : 'Take Photo'}
              icon="add-a-photo"
              onPress={takePhoto}
              disabled={loading}
            />
            <ButtonOutline
              label="Upload Image"
              icon="add-photo-alternate"
              onPress={pickFromGallery}
              disabled={loading}
            />
          </View>
        </View>
      </ScrollView>

      {/* Loading overlay */}
      {loading && (
        <View style={styles.loadingOverlay} pointerEvents="auto">
          <View style={styles.loadingCard}>
            <Image
              source={require('../assets/RICESURE.png')}
              style={{
                width: LOGO.overlay,
                height: LOGO.overlay,
                resizeMode: 'contain',
                tintColor: COLOR.brand,
                marginBottom: 12,
              }}
            />
            <Text style={styles.loadingTitle}>{status || 'Analyzing image…'}</Text>
            <ActivityIndicator size="large" color={COLOR.brand} style={{ marginTop: 14 }} />
            <TouchableOpacity style={styles.cancelBtn} onPress={handleCancel}>
              <MaterialIcons name="close" size={18} color={COLOR.brand} style={{ marginRight: 6 }} />
              <Text style={styles.cancelTxt}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Help / Tips Modal */}
      <Modal visible={helpOpen} transparent animationType="fade" onRequestClose={() => setHelpOpen(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.helpCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <MaterialIcons name="tips-and-updates" size={20} color={COLOR.brand} style={{ marginRight: 6 }} />
              <Text style={styles.helpTitle}>Better Rice Photos</Text>
            </View>

            <View className="tipRow" style={styles.tipRow}>
              <MaterialIcons name="wb-sunny" size={16} color={COLOR.inkMuted} style={{ marginRight: 8 }} />
              <Text style={styles.helpText}>Bright, even lighting. Avoid harsh shadows and glare.</Text>
            </View>
            <View style={styles.tipRow}>
              <MaterialIcons name="center-focus-weak" size={16} color={COLOR.inkMuted} style={{ marginRight: 8 }} />
              <Text style={styles.helpText}>Fill the frame with grains on a flat, plain background.</Text>
            </View>
            <View style={styles.tipRow}>
              <MaterialIcons name="grid-on" size={16} color={COLOR.inkMuted} style={{ marginRight: 8 }} />
              <Text style={styles.helpText}>Keep grains centered & level; avoid perspective tilt.</Text>
            </View>
            <View style={styles.tipRow}>
              <MaterialIcons name="motion-photos-off" size={16} color={COLOR.inkMuted} style={{ marginRight: 8 }} />
              <Text style={styles.helpText}>Hold still or place phone on a stable surface.</Text>
            </View>
            <View style={styles.tipRow}>
              <MaterialIcons name="add" size={16} color={COLOR.inkMuted} style={{ marginRight: 8 }} />
              <Text style={styles.helpText}>Aim for 20–40 grains visible for a stronger result.</Text>
            </View>

            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: 14 }}>
              <TouchableOpacity onPress={() => setHelpOpen(false)} style={styles.helpClose}>
                <Text style={styles.helpCloseText}>Got it</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* Buttons */
function ButtonPrimary({ label, icon, onPress, disabled }) {
  return (
    <TouchableOpacity
      style={[styles.btn, styles.btnPrimary, disabled && styles.btnDisabled]}
      onPress={onPress}
      disabled={disabled}
    >
      <View style={styles.btnContent}>
        <MaterialIcons name={icon} size={20} color="#fff" style={{ marginRight: 8 }} />
        <Text style={styles.btnPrimaryText}>{label}</Text>
      </View>
    </TouchableOpacity>
  );
}
function ButtonOutline({ label, icon, onPress, disabled }) {
  return (
    <TouchableOpacity
      style={[styles.btn, styles.btnOutline, disabled && styles.btnDisabled]}
      onPress={onPress}
      disabled={disabled}
    >
      <View style={styles.btnContent}>
        <MaterialIcons name={icon} size={20} color={COLOR.brand} style={{ marginRight: 8 }} />
        <Text style={styles.btnOutlineText}>{label}</Text>
      </View>
    </TouchableOpacity>
  );
}

/* Styles */
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLOR.bg },

  header: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerSide: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLOR.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerLogo: {
    width: LOGO.header,
    height: LOGO.header,
    tintColor: COLOR.brand,
    resizeMode: 'contain',
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLOR.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: COLOR.ink },

  container: { padding: 20 },

  card: {
    backgroundColor: COLOR.card,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: COLOR.line,
    marginBottom: 24,
    marginTop: 24,
  },

  title: { fontSize: 20, fontWeight: '700', color: COLOR.ink, textAlign: 'center' },
  subtitle: { fontSize: 14, color: COLOR.inkMuted, marginTop: 6, textAlign: 'center' },

  // Preview
  previewWrap: {
    position: 'relative',
    width: '100%',
    height: 220,
    marginVertical: 16,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: COLOR.subtle,
  },
  preview: { width: '100%', height: '100%' },
  previewClose: {
    position: 'absolute',
    top: 10,
    left: 10,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.6)',
  },

  dropzone: {
    width: '100%',
    minHeight: 220,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLOR.line,
    backgroundColor: COLOR.subtle,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    marginVertical: 16,
  },
  dropHint: { color: COLOR.inkMuted, fontSize: 13, marginTop: 6 },
  dropSub: { color: COLOR.inkMuted, fontSize: 12, marginTop: 2 },

  btn: {
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  btnContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  btnPrimary: { backgroundColor: COLOR.brand },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  btnOutline: { borderWidth: 2, borderColor: COLOR.brand, backgroundColor: '#fff' },
  btnOutlineText: { color: COLOR.brand, fontWeight: '700', fontSize: 15 },
  btnDisabled: { opacity: 0.55 },

  /* Loading overlay */
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(16, 29, 18, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingCard: {
    width: '84%',
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingVertical: 24,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderColor: COLOR.line,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  loadingTitle: { fontSize: 16, fontWeight: '700', color: COLOR.ink },

  cancelBtn: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLOR.brand,
    backgroundColor: '#fff',
  },
  cancelTxt: { color: COLOR.brand, fontWeight: '700', fontSize: 14 },

  /* Help modal */
  modalOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  helpCard: {
    width: '100%',
    backgroundColor: '#ffffffff',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: COLOR.line,
  },
  helpTitle: { color: COLOR.ink, fontWeight: '800', fontSize: 16 },
  tipRow: { flexDirection: 'row', alignItems: 'center', marginTop: 6 },
  helpText: { color: COLOR.inkMuted, fontSize: 13, flex: 1 },
  helpClose: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1.5,
    borderColor: COLOR.brand,
    backgroundColor: '#fff',
  },
  helpCloseText: { color: COLOR.brand, fontWeight: '800' },
});
