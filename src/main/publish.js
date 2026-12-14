import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { capture, runProcess } from './process.js';
import { getProject } from './project.js';
import { getBuild } from './build.js';
import { UserError, assertInside, sanitizeLog, validateRepositoryName } from './util.js';

export const publishEvents = new EventEmitter();

function emit(text, type = 'info') {
  publishEvents.emit('log', { text: sanitizeLog(text), type, at: Date.now() });
}

async function execute(command, args, cwd) {
  emit(`$ ${[command, ...args].join(' ')}`, 'command');
  const result = await runProcess(command, args, {
    cwd,
    onOutput: (text) => emit(text, 'output'),
    env: { GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
  });
  return result.output.trim();
}

async function tryCapture(command, args, cwd) {
  try {
    return await capture(command, args, { cwd });
  } catch {
    return null;
  }
}

export async function githubStatus() {
  const gitVersion = await tryCapture('git', ['--version']);
  const ghVersion = await tryCapture('gh', ['--version']);
  if (!ghVersion) return { git: Boolean(gitVersion), gh: false, authenticated: false, login: null };
  const authenticated = Boolean(await tryCapture('gh', ['auth', 'status']));
  const login = authenticated ? await tryCapture('gh', ['api', 'user', '--jq', '.login']) : null;
  return { git: Boolean(gitVersion), gh: true, authenticated, login };
}

async function ensureGitHubReady() {
  const status = await githubStatus();
  if (!status.git) throw new UserError('NO_GIT', 'Install Git before publishing.');
  if (!status.gh) throw new UserError('NO_GH', 'Install GitHub CLI before publishing.');
  if (!status.authenticated) {
    throw new UserError('GITHUB_AUTH', 'Run “gh auth login” in a terminal, then check the connection again. PolyForge never asks for or stores a token.');
  }
  return status;
}

async function ensureForgeIgnored(root) {
  const ignorePath = path.join(root, '.gitignore');
  let content = '';
  try {
    content = await fs.readFile(ignorePath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!content.split(/\r?\n/).some((line) => /^\.forge\/?$/.test(line.trim()))) {
    const separator = content && !content.endsWith('\n') ? '\n' : '';
    await fs.writeFile(ignorePath, `${content}${separator}.forge/\n`);
  }
}

async function ensureIdentity(root, status) {
  const existingName = await tryCapture('git', ['config', 'user.name'], root);
  const existingEmail = await tryCapture('git', ['config', 'user.email'], root);
  if (existingName && existingEmail) return;
  const login = status.login || 'polyforge-user';
  if (!existingName) await execute('git', ['config', 'user.name', login], root);
  if (!existingEmail) await execute('git', ['config', 'user.email', `${login}@users.noreply.github.com`], root);
}

export async function publishToGitHub(payload) {
  const project = getProject();
  if (!project) throw new UserError('NO_PROJECT', 'Import a project first.');
  const status = await ensureGitHubReady();
  const repositoryName = validateRepositoryName(payload?.repositoryName || project.name);
  const visibility = payload?.visibility === 'private' ? 'private' : 'public';
  const includeArtifact = Boolean(payload?.includeArtifact);
  let artifact = null;
  if (includeArtifact) {
    const build = getBuild(payload.buildId);
    if (!build || build.status !== 'success' || !build.artifact) {
      throw new UserError('NO_ARTIFACT', 'Select a successful build artifact before publishing a release.');
    }
    artifact = build.artifact;
    await fs.access(artifact.path);
  }

  let root = project.root;
  if (project.sourceKind !== 'folder') {
    root = path.join(project.root, '.forge', 'publish');
    await fs.mkdir(root, { recursive: true });
    const source = assertInside(project.root, project.entry);
    await fs.copyFile(source, path.join(root, path.basename(source)));
    await execute('git', ['init'], root);
  }
  const topLevel = await tryCapture('git', ['rev-parse', '--show-toplevel'], root);
  if (topLevel && path.resolve(topLevel) !== path.resolve(root)) {
    throw new UserError('NESTED_REPOSITORY', 'Import the repository root instead of a folder inside another Git repository.');
  }
  if (!topLevel) await execute('git', ['init'], root);
  await ensureForgeIgnored(root);
  await ensureIdentity(root, status);

  await execute('git', ['add', '-A'], root);
  const pending = await tryCapture('git', ['status', '--porcelain'], root);
  if (pending) await execute('git', ['commit', '-m', 'Publish source with PolyForge'], root);

  let origin = await tryCapture('git', ['remote', 'get-url', 'origin'], root);
  if (!origin) {
    await execute('gh', [
      'repo', 'create', repositoryName, `--${visibility}`, '--source', root, '--push',
    ], root);
  } else {
    emit(`Using the existing origin remote: ${origin}`);
    await execute('git', ['push', '-u', 'origin', 'HEAD'], root);
  }

  const repositoryUrl = await tryCapture('gh', ['repo', 'view', '--json', 'url', '--jq', '.url'], root) || origin;
  if (!includeArtifact) return { repositoryUrl, releaseUrl: null };

  const tag = `build-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`;
  const notes = String(payload?.notes || `Built locally with PolyForge for ${artifact.name.endsWith('.apk') ? 'Android' : 'Windows'}.`).slice(0, 4000);
  const releaseOutput = await execute('gh', [
    'release', 'create', tag, artifact.path,
    '--title', `${repositoryName} ${tag}`,
    '--notes', notes,
    '--latest',
  ], root);
  const releaseUrl = releaseOutput.split(/\r?\n/).filter(Boolean).at(-1) || null;
  emit(`Published: ${releaseUrl || repositoryUrl}`, 'success');
  return { repositoryUrl, releaseUrl };
}
