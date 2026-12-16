import React, { useState } from 'react';
import {
  View, Text, TextInput, Button, ScrollView,
  StyleSheet, Alert, ActivityIndicator,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { Video, ResizeMode } from 'expo-av';

const BASE = 'https://generativelanguage.googleapis.com';

export default function App() {
  const [apiKey, setApiKey] = useState('');
  const [video, setVideo] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [script, setScript] = useState([]);

  async function pickVideo() {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
    });
    if (!res.canceled) {
      const a = res.assets[0];
      setVideo({ uri: a.uri, mimeType: a.mimeType || 'video/mp4' });
      setScript([]);
    }
  }

  async function uploadToGemini() {
    const info = await FileSystem.getInfoAsync(video.uri);
    const size = info.size;

    const start = await fetch(`${BASE}/upload/v1beta/files?key=${apiKey}`, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(size),
        'X-Goog-Upload-Header-Content-Type': video.mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: 'recap-video' } }),
    });
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!uploadUrl) throw new Error('Upload URL မရပါ။ API key ကို စစ်ပါ');

    const up = await FileSystem.uploadAsync(uploadUrl, video.uri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
    });
    let file = JSON.parse(up.body).file;

    while (file.state === 'PROCESSING') {
      setStatus('Gemini က video ကို ပြင်နေပါတယ်...');
      await new Promise((r) => setTimeout(r, 3000));
      const r = await fetch(`${BASE}/v1beta/${file.name}?key=${apiKey}`);
      file = await r.json();
    }
    if (file.state !== 'ACTIVE') throw new Error('Video processing မအောင်မြင်ပါ');
    return file;
  }

  async function makeScript() {
    if (!apiKey) return Alert.alert('API key ထည့်ပါ');
    if (!video) return Alert.alert('Video ရွေးပါ');

    setBusy(true);
    try {
      setStatus('Video upload တင်နေပါတယ်...');
      const file = await uploadToGemini();

      setStatus('Script ရေးနေပါတယ်...');
      const prompt = `You are a movie recap narrator. Watch this video and write a Burmese recap script.
Return ONLY a JSON array: [{"start": seconds, "end": seconds, "text": "Burmese narration"}]
Segments must not overlap. Narration should fit the time range (about 3 words per second).`;

      const res = await fetch(
        `${BASE}/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { fileData: { mimeType: file.mimeType, fileUri: file.uri } },
                { text: prompt },
              ],
            }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        }
      );
      const data = await res.json();
      if (!data.candidates) throw new Error(JSON.stringify(data));
      const text = data.candidates[0].content.parts[0].text;
      setScript(JSON.parse(text));
      setStatus('ပြီးပါပြီ ✅');
    } catch (e) {
      setStatus('Error: ' + e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <Text style={styles.title}>Movie Recap</Text>

      <Text>Gemini API Key</Text>
      <TextInput
        style={styles.input}
        value={apiKey}
        onChangeText={setApiKey}
        placeholder="AIza..."
        autoCapitalize="none"
        secureTextEntry
      />

      <Button title="🎬 Video ရွေးမယ်" onPress={pickVideo} />

      {video && (
        <Video
          source={{ uri: video.uri }}
          style={styles.video}
          useNativeControls
          resizeMode={ResizeMode.CONTAIN}
        />
      )}

      <View style={{ marginVertical: 12 }}>
        <Button title="✍️ Script ထုတ်မယ်" onPress={makeScript} disabled={busy} />
      </View>

      {busy && <ActivityIndicator size="large" />}
      {!!status && <Text style={styles.status}>{status}</Text>}

      {script.map((s, i) => (
        <View key={i} style={styles.seg}>
          <Text style={styles.time}>{s.start}s → {s.end}s</Text>
          <Text>{s.text}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingTop: 60 },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 12 },
  input: { borderWidth: 1, borderColor: '#999', borderRadius: 6, padding: 8, marginVertical: 8 },
  video: { width: '100%', height: 220, backgroundColor: '#000', marginVertical: 12 },
  status: { marginVertical: 8, color: '#555' },
  seg: { borderWidth: 1, borderColor: '#ddd', borderRadius: 6, padding: 8, marginVertical: 4 },
  time: { fontWeight: 'bold', marginBottom: 4 },
});
