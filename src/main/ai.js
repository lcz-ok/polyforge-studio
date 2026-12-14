import electron from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { UserError, normalizeProjectPath, sanitizeLog } from './util.js';
import { getProject, readProjectFile } from './project.js';

const { app, safeStorage } = electron;
const DEFAULT_SETTINGS = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: '' };
const MAX_RESPONSE_BYTES = 6_000_000;
const MAX_FILE_LENGTH = 2_000_000;

function settingsPath() {
  return path.join(app.getPath('userData'), 'ai-settings.json');
}

async function readStoredSettings() {
  try {
    const stored = JSON.parse(await fs.readFile(settingsPath(), 'utf8'));
    if (!safeStorage.isEncryptionAvailable()) throw new UserError('AI_SECURE_STORAGE', 'System secure storage is unavailable. Unlock the system keychain before using AI settings.');
    const decrypted = safeStorage.decryptString(Buffer.from(stored.value, 'base64'));
    return { ...DEFAULT_SETTINGS, ...JSON.parse(decrypted) };
  } catch (error) {
    if (error.code === 'ENOENT') return { ...DEFAULT_SETTINGS };
    if (error.name === 'UserError') throw error;
    throw new UserError('AI_SETTINGS', 'Saved AI settings could not be decrypted. Save the settings again.');
  }
}

function publicSettings(settings) {
  return { baseUrl: settings.baseUrl, model: settings.model, hasKey: Boolean(settings.apiKey) };
}

export function validateAiEndpoint(value) {
  let url;
  try {
    url = new URL(String(value || '').trim());
  } catch {
    throw new UserError('AI_ENDPOINT', 'Enter a valid OpenAI-compatible API base URL.');
  }
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new UserError('AI_ENDPOINT', 'AI endpoints must use HTTPS. HTTP is allowed only for a local model server.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new UserError('AI_ENDPOINT', 'The API URL cannot contain credentials, query parameters, or fragments.');
  }
  return url.href.replace(/\/$/, '');
}

function validateModel(value) {
  const model = String(value || '').trim();
  if (!model || model.length > 120 || /[\r\n\0]/.test(model)) {
    throw new UserError('AI_MODEL', 'Enter a valid model name.');
  }
  return model;
}

export async function getAiSettings() {
  return publicSettings(await readStoredSettings());
}

export async function saveAiSettings(payload) {
  const current = await readStoredSettings();
  const next = {
    baseUrl: validateAiEndpoint(payload?.baseUrl || current.baseUrl),
    model: validateModel(payload?.model || current.model),
    apiKey: typeof payload?.apiKey === 'string' && payload.apiKey ? payload.apiKey.trim() : current.apiKey,
  };
  if (payload?.clearKey) next.apiKey = '';
  if (next.apiKey.length > 2000 || /[\r\n\0]/.test(next.apiKey)) {
    throw new UserError('AI_KEY', 'The API key is invalid.');
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new UserError('AI_SECURE_STORAGE', 'System secure storage is unavailable. The API key was not saved.');
  }
  const encrypted = safeStorage.encryptString(JSON.stringify(next)).toString('base64');
  const destination = settingsPath();
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify({ version: 1, value: encrypted }), { mode: 0o600 });
  await fs.rename(temporary, destination);
  return publicSettings(next);
}

export function parseAiChanges(content) {
  let parsed;
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UserError('AI_RESPONSE', 'The model did not return the requested JSON change set. Try again with a more specific instruction.');
  }
  if (!parsed || !Array.isArray(parsed.files) || !parsed.files.length || parsed.files.length > 20) {
    throw new UserError('AI_RESPONSE', 'The AI response must contain between 1 and 20 file changes.');
  }
  const files = parsed.files.map((file) => {
    if (typeof file?.content !== 'string' || file.content.length > MAX_FILE_LENGTH) {
      throw new UserError('AI_RESPONSE', 'Each AI-generated file must be text no larger than 2 MB.');
    }
    return { path: normalizeProjectPath(file.path), content: file.content };
  });
  const unique = new Set(files.map((file) => file.path));
  if (unique.size !== files.length) throw new UserError('AI_RESPONSE', 'The AI response contains duplicate file paths.');
  return { summary: String(parsed.summary || 'Review the proposed changes.').slice(0, 2000), files };
}

async function responseText(response) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_RESPONSE_BYTES) throw new UserError('AI_RESPONSE', 'The AI response exceeded the 6 MB safety limit.');
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_RESPONSE_BYTES) {
    throw new UserError('AI_RESPONSE', 'The AI response exceeded the 6 MB safety limit.');
  }
  return text;
}

export async function generateAiChanges(payload) {
  const project = getProject();
  if (!project) throw new UserError('NO_PROJECT', 'Open a project before using AI.');
  const prompt = String(payload?.prompt || '').trim();
  if (!prompt || prompt.length > 12_000) throw new UserError('AI_PROMPT', 'Enter an instruction of up to 12,000 characters.');
  const file = await readProjectFile(payload?.path || project.entry);
  const settings = await readStoredSettings();
  const baseUrl = validateAiEndpoint(settings.baseUrl);
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: validateModel(settings.model),
        temperature: 0.2,
        max_tokens: 8192,
        messages: [
          { role: 'system', content: 'You are a precise coding assistant. Return ONLY JSON with this shape: {"summary":"short explanation","files":[{"path":"relative/path.ext","content":"complete new file content"}]}. Return complete file contents, never diffs. Do not execute commands. Keep every path inside the project. Modify only files needed for the request.' },
          { role: 'user', content: JSON.stringify({ instruction: prompt, project: { language: project.language, entry: project.entry }, currentFile: file }) },
        ],
      }),
    });
    const text = await responseText(response);
    if (!response.ok) {
      let detail = '';
      try { detail = JSON.parse(text)?.error?.message || ''; } catch { detail = text.slice(0, 300); }
      throw new UserError('AI_REQUEST', sanitizeLog(`AI request failed (${response.status}): ${String(detail).slice(0, 500)}`));
    }
    let completion;
    try { completion = JSON.parse(text); } catch { throw new UserError('AI_RESPONSE', 'The AI service returned invalid JSON.'); }
    const content = completion?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new UserError('AI_RESPONSE', 'The AI service returned no code changes.');
    return parseAiChanges(content);
  } catch (error) {
    if (error.name === 'AbortError') throw new UserError('AI_TIMEOUT', 'The AI request timed out. Check the endpoint and try again.');
    if (error.name === 'UserError') throw error;
    throw new UserError('AI_REQUEST', sanitizeLog(`Could not reach the AI service: ${error.message}`));
  } finally {
    clearTimeout(timeout);
  }
}
