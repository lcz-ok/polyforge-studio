import path from 'node:path';

export const TARGETS = new Set(['exe', 'apk']);
export const SOURCE_LANGUAGES = new Set(['python', 'c', 'cpp', 'web', 'go', 'rust', 'csharp']);

export class UserError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UserError';
    this.code = code;
  }
}

export function toPosix(value) {
  return value.split(path.sep).join('/');
}

export function languageForFile(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === '.py' || extension === '.pyw') return 'python';
  if (extension === '.c') return 'c';
  if (['.cc', '.cpp', '.cxx', '.c++'].includes(extension)) return 'cpp';
  if (['.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.svg'].includes(extension)) return 'web';
  if (extension === '.go') return 'go';
  if (extension === '.rs') return 'rust';
  if (extension === '.cs') return 'csharp';
  if (extension === '.java') return 'java';
  if (extension === '.rb') return 'ruby';
  if (extension === '.php') return 'php';
  if (extension === '.swift') return 'swift';
  if (extension === '.kt' || extension === '.kts') return 'kotlin';
  if (extension === '.sh' || extension === '.bash') return 'shell';
  if (extension === '.sql') return 'sql';
  if (extension === '.xml') return 'xml';
  if (extension === '.gradle') return 'gradle';
  if (extension === '.dart') return 'dart';
  if (extension === '.lua') return 'lua';
  if (extension === '.pl' || extension === '.pm') return 'perl';
  if (['.ps1', '.bat', '.cmd'].includes(extension)) return 'powershell';
  if (extension === '.md') return 'markdown';
  if (extension === '.yaml' || extension === '.yml') return 'yaml';
  return null;
}

export function isEntryCandidate(filePath, language) {
  const extension = path.extname(filePath).toLowerCase();
  if (language === 'python') return extension === '.py' || extension === '.pyw';
  if (language === 'c') return extension === '.c';
  if (language === 'cpp') return ['.cc', '.cpp', '.cxx', '.c++'].includes(extension);
  if (language === 'web') return extension === '.html' || extension === '.htm';
  if (language === 'go') return extension === '.go';
  if (language === 'rust') return extension === '.rs';
  if (language === 'csharp') return extension === '.cs';
  return false;
}

export function suggestEntry(files, language) {
  const candidates = files.filter((file) => isEntryCandidate(file, language));
  const preferredByLanguage = {
    web: ['index.html', 'index.htm', 'src/index.html', 'public/index.html', 'dist/index.html'],
    python: ['main.py', 'app.py', '__main__.py', 'src/main.py', 'src/app.py'],
    go: ['main.go', 'cmd/main.go', 'src/main.go'],
    rust: ['src/main.rs', 'main.rs'],
    csharp: ['Program.cs', 'program.cs', 'src/Program.cs'],
    c: ['main.c', 'src/main.c'],
    cpp: ['main.cpp', 'main.cc', 'src/main.cpp', 'src/main.cc'],
  };
  for (const name of preferredByLanguage[language] || []) {
    const match = candidates.find((file) => file.toLowerCase() === name.toLowerCase());
    if (match) return match;
  }
  return candidates.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0] || null;
}

export function normalizeProjectPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) {
    throw new UserError('INVALID_PATH', 'A valid relative project path is required.');
  }
  const normalized = value.replace(/\\/g, '/');
  const parts = normalized.split('/');
  if (normalized.startsWith('/') || /^[a-z]:/i.test(normalized)
      || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new UserError('INVALID_PATH', 'Project paths must be relative and cannot contain traversal segments.');
  }
  return parts.join('/');
}

export function assertInside(root, relativePath) {
  if (!relativePath || typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new UserError('INVALID_ENTRY', 'A valid startup file is required.');
  }
  let normalized;
  try {
    normalized = normalizeProjectPath(relativePath);
  } catch {
    throw new UserError('INVALID_ENTRY', 'The startup file must be inside the imported project.');
  }
  const resolved = path.resolve(root, ...normalized.split('/'));
  const relative = path.relative(path.resolve(root), resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new UserError('INVALID_ENTRY', 'The startup file must be inside the imported project.');
  }
  return resolved;
}

export function appSlug(value) {
  const slug = String(value || 'my-app')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'my-app';
}

export function androidAppId(value) {
  const suffix = appSlug(value).replace(/-/g, '').replace(/^[0-9]+/, '');
  return `app.polyforge.${suffix || 'application'}`;
}

export function targetSupport(language, target, platform = process.platform) {
  if (!SOURCE_LANGUAGES.has(language)) return { ok: false, code: 'UNSUPPORTED_LANGUAGE' };
  if (!TARGETS.has(target)) return { ok: false, code: 'UNSUPPORTED_TARGET' };
  if (target === 'apk' && language !== 'web') return { ok: false, code: 'APK_WEB_ONLY' };
  if (target === 'exe' && platform !== 'win32') return { ok: false, code: 'EXE_WINDOWS_ONLY' };
  return { ok: true };
}

export function sanitizeLog(value) {
  return String(value)
    .replace(/github_pat_[A-Za-z0-9_]+/g, '[REDACTED_TOKEN]')
    .replace(/gh[pousr]_[A-Za-z0-9]+/g, '[REDACTED_TOKEN]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_API_KEY]')
    .replace(/(authorization\s*[:=]\s*bearer\s+)[^\s,;]+/gi, '$1[REDACTED_API_KEY]')
    .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1[REDACTED]@');
}

export function validateRepositoryName(value) {
  const name = String(value || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(name) || name.endsWith('.git')) {
    throw new UserError('INVALID_REPOSITORY', 'Enter a valid GitHub repository name.');
  }
  return name;
}

export function publicProject(project) {
  if (!project) return null;
  return {
    root: project.root,
    name: project.name,
    language: project.language,
    entry: project.entry,
    files: project.files,
    sourceKind: project.sourceKind,
    hasCMake: project.hasCMake,
    hasRequirements: project.hasRequirements,
  };
}
