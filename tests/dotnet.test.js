import test from 'node:test';
import assert from 'node:assert/strict';
import { dotnetToCSharpFiles, parseDotNet } from '../src/main/dotnet.js';

class Heap {
  constructor() {
    this.buffer = Buffer.from([0]);
    this.offsets = new Map([['', 0]]);
  }

  add(value) {
    if (this.offsets.has(value)) return this.offsets.get(value);
    const offset = this.buffer.length;
    this.buffer = Buffer.concat([this.buffer, Buffer.from(value, 'utf8'), Buffer.from([0])]);
    this.offsets.set(value, offset);
    return offset;
  }

  addBlob(bytes) {
    const offset = this.buffer.length;
    this.buffer = Buffer.concat([this.buffer, Buffer.from([bytes.length]), Buffer.from(bytes)]);
    return offset;
  }
}

// A minimal PE32 assembly with real ECMA-335 tables: <Module>, Demo.App.Demo, two fields, three methods.
function buildAssembly() {
  const strings = new Heap();
  const blobs = new Heap();
  const rowCounts = new Array(64).fill(0);
  const rows = [];

  const addRow = (table, bytes) => {
    rows[table] = rows[table] || [];
    rows[table].push(bytes);
    rowCounts[table] += 1;
  };
  const u16 = (value) => {
    const buffer = Buffer.alloc(2);
    buffer.writeUInt16LE(value);
    return buffer;
  };
  const u32 = (value) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value);
    return buffer;
  };

  // Every heap and index column is two bytes wide because the fixture stays far below 64 KiB rows.
  const moduleName = strings.add('Demo.dll');
  addRow(0x00, Buffer.concat([u16(0), u16(moduleName), u16(1), u16(0), u16(0)]));
  const objectName = strings.add('Object');
  const system = strings.add('System');
  addRow(0x01, Buffer.concat([u16((1 << 2) | 0), u16(objectName), u16(system)]));
  const stringName = strings.add('String');
  addRow(0x01, Buffer.concat([u16((1 << 2) | 0), u16(stringName), u16(system)]));

  const moduleType = strings.add('<Module>');
  addRow(0x02, Buffer.concat([u32(0), u16(moduleType), u16(0), u16(0), u16(1), u16(1)]));
  const demo = strings.add('Demo');
  const demoNamespace = strings.add('Demo.App');
  addRow(0x02, Buffer.concat([u32(0x101), u16(demo), u16(demoNamespace), u16((1 << 2) | 1), u16(1), u16(1)]));

  addRow(0x04, Buffer.concat([u16(0x1), u16(strings.add('count')), u16(blobs.addBlob([0x06, 0x08]))]));
  addRow(0x04, Buffer.concat([u16(0x6), u16(strings.add('name')), u16(blobs.addBlob([0x06, 0x0e]))]));

  addRow(0x06, Buffer.concat([u32(0x2050), u16(0), u16(0x1286), u16(strings.add('.ctor')), u16(blobs.addBlob([0x20, 0x00, 0x01])), u16(1)]));
  addRow(0x06, Buffer.concat([u32(0x2060), u16(0), u16(0x0006), u16(strings.add('Run')), u16(blobs.addBlob([0x20, 0x00, 0x01])), u16(1)]));
  addRow(0x06, Buffer.concat([u32(0), u16(0), u16(0x0406), u16(strings.add('Compute')), u16(blobs.addBlob([0x20, 0x02, 0x08, 0x08, 0x08])), u16(1)]));

  const tables = Buffer.concat([
    u32(0), Buffer.from([2, 0, 0, 1]),
    Buffer.from([0x57, 0, 0, 0, 0, 0, 0, 0]), // Module (1) + TypeRef (2) + TypeDef (4) + Field (16) + MethodDef (64)
    Buffer.from([0x20, 0, 0, 0, 0, 0, 0, 0]),
    ...rowCounts.filter((count) => count > 0).map(u32),
    ...[0x00, 0x01, 0x02, 0x04, 0x06].flatMap((table) => rows[table]),
  ]);
  const pad = (buffer) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);
  const version = Buffer.from('v4.0.30319\0\0', 'latin1');
  const streamHeader = (name, offset, size) => pad(Buffer.concat([u32(offset), u32(size), Buffer.from(`${name}\0`, 'latin1')]));
  const streamHeaderSize = (name) => 8 + Math.ceil((name.length + 1) / 4) * 4;
  const headerSize = 16 + version.length + 4 + streamHeaderSize('#~') + streamHeaderSize('#Strings') + streamHeaderSize('#Blob');
  const tablesStream = pad(tables);
  const stringsStream = pad(strings.buffer);
  const blobsStream = pad(blobs.buffer);
  const streamSizes = [tablesStream.length, stringsStream.length, blobsStream.length];
  const offsets = [headerSize, headerSize + streamSizes[0], headerSize + streamSizes[0] + streamSizes[1]];
  const metadata = Buffer.concat([
    Buffer.from('BSJB', 'latin1'), u16(1), u16(1), u32(0), u32(version.length), version,
    u16(0), u16(3),
    streamHeader('#~', offsets[0], streamSizes[0]),
    streamHeader('#Strings', offsets[1], streamSizes[1]),
    streamHeader('#Blob', offsets[2], streamSizes[2]),
    tablesStream, stringsStream, blobsStream,
  ]);

  const image = Buffer.alloc(0x2000);
  image.write('MZ', 0, 'latin1');
  image.writeUInt32LE(0x80, 0x3c);
  image.write('PE\0\0', 0x80, 'latin1');
  image.writeUInt16LE(0x014c, 0x84);
  image.writeUInt16LE(1, 0x86);
  image.writeUInt16LE(224, 0x94);
  image.writeUInt16LE(0x2102, 0x96);
  const optional = 0x98;
  image.writeUInt16LE(0x10b, optional);
  image.writeUInt32LE(0x2000, optional + 56);
  image.writeUInt32LE(0x400, optional + 60);
  image.writeUInt32LE(16, optional + 92);
  image.writeUInt32LE(0x2000, optional + 96 + 14 * 8);
  image.writeUInt32LE(72, optional + 96 + 14 * 8 + 4);
  const section = optional + 224;
  image.write('.text', section, 'latin1');
  image.writeUInt32LE(0x1000, section + 8);
  image.writeUInt32LE(0x2000, section + 12);
  image.writeUInt32LE(0x1000, section + 16);
  image.writeUInt32LE(0x1000, section + 20);
  image.writeUInt32LE(0x60000020, section + 36);

  image.writeUInt32LE(72, 0x1000);
  image.writeUInt16LE(2, 0x1004);
  image.writeUInt16LE(5, 0x1006);
  image.writeUInt32LE(0x2100, 0x1008);
  image.writeUInt32LE(metadata.length, 0x100c);
  metadata.copy(image, 0x1100);
  return image;
}

test('a .NET assembly is parsed into types, fields, and method signatures', () => {
  const parsed = parseDotNet(buildAssembly());
  assert.ok(parsed);
  assert.deepEqual(parsed.typeRefNames, ['System.Object', 'System.String']);
  assert.equal(parsed.classes.length, 2);
  assert.equal(parsed.classes[0].full, '<Module>');
  const demo = parsed.classes[1];
  assert.equal(demo.full, 'Demo.App.Demo');
  assert.equal(demo.flags, 0x101);
  assert.equal(demo.extends, 'System.Object');
  assert.deepEqual(demo.fields, [
    { name: 'count', type: 'int', flags: 0x1 },
    { name: 'name', type: 'string', flags: 0x6 },
  ]);
  assert.deepEqual(demo.methods.map((method) => [method.name, method.returnType, method.parameters, method.flags, method.rva]), [
    ['.ctor', 'void', [], 0x1286, 0x2050],
    ['Run', 'void', [], 0x6, 0x2060],
    ['Compute', 'int', ['int', 'int'], 0x406, 0],
  ]);
});

test('generated C# stubs keep real signatures and admit missing bodies', () => {
  const { files, truncated } = dotnetToCSharpFiles(parseDotNet(buildAssembly()).classes);
  assert.equal(truncated, false);
  assert.deepEqual(files.map((file) => file.path), ['sources/csharp/Demo/App/Demo.cs']);
  const lines = files[0].code.split('\n');
  assert.ok(lines.includes('using System;'));
  assert.ok(lines.includes('namespace Demo.App'));
  assert.ok(lines.includes('    public sealed class Demo {'));
  assert.ok(lines.includes('        private int count;'));
  assert.ok(lines.includes('        public string name;'));
  assert.ok(lines.includes('        public Demo() {'));
  assert.ok(lines.includes('        public void Run() {'));
  assert.ok(files[0].code.includes('// TODO: 方法体未还原；请导入 ILSpy 生成的完整源码。'));
  assert.ok(lines.includes('        public abstract int Compute(int p0, int p1);'));
  assert.ok(files[0].code.includes('方法体未还原'));
});

test('generic arity, keywords, and duplicate type names are handled in stubs', () => {
  const { files } = dotnetToCSharpFiles([
    { name: '<Module>', full: '<Module>', namespace: '', flags: 0, extends: null, fields: [], methods: [] },
    { name: 'Box`1', full: 'Demo.Box`1', namespace: 'Demo', flags: 0x1, extends: 'System.Object', fields: [{ name: 'class', type: 'object', flags: 0x6 }], methods: [{ name: 'Get', returnType: 'T1', parameters: [], flags: 0x6, rva: 1, genericCount: 0 }] },
    { name: 'Box`1', full: 'Demo.Box`1', namespace: 'Demo', flags: 0x1, extends: 'System.Object', fields: [], methods: [] },
  ]);
  assert.deepEqual(files.map((file) => file.path), ['sources/csharp/Demo/Box.cs', 'sources/csharp/Demo/Box_3.cs']);
  assert.ok(files[0].code.includes('public class Box<T1> {'));
  assert.ok(files[0].code.includes('public object @class;'));
  assert.ok(files[0].code.includes('public T1 Get() {'));
});

test('files without readable managed metadata return null', () => {
  assert.equal(parseDotNet(Buffer.from('not an assembly')), null);
  assert.equal(parseDotNet(Buffer.alloc(0x100)), null);
  const image = buildAssembly();
  image.writeUInt32LE(0, 0x98 + 96 + 14 * 8);
  assert.equal(parseDotNet(image), null);
  const truncated = buildAssembly().subarray(0, 0x1200);
  assert.equal(parseDotNet(truncated), null);
  const broken = buildAssembly();
  broken.writeUInt32LE(0x7fffffff, 0x1100 + 12);
  assert.equal(parseDotNet(broken), null);
});
