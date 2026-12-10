/**
 * A minimal ustar writer, for Vercel Sandbox's `fs/write` (it takes a gzipped
 * tarball — the SDK builds one with `tar-stream`). DG writes only regular
 * files, so ~60 lines beat a dependency (and anything on the Workflow
 * builder's path — see ../server/vercel-sandbox-api.ts).
 *
 * Pure (Node Buffer only). Pinned by `pnpm demos:tools:check`, which reads the
 * archive back.
 */

const BLOCK = 512;

function octal(value: number, width: number): string {
  // width includes the trailing NUL
  return value.toString(8).padStart(width - 1, "0") + "\0";
}

/** ustar keeps a path in `prefix` (155) + `name` (100), split at a "/". */
export function splitTarPath(path: string): { prefix: string; name: string } | null {
  if (Buffer.byteLength(path) <= 100) return { prefix: "", name: path };
  for (let i = path.length - 1; i > 0; i -= 1) {
    if (path[i] !== "/") continue;
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100 && name) return { prefix, name };
  }
  return null;
}

function header(path: string, size: number, mode: number, mtimeSec: number): Buffer {
  const split = splitTarPath(path);
  if (!split) throw new Error(`path too long for a tar archive: ${path.slice(0, 80)}…`);
  const block = Buffer.alloc(BLOCK, 0);
  block.write(split.name, 0, 100, "utf8");
  block.write(octal(mode, 8), 100, 8, "ascii");
  block.write(octal(0, 8), 108, 8, "ascii");
  block.write(octal(0, 8), 116, 8, "ascii");
  block.write(octal(size, 12), 124, 12, "ascii");
  block.write(octal(mtimeSec, 12), 136, 12, "ascii");
  block.write("        ", 148, 8, "ascii"); // checksum counts as spaces
  block.write("0", 156, 1, "ascii");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  block.write(split.prefix, 345, 155, "utf8");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  return block;
}

export interface TarFile {
  /** Relative, "/"-separated. */
  path: string;
  content: Buffer;
  mode?: number;
}

/** An uncompressed tar of regular files (gzip it for the sandbox). */
export function tarFiles(files: TarFile[], mtimeSec = Math.floor(Date.now() / 1000)): Buffer {
  const parts: Buffer[] = [];
  for (const file of files) {
    parts.push(header(file.path, file.content.length, file.mode ?? 0o644, mtimeSec));
    parts.push(file.content);
    const pad = (BLOCK - (file.content.length % BLOCK)) % BLOCK;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(BLOCK * 2, 0));
  return Buffer.concat(parts);
}

/** Read a tar written by `tarFiles` back (the gate's round-trip check). */
export function untarFiles(archive: Buffer): Array<{ path: string; content: Buffer }> {
  const out: Array<{ path: string; content: Buffer }> = [];
  let offset = 0;
  while (offset + BLOCK <= archive.length) {
    const block = archive.subarray(offset, offset + BLOCK);
    if (block.every((byte) => byte === 0)) break;
    const field = (start: number, length: number) => block.subarray(start, start + length).toString("utf8").replace(/\0[\s\S]*$/, "");
    const name = field(0, 100);
    const prefix = field(345, 155);
    const size = parseInt(field(124, 12).trim(), 8);
    offset += BLOCK;
    out.push({ path: prefix ? `${prefix}/${name}` : name, content: Buffer.from(archive.subarray(offset, offset + size)) });
    offset += Math.ceil(size / BLOCK) * BLOCK;
  }
  return out;
}
