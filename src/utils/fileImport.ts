export interface PickedAudioFile {
  name: string;
  bytes: ArrayBuffer;
  sourceLabel: string;
  filePath?: string;
}

export interface PickedSheetFile {
  name: string;
  bytes: ArrayBuffer;
  filePath?: string;
  kind: 'musicxml' | 'image' | 'pdf';
}

const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac'];

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function pickAudioFiles(): Promise<PickedAudioFile[]> {
  if (isTauriRuntime()) {
    try {
      const [{ open }, { readFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const selected = await open({
        multiple: true,
        title: 'Import Audio Track (MP3 / WAV)',
        filters: [{ name: 'Audio Files', extensions: AUDIO_EXTENSIONS }],
      });
      if (!selected) return [];
      const paths = Array.isArray(selected) ? selected : [selected];
      const results: PickedAudioFile[] = [];

      for (const fullPath of paths) {
        const bytes = await readFile(fullPath);
        const name = fullPath.split(/[\\/]/).pop() || 'Imported Track';
        results.push({
          name,
          bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          sourceLabel: name,
          filePath: fullPath,
        });
      }
      return results;
    } catch {
      // Fall back to browser file picker
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.mp3,.wav,audio/mpeg,audio/wav,audio/*';
    input.multiple = true;
    input.onchange = async () => {
      const fileList = Array.from(input.files ?? []);
      const loaded = await Promise.all(
        fileList.map(async (file) => ({
          name: file.name,
          bytes: await file.arrayBuffer(),
          sourceLabel: file.name,
        }))
      );
      resolve(loaded);
    };
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export async function pickSheetOrImageFile(): Promise<PickedSheetFile | null> {
  if (isTauriRuntime()) {
    try {
      const [{ open }, { readFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ]);
      const selected = await open({
        multiple: false,
        title: 'Import MusicXML, Sheet Image, or PDF',
        filters: [
          { name: 'Sheet Music & Scores', extensions: ['musicxml', 'xml', 'png', 'jpg', 'jpeg', 'webp', 'pdf'] },
        ],
      });
      if (!selected || Array.isArray(selected)) return null;
      const bytes = await readFile(selected);
      const name = selected.split(/[\\/]/).pop() || 'sheet';
      const ext = name.split('.').pop()?.toLowerCase() ?? '';
      const kind: PickedSheetFile['kind'] =
        ext === 'pdf' ? 'pdf' : ext === 'musicxml' || ext === 'xml' ? 'musicxml' : 'image';
      return {
        name,
        bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        filePath: selected,
        kind,
      };
    } catch {
      // Fall back to browser picker
    }
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.musicxml,.xml,.png,.jpg,.jpeg,.webp,.pdf';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const kind: PickedSheetFile['kind'] =
        ext === 'pdf' ? 'pdf' : ext === 'musicxml' || ext === 'xml' ? 'musicxml' : 'image';
      resolve({
        name: file.name,
        bytes: await file.arrayBuffer(),
        kind,
      });
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export async function pickLocalOnnxPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const selected = await open({
    multiple: false,
    title: 'Select ONNX Model Checkpoint (.onnx)',
    filters: [{ name: 'ONNX Model', extensions: ['onnx'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function readDroppedFiles(fileList: FileList | null): Promise<PickedAudioFile[]> {
  if (!fileList || fileList.length === 0) return [];
  const audioFiles = Array.from(fileList).filter((f) => {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    return f.type.startsWith('audio/') || AUDIO_EXTENSIONS.includes(ext);
  });
  return Promise.all(
    audioFiles.map(async (file) => ({
      name: file.name,
      bytes: await file.arrayBuffer(),
      sourceLabel: file.name,
    }))
  );
}

const SHEET_EXTENSIONS = ['musicxml', 'xml', 'png', 'jpg', 'jpeg', 'webp', 'pdf'];

export async function readDroppedPaths(paths: string[]): Promise<{
  audio: PickedAudioFile[];
  sheets: PickedSheetFile[];
}> {
  if (!isTauriRuntime() || paths.length === 0) {
    return { audio: [], sheets: [] };
  }
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const audio: PickedAudioFile[] = [];
  const sheets: PickedSheetFile[] = [];

  for (const fullPath of paths) {
    const name = fullPath.split(/[\\/]/).pop() || 'Dropped File';
    const ext = name.split('.').pop()?.toLowerCase() ?? '';
    const isAudio = AUDIO_EXTENSIONS.includes(ext);
    const isSheet = SHEET_EXTENSIONS.includes(ext);
    if (!isAudio && !isSheet) continue;

    try {
      const raw = await readFile(fullPath);
      const bytes = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
      if (isAudio) {
        audio.push({ name, bytes, sourceLabel: name, filePath: fullPath });
      } else {
        const kind: PickedSheetFile['kind'] =
          ext === 'pdf' ? 'pdf' : ext === 'musicxml' || ext === 'xml' ? 'musicxml' : 'image';
        sheets.push({ name, bytes, filePath: fullPath, kind });
      }
    } catch {
      // Skip unreadable directories or unsupported dropped paths
    }
  }
  return { audio, sheets };
}

export async function saveExportFile(
  defaultName: string,
  filterLabel: string,
  extensions: string[],
  content: Uint8Array | string
): Promise<string | null> {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  if (isTauriRuntime()) {
    const [{ save }, { writeFile }] = await Promise.all([
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/plugin-fs'),
    ]);
    const dest = await save({
      defaultPath: defaultName,
      title: `Save ${filterLabel}`,
      filters: [{ name: filterLabel, extensions }],
    });
    if (!dest) return null;
    await writeFile(dest, bytes);
    return dest;
  }

  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes.buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = defaultName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return defaultName;
}
