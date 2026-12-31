// Writes and reads zip files. Runs in the browser and in the backup job.
type Bytes = Uint8Array<ArrayBuffer>
export interface ZipFile { name: string; data: Bytes }

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
function crc32(b: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]!) & 255]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const record = (fields: [value: number, size: 2 | 4][]): Bytes => {
  const v = new DataView(new ArrayBuffer(fields.reduce((a, f) => a + f[1], 0)))
  let at = 0
  for (const [value, size] of fields) {
    size === 4 ? v.setUint32(at, value, true) : v.setUint16(at, value, true)
    at += size
  }
  return new Uint8Array(v.buffer)
}

/** Returns the zip in pieces, ready to be written one after another. */
export function zip(files: ZipFile[], when = new Date()): Bytes[] {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()
  const body: Bytes[] = [], index: Bytes[] = []
  let at = 0
  for (const f of files) {
    const name: Bytes = new TextEncoder().encode(f.name)
    // UTF-8 names, stored without compression
    const shared: [number, 2 | 4][] = [[20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [crc32(f.data), 4], [f.data.length, 4], [f.data.length, 4], [name.length, 2], [0, 2]]
    index.push(record([[0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), name)
    body.push(record([[0x04034b50, 4], ...shared]), name, f.data)
    at += 30 + name.length + f.data.length
  }
  const size = index.reduce((a, b) => a + b.length, 0)
  if (at + size > 0xffffffff || files.length > 0xffff) throw new Error('The backup is too large for one zip file.')
  return [...body, ...index, record([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2]])]
}

/** Opens a zip and checks every file against its checksum. Also reads zips made by Finder. */
export async function unzip(b: Bytes): Promise<Map<string, Bytes>> {
  const damaged = () => new Error('That zip file is damaged or incomplete.')
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let end = b.length - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error("That file isn't a zip.")
  const out = new Map<string, Bytes>()
  try {
    let at = v.getUint32(end + 16, true)
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      if (v.getUint32(at, true) !== 0x02014b50) throw damaged()
      const method = v.getUint16(at + 10, true), crc = v.getUint32(at + 16, true), packed = v.getUint32(at + 20, true)
      const nameLength = v.getUint16(at + 28, true), start = v.getUint32(at + 42, true)
      const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLength))
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true)
      if (name.endsWith('/')) continue
      const from = start + 30 + v.getUint16(start + 26, true) + v.getUint16(start + 28, true)
      let data: Bytes = b.slice(from, from + packed)
      if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
      else if (method !== 0) throw damaged()
      if (crc32(data) !== crc) throw damaged()
      out.set(name, data)
    }
  } catch {
    throw damaged()
  }
  return out
}
