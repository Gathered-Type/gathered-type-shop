import { crc32, deflateRawSync } from "node:zlib";

export function zipFixture(files: [string, string][], declaredSize?: number) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [i, [filename, text]] of files.entries()) {
    const name = Buffer.from(filename),
      raw = Buffer.from(text),
      packed = deflateRawSync(raw);
    const header = Buffer.alloc(30),
      directory = Buffer.alloc(46);
    const size =
      i === 0 && declaredSize !== undefined ? declaredSize : raw.length;
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(raw), 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(size, 22);
    header.writeUInt16LE(name.length, 26);
    directory.writeUInt32LE(0x02014b50);
    directory.writeUInt16LE(20, 4);
    header.subarray(4, 30).copy(directory, 6);
    directory.writeUInt32LE(offset, 42);
    local.push(header, name, packed);
    central.push(directory, name);
    offset += header.length + name.length + packed.length;
  }
  const tail = Buffer.alloc(22);
  tail.writeUInt32LE(0x06054b50);
  tail.writeUInt16LE(files.length, 8);
  tail.writeUInt16LE(files.length, 10);
  tail.writeUInt32LE(Buffer.concat(central).length, 12);
  tail.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, tail]);
}
