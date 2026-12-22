// UTF-8. Canonical Browser Download, File Drop/Picker, Pointer NDC, Storage & Image Helpers (`runtime/BrowserIO.ts`).
// 100% Clean-Room runtime I/O utilities eliminating scattered DOM boilerplate across MonsterWorld web apps.

/** Triggers a browser file download for binary, string, or BlobPart data and revokes the ObjectURL cleanly. */
export function downloadBytes(
  data: Uint8Array | ArrayBuffer | BlobPart,
  filename: string,
  mime = 'application/octet-stream',
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  let part: BlobPart;
  if (data instanceof Uint8Array) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    part = copy;
  } else {
    part = data;
  }
  const blob = part instanceof Blob ? part : new Blob([part], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Triggers a UTF-8 text/JSON/XML/SVG/OBJ file download in the browser. */
export function downloadText(
  text: string,
  filename: string,
  mime = 'text/plain;charset=utf-8',
): void {
  downloadBytes(text, filename, mime);
}

/** Triggers a browser download for an already-created URL (such as a canvas `data:` or `blob:` URL). */
export function downloadUrl(url: string, filename: string): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
}

/** Loads an `HTMLImageElement` from a URL or `data:` URI as a Promise. */
export function loadHtmlImage(
  src: string,
  options?: { crossOrigin?: string | null },
): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    if (options?.crossOrigin !== undefined) {
      img.crossOrigin = options.crossOrigin;
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src.slice(0, 96)}`));
    img.src = src;
  });
}

/** Opens a transient `<input type="file">` dialog and resolves with the selected `File[]` (or `[]` if cancelled). */
export function pickLocalFiles(options?: {
  readonly accept?: string;
  readonly multiple?: boolean;
}): Promise<File[]> {
  if (typeof document === 'undefined') return Promise.resolve([]);
  return new Promise<File[]>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (options?.accept) input.accept = options.accept;
    if (options?.multiple) input.multiple = true;
    input.style.display = 'none';
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files);
    };
    input.addEventListener('change', () => finish(input.files ? Array.from(input.files) : []), { once: true });
    input.addEventListener('cancel', () => finish([]), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

/** Binds HTML5 drag-and-drop file handlers onto `element`, returning a disposer that removes all listeners. */
export function bindFileDropZone(
  element: HTMLElement,
  onFiles: (files: File[], event: DragEvent) => void,
  options?: { readonly activeClass?: string },
): () => void {
  const activeClass = options?.activeClass;
  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (activeClass) element.classList.add(activeClass);
  };
  const onDragLeave = (e: DragEvent) => {
    if (e.relatedTarget instanceof Node && element.contains(e.relatedTarget)) return;
    if (activeClass) element.classList.remove(activeClass);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    if (activeClass) element.classList.remove(activeClass);
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) onFiles(files, e);
  };
  element.addEventListener('dragenter', onDragOver);
  element.addEventListener('dragover', onDragOver);
  element.addEventListener('dragleave', onDragLeave);
  element.addEventListener('drop', onDrop);
  return () => {
    element.removeEventListener('dragenter', onDragOver);
    element.removeEventListener('dragover', onDragOver);
    element.removeEventListener('dragleave', onDragLeave);
    element.removeEventListener('drop', onDrop);
  };
}

/** Converts viewport pointer `(clientX, clientY)` to WebGL Normalized Device Coordinates `[-1, 1] × [-1, 1]`. */
export function clientPointToNdc(
  clientX: number,
  clientY: number,
  element: Pick<HTMLElement, 'getBoundingClientRect'>,
): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  return {
    x: ((clientX - rect.left) / w) * 2 - 1,
    y: -((clientY - rect.top) / h) * 2 + 1,
  };
}

/** Safely parses JSON from `localStorage`, returning `fallback` on SSR, quota/privacy errors, or malformed JSON. */
export function readStorageJson<T>(key: string, fallback: T): T {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Safely serializes `value` as JSON into `localStorage`, returning `false` on SSR or quota failure. */
export function writeStorageJson(key: string, value: unknown): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
