import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';

if (!(globalThis as any).crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

// jsdom's Blob has no arrayBuffer(); browsers do. Polyfill it for the backup tests.
if (typeof Blob !== 'undefined' && !(Blob.prototype as any).arrayBuffer) {
  (Blob.prototype as any).arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}
