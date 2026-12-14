// Ported from CrossPlatformAppConverter (https://github.com/lcz-ok/CrossPlatformAppConverter),
// created by Liu Chenzhi. Adapted for PolyForge Studio to work on Node buffers.

export function detectMagic(data) {
  if (!data || data.length < 4) return null;
  const matches = (offset, text) => {
    if (data.length < offset + text.length) return false;
    for (let index = 0; index < text.length; index += 1) {
      if (data[offset + index] !== text.charCodeAt(index)) return false;
    }
    return true;
  };
  if (data[0] === 0x4d && data[1] === 0x5a) return { fmt: 'PE', os: 'Windows' };
  if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0
      && data[4] === 0xa1 && data[5] === 0xb1 && data[6] === 0x1a && data[7] === 0xe1) {
    return { fmt: 'MSI', os: 'Windows' };
  }
  if (data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c && data[3] === 0x46) {
    if (data[8] === 0x41 && data[9] === 0x49 && (data[10] === 0x01 || data[10] === 0x02)) {
      return { fmt: 'APPIMAGE', os: 'Linux' };
    }
    return { fmt: 'ELF', os: 'Linux/Android' };
  }
  if (data[0] === 0x21 && data[1] === 0x3c && data[2] === 0x61 && data[3] === 0x72) {
    if (matches(8, 'debian-binary')) return { fmt: 'DEB', os: 'Linux' };
    return { fmt: 'AR', os: '' };
  }
  if (data[0] === 0xed && data[1] === 0xab && data[2] === 0xee && data[3] === 0xbf) return { fmt: 'RPM', os: 'Linux' };
  if (data[0] === 0x68 && data[1] === 0x73 && data[2] === 0x71 && data[3] === 0x73) return { fmt: 'SQUASHFS', os: 'Linux' };
  if (data[0] === 0x50 && data[1] === 0x4b && (data[2] === 0x03 || data[2] === 0x05) && (data[3] === 0x04 || data[3] === 0x06)) {
    return { fmt: 'ZIP', os: '' };
  }
  if (data[0] === 0x64 && data[1] === 0x65 && data[2] === 0x78 && data[3] === 0x0a) return { fmt: 'DEX', os: 'Android' };
  // 0xCAFEBABE is shared by Java class files and Mach-O universal binaries.
  if (data[0] === 0xca && data[1] === 0xfe && data[2] === 0xba && data[3] === 0xbe) return { fmt: 'CLASS', os: 'JVM/macOS' };
  if (data[0] === 0xce && data[1] === 0xfa && data[2] === 0xed && data[3] === 0xfe) return { fmt: 'MACHO', os: 'macOS/iOS' };
  if (data[0] === 0x00 && data[1] === 0x61 && data[2] === 0x73 && data[3] === 0x6d) return { fmt: 'WASM', os: 'Web' };
  return null;
}

export function looksTextual(data, limit = 1024) {
  const count = Math.min(data.length, limit);
  if (!count) return false;
  let zeros = 0;
  for (let index = 0; index < count; index += 1) {
    if (data[index] === 0) zeros += 1;
  }
  return zeros / count < 0.05;
}
