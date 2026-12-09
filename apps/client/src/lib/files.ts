/**
 * Saving a generated file (report export, backup copy…). In a browser and in Electron a download
 * link is enough (Electron shows its "Save as" dialog). Inside the Android app a WebView cannot
 * download a blob: state/app.ts installs a saver at start-up that calls the native shell (MdPrinter.shareFile,
 * the Android "Share" sheet).
 */
export type FileSaver = (filename: string, blob: Blob) => Promise<void>;

let nativeSaver: FileSaver | null = null;

export function setFileSaver(saver: FileSaver | null): void {
  nativeSaver = saver;
}

export async function saveFile(filename: string, blob: Blob): Promise<void> {
  if (nativeSaver) return nativeSaver(filename, blob);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
