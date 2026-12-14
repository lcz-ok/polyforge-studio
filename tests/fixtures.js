import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let value = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    value = CRC_TABLE[(value ^ buffer[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

export function buildZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const method = entry.method ?? 8;
    const data = entry.data ?? Buffer.alloc(0);
    const compressed = entry.compressedData ?? (method === 8 ? zlib.deflateRawSync(data) : data);
    const crc = entry.crc ?? crc32(data);
    const uncompressedSize = entry.uncompressedSize ?? data.length;
    const flags = entry.flags ?? 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(uncompressedSize, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, compressed);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(method, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(compressed.length, 20);
    header.writeUInt32LE(uncompressedSize, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(entry.externalAttributes ?? 0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBytes);
    offset += local.length + nameBytes.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function uleb(value) {
  const out = [];
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value) byte |= 0x80;
    out.push(byte);
  } while (value);
  return Buffer.from(out);
}

function typeList(indices) {
  const buffer = Buffer.alloc(4 + indices.length * 2);
  buffer.writeUInt32LE(indices.length, 0);
  indices.forEach((index, position) => buffer.writeUInt16LE(index, 4 + position * 2));
  return buffer;
}

// One class com.example.Demo with real field and method signatures and no method bodies.
export function buildDex() {
  const strings = [
    'Lcom/example/Demo;', 'Ljava/lang/Object;', 'Ljava/lang/Runnable;', 'Demo.java',
    'count', 'I', 'Ljava/lang/String;', 'name', '<init>', 'V', 'run', 'helper', 'calc',
  ];
  const types = [0, 1, 2, 5, 6, 9];
  const protos = [
    { shorty: 9, returnType: 5, parameters: null },
    { shorty: 6, returnType: 4, parameters: 0 },
    { shorty: 5, returnType: 3, parameters: 1 },
  ];
  const fields = [{ cls: 0, type: 3, name: 4 }, { cls: 0, type: 4, name: 7 }];
  const methods = [
    { cls: 0, proto: 0, name: 8 },
    { cls: 0, proto: 0, name: 10 },
    { cls: 0, proto: 1, name: 11 },
    { cls: 0, proto: 2, name: 12 },
  ];
  const lists = [typeList([3]), typeList([3, 3]), typeList([2])];
  const classData = Buffer.concat([
    uleb(1), uleb(1), uleb(2), uleb(2),
    uleb(0), uleb(0x001a),
    uleb(1), uleb(0x1),
    uleb(0), uleb(0x10001), uleb(0x100),
    uleb(2), uleb(0x101), uleb(0),
    uleb(1), uleb(0x1), uleb(0x120),
    uleb(2), uleb(0x9), uleb(0x140),
  ]);
  const stringData = strings.map((value) => Buffer.concat([uleb(value.length), Buffer.from(value, 'utf8'), Buffer.from([0])]));

  const stringIdsOffset = 0x70;
  const typeIdsOffset = stringIdsOffset + strings.length * 4;
  const protoIdsOffset = typeIdsOffset + types.length * 4;
  const fieldIdsOffset = protoIdsOffset + protos.length * 12;
  const methodIdsOffset = fieldIdsOffset + fields.length * 8;
  const classDefsOffset = methodIdsOffset + methods.length * 8;
  let cursor = classDefsOffset + 32;
  const listOffsets = lists.map((item) => {
    const offset = cursor;
    cursor += item.length;
    return offset;
  });
  const classDataOffset = cursor;
  cursor += classData.length;
  const stringDataOffsets = stringData.map((item) => {
    const offset = cursor;
    cursor += item.length;
    return offset;
  });

  const data = Buffer.alloc(cursor);
  data.write('dex\n035\0', 0, 'latin1');
  data.writeUInt32LE(cursor, 0x20);
  data.writeUInt32LE(0x70, 0x24);
  data.writeUInt32LE(0x12345678, 0x28);
  data.writeUInt32LE(strings.length, 0x38);
  data.writeUInt32LE(stringIdsOffset, 0x3c);
  data.writeUInt32LE(types.length, 0x40);
  data.writeUInt32LE(typeIdsOffset, 0x44);
  data.writeUInt32LE(protos.length, 0x48);
  data.writeUInt32LE(protoIdsOffset, 0x4c);
  data.writeUInt32LE(fields.length, 0x50);
  data.writeUInt32LE(fieldIdsOffset, 0x54);
  data.writeUInt32LE(methods.length, 0x58);
  data.writeUInt32LE(methodIdsOffset, 0x5c);
  data.writeUInt32LE(1, 0x60);
  data.writeUInt32LE(classDefsOffset, 0x64);
  stringDataOffsets.forEach((offset, index) => data.writeUInt32LE(offset, stringIdsOffset + index * 4));
  types.forEach((stringIndex, index) => data.writeUInt32LE(stringIndex, typeIdsOffset + index * 4));
  protos.forEach((proto, index) => {
    const offset = protoIdsOffset + index * 12;
    data.writeUInt32LE(proto.shorty, offset);
    data.writeUInt32LE(proto.returnType, offset + 4);
    data.writeUInt32LE(proto.parameters === null ? 0 : listOffsets[proto.parameters], offset + 8);
  });
  fields.forEach((field, index) => {
    const offset = fieldIdsOffset + index * 8;
    data.writeUInt16LE(field.cls, offset);
    data.writeUInt16LE(field.type, offset + 2);
    data.writeUInt32LE(field.name, offset + 4);
  });
  methods.forEach((method, index) => {
    const offset = methodIdsOffset + index * 8;
    data.writeUInt16LE(method.cls, offset);
    data.writeUInt16LE(method.proto, offset + 2);
    data.writeUInt32LE(method.name, offset + 4);
  });
  data.writeUInt32LE(0, classDefsOffset);
  data.writeUInt32LE(0x1, classDefsOffset + 4);
  data.writeUInt32LE(1, classDefsOffset + 8);
  data.writeUInt32LE(listOffsets[2], classDefsOffset + 12);
  data.writeUInt32LE(3, classDefsOffset + 16);
  data.writeUInt32LE(0, classDefsOffset + 20);
  data.writeUInt32LE(classDataOffset, classDefsOffset + 24);
  data.writeUInt32LE(0, classDefsOffset + 28);
  lists.forEach((item, index) => item.copy(data, listOffsets[index]));
  classData.copy(data, classDataOffset);
  stringData.forEach((item, index) => item.copy(data, stringDataOffsets[index]));
  return data;
}
