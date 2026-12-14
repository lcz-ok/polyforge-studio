// Ported from CrossPlatformAppConverter (https://github.com/lcz-ok/CrossPlatformAppConverter),
// created by Liu Chenzhi. Adapted for PolyForge Studio with bounds checks and Node buffers.
// Real DEX metadata parsing: classes, fields, and method signatures. Method bodies are not decompiled.

import { UserError } from './util.js';

const MAX_TABLE_ENTRIES = 5_000_000;
export const MAX_GENERATED_FILES = 50_000;

const JAVA_KEYWORDS = new Set([
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue',
  'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'goto', 'if',
  'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private',
  'protected', 'public', 'return', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this',
  'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'record', 'sealed', 'permits', 'var', 'yield',
]);
const PRIMITIVES = new Set(['void', 'boolean', 'byte', 'short', 'char', 'int', 'long', 'float', 'double']);

function invalid(message) {
  return new UserError('DEX_INVALID', message);
}

function uleb128(data, offset) {
  let result = 0;
  let shift = 0;
  let byte;
  do {
    if (offset >= data.length) throw invalid('The DEX file ends inside a LEB128 value.');
    byte = data[offset++];
    result |= (byte & 0x7f) << shift;
    shift += 7;
  } while (byte & 0x80);
  return { value: result >>> 0, offset };
}

function mutf8Decode(data, offset, byteLength) {
  const end = offset + byteLength;
  let out = '';
  while (offset < end) {
    const byte = data[offset++];
    if (byte < 0x80) out += String.fromCharCode(byte);
    else if ((byte & 0xe0) === 0xc0) out += String.fromCharCode(((byte & 0x1f) << 6) | (data[offset++] & 0x3f));
    else if ((byte & 0xf0) === 0xe0) {
      out += String.fromCharCode(((byte & 0x0f) << 12) | ((data[offset++] & 0x3f) << 6) | (data[offset++] & 0x3f));
    } else offset += 1;
  }
  return out;
}

export function descriptorToJava(descriptor) {
  let dimensions = 0;
  let index = 0;
  while (descriptor[index] === '[') {
    dimensions += 1;
    index += 1;
  }
  const code = descriptor[index];
  let base;
  if (code === 'L') base = descriptor.slice(index + 1, descriptor.length - 1).replace(/\//g, '.');
  else base = { V: 'void', Z: 'boolean', B: 'byte', S: 'short', C: 'char', I: 'int', J: 'long', F: 'float', D: 'double' }[code] || code;
  return base + '[]'.repeat(dimensions);
}

function requireTable(data, offset, count, entrySize) {
  if (count > MAX_TABLE_ENTRIES || offset + count * entrySize > data.length) {
    throw invalid('A DEX table points outside the file.');
  }
}

export function parseDex(data) {
  if (!data || data.length < 0x70 || data[0] !== 0x64 || data[1] !== 0x65 || data[2] !== 0x78 || data[3] !== 0x0a) {
    return null;
  }
  const u16 = (offset) => data[offset] | (data[offset + 1] << 8);
  const u32 = (offset) => (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
  const fileSize = u32(0x20);
  const stringSize = u32(0x38);
  const stringOffset = u32(0x3c);
  const typeSize = u32(0x40);
  const typeOffset = u32(0x44);
  const protoSize = u32(0x48);
  const protoOffset = u32(0x4c);
  const fieldSize = u32(0x50);
  const fieldOffset = u32(0x54);
  const methodSize = u32(0x58);
  const methodOffset = u32(0x5c);
  const classSize = u32(0x60);
  const classOffset = u32(0x64);
  requireTable(data, stringOffset, stringSize, 4);
  requireTable(data, typeOffset, typeSize, 4);
  requireTable(data, protoOffset, protoSize, 12);
  requireTable(data, fieldOffset, fieldSize, 8);
  requireTable(data, methodOffset, methodSize, 8);
  requireTable(data, classOffset, classSize, 32);

  const strings = [];
  for (let index = 0; index < stringSize; index += 1) {
    let position = u32(stringOffset + index * 4);
    if (position >= data.length) throw invalid('A DEX string points outside the file.');
    position = uleb128(data, position).offset;
    let end = position;
    while (end < data.length && data[end] !== 0) end += 1;
    if (end >= data.length) throw invalid('A DEX string is not terminated.');
    strings.push(mutf8Decode(data, position, end - position));
  }

  const types = [];
  for (let index = 0; index < typeSize; index += 1) types.push(strings[u32(typeOffset + index * 4)] || '');

  const protos = [];
  for (let index = 0; index < protoSize; index += 1) {
    const offset = protoOffset + index * 12;
    const returnType = descriptorToJava(types[u32(offset + 4)] || 'V');
    const parametersOffset = u32(offset + 8);
    const parameters = [];
    if (parametersOffset) {
      if (parametersOffset + 4 > data.length) throw invalid('A DEX parameter list points outside the file.');
      const size = u32(parametersOffset);
      if (size > MAX_TABLE_ENTRIES || parametersOffset + 4 + size * 2 > data.length) {
        throw invalid('A DEX parameter list is truncated.');
      }
      for (let item = 0; item < size; item += 1) {
        parameters.push(descriptorToJava(types[u16(parametersOffset + 4 + item * 2)] || ''));
      }
    }
    protos.push({ returnType, parameters });
  }

  const fields = [];
  for (let index = 0; index < fieldSize; index += 1) {
    const offset = fieldOffset + index * 8;
    fields.push({ type: descriptorToJava(types[u16(offset + 2)] || ''), name: strings[u32(offset + 4)] });
  }

  const methods = [];
  for (let index = 0; index < methodSize; index += 1) {
    const offset = methodOffset + index * 8;
    methods.push({ protoIndex: u16(offset + 2), name: strings[u32(offset + 4)] });
  }

  const classes = [];
  for (let index = 0; index < classSize; index += 1) {
    const offset = classOffset + index * 32;
    const access = u32(offset + 4);
    const superIndex = u32(offset + 8);
    const interfacesOffset = u32(offset + 12);
    const sourceFileIndex = u32(offset + 16);
    const classDataOffset = u32(offset + 24);
    const item = {
      name: descriptorToJava(types[u32(offset)] || ''),
      access,
      super: superIndex !== 0xffffffff ? descriptorToJava(types[superIndex] || '') : null,
      interfaces: [],
      source: sourceFileIndex !== 0xffffffff ? strings[sourceFileIndex] : null,
      fields: [],
      methods: [],
    };
    if (interfacesOffset) {
      if (interfacesOffset + 4 > data.length) throw invalid('A DEX interface list points outside the file.');
      const size = u32(interfacesOffset);
      if (size > MAX_TABLE_ENTRIES || interfacesOffset + 4 + size * 2 > data.length) {
        throw invalid('A DEX interface list is truncated.');
      }
      for (let entry = 0; entry < size; entry += 1) {
        item.interfaces.push(descriptorToJava(types[u16(interfacesOffset + 4 + entry * 2)] || ''));
      }
    }
    if (classDataOffset) {
      if (classDataOffset >= data.length) throw invalid('A DEX class_data item points outside the file.');
      let position = classDataOffset;
      const read = () => {
        const value = uleb128(data, position);
        position = value.offset;
        return value.value;
      };
      const staticCount = read();
      const instanceCount = read();
      const directCount = read();
      const virtualCount = read();
      let fieldIndex = 0;
      for (let entry = 0; entry < staticCount; entry += 1) {
        fieldIndex += read();
        const flags = read();
        const field = fields[fieldIndex];
        if (field) item.fields.push({ name: field.name, type: field.type, flags, kind: 'static' });
      }
      fieldIndex = 0;
      for (let entry = 0; entry < instanceCount; entry += 1) {
        fieldIndex += read();
        const flags = read();
        const field = fields[fieldIndex];
        if (field) item.fields.push({ name: field.name, type: field.type, flags, kind: 'instance' });
      }
      let methodIndex = 0;
      const readMethods = (count, kind) => {
        methodIndex = 0;
        for (let entry = 0; entry < count; entry += 1) {
          methodIndex += read();
          const flags = read();
          const codeOffset = read();
          const method = methods[methodIndex];
          if (!method) continue;
          const proto = protos[method.protoIndex] || { returnType: 'void', parameters: [] };
          item.methods.push({
            name: method.name,
            returnType: proto.returnType,
            parameters: proto.parameters,
            flags,
            codeOffset,
            kind,
          });
        }
      };
      readMethods(directCount, 'direct');
      readMethods(virtualCount, 'virtual');
    }
    classes.push(item);
  }
  return {
    fileSize,
    classes,
    counts: { strings: stringSize, types: typeSize, protos: protoSize, fields: fieldSize, methods: methodSize, classes: classSize },
  };
}

function visibility(flags) {
  if (flags & 0x1) return 'public';
  if (flags & 0x2) return 'private';
  if (flags & 0x4) return 'protected';
  return '';
}

function classModifiers(flags) {
  const out = [];
  const visible = visibility(flags);
  if (visible) out.push(visible);
  if (flags & 0x10) out.push('final');
  if (flags & 0x400) out.push('abstract');
  return out.join(' ');
}

function fieldModifiers(flags) {
  const out = [];
  const visible = visibility(flags);
  if (visible) out.push(visible);
  if (flags & 0x8) out.push('static');
  if (flags & 0x10) out.push('final');
  if (flags & 0x40) out.push('volatile');
  if (flags & 0x80) out.push('transient');
  return out.join(' ');
}

function methodModifiers(flags) {
  const out = [];
  const visible = visibility(flags);
  if (visible) out.push(visible);
  if (flags & 0x8) out.push('static');
  if (flags & 0x10) out.push('final');
  if (flags & 0x20) out.push('synchronized');
  if (flags & 0x100) out.push('native');
  if (flags & 0x400) out.push('abstract');
  return out.join(' ');
}

function javaDefault(type) {
  if (type === 'boolean') return 'false';
  if (type === 'char') return "'\\0'";
  if (['byte', 'short', 'int', 'long', 'float', 'double'].includes(type)) return '0';
  return 'null';
}

function packageOf(name) {
  const index = String(name).lastIndexOf('.');
  return index > 0 ? name.slice(0, index) : '';
}

function shortName(name) {
  return String(name).split('.').pop();
}

function safeIdentifier(name) {
  let value = String(name || 'Recovered').replace(/[^A-Za-z0-9_$]/g, '_').replace(/\$/g, '_').replace(/^(?=\d)/, '_');
  if (JAVA_KEYWORDS.has(value)) value += '_';
  return value;
}

function javaType(type, ownMap) {
  const source = String(type || 'void');
  const dimensions = (source.match(/(?:\[\])+$/) || [''])[0];
  let base = source.slice(0, source.length - dimensions.length);
  if (ownMap && ownMap[base]) return ownMap[base] + dimensions;
  base = base.replace(/\$/g, '.').split('.').map((part) => {
    let value = part.replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=\d)/, '_');
    if (!PRIMITIVES.has(value) && JAVA_KEYWORDS.has(value)) value += '_';
    return value;
  }).join('.');
  return base + dimensions;
}

function safeSourcePath(base, extension) {
  return String(base || '').split('\\').join('/').split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .map((part) => part.replace(/[<>:"|?*\x00-\x1f]/g, '_')).join('/') || `source.${extension}`;
}

/**
 * Generates one Java stub per class. Class, field, and method signatures come from real metadata;
 * every method body is an honest placeholder because PolyForge does not decompile bytecode.
 */
export function dexToJavaFiles(classes) {
  const files = [];
  const truncated = classes.length > MAX_GENERATED_FILES;
  const selected = truncated ? classes.slice(0, MAX_GENERATED_FILES) : classes;
  const ownMap = {};
  for (const item of selected) {
    const pkg = packageOf(item.name);
    ownMap[item.name] = (pkg ? `${pkg}.` : '') + safeIdentifier(shortName(item.name));
  }
  for (const item of selected) {
    const pkg = packageOf(item.name);
    const simple = safeIdentifier(shortName(item.name));
    const modifiers = classModifiers(item.access);
    const isInterface = (item.access & 0x200) !== 0;
    const isEnum = (item.access & 0x4000) !== 0;
    const isAnnotation = (item.access & 0x2000) !== 0;
    const kind = isAnnotation ? '@interface' : isInterface ? 'interface' : isEnum ? 'enum' : 'class';
    let head = `${modifiers ? `${modifiers} ` : ''}${kind} ${simple}`;
    if (!isInterface && !isAnnotation && !isEnum && item.super && item.super !== 'java.lang.Object') {
      head += ` extends ${javaType(item.super, ownMap)}`;
    }
    if (item.interfaces && item.interfaces.length) {
      head += `${isInterface || isAnnotation ? ' extends ' : ' implements '}${item.interfaces.map((type) => javaType(type, ownMap)).join(', ')}`;
    }
    const lines = [];
    if (pkg) lines.push(`package ${pkg};`);
    lines.push('');
    lines.push('// ── PolyForge 从 DEX 元数据还原：类/字段/方法签名真实，方法体未还原 ──');
    lines.push(`// 二进制类名 : ${item.name}`);
    if (item.source) lines.push(`// 原始源文件 : ${item.source}`);
    lines.push(`${head} {`);
    if (item.fields && item.fields.length) {
      lines.push('    // ── 字段（类型/名称来自元数据，初始值未还原）──');
      for (const field of item.fields) {
        const fieldMods = fieldModifiers(field.flags);
        const name = safeIdentifier(field.name);
        // Final fields get a safe default so the exported stub still compiles.
        const initial = (field.flags & 0x10) !== 0 ? ` = ${javaDefault(field.type)}` : '';
        lines.push(`    ${fieldMods ? `${fieldMods} ` : ''}${javaType(field.type, ownMap)} ${name}${initial};`);
      }
    }
    if (item.methods && item.methods.length) {
      lines.push('');
      lines.push('    // ── 方法（签名来自元数据；方法体需 jadx 反编译后导入）──');
      for (const method of item.methods) {
        const methodMods = methodModifiers(method.flags);
        const parameters = (method.parameters || []).map((type, index) => `${javaType(type, ownMap)} p${index}`).join(', ');
        let declaration;
        if (method.name === '<init>') {
          declaration = `${methodMods ? `${methodMods} ` : ''}${simple}(${parameters})`;
        } else if (method.name === '<clinit>') {
          if (method.codeOffset === 0) continue;
          lines.push('    static {');
          lines.push('        // TODO: 静态初始化器方法体未还原');
          lines.push('    }');
          continue;
        } else {
          const name = safeIdentifier(method.name);
          declaration = `${methodMods ? `${methodMods} ` : ''}${javaType(method.returnType, ownMap)} ${name}(${parameters})`;
        }
        const noBody = (method.flags & (0x100 | 0x400)) !== 0 || isInterface || isAnnotation;
        if (noBody) {
          lines.push(`    ${declaration};`);
        } else {
          lines.push(`    ${declaration} {`);
          lines.push('        // TODO: 方法体未还原 — PolyForge 读取了真实签名，但没有反编译字节码。');
          lines.push('        //       用 jadx 导出完整源码或 ZIP 后，在 PolyForge 中使用「导入反编译源码」载入。');
          if (method.name === '<init>') {
            if (item.super && item.super !== 'java.lang.Object') lines.push('        super();');
          } else if (method.returnType && method.returnType !== 'void') {
            lines.push(`        return ${javaDefault(method.returnType)};`);
          } else {
            lines.push('        // 无返回值方法：方法体待导入。');
          }
          lines.push('    }');
        }
      }
    }
    lines.push('}');
    const relative = `${pkg ? `${pkg.replace(/\./g, '/')}/` : ''}${simple}.java`;
    files.push({ path: safeSourcePath(`sources/java/${relative}`, 'java'), code: lines.join('\n'), lang: 'java' });
  }
  return { files, truncated };
}
