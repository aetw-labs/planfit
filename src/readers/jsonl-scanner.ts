import { closeSync, openSync, readSync } from "node:fs";

const CHUNK_SIZE = 4 * 1024 * 1024;
const sharedChunk = Buffer.allocUnsafe(CHUNK_SIZE);

/**
 * Scans a potentially multi-hundred-MB .jsonl file in 4 MiB chunks without
 * allocating the entire file as a V8 string. Only lines containing at least
 * one byte `needle` are decoded to UTF-8 and passed to `onLine`.
 */
export function scanJsonlMatchingLines(
  filePath: string,
  needles: readonly Buffer[],
  onLine: (line: string) => void
): void {
  let fd: number;
  try {
    fd = openSync(filePath, "r");
  } catch {
    return;
  }

  try {
    let leftover: Buffer = Buffer.alloc(0);

    while (true) {
      let bytesRead = 0;
      try {
        bytesRead = readSync(fd, sharedChunk, 0, CHUNK_SIZE, null);
      } catch {
        break;
      }
      if (bytesRead <= 0) break;

      const slice = sharedChunk.subarray(0, bytesRead);
      const buf =
        leftover.length > 0 ? Buffer.concat([leftover, slice]) : slice;

      let lineStart = 0;
      while (true) {
        const nlIdx = buf.indexOf(0x0a, lineStart);
        if (nlIdx === -1) break;

        const lineEnd =
          nlIdx > lineStart && buf[nlIdx - 1] === 0x0d ? nlIdx - 1 : nlIdx;
        if (lineEnd > lineStart) {
          const lineSlice = buf.subarray(lineStart, lineEnd);
          for (let i = 0; i < needles.length; i++) {
            if (lineSlice.includes(needles[i])) {
              onLine(lineSlice.toString("utf8"));
              break;
            }
          }
        }
        lineStart = nlIdx + 1;
      }

      leftover =
        lineStart < buf.length
          ? Buffer.from(buf.subarray(lineStart))
          : Buffer.alloc(0);
    }

    if (leftover.length > 0) {
      for (let i = 0; i < needles.length; i++) {
        if (leftover.includes(needles[i])) {
          onLine(leftover.toString("utf8"));
          break;
        }
      }
    }
  } finally {
    try {
      closeSync(fd);
    } catch {
      // ignore close errors
    }
  }
}
