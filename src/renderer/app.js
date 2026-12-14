(() => {
  'use strict';

  const api = window.polyforge;
  const translations = window.POLYFORGE_I18N;
  const $ = (id) => document.getElementById(id);
  const state = {
    project: null,
    target: 'exe',
    toolchain: null,
    build: null,
    starting: false,
    publishing: false,
    github: null,
    toolRequest: 0,
    view: 'build',
    editor: { path: null, saved: '', language: 'text', request: 0 },
    ai: { settings: null, preview: null, generating: false, applying: false },
    pe: { report: null, analyzing: false, saving: false },
    detection: null,
    detectionRequest: 0,
    preferences: loadPreferences(),
  };
  let toastTimer;

  function loadPreferences() {
    try {
      return { language: 'zh', theme: 'neon', onboarded: false, ...JSON.parse(localStorage.getItem('polyforge.preferences') || '{}') };
    } catch {
      return { language: 'zh', theme: 'neon', onboarded: false };
    }
  }

  function t(key, variables = {}) {
    let value = translations[state.preferences.language]?.[key] || translations.en[key] || key;
    for (const [name, replacement] of Object.entries(variables)) value = value.replace(`{${name}}`, replacement);
    return value;
  }

  function applyPreferences() {
    document.documentElement.lang = state.preferences.language === 'zh' ? 'zh-CN' : 'en';
    document.documentElement.dataset.theme = state.preferences.theme;
    document.querySelectorAll('[data-i18n]').forEach((element) => { element.textContent = t(element.dataset.i18n); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => { element.placeholder = t(element.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-title]').forEach((element) => { element.title = t(element.dataset.i18nTitle); });
    document.querySelectorAll('[data-language-choice]').forEach((element) => element.classList.toggle('selected', element.dataset.languageChoice === state.preferences.language));
    document.querySelectorAll('[data-theme-choice]').forEach((element) => element.classList.toggle('selected', element.dataset.themeChoice === state.preferences.theme));
    $('footer-language').textContent = state.preferences.language === 'zh' ? '中文 / ZH' : 'ENGLISH / EN';
    renderProject();
    renderStudio();
    renderEditor();
    renderTarget();
    renderToolchain();
    renderBuild();
    renderGitHub();
    renderAi();
    renderPe();
    renderDetection();
  }

  function savePreferences() {
    state.preferences.onboarded = true;
    localStorage.setItem('polyforge.preferences', JSON.stringify(state.preferences));
  }

  function svgIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }

  function showToast(message, error = false) {
    clearTimeout(toastTimer);
    $('toast-message').textContent = message;
    $('toast').classList.toggle('error', error);
    $('toast').classList.remove('hidden');
    toastTimer = setTimeout(() => $('toast').classList.add('hidden'), error ? 7000 : 4000);
  }

  function showError(error) {
    const translated = t(`error.${error.code}`);
    showToast(translated === `error.${error.code}` ? error.message : translated, true);
  }

  function slugify(value) {
    return String(value || 'my-app').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 100) || 'my-app';
  }

  function shortLanguage(language) {
    return { python: 'PY', c: 'C', cpp: 'C++', web: 'WEB', go: 'GO', rust: 'RS', csharp: 'C#' }[language] || 'SRC';
  }

  function isEntryFile(file) {
    const extension = file.split('.').pop().toLowerCase();
    return ['py', 'pyw', 'c', 'cc', 'cpp', 'cxx', 'c++', 'html', 'htm', 'go', 'rs', 'cs'].includes(extension);
  }

  function editorDirty() {
    return Boolean(state.editor.path) && $('project-editor').value !== state.editor.saved;
  }

  function loadProject(project) {
    state.project = project;
    state.build = null;
    state.toolchain = null;
    state.starting = false;
    state.view = 'build';
    state.editor = { path: null, saved: '', language: 'text', request: state.editor.request + 1 };
    state.ai.preview = null;
    state.detection = null;
    state.detectionRequest += 1;
    $('project-editor').value = '';
    $('project-editor').dataset.path = '';
    if (project) {
      const baseName = project.sourceKind === 'folder' ? project.name : project.entry.split('/').pop().replace(/\.[^.]+$/, '');
      $('app-name').value = baseName;
      $('repository-name').value = slugify(baseName);
      showToast(t('toast.imported'));
      if (project.entry) void openFile(project.entry, false);
      void refreshDetection();
    }
    $('include-artifact').checked = false;
    $('publish-result').classList.add('hidden');
    $('publish-log').classList.add('hidden');
    $('publish-log').textContent = '';
    renderProject();
    renderStudio();
    renderEditor();
    renderTarget();
    renderToolchain();
    renderBuild();
    renderGitHub();
    renderAi();
    renderDetection();
    if (project) checkTools();
  }

  function renderProject() {
    const project = state.project;
    $('empty-configuration').classList.toggle('hidden', Boolean(project));
    $('configuration').classList.toggle('hidden', !project);
    $('project-details').classList.toggle('hidden', !project);
    $('clear-project').classList.toggle('hidden', !project);
    $('project-language').classList.toggle('hidden', !project);
    if (!project) {
      $('file-list').replaceChildren();
      return;
    }
    $('project-name').textContent = project.name;
    $('project-root').textContent = project.root;
    $('project-root').title = project.root;
    $('language-icon').textContent = shortLanguage(project.language);
    $('project-language').textContent = t(`lang.${project.language}`);
    $('selected-entry').textContent = project.entry || t('project.noEntry');
    $('selected-entry').title = project.entry;
    $('file-count').textContent = String(project.files.length);
    $('new-file').disabled = project.sourceKind !== 'folder';

    const fragment = document.createDocumentFragment();
    const limit = 400;
    for (const file of project.files.slice(0, limit)) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `file-row${file === state.editor.path ? ' active' : ''}`;
      row.dataset.file = file;
      row.title = file;
      row.append(svgIcon(isEntryFile(file) ? 'code' : 'file'));
      const pathLabel = document.createElement('span');
      pathLabel.className = 'file-path';
      pathLabel.textContent = file;
      row.append(pathLabel);
      if (file === project.entry) {
        const tag = document.createElement('span');
        tag.className = 'start-tag';
        tag.textContent = t('files.selected');
        row.append(tag);
      }
      fragment.append(row);
    }
    if (project.files.length > limit) {
      const more = document.createElement('div');
      more.className = 'files-more';
      more.textContent = t('files.more', { count: project.files.length - limit });
      fragment.append(more);
    }
    $('file-list').replaceChildren(fragment);
  }

  const LANGUAGE_COLORS = {
    csharp: '#9b6bff', xaml: '#c084fc', vb: '#a78bfa', cpp: '#38bdf8', c: '#60a5fa', rust: '#ff9a6c', go: '#22d3ee',
    python: '#ffd166', javascript: '#f7df1e', typescript: '#3b82f6', java: '#f97316', kotlin: '#a97bff', scala: '#e11d48',
    gradle: '#0ac09a', dart: '#2dd4ff', swift: '#ff6b81', objc: '#818cf8', html: '#e34f26', css: '#3b82f6',
    json: '#8ea3bd', xml: '#8ea3bd', shell: '#8be9a8', powershell: '#5aa9ff', sql: '#f0a35e', asm: '#94a3b8',
    lua: '#6ea8fe', php: '#8892bf', ruby: '#ff5f57', perl: '#8ea3bd', linux: '#f472b6', msi: '#7dd3fc', unknown: '#64748b',
  };

  async function refreshDetection() {
    if (!state.project) return;
    const request = ++state.detectionRequest;
    try {
      const detection = await api.detectProject();
      if (request === state.detectionRequest) state.detection = detection;
    } catch {
      // Detection is informational; a failure leaves the panel hidden.
      if (request === state.detectionRequest) state.detection = null;
    }
    renderDetection();
  }

  function renderDetection() {
    const detection = state.detection;
    $('project-detection').classList.toggle('hidden', !state.project || !detection);
    if (!state.project || !detection) return;
    const verdict = detection.verdict;
    $('detection-verdict').textContent = verdict.key === 'unknown' ? '' : t(`detect.verdict.${verdict.key}`, { percent: verdict.percent });
    const bar = document.createDocumentFragment();
    const legend = document.createDocumentFragment();
    for (const language of detection.languages) {
      const segment = element('i');
      segment.style.width = `${language.percent}%`;
      segment.style.background = LANGUAGE_COLORS[language.key] || LANGUAGE_COLORS.unknown;
      segment.title = `${t(`lang.${language.key}`)} · ${language.percent}%`;
      bar.append(segment);
      const item = element('span');
      const dot = element('b');
      dot.style.background = segment.style.background;
      item.append(dot, document.createTextNode(`${t(`lang.${language.key}`)} ${language.percent}%`));
      legend.append(item);
    }
    $('detection-bar').replaceChildren(bar);
    $('detection-legend').replaceChildren(legend);
    const chips = document.createDocumentFragment();
    for (const framework of detection.frameworks) chips.append(element('span', 'detection-chip', framework));
    $('detection-frameworks').replaceChildren(chips);
  }

  function setStudioView(view) {
    state.view = view;
    renderStudio();
    if (view === 'ai' && !state.ai.settings) void refreshAiSettings();
  }

  function renderStudio() {
    for (const view of ['build', 'code', 'ai', 'pe']) {
      $(`${view}-view`).classList.toggle('hidden', state.view !== view);
    }
    document.querySelectorAll('[data-studio-view]').forEach((element) => {
      const selected = element.dataset.studioView === state.view;
      element.classList.toggle('selected', selected);
      element.setAttribute('aria-selected', String(selected));
    });
  }

  async function openFile(relativePath, switchView = true) {
    if (!state.project) return;
    if (editorDirty() && !window.confirm(t('editor.discard'))) return;
    const request = ++state.editor.request;
    try {
      const file = await api.readFile(relativePath);
      if (request !== state.editor.request) return;
      state.editor.path = file.path;
      state.editor.saved = file.content;
      state.editor.language = file.language;
      $('project-editor').dataset.path = '';
      state.ai.preview = null;
      if (switchView) state.view = 'code';
      renderProject();
      renderStudio();
      renderEditor();
      renderAi();
    } catch (error) {
      showError(error);
    }
  }

  function renderEditor() {
    const hasFile = Boolean(state.project && state.editor.path);
    $('editor-file-name').textContent = hasFile ? state.editor.path : t('editor.none');
    $('editor-language').textContent = hasFile ? t(`lang.${state.editor.language}`) : '';
    const textarea = $('project-editor');
    if (textarea.dataset.path !== (state.editor.path || '')) {
      textarea.value = hasFile ? state.editor.saved : '';
      textarea.dataset.path = state.editor.path || '';
      textarea.scrollTop = 0;
    }
    textarea.disabled = !hasFile;
    const dirty = editorDirty();
    $('editor-status').textContent = t(hasFile ? (dirty ? 'editor.dirty' : 'editor.saved') : 'editor.readonly');
    $('editor-status').classList.toggle('dirty', dirty);
    $('save-file').disabled = !hasFile || !dirty;
    $('set-entry-button').disabled = !hasFile || !isEntryFile(state.editor.path) || state.editor.path === state.project?.entry;
    $('delete-file').disabled = !hasFile || state.editor.path === state.project?.entry || state.project?.sourceKind !== 'folder';
    $('new-file').disabled = !state.project || state.project.sourceKind !== 'folder';
  }

  async function saveEditor(showConfirmation = true) {
    if (!state.editor.path) return true;
    try {
      const content = $('project-editor').value;
      state.project = await api.saveFile({ path: state.editor.path, content });
      state.editor.saved = content;
      renderProject();
      renderEditor();
      if (showConfirmation) showToast(t('toast.fileSaved'));
      return true;
    } catch (error) {
      showError(error);
      return false;
    }
  }

  async function createFile() {
    const relativePath = $('new-file-name').value.trim();
    if (!relativePath) return;
    $('create-file').disabled = true;
    try {
      state.project = await api.saveFile({ path: relativePath, content: '' });
      $('new-file-name').value = '';
      $('new-file-form').classList.add('hidden');
      await openFile(relativePath);
      void refreshDetection();
      showToast(t('toast.fileCreated'));
    } catch (error) {
      showError(error);
    } finally {
      $('create-file').disabled = false;
    }
  }

  async function deleteCurrentFile() {
    if (!state.editor.path || !window.confirm(t('editor.confirmDelete'))) return;
    try {
      state.project = await api.deleteFile(state.editor.path);
      state.editor.path = null;
      state.editor.saved = '';
      $('project-editor').dataset.path = '';
      await openFile(state.project.entry, false);
      renderProject();
      void refreshDetection();
      showToast(t('toast.fileDeleted'));
    } catch (error) {
      showError(error);
    }
  }

  function renderTarget() {
    document.querySelectorAll('[data-target]').forEach((element) => element.classList.toggle('selected', element.dataset.target === state.target));
    const compatibility = $('compatibility-text');
    if (!state.project) {
      compatibility.textContent = '';
      return;
    }
    const language = state.project.language;
    if (!state.project.entry) {
      compatibility.textContent = t('support.editOnly');
      $('compatibility').classList.add('warning');
      return;
    }
    let key = `support.${language}.${state.target}`;
    if (state.target === 'apk' && language !== 'web') key = 'support.apkWebOnly';
    compatibility.textContent = t(key);
    if (language === 'web') compatibility.textContent += ` ${t('support.generic')}`;
    $('compatibility').classList.toggle('warning', state.target === 'apk' && language !== 'web');
  }

  async function checkTools() {
    if (!state.project || !state.project.entry) {
      state.toolchain = null;
      renderToolchain();
      return;
    }
    const request = ++state.toolRequest;
    state.toolchain = null;
    renderToolchain();
    try {
      const result = await api.checkTools(state.target);
      if (request !== state.toolRequest) return;
      state.toolchain = result;
      renderToolchain();
      const target = result.items.find((item) => item.id === 'target');
      if (target && !target.ok) $('compatibility').classList.add('warning');
    } catch (error) {
      if (request === state.toolRequest) showError(error);
    }
  }

  function renderToolchain() {
    const list = $('toolchain-list');
    if (!state.project || !state.toolchain) {
      const empty = document.createElement('div');
      empty.className = 'tool-loading';
      empty.textContent = t(!state.project ? 'tools.none' : !state.project.entry ? 'tools.editOnly' : 'tools.checking');
      list.replaceChildren(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of state.toolchain.items) {
      const row = document.createElement('div');
      row.className = `tool-row${item.ok ? '' : ' missing'}`;
      const status = document.createElement('span');
      status.className = 'tool-state';
      status.append(svgIcon(item.ok ? 'check' : 'close'));
      const copy = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = t(`tool.${item.id}`);
      const detail = document.createElement('small');
      detail.textContent = item.id === 'androidSigning'
        ? t(`signing.${item.version}`)
        : item.ok ? (item.id === 'target' ? t('tools.ready') : item.version || t('tools.ready')) : `${t('tools.missing')} · ${item.version || ''}`;
      detail.title = item.version || '';
      copy.append(title, detail);
      if (!item.ok) {
        const hint = document.createElement('small');
        hint.className = 'tool-hint';
        hint.textContent = t(`hint.${item.id}`);
        copy.append(hint);
      }
      row.append(status, copy);
      fragment.append(row);
    }
    list.replaceChildren(fragment);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function hex(value, width = 8) {
    return `0x${(value >>> 0).toString(16).padStart(width, '0')}`;
  }

  function peCard(title, icon) {
    const section = element('section', 'pe-card');
    const heading = element('h3', 'pe-card-title');
    heading.append(svgIcon(icon), element('span', '', title));
    section.append(heading);
    return section;
  }

  function peFacts(pairs) {
    const list = element('dl', 'pe-facts');
    for (const [label, value] of pairs) list.append(element('dt', '', label), element('dd', '', value));
    return list;
  }

  function peTable(headers, rows) {
    const wrapper = element('div', 'pe-table-wrap');
    const table = element('table', 'pe-table');
    const head = element('thead');
    const headRow = element('tr');
    for (const header of headers) headRow.append(element('th', '', header));
    head.append(headRow);
    const body = element('tbody');
    for (const row of rows) {
      const tableRow = element('tr');
      for (const cell of row) tableRow.append(element('td', '', String(cell)));
      body.append(tableRow);
    }
    table.append(head, body);
    wrapper.append(table);
    return wrapper;
  }

  function renderPe() {
    const report = state.pe.report;
    $('pe-empty').classList.toggle('hidden', Boolean(report) || state.pe.analyzing);
    $('pe-report').classList.toggle('hidden', !report);
    $('pe-choose').disabled = state.pe.analyzing;
    $('pe-choose').querySelector('span').textContent = t(state.pe.analyzing ? 'pe.analyzing' : 'pe.choose');
    if (!report) {
      $('pe-report').replaceChildren();
      return;
    }
    const { file, pe, peError, strings, zip, dex, dotnet, recovered } = report;
    const fragment = document.createDocumentFragment();

    const summary = peCard(t('pe.file'), 'file');
    summary.append(peFacts([
      [t('pe.name'), file.name],
      [t('pe.size'), `${formatBytes(file.size)} · ${file.size} B`],
      [t('binary.formatLabel'), report.format ? `${t(`binary.format.${report.format.fmt}`)}${report.format.os ? ` · ${report.format.os}` : ''}` : t('binary.format.UNKNOWN')],
      [t('binary.entropy'), String(report.entropy)],
      ['MD5', file.md5 || '—'],
      ['SHA-256', file.sha256 || '—'],
    ]));
    fragment.append(summary);
    if (peError) fragment.append(element('p', 'pe-note', t(`error.${peError}`)));
    if (pe) fragment.append(renderPeStructure(pe));

    const stringsCard = peCard(t('binary.strings.title'), 'terminal');
    stringsCard.append(element('p', 'pe-note', t('binary.strings.summary', { total: strings.total })));
    if (strings.capped) stringsCard.append(element('p', 'pe-note', t('binary.strings.capped')));
    for (const category of ['url', 'reg', 'path', 'error', 'api']) {
      const samples = strings.categories[category];
      if (!samples.length) continue;
      const details = element('details', 'pe-dll');
      details.append(
        element('summary', '', `${t(`binary.strings.${category}`)} · ${strings.counts[category]}`),
        element('pre', 'pe-code', samples.join('\n')),
      );
      stringsCard.append(details);
    }
    fragment.append(stringsCard);

    if (zip) {
      const zipCard = peCard(t('binary.zip.title'), 'package');
      if (zip.error) {
        zipCard.append(element('p', 'pe-note', t(`error.${zip.error}`)));
      } else {
        zipCard.append(element('p', 'pe-note', t(zip.isApk ? 'binary.zip.apk' : 'binary.zip.summary', { total: zip.total })));
        zipCard.append(peTable(
          [t('binary.zip.path'), t('binary.zip.size'), t('binary.zip.compressed')],
          zip.listed.map((entry) => [entry.path, entry.size, entry.compressedSize]),
        ));
        if (zip.total > zip.listed.length) zipCard.append(element('p', 'pe-note', t('binary.more', { count: zip.total - zip.listed.length })));
      }
      fragment.append(zipCard);
    }

    if (dex) {
      const dexCard = peCard(t('binary.dex.title'), 'code');
      dexCard.append(element('p', 'pe-note', t('binary.dex.summary', {
        classes: dex.classCount, methods: dex.counts.methods, fields: dex.counts.fields, strings: dex.counts.strings,
      })));
      if (dex.failures) dexCard.append(element('p', 'pe-note', t('binary.dex.failed', { count: dex.failures })));
      dexCard.append(peFacts(dex.namespaces.map((item) => [item.name, String(item.count)])));
      dexCard.append(peTable(
        [t('binary.dex.name'), t('binary.dex.super'), t('binary.dex.fields'), t('binary.dex.methods')],
        dex.classes.map((item) => [item.name, item.super || '—', item.fields, item.methods]),
      ));
      if (dex.classCount > dex.classes.length) dexCard.append(element('p', 'pe-note', t('binary.more', { count: dex.classCount - dex.classes.length })));
      fragment.append(dexCard);
    }

    if (dotnet) {
      const dotnetCard = peCard(t('binary.dotnet.title'), 'code');
      dotnetCard.append(element('p', 'pe-note', t('binary.dotnet.summary', { types: dotnet.typeCount })));
      dotnetCard.append(peFacts(dotnet.namespaces.map((item) => [item.name, String(item.count)])));
      dotnetCard.append(peTable(
        [t('binary.dotnet.name'), t('binary.dotnet.extends'), t('binary.dex.fields'), t('binary.dex.methods')],
        dotnet.types.map((item) => [item.name, item.extends || '—', item.fields, item.methods]),
      ));
      if (dotnet.typeCount > dotnet.types.length) dotnetCard.append(element('p', 'pe-note', t('binary.more', { count: dotnet.typeCount - dotnet.types.length })));
      fragment.append(dotnetCard);
    }

    if (recovered.total) {
      const recoveredCard = peCard(t('binary.recovered.title'), 'spark');
      recoveredCard.append(element('p', 'pe-note', t('binary.recovered.summary', { total: recovered.total, shown: recovered.preview.length })));
      recoveredCard.append(element('p', 'pe-note', t('binary.recovered.honest')));
      if (recovered.truncated) recoveredCard.append(element('p', 'pe-note', t('binary.recovered.truncated')));
      for (const item of recovered.preview) {
        const details = element('details', 'pe-dll');
        details.append(element('summary', '', item.path), element('pre', 'pe-code', item.code));
        recoveredCard.append(details);
      }
      const save = element('button', 'primary-button');
      save.type = 'button';
      save.disabled = state.pe.saving;
      save.append(svgIcon('save'), element('span', '', t(state.pe.saving ? 'binary.recovered.saving' : 'binary.recovered.save')));
      save.addEventListener('click', saveRecovered);
      recoveredCard.append(save);
      fragment.append(recoveredCard);
    }

    const notesCard = peCard(t('pe.notes'), 'check');
    const notes = element('ul', 'pe-notes');
    for (const key of ['pe.note.readonly', 'pe.note.noDisassembly', 'pe.note.noUnpack', 'pe.note.heuristic', 'binary.note.stubs']) {
      notes.append(element('li', '', t(key)));
    }
    notesCard.append(notes);
    fragment.append(notesCard);

    $('pe-report').replaceChildren(fragment);
  }

  function renderPeStructure(pe) {
    const { coff, optional, sections, imports, exports, debug, security, strings, indicators } = pe;
    const fragment = document.createDocumentFragment();

    const headers = peCard(t('pe.headers'), 'chip');
    headers.append(peFacts([
      [t('pe.format'), `${optional.format} · ${coff.machineName}`],
      [t('pe.linker'), optional.linkerVersion],
      [t('pe.timestamp'), `${coff.timeDateStampIso} · ${coff.timeDateStamp}`],
      [t('pe.characteristics'), `${hex(coff.characteristics, 4)} · ${coff.characteristicFlags.join(', ') || '—'}`],
      [t('pe.entryPoint'), hex(optional.entryPointRva)],
      [t('pe.imageBase'), optional.imageBase],
      [t('pe.sizeOfImage'), hex(optional.sizeOfImage)],
      [t('pe.subsystem'), `${optional.subsystemName} (${optional.subsystem})`],
      [t('pe.dllCharacteristics'), `${hex(optional.dllCharacteristics, 4)} · ${optional.dllCharacteristicFlags.join(', ') || '—'}`],
      [t('pe.checksum'), hex(optional.checksum)],
    ]));
    fragment.append(headers);

    const sectionCard = peCard(t('pe.sections'), 'package');
    sectionCard.append(peTable(
      [t('pe.section.name'), t('pe.section.va'), t('pe.section.vsize'), t('pe.section.raw'), t('pe.section.rawSize'), t('pe.section.entropy'), t('pe.section.flags')],
      sections.map((section) => [
        section.name || '(unnamed)',
        hex(section.virtualAddress),
        section.virtualSize,
        hex(section.rawOffset),
        section.rawSize,
        section.entropy === null ? '—' : section.entropy,
        section.characteristicFlags.join(', ') || '—',
      ]),
    ));
    fragment.append(sectionCard);

    const importCard = peCard(t('pe.imports'), 'code');
    if (imports.error) importCard.append(element('p', 'pe-note', t('pe.imports.error', { detail: imports.error })));
    if (!imports.dlls.length) {
      importCard.append(element('p', 'pe-note', t('pe.imports.none')));
    } else {
      importCard.append(element('p', 'pe-note', t('pe.imports.dlls', { count: imports.dlls.length, functions: imports.functionCount })));
      for (const dll of imports.dlls) {
        const details = element('details', 'pe-dll');
        details.append(element('summary', '', `${dll.name || '(unnamed)'} · ${dll.total}`));
        const list = element('pre', 'pe-code', dll.functions.join('\n'));
        details.append(list);
        if (dll.total > dll.functions.length) details.append(element('p', 'pe-note', t('pe.imports.more', { count: dll.total - dll.functions.length })));
        importCard.append(details);
      }
    }
    fragment.append(importCard);

    const exportCard = peCard(t('pe.exports'), 'external');
    if (!exports.present) {
      exportCard.append(element('p', 'pe-note', t('pe.exports.none')));
    } else {
      exportCard.append(element('p', 'pe-note', t('pe.exports.summary', {
        name: exports.dllName || '—',
        base: exports.ordinalBase,
        functions: exports.functionCount,
        names: exports.nameCount,
        forwarders: exports.forwarderCount,
      })));
      if (exports.error) exportCard.append(element('p', 'pe-note', exports.error));
      if (exports.names.length) {
        exportCard.append(peTable([t('pe.exports.name'), t('pe.exports.ordinal')], exports.names.map((item) => [item.name, item.ordinal])));
      }
      if (exports.forwarders.length) {
        exportCard.append(element('p', 'pe-note', t('pe.exports.forwarders')));
        exportCard.append(element('pre', 'pe-code', exports.forwarders.join('\n')));
      }
    }
    fragment.append(exportCard);

    const debugCard = peCard(t('pe.debug'), 'terminal');
    if (!debug.entries.length) {
      debugCard.append(element('p', 'pe-note', t('pe.debug.none')));
    } else {
      debugCard.append(peTable([t('pe.debug.type'), t('pe.debug.size')], debug.entries.map((entry) => [`${entry.typeName} (${entry.type})`, entry.size])));
      if (debug.pdbPath) {
        debugCard.append(peFacts([
          [t('pe.debug.pdb'), debug.pdbPath],
          [t('pe.debug.guid'), debug.pdbGuid || '—'],
          [t('pe.debug.age'), debug.pdbAge === null ? '—' : String(debug.pdbAge)],
        ]));
      }
      if (debug.error) debugCard.append(element('p', 'pe-note', debug.error));
    }
    fragment.append(debugCard);

    const securityCard = peCard(t('pe.security'), 'check');
    if (!security.present) {
      securityCard.append(element('p', 'pe-note', t('pe.security.none')));
    } else {
      securityCard.append(peFacts([
        [t('pe.security.summary'), `${security.size} B · ${security.revision} · ${security.type}`],
      ]));
      if (security.note) securityCard.append(element('p', 'pe-note', security.note));
      if (security.certificates.length) {
        securityCard.append(element('p', 'pe-note', t('pe.security.cert')));
        for (const certificate of security.certificates) {
          securityCard.append(peFacts([
            [t('pe.security.subject'), certificate.subject],
            [t('pe.security.issuer'), certificate.issuer],
            [t('pe.security.valid'), `${certificate.validFrom} → ${certificate.validTo}`],
            ['SHA-256', certificate.sha256],
          ]));
        }
      }
    }
    fragment.append(securityCard);

    const stringsCard = peCard(t('pe.strings'), 'terminal');
    stringsCard.append(element('p', 'pe-note', t('pe.strings.summary', { total: strings.total, urls: strings.urls, shown: strings.sample.length })));
    if (strings.sample.length) stringsCard.append(element('pre', 'pe-code', strings.sample.join('\n')));
    fragment.append(stringsCard);

    const indicatorCard = peCard(t('pe.indicators'), 'spark');
    if (!indicators.length) indicatorCard.append(element('p', 'pe-note', t('pe.indicators.none')));
    const indicatorList = element('ul', 'pe-indicators');
    for (const indicator of indicators) {
      indicatorList.append(element('li', indicator.level, t(indicator.key, { detail: indicator.detail })));
    }
    indicatorCard.append(indicatorList);
    fragment.append(indicatorCard);
    return fragment;
  }

  async function analyzeBinary() {
    if (state.pe.analyzing) return;
    state.pe.analyzing = true;
    renderPe();
    try {
      const report = await api.analyzeBinary();
      if (report) {
        state.pe.report = report;
        showToast(t('toast.binaryAnalyzed'));
      }
    } catch (error) {
      showError(error);
    } finally {
      state.pe.analyzing = false;
      renderPe();
    }
  }

  async function saveRecovered() {
    if (state.pe.saving) return;
    state.pe.saving = true;
    renderPe();
    try {
      const project = await api.saveRecovered();
      if (project) {
        loadProject(project);
        setStudioView('code');
        showToast(t('toast.recovered'));
      }
    } catch (error) {
      showError(error);
    } finally {
      state.pe.saving = false;
      renderPe();
    }
  }

  function renderLogs() {
    const consoleElement = $('build-console');
    const logs = state.build?.logs || [];
    if (!logs.length) {
      const empty = document.createElement('div');
      empty.className = 'console-empty';
      const prompt = document.createElement('span');
      prompt.textContent = '$';
      const copy = document.createElement('p');
      copy.textContent = t('console.empty');
      empty.append(prompt, copy);
      consoleElement.replaceChildren(empty);
      return;
    }
    const nearBottom = consoleElement.scrollHeight - consoleElement.scrollTop - consoleElement.clientHeight < 45;
    const fragment = document.createDocumentFragment();
    for (const log of logs) {
      const line = document.createElement('div');
      line.className = `log-line ${log.type}`;
      line.textContent = log.text;
      fragment.append(line);
    }
    consoleElement.replaceChildren(fragment);
    if (nearBottom) consoleElement.scrollTop = consoleElement.scrollHeight;
  }

  function renderBuild() {
    const build = state.build;
    const status = build?.status || 'idle';
    $('build-status').textContent = t(`status.${status}`);
    $('build-status').className = `status-pill ${status}`;
    const running = status === 'running';
    $('build-button').disabled = !state.project || !state.project.entry || running || state.starting;
    $('build-button').classList.toggle('building', running);
    $('build-button').querySelector('span').textContent = t(running ? 'build.building' : 'build.start');
    $('build-button').querySelector('use').setAttribute('href', running ? '#i-package' : '#i-play');
    $('cancel-build').classList.toggle('hidden', !running);
    $('artifact-card').classList.toggle('hidden', status !== 'success' || !build?.artifact);
    if (build?.artifact) {
      $('artifact-name').textContent = build.artifact.name;
      $('artifact-name').title = build.artifact.path;
      $('artifact-size').textContent = `${formatBytes(build.artifact.size)} · ${build.target.toUpperCase()}`;
    }
    $('include-artifact').disabled = status !== 'success' || !build?.artifact;
    if (status === 'success' && build?.artifact && !$('include-artifact').dataset.userChanged) $('include-artifact').checked = true;
    if (status !== 'success') $('include-artifact').checked = false;
    renderLogs();
    renderGitHub();
  }

  async function startBuild() {
    if (!state.project || !state.project.entry || state.starting || state.build?.status === 'running') return;
    if (editorDirty() && !(await saveEditor(false))) return;
    if (state.toolchain && !state.toolchain.ready) {
      showToast(t('toast.missingTools'), true);
      return;
    }
    state.starting = true;
    state.build = null;
    renderBuild();
    try {
      state.build = await api.startBuild({ target: state.target, appName: $('app-name').value });
      showToast(t('toast.buildStarted'));
    } catch (error) {
      showError(error);
      checkTools();
    } finally {
      state.starting = false;
      renderBuild();
    }
  }

  async function importProject(method) {
    try {
      const project = await method();
      if (project) loadProject(project);
    } catch (error) {
      showError(error);
    }
  }

  function openCodeModal() {
    $('code-modal').classList.remove('hidden');
    $('new-project-name').focus();
  }

  function closeCodeModal() {
    $('code-modal').classList.add('hidden');
  }

  async function saveCode() {
    $('save-code').disabled = true;
    try {
      const project = await api.createProject({ appName: $('new-project-name').value, language: $('new-project-language').value });
      if (project) {
        closeCodeModal();
        loadProject(project);
      }
    } catch (error) {
      showError(error);
    } finally {
      $('save-code').disabled = false;
    }
  }

  async function refreshAiSettings() {
    try {
      state.ai.settings = await api.getAiSettings();
      $('ai-base-url').value = state.ai.settings.baseUrl;
      $('ai-model').value = state.ai.settings.model;
      $('ai-key').value = '';
      renderAi();
    } catch (error) {
      showError(error);
    }
  }

  function renderAi() {
    const settings = state.ai.settings;
    $('ai-security-status').textContent = `${t('ai.security')} ${t(settings?.hasKey ? 'ai.keySaved' : 'ai.noKey')}`;
    $('generate-ai').disabled = !state.project || state.ai.generating || !(state.editor.path || state.project.entry);
    $('generate-ai').querySelector('span').textContent = t(state.ai.generating ? 'ai.generating' : 'ai.generate');
    const preview = state.ai.preview;
    $('ai-preview').classList.toggle('hidden', !preview);
    $('ai-preview-code').replaceChildren();
    if (!preview) return;
    $('ai-summary').textContent = preview.summary;
    $('ai-preview-count').textContent = `${preview.files.length} ${state.preferences.language === 'zh' ? '个文件' : 'files'}`;
    const fragment = document.createDocumentFragment();
    for (const file of preview.files) {
      const section = document.createElement('section');
      const heading = document.createElement('code');
      heading.textContent = file.path;
      const content = document.createElement('pre');
      content.textContent = file.content.length > 60_000 ? `${file.content.slice(0, 60_000)}\n…` : file.content;
      section.append(heading, content);
      fragment.append(section);
    }
    $('ai-preview-code').replaceChildren(fragment);
    $('apply-ai').disabled = state.ai.applying;
    $('apply-ai').querySelector('span').textContent = t(state.ai.applying ? 'ai.applying' : 'ai.apply');
  }

  async function saveAiSettings(clearKey = false) {
    try {
      state.ai.settings = await api.saveAiSettings({
        baseUrl: $('ai-base-url').value,
        model: $('ai-model').value,
        apiKey: $('ai-key').value,
        clearKey,
      });
      $('ai-key').value = '';
      renderAi();
      showToast(t('toast.aiSettings'));
    } catch (error) {
      showError(error);
    }
  }

  async function generateAi() {
    if (!state.project || state.ai.generating) return;
    if (editorDirty() && !(await saveEditor(false))) return;
    state.ai.generating = true;
    state.ai.preview = null;
    renderAi();
    try {
      state.ai.preview = await api.generateAiChanges({
        prompt: $('ai-prompt').value,
        path: state.editor.path || state.project.entry,
      });
      showToast(t('toast.aiPreview'));
    } catch (error) {
      showError(error);
    } finally {
      state.ai.generating = false;
      renderAi();
    }
  }

  async function applyAi() {
    if (!state.ai.preview || state.ai.applying) return;
    state.ai.applying = true;
    renderAi();
    try {
      const files = state.ai.preview.files;
      state.project = await api.applyChanges(files);
      state.ai.preview = null;
      $('ai-prompt').value = '';
      renderProject();
      showToast(t('toast.aiApplied'));
      await openFile(files[0].path);
      checkTools();
    } catch (error) {
      showError(error);
    } finally {
      state.ai.applying = false;
      renderAi();
    }
  }

  async function refreshGitHub() {
    $('github-connection').querySelector('span').textContent = t('github.checking');
    try {
      state.github = await api.githubStatus();
    } catch (error) {
      state.github = { authenticated: false, gh: false };
      showError(error);
    }
    renderGitHub();
  }

  function renderGitHub() {
    const connection = $('github-connection');
    connection.classList.toggle('connected', Boolean(state.github?.authenticated));
    let key = 'github.checking';
    if (state.github) key = state.github.authenticated ? 'github.connected' : state.github.gh ? 'github.disconnected' : 'github.unavailable';
    connection.querySelector('span').textContent = state.github?.authenticated && state.github.login ? `${t(key)} · ${state.github.login}` : t(key);
    connection.title = connection.querySelector('span').textContent;
    $('publish-button').disabled = !state.project || state.publishing;
    $('publish-button').querySelector('span').textContent = t(state.publishing ? 'github.publishing' : 'github.publish');
  }

  function addResultLink(container, label, url) {
    if (!url) return;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') return;
      const link = document.createElement('a');
      link.href = parsed.href;
      link.target = '_blank';
      link.rel = 'noreferrer';
      const text = document.createElement('span');
      text.textContent = `${label} · ${t('publish.view')}`;
      link.append(text, svgIcon('external'));
      container.append(link);
    } catch { /* Ignore malformed CLI output. */ }
  }

  async function publish() {
    if (!state.project || state.publishing) return;
    if (editorDirty() && !(await saveEditor(false))) return;
    state.publishing = true;
    $('publish-log').textContent = '';
    $('publish-log').classList.add('hidden');
    $('publish-result').classList.add('hidden');
    $('publish-result').replaceChildren();
    renderGitHub();
    try {
      const result = await api.publishToGitHub({
        repositoryName: $('repository-name').value,
        visibility: $('repository-visibility').value,
        includeArtifact: $('include-artifact').checked,
        buildId: state.build?.id,
      });
      const container = $('publish-result');
      addResultLink(container, t('publish.repository'), result.repositoryUrl);
      addResultLink(container, t('publish.release'), result.releaseUrl);
      container.classList.remove('hidden');
      showToast(t('toast.publishSuccess'));
    } catch (error) {
      showError(error);
    } finally {
      state.publishing = false;
      renderGitHub();
    }
  }

  $('import-file').addEventListener('click', () => importProject(api.importFile));
  $('import-folder').addEventListener('click', () => importProject(api.importFolder));
  $('import-package').addEventListener('click', () => importProject(api.importPackage));
  $('import-sources').addEventListener('click', () => importProject(api.importSources));
  $('pe-choose').addEventListener('click', analyzeBinary);
  $('empty-import').addEventListener('click', () => importProject(api.importFolder));
  $('input-code').addEventListener('click', openCodeModal);
  $('close-code').addEventListener('click', closeCodeModal);
  $('cancel-code').addEventListener('click', closeCodeModal);
  $('save-code').addEventListener('click', saveCode);
  $('file-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-file]');
    if (row) void openFile(row.dataset.file);
  });
  document.querySelectorAll('[data-studio-view]').forEach((element) => element.addEventListener('click', () => setStudioView(element.dataset.studioView)));
  $('top-ai').addEventListener('click', () => setStudioView('ai'));
  $('project-editor').addEventListener('input', renderEditor);
  $('save-file').addEventListener('click', () => saveEditor());
  $('new-file').addEventListener('click', () => {
    setStudioView('code');
    $('new-file-form').classList.remove('hidden');
    $('new-file-name').focus();
  });
  $('cancel-new-file').addEventListener('click', () => $('new-file-form').classList.add('hidden'));
  $('create-file').addEventListener('click', createFile);
  $('new-file-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') createFile(); });
  $('delete-file').addEventListener('click', deleteCurrentFile);
  $('set-entry-button').addEventListener('click', async () => {
    if (!state.editor.path) return;
    if (editorDirty() && !(await saveEditor(false))) return;
    try {
      state.project = await api.setEntry(state.editor.path);
      state.build = null;
      renderProject();
      renderEditor();
      renderTarget();
      renderBuild();
      checkTools();
      showToast(t('toast.entry'));
    } catch (error) { showError(error); }
  });
  $('clear-project').addEventListener('click', async () => {
    if (state.build?.status === 'running') await api.cancelBuild(state.build.id);
    await api.clearProject();
    loadProject(null);
    showToast(t('toast.cleared'));
  });
  document.querySelectorAll('[data-target]').forEach((element) => element.addEventListener('click', () => {
    state.target = element.dataset.target;
    state.build = null;
    renderTarget();
    renderBuild();
    checkTools();
  }));
  $('refresh-tools').addEventListener('click', checkTools);
  $('build-button').addEventListener('click', startBuild);
  $('cancel-build').addEventListener('click', async () => { if (state.build?.id) await api.cancelBuild(state.build.id); });
  $('reveal-artifact').addEventListener('click', () => state.build?.id && api.revealArtifact(state.build.id));
  $('include-artifact').addEventListener('change', () => { $('include-artifact').dataset.userChanged = 'true'; });
  $('github-connection').addEventListener('click', refreshGitHub);
  $('github-login-help').addEventListener('click', () => api.openGitHubLoginHelp());
  $('publish-button').addEventListener('click', publish);
  $('save-ai-settings').addEventListener('click', () => saveAiSettings());
  $('clear-ai-key').addEventListener('click', () => saveAiSettings(true));
  $('generate-ai').addEventListener('click', generateAi);
  $('apply-ai').addEventListener('click', applyAi);
  $('close-toast').addEventListener('click', () => $('toast').classList.add('hidden'));

  document.querySelectorAll('[data-language-choice]').forEach((element) => element.addEventListener('click', () => {
    state.preferences.language = element.dataset.languageChoice;
    applyPreferences();
  }));
  document.querySelectorAll('[data-theme-choice]').forEach((element) => element.addEventListener('click', () => {
    state.preferences.theme = element.dataset.themeChoice;
    applyPreferences();
  }));
  $('settings-button').addEventListener('click', () => {
    $('close-settings').classList.remove('hidden');
    $('finish-onboarding').querySelector('span').textContent = t('welcome.save');
    $('onboarding').classList.remove('hidden');
  });
  $('close-settings').addEventListener('click', () => $('onboarding').classList.add('hidden'));
  $('finish-onboarding').addEventListener('click', () => {
    savePreferences();
    $('onboarding').classList.add('hidden');
    $('close-settings').classList.add('hidden');
    $('finish-onboarding').querySelector('span').textContent = t('welcome.enter');
    showToast(t('toast.settings'));
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (state.editor.path) void saveEditor();
    }
    if (event.key === 'Escape') {
      closeCodeModal();
      $('new-file-form').classList.add('hidden');
      $('toast').classList.add('hidden');
      if (state.preferences.onboarded) $('onboarding').classList.add('hidden');
    }
  });

  api.onBuildLog((payload) => {
    if (state.build?.id !== payload.id) return;
    state.build.logs = payload.logs;
    renderLogs();
  });
  api.onBuildUpdate((job) => {
    if (state.build?.id !== job.id && !(state.starting && !state.build)) return;
    const previous = state.build?.status;
    state.build = job;
    renderBuild();
    if (job.status === 'success' && previous !== 'success') showToast(t('toast.buildSuccess'));
    if (job.status === 'error' && previous !== 'error') showToast(t('toast.buildError'), true);
  });
  api.onGitHubLog((entry) => {
    const log = $('publish-log');
    log.classList.remove('hidden');
    log.textContent += `${entry.text.replace(/\n$/, '')}\n`;
    log.scrollTop = log.scrollHeight;
  });

  applyPreferences();
  $('onboarding').classList.toggle('hidden', state.preferences.onboarded);
  api.getProject().then((project) => {
    if (project) loadProject(project);
    else renderBuild();
  }).catch(showError);
  refreshGitHub();
})();
