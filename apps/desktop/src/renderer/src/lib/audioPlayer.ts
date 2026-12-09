import {
  AUDIO_CUES,
  AudioFrameGate,
  type AudioFrame,
  audioGain,
  cueBus,
  musicDucking,
  DEFAULT_AUDIO_SETTINGS,
  type AudioCue,
  type AudioSettings,
} from '@quantum-race/shared';

import { api } from './api';

const ASSET_DB = 'qr.audio.assets.v1';
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const STORAGE_TIMEOUT = 1200;

function deadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function assetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ASSET_DB, 1);
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('Audio storage open timed out'));
    }, STORAGE_TIMEOUT);
    request.onupgradeneeded = () => request.result.createObjectStore('sounds');
    request.onsuccess = () => {
      clearTimeout(timer);
      if (expired) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Audio storage unavailable'));
    };
    request.onblocked = () => {
      clearTimeout(timer);
      expired = true;
      reject(new Error('Audio storage blocked'));
    };
  });
}

async function assetOperation<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await assetDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('sounds', mode);
      const request = action(tx.objectStore('sounds'));
      const timer = setTimeout(() => {
        try {
          tx.abort();
        } catch {
          /* completed */
        }
        reject(new Error('Audio storage transaction timed out'));
      }, STORAGE_TIMEOUT);
      tx.oncomplete = () => {
        clearTimeout(timer);
        resolve(request.result);
      };
      tx.onabort = () => {
        clearTimeout(timer);
        reject(new Error('Audio storage failed'));
      };
      tx.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Audio storage failed'));
      };
    });
  } finally {
    db.close();
  }
}

interface SoundAsset {
  name: string;
  bytes: ArrayBuffer;
}

let assetRevision = 0;
const MAX_DECODED_BYTES = 64 * 1024 * 1024;

async function validateSound(file: File): Promise<SoundAsset> {
  if (file.size < 1 || file.size > MAX_AUDIO_BYTES) throw new Error('Invalid audio size');
  if (!/\.(mp3|wav|ogg)$/i.test(file.name)) throw new Error('Unsupported audio format');
  const bytes = await file.arrayBuffer();
  const context = new AudioContext();
  try {
    const decoded = await deadline(
      context.decodeAudioData(bytes.slice(0)),
      5000,
      'Audio import decode timed out',
    );
    if (decoded.duration > 600 || decoded.numberOfChannels > 2 || decoded.duration <= 0) {
      throw new Error('Unsupported audio duration or channels');
    }
  } finally {
    await context.close();
  }
  return { name: file.name.slice(0, 160), bytes };
}

export async function importSound(cue: AudioCue, file: File): Promise<void> {
  if (!AUDIO_CUES.includes(cue)) throw new Error('Invalid audio cue');
  const asset = await validateSound(file);
  await assetOperation('readwrite', (store) => store.put(asset, cue));
  assetRevision++;
}

const MAX_PACK_BYTES = 100 * 1024 * 1024;

/** Portable, local-only bundle. Includes assignments, not account or mixer data. */
export async function exportSoundPack(): Promise<void> {
  const entries: { cue: AudioCue; name: string; data: string }[] = [];
  let total = 0;
  for (const cue of AUDIO_CUES) {
    const asset = (await assetOperation('readonly', (store) => store.get(cue))) as
      SoundAsset | undefined;
    if (!asset) continue;
    total += asset.bytes.byteLength;
    if (total > MAX_PACK_BYTES) throw new Error('Sound pack exceeds 100 MB');
    const bytes = new Uint8Array(asset.bytes);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    entries.push({ cue, name: asset.name, data: btoa(binary) });
  }
  const blob = new Blob([JSON.stringify({ version: 1, entries })], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'quantum-race-sounds.qraudio.json';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Validate every entry before atomically merging assignments. */
export async function importSoundPack(file: File): Promise<void> {
  if (file.size > Math.ceil(MAX_PACK_BYTES * 1.4) + 65536) {
    throw new Error('Sound pack too large');
  }
  const pack = JSON.parse(await file.text()) as {
    version?: unknown;
    entries?: unknown;
  };
  if (
    pack?.version !== 1 ||
    !Array.isArray(pack.entries) ||
    pack.entries.length > AUDIO_CUES.length
  ) {
    throw new Error('Invalid sound pack');
  }
  const assets = new Map<AudioCue, SoundAsset>();
  let total = 0;
  for (const entry of pack.entries) {
    if (
      !entry ||
      !AUDIO_CUES.includes(entry.cue) ||
      assets.has(entry.cue) ||
      typeof entry.name !== 'string' ||
      entry.name.length > 160 ||
      typeof entry.data !== 'string' ||
      entry.data.length > Math.ceil(MAX_AUDIO_BYTES / 3) * 4
    ) {
      throw new Error('Invalid sound pack entry');
    }
    const binary = atob(entry.data);
    total += binary.length;
    if (total > MAX_PACK_BYTES) throw new Error('Sound pack exceeds 100 MB');
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const asset = await validateSound(new File([bytes], entry.name));
    assets.set(entry.cue, asset);
  }
  if (!assets.size) return;
  await assetOperation('readwrite', (store) => {
    let last: IDBRequest | undefined;
    for (const [cue, asset] of assets) last = store.put(asset, cue);
    return last!;
  });
  assetRevision++;
}

const LIBRARY_PREFIX = 'library:';
const MAX_LIBRARIES = 10;

interface SoundLibrary {
  name: string;
  assets: [AudioCue, SoundAsset][];
}

export async function listSoundLibraries(): Promise<string[]> {
  const keys = await assetOperation('readonly', (store) => store.getAllKeys());
  return keys
    .filter((key): key is string => typeof key === 'string' && key.startsWith(LIBRARY_PREFIX))
    .map((key) => key.slice(LIBRARY_PREFIX.length))
    .sort();
}

export async function saveSoundLibrary(name: string): Promise<void> {
  const clean = name.trim();
  if (!clean || clean.length > 60) throw new Error('Invalid library name');
  const names = await listSoundLibraries();
  if (!names.includes(clean) && names.length >= MAX_LIBRARIES) {
    throw new Error('Maximum 10 sound libraries');
  }
  const assets: SoundLibrary['assets'] = [];
  let total = 0;
  for (const cue of AUDIO_CUES) {
    const asset = (await assetOperation('readonly', (store) => store.get(cue))) as
      SoundAsset | undefined;
    if (!asset) continue;
    total += asset.bytes.byteLength;
    if (total > MAX_PACK_BYTES) throw new Error('Sound library exceeds 100 MB');
    assets.push([cue, asset]);
  }
  await assetOperation('readwrite', (store) =>
    store.put({ name: clean, assets }, LIBRARY_PREFIX + clean),
  );
}

export async function loadSoundLibrary(name: string): Promise<void> {
  const library = (await assetOperation('readonly', (store) =>
    store.get(LIBRARY_PREFIX + name),
  )) as SoundLibrary | undefined;
  if (!library) throw new Error('Sound library not found');
  // Replace only active cue assignments; keep other saved libraries intact.
  await assetOperation('readwrite', (store) => {
    let last: IDBRequest | undefined;
    for (const cue of AUDIO_CUES) last = store.delete(cue);
    for (const [cue, asset] of library.assets) last = store.put(asset, cue);
    return last!;
  });
  assetRevision++;
}

export async function deleteSoundLibrary(name: string): Promise<void> {
  await assetOperation('readwrite', (store) => store.delete(LIBRARY_PREFIX + name));
}

export async function removeSound(cue: AudioCue): Promise<void> {
  await assetOperation('readwrite', (store) => store.delete(cue));
  assetRevision++;
}

export async function soundName(cue: AudioCue): Promise<string | null> {
  const asset = (await assetOperation('readonly', (store) => store.get(cue))) as
    SoundAsset | undefined;
  return asset?.name ?? null;
}

const STORAGE = 'qr.audio.settings.v1';
const clamp = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value)))
    : fallback;

export function loadAudioSettings(): AudioSettings {
  try {
    return normalizeAudioSettings(JSON.parse(localStorage.getItem(STORAGE) ?? 'null'));
  } catch {
    return structuredClone(DEFAULT_AUDIO_SETTINGS);
  }
}

function normalizeAudioSettings(value: unknown): AudioSettings {
  const d = structuredClone(DEFAULT_AUDIO_SETTINGS);
  try {
    const raw = value as Partial<AudioSettings> | null;
    if (!raw) return d;
    d.master = clamp(raw.master, d.master);
    d.muted = raw.muted === true;
    d.duckNova = raw.duckNova !== false;
    d.duckNovaLevel = clamp(raw.duckNovaLevel, 25);
    if (raw.route === 'desktop' || raw.route === 'obs') d.route = raw.route;
    d.cueLevels = {};
    d.cueMuted = {};
    for (const cue of AUDIO_CUES) {
      d.cueLevels[cue] = clamp(raw.cueLevels?.[cue], 100);
      d.cueMuted[cue] = raw.cueMuted?.[cue] === true;
    }
    d.fadeMs = 0;
    if (typeof raw.fadeMs === 'number' && Number.isFinite(raw.fadeMs)) {
      d.fadeMs = Math.max(0, Math.min(1000, raw.fadeMs));
    }
    if (typeof raw.outputDevice === 'string') d.outputDevice = raw.outputDevice;
    for (const k of Object.keys(d.buses) as Array<keyof AudioSettings['buses']>) {
      d.buses[k] = clamp(raw.buses?.[k], d.buses[k]);
    }
    for (const k of Object.keys(d.modules) as Array<keyof AudioSettings['modules']>) {
      d.modules[k] = clamp(raw.modules?.[k], d.modules[k]);
    }
  } catch {
    // Invalid settings or unavailable local storage: safe defaults.
  }
  return d;
}

const PROFILE_STORAGE = 'qr.audio.profiles.v1';

export interface MixerProfile {
  name: string;
  settings: AudioSettings;
}

export function loadMixerProfiles(): MixerProfile[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(PROFILE_STORAGE) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.slice(0, 30).flatMap((entry) => {
      if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) return [];
      return [{ name: entry.name.slice(0, 60), settings: normalizeAudioSettings(entry.settings) }];
    });
  } catch {
    return [];
  }
}

export function saveMixerProfiles(profiles: MixerProfile[]): void {
  if (profiles.length > 30) throw new Error('Maximum 30 mixer profiles');
  localStorage.setItem(PROFILE_STORAGE, JSON.stringify(profiles));
}

export function saveAudioSettings(settings: AudioSettings): void {
  localStorage.setItem(STORAGE, JSON.stringify(settings));
  liveAudio.reset();
}

// QR-020: a bounded portable audio archive, separate from the SQLite backup.
// Binary assets are stored as Blob parts, without base64 expansion or giant IPC messages.
const AUDIO_ARCHIVE_LIMIT = 256 * 1024 * 1024;
const AUDIO_ARCHIVE_MAGIC = 'QRAUDIO2';
type ArchiveAsset = { cue: AudioCue; name: string; size: number; sha256: string };
type ArchiveGroup = { name: string | null; entries: ArchiveAsset[] };

function portableSettings(value: unknown): AudioSettings {
  const settings = normalizeAudioSettings(value);
  delete settings.outputDevice;
  return settings;
}

async function audioHash(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function exportAudioArchive(): Promise<void> {
  const revision = assetRevision;
  const keys = await listSoundLibraries();
  const groups: ArchiveGroup[] = [];
  const parts: BlobPart[] = [];
  let total = 0;
  const addGroup = async (name: string | null, assets: [AudioCue, SoundAsset][]) => {
    const entries: ArchiveAsset[] = [];
    let size = 0;
    for (const [cue, asset] of assets) {
      if (!AUDIO_CUES.includes(cue) || !(asset.bytes instanceof ArrayBuffer)) {
        throw new Error('Invalid stored audio asset');
      }
      size += asset.bytes.byteLength;
      total += asset.bytes.byteLength;
      if (size > MAX_PACK_BYTES || total > AUDIO_ARCHIVE_LIMIT) {
        throw new Error('Audio archive exceeds supported size');
      }
      entries.push({
        cue,
        name: asset.name,
        size: asset.bytes.byteLength,
        sha256: await audioHash(asset.bytes),
      });
      parts.push(asset.bytes);
    }
    groups.push({ name, entries });
  };
  const active: [AudioCue, SoundAsset][] = [];
  for (const cue of AUDIO_CUES) {
    const asset = (await assetOperation('readonly', (store) => store.get(cue))) as
      | SoundAsset
      | undefined;
    if (asset) active.push([cue, asset]);
  }
  await addGroup(null, active);
  for (const name of keys) {
    const library = (await assetOperation('readonly', (store) =>
      store.get(LIBRARY_PREFIX + name),
    )) as SoundLibrary | undefined;
    if (!library) throw new Error('Audio library changed during export');
    await addGroup(name, library.assets);
  }
  if (revision !== assetRevision) throw new Error('Audio assignments changed during export');
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 2,
      groups,
      settings: portableSettings(loadAudioSettings()),
      profiles: loadMixerProfiles().map((p) => ({
        name: p.name,
        settings: portableSettings(p.settings),
      })),
    }),
  );
  if (header.length > 1024 * 1024) throw new Error('Audio manifest too large');
  const prefix = new Uint8Array(12);
  prefix.set(new TextEncoder().encode(AUDIO_ARCHIVE_MAGIC));
  new DataView(prefix.buffer).setUint32(8, header.length, true);
  const blob = new Blob([prefix, header, ...parts], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = 'quantum-play-audio.qraudio';
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Validate all assets before mutation, then replace the audio store in one transaction. */
export async function importAudioArchive(file: File): Promise<void> {
  if (file.size < 12 || file.size > AUDIO_ARCHIVE_LIMIT + 1024 * 1024 + 12) {
    throw new Error('Invalid audio archive size');
  }
  const prefix = await file.slice(0, 12).arrayBuffer();
  if (new TextDecoder().decode(prefix.slice(0, 8)) !== AUDIO_ARCHIVE_MAGIC) {
    throw new Error('Invalid audio archive signature');
  }
  const length = new DataView(prefix).getUint32(8, true);
  if (!length || length > 1024 * 1024 || 12 + length > file.size) {
    throw new Error('Invalid audio archive manifest');
  }
  const manifest = JSON.parse(await file.slice(12, 12 + length).text()) as {
    version: number;
    groups: ArchiveGroup[];
    settings: unknown;
    profiles: MixerProfile[];
  };
  if (
    manifest.version !== 2 ||
    !Array.isArray(manifest.groups) ||
    !manifest.groups.length ||
    manifest.groups.length > MAX_LIBRARIES + 1 ||
    !Array.isArray(manifest.profiles) ||
    manifest.profiles.length > 30
  ) {
    throw new Error('Invalid audio archive manifest');
  }
  const records = new Map<string, SoundAsset | SoundLibrary>();
  const names = new Set<string | null>();
  let offset = 12 + length;
  for (const group of manifest.groups) {
    if (
      !group ||
      (group.name !== null &&
        (typeof group.name !== 'string' || !group.name.trim() || group.name.length > 60)) ||
      names.has(group.name) ||
      !Array.isArray(group.entries) ||
      group.entries.length > AUDIO_CUES.length
    ) {
      throw new Error('Invalid audio archive group');
    }
    names.add(group.name);
    const assets: [AudioCue, SoundAsset][] = [];
    const cues = new Set<AudioCue>();
    let total = 0;
    for (const entry of group.entries) {
      if (
        !entry ||
        !AUDIO_CUES.includes(entry.cue) ||
        cues.has(entry.cue) ||
        typeof entry.name !== 'string' ||
        entry.name.length > 160 ||
        !Number.isInteger(entry.size) ||
        entry.size < 1 ||
        entry.size > MAX_AUDIO_BYTES ||
        offset + entry.size > file.size ||
        !/^[a-f0-9]{64}$/.test(entry.sha256)
      ) {
        throw new Error('Invalid audio archive entry');
      }
      total += entry.size;
      if (total > MAX_PACK_BYTES) throw new Error('Audio group exceeds supported size');
      const bytes = await file.slice(offset, offset + entry.size).arrayBuffer();
      offset += entry.size;
      if ((await audioHash(bytes)) !== entry.sha256) throw new Error('Audio checksum mismatch');
      const asset = await validateSound(new File([bytes], entry.name));
      cues.add(entry.cue);
      assets.push([entry.cue, asset]);
      if (group.name === null) records.set(entry.cue, asset);
    }
    if (group.name !== null) {
      records.set(LIBRARY_PREFIX + group.name, { name: group.name, assets });
    }
  }
  if (!names.has(null) || offset !== file.size) throw new Error('Incomplete audio archive');
  const profileNames = new Set<string>();
  const profiles = manifest.profiles.map((profile) => {
    if (
      !profile ||
      typeof profile.name !== 'string' ||
      !profile.name.trim() ||
      profile.name.length > 60 ||
      profileNames.has(profile.name)
    ) {
      throw new Error('Invalid audio profile');
    }
    profileNames.add(profile.name);
    return { name: profile.name, settings: portableSettings(profile.settings) };
  });
  const settings = portableSettings(manifest.settings);
  settings.muted = loadAudioSettings().muted;
  const oldSettings = localStorage.getItem(STORAGE);
  const oldProfiles = localStorage.getItem(PROFILE_STORAGE);
  // A restore deliberately leaves playback disabled until explicitly enabled.
  liveAudio.disable();
  audioPreview.stop();
  try {
    localStorage.setItem(STORAGE, JSON.stringify(settings));
    saveMixerProfiles(profiles);
    const db = await assetDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('sounds', 'readwrite');
        const timer = setTimeout(() => {
          try {
            tx.abort();
          } catch {
            // Already completed.
          }
        }, 60_000);
        tx.oncomplete = () => {
          clearTimeout(timer);
          resolve();
        };
        tx.onabort = () => {
          clearTimeout(timer);
          reject(new Error('Audio archive transaction failed'));
        };
        const store = tx.objectStore('sounds');
        store.clear();
        for (const [key, record] of records) store.put(record, key);
      });
    } finally {
      db.close();
    }
  } catch (error) {
    if (oldSettings === null) localStorage.removeItem(STORAGE);
    else localStorage.setItem(STORAGE, oldSettings);
    if (oldProfiles === null) localStorage.removeItem(PROFILE_STORAGE);
    else localStorage.setItem(PROFILE_STORAGE, oldProfiles);
    throw error;
  }
  assetRevision++;
  liveAudio.reset();
}

/** Original synthesized test tones, no third-party soundtrack or external URLs.
 * Preview only: no game event or economic action is triggered by this player.
 */
class PreviewPlayer {
  private context: AudioContext | null = null;
  private music: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private samples = new Float32Array(1024);
  private lastError = '';
  private duck = 1;
  private active = new Map<AudioScheduledSourceNode, { envelope: GainNode; music: boolean }>();
  private generation = 0;
  private outputDevice = '';
  private cacheRevision = -1;
  private buffers = new Map<AudioCue, AudioBuffer | null>();
  private pending = new Map<AudioCue, Promise<AudioBuffer | null>>();
  private bufferBytes = 0;

  private async bufferFor(context: AudioContext, cue: AudioCue): Promise<AudioBuffer | null> {
    if (this.cacheRevision !== assetRevision) {
      this.cacheRevision = assetRevision;
      this.buffers.clear();
      this.pending.clear();
      this.bufferBytes = 0;
    }
    if (this.buffers.has(cue)) return this.buffers.get(cue) ?? null;
    const existing = this.pending.get(cue);
    if (existing) return existing;
    const revision = this.cacheRevision;
    const task = this.decodeCue(context, cue).then((buffer) => {
      if (revision !== assetRevision || revision !== this.cacheRevision) return null;
      const size = buffer ? buffer.length * buffer.numberOfChannels * 4 : 0;
      if (size <= MAX_DECODED_BYTES) {
        while (this.bufferBytes + size > MAX_DECODED_BYTES && this.buffers.size) {
          const oldest = this.buffers.keys().next().value!;
          const removed = this.buffers.get(oldest);
          if (removed) this.bufferBytes -= removed.length * removed.numberOfChannels * 4;
          this.buffers.delete(oldest);
        }
        this.buffers.set(cue, buffer);
        this.bufferBytes += size;
      }
      return buffer;
    });
    this.pending.set(cue, task);
    try {
      return await task;
    } finally {
      if (this.pending.get(cue) === task) this.pending.delete(cue);
    }
  }

  private async decodeCue(context: AudioContext, cue: AudioCue): Promise<AudioBuffer | null> {
    const asset = (await assetOperation('readonly', (store) => store.get(cue))) as
      SoundAsset | undefined;
    if (!asset || asset.bytes.byteLength > MAX_AUDIO_BYTES) return null;
    return deadline(context.decodeAudioData(asset.bytes.slice(0)), 5000, 'Audio decode timed out');
  }

  async preload(): Promise<void> {
    const context = this.context;
    if (!context) return;
    const revision = assetRevision;
    for (const cue of AUDIO_CUES) {
      if (revision !== assetRevision || context.state !== 'running') return;
      await this.bufferFor(context, cue).catch((error) => {
        console.warn('QR audio preload failed', cue, error);
      });
    }
  }

  private async configureOutput(context: AudioContext, device = ''): Promise<void> {
    if (device === this.outputDevice) return;
    const output = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!output.setSinkId) throw new Error('Audio output selection is unavailable');
    await deadline(output.setSinkId(device), 2500, 'Audio output selection timed out');
    this.outputDevice = device;
  }

  private destination(context: AudioContext, cue: AudioCue): AudioNode {
    if (!this.analyser) {
      this.analyser = context.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(context.destination);
    }
    if (cueBus(cue) !== 'music') return this.analyser;
    if (!this.music) {
      this.music = context.createGain();
      this.music.gain.value = this.duck;
      this.music.connect(this.analyser);
    }
    return this.music;
  }

  diagnostics() {
    let peak = 0;
    let rms = 0;
    if (this.analyser && this.context?.state === 'running') {
      this.analyser.getFloatTimeDomainData(this.samples);
      for (const sample of this.samples) {
        peak = Math.max(peak, Math.abs(sample));
        rms += sample * sample;
      }
      rms = Math.sqrt(rms / this.samples.length);
    }
    return {
      state: this.context?.state ?? 'not started',
      sampleRate: this.context?.sampleRate ?? 0,
      activeSources: this.active.size,
      cachedBytes: this.bufferBytes,
      peak,
      rms,
      duck: this.duck,
      lastError: this.lastError,
    };
  }

  setDuck(value: number): void {
    if (this.duck === value) return;
    this.duck = value;
    if (this.music && this.context) {
      this.music.gain.setTargetAtTime(value, this.context.currentTime, 0.12);
    }
  }

  async unlock(): Promise<void> {
    const context = (this.context ??= new AudioContext());
    await deadline(context.resume(), 2500, 'AudioContext resume timed out');
    if (context.state !== 'running') throw new Error('Audio unavailable');
  }

  stop(): void {
    this.generation++;
    for (const [source] of this.active) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.active.clear();
  }

  stopMusic(fadeMs: number): void {
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    const fade = Math.max(0, Math.min(1000, fadeMs)) / 1000;
    for (const [source, entry] of this.active) {
      if (!entry.music) continue;
      try {
        entry.envelope.gain.cancelAndHoldAtTime(now);
        entry.envelope.gain.linearRampToValueAtTime(0, now + fade);
        source.stop(now + fade);
      } catch {
        try {
          source.stop();
        } catch {
          /* Already ended. */
        }
      }
    }
  }

  async play(
    cue: AudioCue,
    settings: AudioSettings,
    replace = true,
    builtInOnly = false,
  ): Promise<void> {
    if (replace) this.stop();
    if (this.active.size >= 24) return;
    const generation = this.generation;
    if (!AUDIO_CUES.includes(cue)) return;
    // Manual preview is explicitly local regardless of the future live route.
    const gain = audioGain({ ...settings, route: 'desktop' }, cue, 'desktop');
    if (gain === 0) {
      if (replace) throw new Error('Audio volume is zero or muted');
      return;
    }
    const context = (this.context ??= new AudioContext());
    await deadline(context.resume(), 2500, 'AudioContext resume timed out');
    if (generation !== this.generation) return;
    if (context.state !== 'running') throw new Error('Audio unavailable');
    await this.configureOutput(context, settings.outputDevice);
    if (generation !== this.generation) return;
    const buffer = builtInOnly
      ? null
      : await this.bufferFor(context, cue).catch((error) => {
          this.lastError = error instanceof Error ? error.message : String(error);
          console.warn('QR audio decode failed', cue, error);
          return null;
        });
    if (generation !== this.generation) return;
    if (buffer) {
      const source = context.createBufferSource();
      const envelope = context.createGain();
      source.buffer = buffer;
      source.loop = !replace && cueBus(cue) === 'music';
      const fade = Math.min((settings.fadeMs ?? 0) / 1000, buffer.duration / 2);
      const start = context.currentTime;
      const level = gain * 0.6;
      envelope.gain.setValueAtTime(fade > 0 ? 0 : level, start);
      if (fade > 0) {
        envelope.gain.linearRampToValueAtTime(level, start + fade);
        if (!source.loop) {
          envelope.gain.setValueAtTime(level, start + buffer.duration - fade);
          envelope.gain.linearRampToValueAtTime(0, start + buffer.duration);
        }
      }
      source.connect(envelope);
      envelope.connect(this.destination(context, cue));
      this.active.set(source, { envelope, music: cueBus(cue) === 'music' });
      source.onended = () => {
        this.active.delete(source);
        source.disconnect();
        envelope.disconnect();
      };
      source.start(start);
      return;
    }
    const notes =
      cue === 'ui.click'
        ? [880]
        : cue === 'ui.navigate'
          ? [440, 660]
          : cue === 'ui.error'
            ? [220, 165]
            : cue === 'ui.success'
              ? [523, 659, 784]
              : cue === 'coin.spin'
                ? [220, 294, 392, 523, 659]
                : cue === 'race.impact' || cue === 'quiz.ship_eliminated'
                  ? [110, 82, 55]
                  : cue === 'coin.tails' || cue === 'quiz.incorrect'
                    ? [196, 233, 147]
                    : cue === 'race.victory' || cue === 'coin.heads' || cue === 'quiz.podium'
                      ? [262, 330, 392, 523]
                      : cue.includes('countdown')
                        ? [660]
                        : [220, 330, 440];
    const alertNotes: Partial<Record<AudioCue, number[]>> = {
      'subs.surge': [330, 440, 523],
      'subs.boost': [262, 392, 523, 659],
      'subs.legendary': [196, 294, 392, 523, 784],
    };
    for (const [i, hz] of (alertNotes[cue] ?? notes).entries()) {
      const start = context.currentTime + 0.02 + i * 0.16;
      const duration = cue.startsWith('ui.') ? 0.09 : 0.24;
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.type =
        cue === 'race.impact' || cue === 'quiz.ship_eliminated' ? 'sawtooth' : 'triangle';
      oscillator.frequency.value = hz;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(gain * 0.2, start + 0.025);
      envelope.gain.linearRampToValueAtTime(0, start + duration);
      oscillator.connect(envelope);
      envelope.connect(this.destination(context, cue));
      this.active.set(oscillator, { envelope, music: cueBus(cue) === 'music' });
      oscillator.onended = () => {
        this.active.delete(oscillator);
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(start + duration + 0.01);
    }
  }
}

export const audioPreview = new PreviewPlayer();

/** One desktop playback authority; no audio is emitted by any OBS source yet. */
class LiveAudio {
  private readonly player = new PreviewPlayer();
  private readonly gate = new AudioFrameGate();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;
  private enabled = false;
  private starting = false;
  private listeners = new Set<() => void>();
  private loopAt = new Map<AudioCue, number>();
  private loopKey = '';

  private lastUiAt = -Infinity;

  interaction(cue: 'ui.click' | 'ui.navigate' | 'ui.success' | 'ui.error'): void {
    if (!this.enabled || performance.now() - this.lastUiAt < 120) return;
    this.lastUiAt = performance.now();
    const settings = { ...loadAudioSettings(), route: 'desktop' as const };
    if (audioGain(settings, cue, 'desktop') === 0) return;
    void this.player
      .play(cue, settings, false)
      .catch((error) => console.error('QR audio interaction failed', error));
  }

  diagnostics() {
    return this.player.diagnostics();
  }

  get active(): boolean {
    return this.enabled;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  get preferred(): boolean {
    try {
      return localStorage.getItem('qr.audio.enabled.v1') !== 'false';
    } catch {
      return true;
    }
  }

  async enable(remember = true): Promise<void> {
    if (this.enabled || this.starting) return;
    this.starting = true;
    const generation = this.generation;
    try {
      if (remember) localStorage.setItem('qr.audio.enabled.v1', 'true');
      await this.player.unlock();
      if (generation !== this.generation) return;
      this.enabled = true;
      this.notify();
      void this.poll(generation);
      void this.player.preload();
    } finally {
      this.starting = false;
    }
  }

  reset(): void {
    this.player.stop();
    this.player.setDuck(1);
    this.gate.reset();
    this.loopAt.clear();
    this.loopKey = '';
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.enabled) void this.poll(this.generation);
  }

  disable(remember = true): void {
    if (remember) localStorage.setItem('qr.audio.enabled.v1', 'false');
    this.enabled = false;
    this.reset();
    this.notify();
  }

  private async poll(generation: number): Promise<void> {
    try {
      const frame = await deadline(api<AudioFrame>('audio.frame'), 2500, 'Audio frame timed out');
      if (!this.enabled || generation !== this.generation) return;
      const settings = { ...loadAudioSettings(), route: 'desktop' as const };
      this.player.setDuck(musicDucking(settings, frame.novaSpeaking === true));
      const events = this.gate.accept(frame);
      const loopKey = [...frame.loops].sort().join(',');
      if (loopKey !== this.loopKey) {
        this.player.stopMusic(settings.fadeMs ?? 0);
        this.loopAt.clear();
        this.loopKey = loopKey;
      }
      if (settings.muted) {
        this.player.stop();
        this.loopAt.clear();
      } else {
        for (const cue of this.loopAt.keys()) {
          if (!frame.loops.includes(cue)) this.loopAt.delete(cue);
        }
        // Short original motifs, repeated only during the corresponding phase.
        for (const cue of frame.loops) {
          if (frame.now - (this.loopAt.get(cue) ?? -Infinity) >= 2400) {
            const custom = await soundName(cue).catch(() => null);
            if (generation !== this.generation) return;
            this.loopAt.set(cue, custom ? Infinity : frame.now);
            await this.player.play(cue, settings, false);
            if (generation !== this.generation) return;
          }
        }
        for (const event of events.slice(-8)) {
          await this.player.play(event.cue, settings, false);
          if (generation !== this.generation) return;
        }
      }
    } catch (error) {
      console.error('QR audio frame failed', error);
      this.player.stop();
      this.gate.reset();
      this.loopAt.clear();
    } finally {
      if (this.enabled && generation === this.generation) {
        this.timer = setTimeout(() => void this.poll(generation), 350);
      }
    }
  }
}

export const liveAudio = new LiveAudio();
