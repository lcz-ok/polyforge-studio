// Ported from CrossPlatformAppConverter (https://github.com/lcz-ok/CrossPlatformAppConverter),
// created by Liu Chenzhi. Adapted for PolyForge Studio with bounds checks and Node buffers.
// Real ECMA-335 metadata parsing (#~ tables, #Strings, #Blob): types, fields, and method signatures.
// Method bodies are not decompiled.

import { UserError } from './util.js';

const MAX_ROWS = 5_000_000;
export const MAX_GENERATED_FILES = 50_000;

const CS_KEYWORDS = new Set([
  'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class', 'const',
  'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern',
  'false', 'finally', 'fixed', 'float', 'for', 'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface',
  'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null', 'object', 'operator', 'out', 'override',
  'params', 'private', 'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed', 'short',
  'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
  'uint', 'ulong', 'unchecked', 'unsafe', 'ushort', 'using', 'virtual', 'void', 'volatile', 'while', 'record',
  'init', 'required', 'file', 'scoped',
]);

const CODED_INDEXES = {
  res: { bits: 2, tables: [0, 26, 35, 1] },
  tdr: { bits: 2, tables: [2, 1, 27] },
  memberParent: { bits: 3, tables: [2, 1, 26, 6, 27] },
  constantParent: { bits: 2, tables: [4, 8, 23] },
  customParent: { bits: 5, tables: [6, 4, 1, 2, 8, 9, 10, 0, 14, 23, 20, 17, 26, 27, 32, 35, 38, 39, 40, 42, 44, 43] },
  customType: { bits: 3, tables: [6, 10] },
  fieldMarshalParent: { bits: 1, tables: [4, 8] },
  securityParent: { bits: 2, tables: [2, 6, 32] },
  semantics: { bits: 1, tables: [20, 23] },
  methodOrRef: { bits: 1, tables: [6, 10] },
  forward: { bits: 1, tables: [4, 6] },
  memberForwarded: { bits: 1, tables: [4, 6] },
  implementation: { bits: 2, tables: [38, 35, 39] },
  typeOrMethod: { bits: 1, tables: [2, 6] },
};

// ECMA-335 II.22 table column definitions.
const TABLE_COLUMNS = {
  0x00: ['u2', 'str', 'guid', 'guid', 'guid'],
  0x01: ['c:res', 'str', 'str'],
  0x02: ['u4', 'str', 'str', 'c:tdr', 'i:4', 'i:6'],
  0x03: ['i:4'],
  0x04: ['u2', 'str', 'blob'],
  0x05: ['i:6'],
  0x06: ['u4', 'u2', 'u2', 'str', 'blob', 'i:8'],
  0x07: ['i:8'],
  0x08: ['u2', 'u2', 'str'],
  0x09: ['i:2', 'c:tdr'],
  0x0a: ['c:memberParent', 'str', 'blob'],
  0x0b: ['u2', 'c:constantParent', 'blob'],
  0x0c: ['c:customParent', 'c:customType', 'blob'],
  0x0d: ['c:fieldMarshalParent', 'blob'],
  0x0e: ['u2', 'c:securityParent', 'blob'],
  0x0f: ['u2', 'u4', 'i:2'],
  0x10: ['u4', 'i:4'],
  0x11: ['blob'],
  0x12: ['i:2', 'i:20'],
  0x13: ['i:20'],
  0x14: ['u2', 'str', 'c:tdr'],
  0x15: ['i:2', 'i:23'],
  0x16: ['i:23'],
  0x17: ['u2', 'str', 'blob'],
  0x18: ['u2', 'i:6', 'c:semantics'],
  0x19: ['i:2', 'c:methodOrRef', 'c:methodOrRef'],
  0x1a: ['str'],
  0x1b: ['blob'],
  0x1c: ['u2', 'c:memberForwarded', 'str', 'i:26'],
  0x1d: ['u4', 'i:4'],
  0x20: ['u4', 'u2', 'u2', 'u2', 'u2', 'u4', 'blob', 'str', 'str'],
  0x21: ['u4'],
  0x22: ['u4', 'u4', 'u4'],
  0x23: ['u2', 'u2', 'u2', 'u2', 'u4', 'blob', 'str', 'str', 'blob'],
  0x24: ['u4', 'i:32'],
  0x25: ['u4', 'u4', 'u4', 'i:32'],
  0x26: ['u4', 'str', 'blob'],
  0x27: ['u4', 'u4', 'str', 'str', 'c:implementation'],
  0x28: ['u4', 'u4', 'str', 'c:implementation'],
  0x29: ['i:2', 'i:2'],
  0x2a: ['u2', 'u2', 'c:typeOrMethod', 'str'],
  0x2b: ['c:methodOrRef', 'blob'],
  0x2c: ['i:42', 'c:tdr'],
};
const TABLE_ORDER = Array.from({ length: 46 }, (_, index) => index);

const ELEMENT_TYPES = {
  0x01: 'void', 0x02: 'bool', 0x03: 'char', 0x04: 'sbyte', 0x05: 'byte', 0x06: 'short', 0x07: 'ushort',
  0x08: 'int', 0x09: 'uint', 0x0a: 'long', 0x0b: 'ulong', 0x0c: 'float', 0x0d: 'double', 0x0e: 'string',
  0x16: 'TypedReference', 0x18: 'IntPtr', 0x19: 'UIntPtr', 0x1c: 'object',
};

function invalid(message) {
  return new UserError('DOTNET_INVALID', message);
}

function u16(data, offset) {
  if (offset < 0 || offset + 2 > data.length) throw invalid('The .NET metadata is truncated.');
  return data[offset] | (data[offset + 1] << 8);
}

function u32(data, offset) {
  if (offset < 0 || offset + 4 > data.length) throw invalid('The .NET metadata is truncated.');
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
}

// ECMA-335 II.23.2 compressed integers (big-endian prefix, unlike DEX LEB128).
function compressed(blob, offset) {
  if (offset >= blob.length) throw invalid('The .NET blob heap is truncated.');
  const first = blob[offset];
  if ((first & 0x80) === 0) return { value: first, offset: offset + 1 };
  if ((first & 0x40) === 0) {
    if (offset + 2 > blob.length) throw invalid('The .NET blob heap is truncated.');
    return { value: ((first & 0x3f) << 8) | blob[offset + 1], offset: offset + 2 };
  }
  if (offset + 4 > blob.length) throw invalid('The .NET blob heap is truncated.');
  return { value: (((first & 0x1f) << 24) | (blob[offset + 1] << 16) | (blob[offset + 2] << 8) | blob[offset + 3]) >>> 0, offset: offset + 4 };
}

function blobData(blob, index) {
  const header = compressed(blob, index);
  if (header.offset + header.value > blob.length) throw invalid('The .NET blob heap is truncated.');
  return blob.subarray(header.offset, header.offset + header.value);
}

function peSections(data) {
  const headerOffset = u32(data, 0x3c);
  if (data[headerOffset] !== 0x50 || data[headerOffset + 1] !== 0x45) return null;
  const coff = headerOffset + 4;
  const sectionCount = u16(data, coff + 2);
  const optionalSize = u16(data, coff + 16);
  const optional = coff + 20;
  const isPE32Plus = u16(data, optional) === 0x20b;
  const directoryOffset = optional + (isPE32Plus ? 112 : 96);
  const cliRva = u32(data, directoryOffset + 14 * 8);
  const cliSize = u32(data, directoryOffset + 14 * 8 + 4);
  const tableOffset = optional + optionalSize;
  if (sectionCount > 4096 || tableOffset + sectionCount * 40 > data.length) throw invalid('The PE section table is truncated.');
  const sections = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const offset = tableOffset + index * 40;
    let name = '';
    for (let position = 0; position < 8 && data[offset + position]; position += 1) {
      name += String.fromCharCode(data[offset + position]);
    }
    sections.push({
      name,
      virtualAddress: u32(data, offset + 12),
      virtualSize: u32(data, offset + 8),
      rawSize: u32(data, offset + 16),
      rawOffset: u32(data, offset + 20),
    });
  }
  return { sections, cliRva, cliSize, isPE32Plus };
}

function rvaToOffset(sections, rva) {
  for (const section of sections) {
    if (rva >= section.virtualAddress && rva < section.virtualAddress + Math.max(section.virtualSize, section.rawSize)) {
      return section.rawOffset + (rva - section.virtualAddress);
    }
  }
  return -1;
}

function decodeType(blob, offset, context) {
  if (offset >= blob.length) throw invalid('The .NET signature is truncated.');
  let code = blob[offset++];
  let byRef = false;
  if (code === 0x10) {
    byRef = true;
    code = blob[offset++];
  }
  if (code === 0x45) code = blob[offset++];
  while (code === 0x1f || code === 0x20) {
    offset = compressed(blob, offset).offset;
    code = blob[offset++];
  }
  if (code === 0x41) code = blob[offset++];
  if (ELEMENT_TYPES[code]) return { type: ELEMENT_TYPES[code] + (byRef ? '&' : ''), offset };
  const resolve = (encoded) => {
    const mask = (1 << context.typeDefOrRefTag) - 1;
    const tag = encoded & mask;
    const index = encoded >> context.typeDefOrRefTag;
    if (tag === 0) return context.typeDefNames[index - 1];
    if (tag === 1) return context.typeRefNames[index - 1];
    if (tag === 2) return (context.typeSpecNames || [])[index - 1];
    return null;
  };
  if (code === 0x11 || code === 0x12) {
    const encoded = compressed(blob, offset);
    offset = encoded.offset;
    return { type: (resolve(encoded.value) || 'object') + (byRef ? '&' : ''), offset };
  }
  if (code === 0x13 || code === 0x1e) {
    const number = compressed(blob, offset);
    offset = number.offset;
    return { type: `${code === 0x13 ? 'T' : 'M'}${number.value + 1}${byRef ? '&' : ''}`, offset };
  }
  if (code === 0x1d) {
    const element = decodeType(blob, offset, context);
    return { type: `${element.type}[]`, offset: element.offset };
  }
  if (code === 0x14) {
    const element = decodeType(blob, offset, context);
    offset = element.offset;
    const rank = compressed(blob, offset);
    offset = rank.offset;
    const sizes = compressed(blob, offset);
    offset = sizes.offset;
    for (let index = 0; index < sizes.value; index += 1) offset = compressed(blob, offset).offset;
    const bounds = compressed(blob, offset);
    offset = bounds.offset;
    for (let index = 0; index < bounds.value; index += 1) offset = compressed(blob, offset).offset;
    return { type: `${element.type}[${','.repeat(Math.max(0, rank.value - 1))}]`, offset };
  }
  if (code === 0x15) {
    offset += 1;
    const encoded = compressed(blob, offset);
    offset = encoded.offset;
    const name = resolve(encoded.value) || 'object';
    const count = compressed(blob, offset);
    offset = count.offset;
    const args = [];
    for (let index = 0; index < count.value; index += 1) {
      const argument = decodeType(blob, offset, context);
      args.push(argument.type);
      offset = argument.offset;
    }
    return { type: `${name}<${args.join(', ')}>`, offset };
  }
  if (code === 0x0f) {
    const pointer = decodeType(blob, offset, context);
    return { type: `${pointer.type}*`, offset: pointer.offset };
  }
  if (code === 0x1b) {
    const signature = decodeMethodSignature(blob, context, offset);
    return { type: 'IntPtr', offset: signature.offset };
  }
  return { type: 'object', offset };
}

function decodeMethodSignature(blob, context, start) {
  let offset = start || 0;
  if (offset >= blob.length) throw invalid('The .NET signature is truncated.');
  const flags = blob[offset++];
  let genericCount = 0;
  if ((flags & 0x10) !== 0) {
    const generic = compressed(blob, offset);
    offset = generic.offset;
    genericCount = generic.value;
  }
  const parameterCount = compressed(blob, offset);
  offset = parameterCount.offset;
  const returnType = decodeType(blob, offset, context);
  offset = returnType.offset;
  const parameters = [];
  for (let index = 0; index < parameterCount.value; index += 1) {
    const parameter = decodeType(blob, offset, context);
    parameters.push(parameter.type);
    offset = parameter.offset;
  }
  return { returnType: returnType.type, parameters, genericCount, offset };
}

function parseManaged(data) {
  const pe = peSections(data);
  if (!pe || !pe.cliRva) return null;
  const cliOffset = rvaToOffset(pe.sections, pe.cliRva);
  if (cliOffset < 0) return null;
  const metadataOffset = rvaToOffset(pe.sections, u32(data, cliOffset + 8));
  if (metadataOffset < 0) return null;
  if (data[metadataOffset] !== 0x42 || data[metadataOffset + 1] !== 0x53
      || data[metadataOffset + 2] !== 0x4a || data[metadataOffset + 3] !== 0x42) return null;
  const versionLength = u32(data, metadataOffset + 12);
  let position = metadataOffset + 16 + versionLength;
  while (position % 4) position += 1;
  const streamCount = u16(data, position + 2);
  position += 4;
  let strings = null;
  let blobs = null;
  let tables = -1;
  for (let index = 0; index < streamCount; index += 1) {
    const offset = u32(data, position);
    const size = u32(data, position + 4);
    position += 8;
    let name = '';
    while (position < data.length && data[position]) name += String.fromCharCode(data[position++]);
    position += 1;
    while (position % 4) position += 1;
    if (metadataOffset + offset + size > data.length) throw invalid('A .NET metadata stream points outside the file.');
    if (name === '#Strings') strings = data.subarray(metadataOffset + offset, metadataOffset + offset + size);
    else if (name === '#Blob') blobs = data.subarray(metadataOffset + offset, metadataOffset + offset + size);
    else if (name === '#~' || name === '#-') tables = metadataOffset + offset;
  }
  if (!strings || !blobs || tables < 0) return null;

  const readString = (index) => {
    if (index >= strings.length) return '';
    let end = index;
    while (end < strings.length && strings[end]) end += 1;
    return strings.subarray(index, end).toString('utf8');
  };
  const heapSizes = data[tables + 6];
  const stringSize = (heapSizes & 1) ? 4 : 2;
  const guidSize = (heapSizes & 2) ? 4 : 2;
  const blobSize = (heapSizes & 4) ? 4 : 2;
  let valid = 0n;
  for (let index = 0; index < 8; index += 1) valid |= BigInt(data[tables + 8 + index]) << BigInt(index * 8);
  let cursor = tables + 24;
  const present = [];
  const rowCounts = [];
  for (let table = 0; table < 64; table += 1) {
    if (((valid >> BigInt(table)) & 1n) === 0n) continue;
    present[table] = true;
    rowCounts[table] = u32(data, cursor);
    cursor += 4;
    if (rowCounts[table] > MAX_ROWS) throw invalid('A .NET metadata table is implausibly large.');
  }
  const typeDefOrRefTag = 2;
  const indexSize = (table) => (rowCounts[table] >= 65536 ? 4 : 2);
  const codedSize = (name) => {
    const definition = CODED_INDEXES[name];
    if (!definition) return 2;
    const largest = Math.max(0, ...definition.tables.map((table) => rowCounts[table] || 0));
    return largest >= (1 << (16 - definition.bits)) ? 4 : 2;
  };
  const columnSize = (column) => {
    if (column === 'u2') return 2;
    if (column === 'u4') return 4;
    if (column === 'str') return stringSize;
    if (column === 'guid') return guidSize;
    if (column === 'blob') return blobSize;
    if (column.startsWith('i:')) return indexSize(Number(column.slice(2)));
    if (column.startsWith('c:')) return codedSize(column.slice(2));
    return 2;
  };
  const rowSize = (columns) => columns.reduce((total, column) => total + columnSize(column), 0);
  const readColumn = (column, offset) => {
    if (column === 'u2') return u16(data, offset);
    if (column === 'u4') return u32(data, offset);
    if (column === 'str') return readString(stringSize === 4 ? u32(data, offset) : u16(data, offset));
    return columnSize(column) === 4 ? u32(data, offset) : u16(data, offset);
  };
  const starts = {};
  let tableCursor = cursor;
  for (const table of TABLE_ORDER) {
    if (!present[table]) continue;
    const size = rowSize(TABLE_COLUMNS[table] || []);
    starts[table] = tableCursor;
    tableCursor += size * rowCounts[table];
    if (tableCursor > data.length) throw invalid('A .NET metadata table points outside the file.');
  }

  const typeRefNames = [];
  if (present[1]) {
    const size = rowSize(TABLE_COLUMNS[1]);
    const scopeSize = columnSize('c:res');
    for (let row = 0; row < rowCounts[1]; row += 1) {
      const offset = starts[1] + row * size;
      const name = readColumn('str', offset + scopeSize);
      const namespace = readColumn('str', offset + scopeSize + stringSize);
      typeRefNames.push(namespace ? `${namespace}.${name}` : name);
    }
  }

  const typeDefNames = [];
  const classes = [];
  if (present[2]) {
    const size = rowSize(TABLE_COLUMNS[2]);
    for (let row = 0; row < rowCounts[2]; row += 1) {
      const offset = starts[2] + row * size;
      const flags = readColumn('u4', offset);
      const name = readColumn('str', offset + 4);
      const namespace = readColumn('str', offset + 4 + stringSize);
      const extendsOffset = offset + 4 + stringSize * 2;
      const extendsValue = readColumn('c:tdr', extendsOffset);
      const fieldList = readColumn('i:4', extendsOffset + columnSize('c:tdr'));
      const methodList = readColumn('i:6', extendsOffset + columnSize('c:tdr') + columnSize('i:4'));
      typeDefNames.push(namespace ? `${namespace}.${name}` : name);
      classes.push({
        name, namespace, full: namespace ? `${namespace}.${name}` : name, flags,
        extendsTag: extendsValue & ((1 << typeDefOrRefTag) - 1), extendsIndex: extendsValue >> typeDefOrRefTag,
        extends: null, fieldList, methodList, fields: [], methods: [],
      });
    }
  }
  for (const item of classes) {
    if (item.extendsTag === 0) item.extends = typeDefNames[item.extendsIndex - 1] || null;
    else if (item.extendsTag === 1) item.extends = typeRefNames[item.extendsIndex - 1] || null;
  }
  const ownerOf = (listKey, row) => {
    for (let index = classes.length - 1; index >= 0; index -= 1) {
      if (classes[index][listKey] <= row + 1) return classes[index];
    }
    return null;
  };
  const context = { typeDefNames, typeRefNames, typeDefOrRefTag };
  if (present[4]) {
    const size = rowSize(TABLE_COLUMNS[4]);
    for (let row = 0; row < rowCounts[4]; row += 1) {
      const offset = starts[4] + row * size;
      const flags = readColumn('u2', offset);
      const name = readColumn('str', offset + 2);
      const signature = readColumn('blob', offset + 2 + stringSize);
      let type = '?';
      try {
        type = decodeType(blobData(blobs, signature), 1, context).type;
      } catch { /* An undecodable field signature stays unknown. */ }
      const owner = ownerOf('fieldList', row);
      if (owner) owner.fields.push({ name, type, flags });
    }
  }
  if (present[6]) {
    const size = rowSize(TABLE_COLUMNS[6]);
    for (let row = 0; row < rowCounts[6]; row += 1) {
      const offset = starts[6] + row * size;
      const rva = u32(data, offset);
      const flags = u16(data, offset + 6);
      const name = readColumn('str', offset + 8);
      const signature = readColumn('blob', offset + 8 + stringSize);
      let returnType = '?';
      let parameters = [];
      let genericCount = 0;
      try {
        const decoded = decodeMethodSignature(blobData(blobs, signature), context, 0);
        returnType = decoded.returnType;
        parameters = decoded.parameters;
        genericCount = decoded.genericCount;
      } catch { /* An undecodable method signature stays unknown. */ }
      const owner = ownerOf('methodList', row);
      if (owner) owner.methods.push({ name, returnType, parameters, flags, rva, genericCount });
    }
  }
  return { classes, typeRefNames, typeDefNames };
}

/** Returns the managed types of a .NET assembly, or {@code null} when the file has no readable metadata. */
export function parseDotNet(data) {
  try {
    return parseManaged(data);
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
}

function classModifiers(flags) {
  const out = [];
  const access = flags & 0x7;
  if (access === 0x1 || access === 0x2) out.push('public');
  else if (access === 0x3) out.push('private');
  else if (access === 0x4) out.push('protected');
  else if (access === 0x5) out.push('internal');
  else if (access === 0x6) out.push('private protected');
  else if (access === 0x7) out.push('protected internal');
  if ((flags & 0x80) && (flags & 0x100)) out.push('static');
  else {
    if (flags & 0x80) out.push('abstract');
    if (flags & 0x100) out.push('sealed');
  }
  return out.join(' ');
}

function fieldModifiers(flags) {
  const out = [];
  const access = flags & 0x7;
  if (access === 0x6) out.push('public');
  else if (access === 0x1) out.push('private');
  else if (access === 0x3) out.push('internal');
  else if (access === 0x4) out.push('protected');
  else if (access === 0x5) out.push('protected internal');
  else if (access === 0x2) out.push('private protected');
  // Constant values are not decoded, so literal fields keep their structure without a fake value.
  if (flags & 0x10 || flags & 0x40) out.push('static');
  if (flags & 0x20 || flags & 0x40) out.push('readonly');
  return out.join(' ');
}

function methodModifiers(flags, isInterface) {
  const out = [];
  const access = flags & 0x7;
  if (!isInterface) {
    if (access === 0x6) out.push('public');
    else if (access === 0x1) out.push('private');
    else if (access === 0x2) out.push('private protected');
    else if (access === 0x3) out.push('internal');
    else if (access === 0x4) out.push('protected');
    else if (access === 0x5) out.push('protected internal');
  }
  if (flags & 0x10) out.push('static');
  if (flags & 0x400) out.push('abstract');
  else if ((flags & 0x40) && !isInterface) out.push('virtual');
  return out.join(' ');
}

function csType(type) {
  return String(type || 'object').replace(/`\d+/g, '').replace(/&$/, '');
}

function csParameterType(type) {
  const value = String(type || 'object');
  return (value.endsWith('&') ? 'ref ' : '') + csType(value);
}

function safeIdentifier(name) {
  let value = String(name || 'Recovered').replace(/[^A-Za-z0-9_$]/g, '_').replace(/\$/g, '_').replace(/^(?=\d)/, '_');
  if (CS_KEYWORDS.has(value)) value = `@${value}`;
  return value;
}

function safeSourcePath(base, extension) {
  return String(base || '').split('\\').join('/').split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .map((part) => part.replace(/[<>:"|?*\x00-\x1f]/g, '_')).join('/') || `source.${extension}`;
}

/**
 * Generates one C# stub per type. Type, field, and method signatures come from real metadata;
 * method bodies throw because PolyForge does not decompile IL.
 */
export function dotnetToCSharpFiles(classes) {
  const files = [];
  const usedNames = new Map();
  const real = classes.filter((item) => item.name !== '<Module>' && item.full !== '<Module>');
  const truncated = real.length > MAX_GENERATED_FILES;
  const selected = truncated ? real.slice(0, MAX_GENERATED_FILES) : real;
  const typeIds = new Map(classes.map((item, index) => [item, index + 1]));
  for (const item of selected) {
    const namespace = item.namespace || '';
    const arityMatch = /`(\d+)$/.exec(item.name || '');
    const arity = arityMatch ? Math.min(8, Number(arityMatch[1])) : 0;
    const typeName = safeIdentifier(String(item.name || 'Recovered').replace(/`\d+$/, ''));
    const typeParameters = arity ? `<${Array.from({ length: arity }, (_, index) => `T${index + 1}`).join(', ')}>` : '';
    const modifiers = classModifiers(item.flags || 0);
    const baseName = csType(item.extends || '');
    const isStruct = /(^|\.)ValueType$/.test(baseName);
    const isEnum = /(^|\.)Enum$/.test(baseName);
    const isDelegate = /(^|\.)MulticastDelegate$/.test(baseName);
    const isInterface = (item.flags & 0x20) !== 0;
    const kind = isEnum ? 'enum' : isStruct ? 'struct' : isInterface ? 'interface' : 'class';
    let head = `${modifiers ? `${modifiers} ` : ''}${kind} ${typeName}${typeParameters}`;
    if (!isStruct && !isEnum && !isDelegate && item.extends
        && !/(^|\.)(Object|ValueType|Enum|MulticastDelegate)$/.test(baseName)) {
      head += ` : ${baseName}`;
    }
    const lines = [];
    lines.push('// ── PolyForge 从 .NET #~ 元数据还原：类/字段/方法签名真实，方法体未还原 ──');
    lines.push(`// 二进制类型名 : ${item.full || item.name}`);
    lines.push('using System;');
    lines.push('using System.Collections.Generic;');
    if (namespace) {
      lines.push('');
      lines.push(`namespace ${namespace}\n{`);
    }
    const indent = namespace ? '    ' : '';
    lines.push('');
    lines.push(`${indent}${head} {`);
    if (item.fields && item.fields.length) {
      lines.push(`${indent}    // ── 字段（类型/名称来自元数据，初始值未还原）──`);
      for (const field of item.fields) {
        if (isEnum && field.name === 'value__') continue;
        const name = safeIdentifier(field.name);
        if (isEnum) {
          lines.push(`${indent}    ${name},`);
          continue;
        }
        const fieldMods = fieldModifiers(field.flags || 0);
        lines.push(`${indent}    ${fieldMods ? `${fieldMods} ` : ''}${csType(field.type)} ${name};`);
      }
    }
    if (item.methods && item.methods.length && !isEnum) {
      lines.push('');
      lines.push(`${indent}    // ── 方法（签名来自元数据；方法体需 ILSpy 反编译后导入）──`);
      for (const method of item.methods) {
        const isStaticConstructor = method.name === '.cctor';
        const isConstructor = method.name === '.ctor';
        if (isStaticConstructor && method.rva === 0) continue;
        const methodMods = methodModifiers(method.flags || 0, isInterface);
        const parameters = (method.parameters || []).map((type, index) => `${csParameterType(type)} p${index}`).join(', ');
        const generic = method.genericCount > 0
          ? `<${Array.from({ length: method.genericCount }, (_, index) => `M${index + 1}`).join(', ')}>` : '';
        const name = `${isStaticConstructor || isConstructor ? typeName : safeIdentifier(method.name)}${generic}`;
        const returnType = isConstructor || isStaticConstructor ? '' : `${csType(method.returnType)} `;
        const prefix = isStaticConstructor
          ? `static ${methodMods ? `${methodMods.replace(/\bstatic\s+/, '')} ` : ''}`
          : (methodMods ? `${methodMods} ` : '');
        const noBody = !isStaticConstructor && ((method.flags & (0x400 | 0x2000)) !== 0 || isInterface);
        const declaration = `${prefix}${returnType}${name}(${parameters})`;
        if (noBody) {
          lines.push(`${indent}    ${declaration};`);
        } else {
          lines.push(`${indent}    ${declaration} {`);
          lines.push(`${indent}        // TODO: 方法体未还原；请导入 ILSpy 生成的完整源码。`);
          if (!isConstructor && !isStaticConstructor && returnType && returnType !== 'void ') {
            lines.push(`${indent}        throw new NotImplementedException();`);
          }
          lines.push(`${indent}    }`);
        }
      }
    }
    lines.push(`${indent}}`);
    if (namespace) lines.push('}');
    const nameKey = `${namespace ? `${namespace}.` : ''}${typeName}`;
    const used = (usedNames.get(nameKey) || 0) + 1;
    usedNames.set(nameKey, used);
    const fileName = used > 1 ? `${typeName}_${typeIds.get(item)}` : typeName;
    const relative = `${namespace ? `${namespace.replace(/\./g, '/')}/` : ''}${fileName}.cs`;
    files.push({ path: safeSourcePath(`sources/csharp/${relative}`, 'cs'), code: lines.join('\n'), lang: 'csharp' });
  }
  return { files, truncated };
}
