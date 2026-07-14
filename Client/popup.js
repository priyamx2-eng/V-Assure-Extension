// State
let allSteps = [];
let filtered = [];
let activeFilter = 'all';
let isRecording = false;
let selectedStep = null;

// Send message to active tab's content script
function msgTab(type, data = {}) {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (!tabs[0]) return resolve(null);

      const tabId = tabs[0].id;
      chrome.tabs.sendMessage(tabId, { type, ...data }, (res) => {
        if (chrome.runtime.lastError) {
          chrome.scripting.executeScript({
            target: { tabId },
            files: [
              "module/namespace.js",
              "module/constants.js",
              "module/text-utils.js",
              "module/dom-helpers.js",
              "module/element-inspector.js",
              "module/session-memory.js",
              "module/step-factory.js",
              "module/recording-state.js",
              "module/toast-notifier.js",
              "module/modal-ui.js",
              "module/control-panel.js",
              "module/context-menu.js",
              "module/date-capture.js",
              "module/upload-capture.js",
              "module/event-recorder.js",
              "module/runtime-message-handler.js",
              "module/content.js"
            ]
          }).then(() => {
            chrome.tabs.sendMessage(tabId, { type, ...data }, (res2) => {
              if (chrome.runtime.lastError) resolve(null);
              else resolve(res2);
            });
          }).catch(() => resolve(null));
        } else {
          resolve(res);
        }
      });
    });
  });
}

// Sync state from content script
async function syncState() {
  const data = await new Promise(r => chrome.storage.local.get(['veevaSteps', 'veevaRecording'], r));
  allSteps = data.veevaSteps || [];
  isRecording = data.veevaRecording || false;

  const res = await msgTab('GET_STATE');
  if (res) {
    allSteps = res.steps || allSteps;
    isRecording = res.isRecording || isRecording;
  }

  renderAll();
}

// Render

function renderAll() {
  updateControls();
  updateStatus();
  renderList();
}

function updateControls() {
  document.getElementById('startBtn').disabled = isRecording;
  document.getElementById('stopBtn').disabled = !isRecording;
  document.getElementById('generateBtn').disabled = allSteps.length === 0;
  document.getElementById('recDot').className = 'rec-dot' + (isRecording ? ' active' : '');
}

function updateStatus() {
  const badge = document.getElementById('statusBadge');
  const text = document.getElementById('statusText');
  const count = document.getElementById('stepCount');

  if (isRecording) {
    badge.className = 'status-badge recording';
    badge.textContent = 'REC';
    text.textContent = 'Recording — interact with Veeva Vault';
  } else if (allSteps.length > 0) {
    badge.className = 'status-badge stopped';
    badge.textContent = 'DONE';
    text.textContent = 'Recording stopped';
  } else {
    badge.className = 'status-badge idle';
    badge.textContent = 'IDLE';
    text.textContent = 'Start recording to capture interactions';
  }

  count.textContent = `${allSteps.length} step${allSteps.length !== 1 ? 's' : ''}`;
}

function getCategory(step) { return step.action; }

function renderList() {
  const listEl = document.getElementById('list');

  filtered = activeFilter === 'all'
    ? [...allSteps]
    : allSteps.filter(s => getCategory(s) === activeFilter);

  if (filtered.length === 0) {
    listEl.innerHTML = `
      <div class="empty">
        <div class="icon">${allSteps.length === 0 ? '⬤' : '🔍'}</div>
        <p>${allSteps.length === 0
        ? 'Press <strong>Start</strong> then interact<br>with any element on Veeva Vault.'
        : 'No steps match this filter.'
      }</p>
      </div>`;
    return;
  }

  listEl.innerHTML = filtered.map((step, i) => {
    const el = step.element || {};
    let label = el.label || el.text || el.placeholder || el.type || '?';
    if (step.userStep) label = `[${step.userStep}] ` + label;
    const typedValue = el.inputValue || el.selectedValue || '';
    const sub = el.label && el.placeholder ? `Placeholder: ${el.placeholder}`
      : step.identifiers?.id ? `id="${step.identifiers.id}"`
        : step.identifiers?.ariaLabel ? `aria-label="${step.identifiers.ariaLabel}"`
          : el.text && el.text !== label ? el.text.substring(0, 60)
            : '';

    return `
      <div class="step-row" data-i="${i}">
        <div class="step-num">${step.step}</div>
        <div class="step-info">
          <div class="step-top">
            <span class="action-pill ${step.action}">${step.action}</span>
            <span class="type-tag">${el.tag || el.type}</span>
            <span class="step-time">${new Date(step.timestamp).toLocaleTimeString()}</span>
          </div>
          <div class="step-label">${escHtml(label)}</div>
          ${typedValue ? `<div class="step-value">→ "${escHtml(typedValue)}"</div>` : ''}
          ${sub ? `<div class="step-sub">${escHtml(sub)}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  listEl.querySelectorAll('.step-row').forEach(row => {
    row.addEventListener('click', () => {
      openDetail(filtered[parseInt(row.dataset.i)]);
    });
  });
}

// Detail Panel

function openDetail(step) {
  selectedStep = step;
  const el = step.element || {};
  let label = el.label || el.text || el.type || 'element';
  if (step.userStep) label = `[${step.userStep}] ` + label;
  document.getElementById('panelTitle').textContent = `#${step.step} — ${label}`;

  const kb = stepToKB(step);

  document.getElementById('panelBody').innerHTML = `
    <div class="block-label" style="margin-bottom:5px;">Raw Capture</div>
    <div class="json-block">${highlight(step)}</div>
    <div class="block-label" style="margin-bottom:5px;margin-top:12px;">KB Entry Preview</div>
    <div class="json-block">${highlight(kb)}</div>
  `;

  document.getElementById('detailPanel').classList.add('open');
}

document.getElementById('backBtn').addEventListener('click', () => {
  document.getElementById('detailPanel').classList.remove('open');
  selectedStep = null;
});

document.getElementById('copyRawEntry').addEventListener('click', () => {
  if (selectedStep) copyText(JSON.stringify(selectedStep, null, 2));
});

document.getElementById('copyKbEntry').addEventListener('click', () => {
  if (selectedStep) copyText(JSON.stringify(stepToKB(selectedStep), null, 2));
});

// KB Converter

/**
 * Converts a raw step to its KB entry.
 * Prefer the baked step._kb when present; fall back to rebuilding from raw fields.
 */
function stepToKB(step) {
  // Prefer the KB entry generated by content.js (more accurate DOM context)
  if (step._kb) return step._kb;

  const el = step.element || {};
  const label = el.label || el.text || el.placeholder || el.type || 'element';

  const input = { action: step.action, label };

  if (step.action === 'enter') {
    input.value = el.inputValue || '<<value>>';
    if (el.placeholder) input.placeholder = el.placeholder;
  }
  if (step.action === 'select') {
    input.selectedText = el.selectedValue || el.inputValue || '<<value>>';
    if (step.dropdownKind) input.dropdownKind = step.dropdownKind;
    if (step.dropdownLabel) input.dropdownLabel = step.dropdownLabel;
    else if (step.dropdownParent) input.dropdownLabel = step.dropdownParent;
    if (el.hasInput) input.hasInput = true;
  }
  if (step.action === 'screenshot') input.label = 'Screenshot';
  if (step.identifiers?.id) input.elementId = step.identifiers.id;
  if (step.identifiers?.ariaLabel) input.ariaLabel = step.identifiers.ariaLabel;
  if (step.userStep) input.userStep = step.userStep;

  let output = '';
  if (step.action === 'click') {
    // Template 5:
    //   With section context  → "Click on Save Button under Study Countries Section."
    //   No section context    → "Click Save Button."
    const kbType = el.type
      ? ({ button: 'Button', link: 'Link', tab: 'Tab', 'menu-item': 'Menu Item', select: 'Dropdown', input: 'Input', textarea: 'TextArea', checkbox: 'Checkbox', radio: 'Radio Button' }[el.type] || el.type)
      : 'Element';

    // Hardcoded icon overrides
    if (el.dataIcon === 'ellipsis-h' || el.label === 'three dot icon') {
      output = 'Click on three dot icon.';
    } else if (el.label === 'Binoculars icon' || (step.identifiers?.className && step.identifiers.className.includes('binoculars'))) {
      output = `Click on the Binoculars icon in the 'Choose document type' field.`;
    } else if (el.type === 'radio' && el.radioValue !== undefined) {
      // Radio button: "Click on <label> <yes/no> radio button."
      const radioLabel = el.label || 'option';
      const yesNo = el.radioValue === 'yes' ? 'yes' : 'no';
      output = `Click on ${radioLabel} ${yesNo} radio button.`;
    } else if (step.dropdownParent) {
      output = `Click on ${label} ${kbType} under ${step.dropdownParent}.`;
    } else {
      output = `Click ${label} ${kbType}.`;
    }
  } else if (step.action === 'enter') {
    // Template 4: "Enter '<value>' in the <field_name> <Input|TextArea> Field."
    const fieldKbType = el.tag === 'textarea' ? 'TextArea' : 'Input';
    const val = el.inputValue || '<<value>>';
    output = `Enter '${val}' in the ${label} ${fieldKbType} Field.`;
  } else if (step.action === 'select') {
    const val = el.selectedValue || el.inputValue || '<<value>>';
    const kind = step.dropdownKind;
    const ctx = step.dropdownLabel || step.dropdownParent || label;
    // Mirror the template logic in step-factory.js _buildKbOutput
    if (kind === 'navbar' || kind === 'vault' || kind === 'tabcollection' || kind === 'userprofile') {
      output = `Select '${val}' from the '${ctx}' dropdown`;
    } else if (kind === 'listbox') {
      output = `Select '${val}' from ${ctx} dropdown`;
    } else if (kind === 'input-linked') {
      output = `Select '${val}' from the ${ctx} field`;
    } else if (el.hasInput) {
      output = `Enter '${val}' and select '${val}' from the ${ctx} Dropdown field.`;
    } else {
      output = `Select '${val}' from the ${ctx} Dropdown field.`;
    }
  } else if (step.action === 'screenshot') {
    // Template 8: "Capture Page Screenshot."
    output = 'Capture Page Screenshot.';
  } else if (step.action === 'step_marker') {
    output = `Proceed to ${el.label}.`;
  } else if (step.action === 'validation') {
    // Template 7: "Verify that the '<label>' is displayed."
    output = `Verify that the '${el.label}' is displayed.`;
  } else if (step.action === 'customValidation') {
    // Template 7 (custom text): "Verify that '<elementText>' <validationText>."
    const elementText = el.elementText || el.label || '?';
    const validationText = el.validationText || '';
    output = `Verify that "${elementText}" ${validationText}.`;
  } else if (step.action === 'elementPresence') {
    // Template 7 (auto presence): "Verify that the <elementText> <kind> is displayed."
    const elementText = el.elementText || el.label || '?';
    const elementKind = el.elementKind || 'element';
    output = `Verify that the ${elementText} ${elementKind} is displayed.`;
  } else if (step.action === 'memory_store') {
    if (el.sourceDescription) {
      // Template 1 (Store from UI): "Fetch the <source> value from the page by storing it with the key '<key>'"
      output = `Fetch the ${el.sourceDescription} value from the page by storing it with the key '${el.label}'`;
    } else {
      // Template 6 (API/popup store): "Store the <<value>> in the memory with the key <<key>>."
      output = `Store the <<${el.inputValue}>> in the memory with the key <<${el.label}>>`;
    }
  } else if (step.action === 'memory_fetch') {
    // Template 2: "Fetch the '<key>' value from the memory."
    output = `Fetch the '${el.label}' value from the memory.`;
  } else if (step.action === 'date_generate') {
    // Date generation: KB output is stored verbatim in step._kb.output
    output = step._kb?.output ||
      `Generate date by storing it with the Key "${el.label}"`;
  } else if (step.action === 'upload') {
    // Rule 1: use <<varName>> placeholder — label holds the auto-slugged var name
    const varName = el.label || 'uploaded_file';
    const section = el.inputValue || 'Upload Files';
    output = `Upload <<${varName}>> to the ${section} section.`;
  }

  const slug = label.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim()
    .replace(/\s+/g, '_').substring(0, 40);

  return { name: `${slug}_veeva`, input, output };
}

/**
 * Rule 3 & Main Search Box Macro
 *
 * Post-processes the flat KB entry array produced by allSteps.map(stepToKB).
 * Whenever an `enter` step consumes a stored variable (value === `${varName}`):
 *   1. Inserts a `memory_fetch` step before it (if one wasn't just inserted).
 *   2. If the field is `search_main_box`, expands into a 4-step sequence (Fetch, Enter, Enter Key, Click Record).
 *   3. Otherwise, rewrites the enter entry to "Enter the fetched value in the <field> Field."
 *
 * @param {Array<{name:string, input:Object, output:string}>} kbEntries
 * @returns {Array<{name:string, input:Object, output:string}>}
 */
function injectFetchSteps(kbEntries) {
  const result = [];
  let skipNextClick = false;

  for (let i = 0; i < kbEntries.length; i++) {
    const entry = kbEntries[i];

    if (skipNextClick) {
      if (entry.input?.action === 'click') {
        skipNextClick = false;
        continue; // Suppress the raw click on the search result
      }
      skipNextClick = false; // Reset if the next step wasn't a click
    }

    if (entry.input?.action === 'enter') {
      const val = entry.input.value || '';
      const varMatch = val.match(/^\$\{([^}]+)\}$/) || val.match(/^<<([^>]+)>>$/);

      if (varMatch) {
        const varName = varMatch[1];

        // 1. Insert the fetch entry (unless we just added one for this exact variable)
        const lastAdded = result[result.length - 1];
        const alreadyFetched = lastAdded && lastAdded.input?.action === 'memory_fetch' && lastAdded.input?.label === varName;
        if (!alreadyFetched) {
          result.push({
            name: `memory_fetch_${varName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_veeva`,
            input: { action: 'memory_fetch', label: varName },
            output: `Fetch the '${varName}' value from the memory.`,
          });
        }

        // 2. Rewrite the enter entry (and apply search macro if applicable)
        if (entry.input.elementId === 'search_main_box') {
          result.push({
            name: entry.name,
            input: { ...entry.input, value: `<<${varName}>>` },
            output: `Enter the fetched value in the Main Search Box.`
          });
          result.push({
            name: `click_enter_key_search_main_box_veeva`,
            input: { action: 'click', label: 'Enter Key', elementId: 'search_main_box', macro: true },
            output: `Click Enter Key in the Main Search Box.`
          });
          result.push({
            name: `click_fetched_value_open_record_veeva`,
            input: { action: 'click', label: 'fetched value', macro: true },
            output: `Click on the fetched value to Open the Record.`
          });
          skipNextClick = true;
        } else {
          // Normal rewritten enter
          const fieldLabel = entry.input?.label || 'field';
          // Determine KB field type: TextArea for textarea, Input otherwise
          const fieldTypeMatch = entry.output?.match(/\b(TextArea|Input|Field)\b/i);
          const fieldType = fieldTypeMatch ? fieldTypeMatch[1] : 'Input';
          result.push({
            ...entry,
            input: { ...entry.input, value: `<<${varName}>>` },
            output: `Enter the fetched value in the ${fieldLabel} ${fieldType} Field.`
          });
        }
        continue; // Skip pushing the original enter step
      }
    }

    result.push(entry);
  }
  return result;
}

function allStepsToKB() {
  return injectFetchSteps(allSteps.map(stepToKB));
}

// JSON Syntax Highlight

function highlight(obj) {
  return JSON.stringify(obj, null, 2)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/(\"[\w@\-\s]+\")\s*:/g, '<span class="jk">$1</span>:')
    .replace(/:\s*(\"(?:[^\"\\]|\\.)*\")/g, (m, s) => m.replace(s, `<span class="js">${s}</span>`))
    .replace(/:\s*(\d+\.?\d*)/g, (m, n) => m.replace(n, `<span class="jn">${n}</span>`))
    .replace(/:\s*(true|false|null)/g, (m, b) => m.replace(b, `<span class="jb">${b}</span>`));
}

// Controls

document.getElementById('startBtn').addEventListener('click', async () => {
  await msgTab('START');
  isRecording = true;
  await new Promise(r => chrome.storage.local.set({ veevaRecording: true, veevaPaused: false }, r));
  renderAll();
  startPolling();
});

document.getElementById('stopBtn').addEventListener('click', async () => {
  await msgTab('STOP');
  isRecording = false;
  await new Promise(r => chrome.storage.local.set({ veevaRecording: false }, r));
  stopPolling();
  await syncState();
});

// Polling while recording
let pollInterval;
function startPolling() {
  pollInterval = setInterval(async () => {
    const res = await msgTab('GET_STATE');
    if (!res) return;
    allSteps = res.steps || [];
    isRecording = res.isRecording || false;
    renderAll();
    if (!isRecording) stopPolling();
  }, 800);
}
function stopPolling() { clearInterval(pollInterval); }

// Filter chips

document.querySelectorAll('.chip').forEach(chip => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    activeFilter = chip.dataset.f;
    renderList();
  });
});

// Export

document.getElementById('exportRawBtn').addEventListener('click', () => {
  download(`veeva-raw-${Date.now()}.json`, JSON.stringify(allSteps, null, 2));
});

document.getElementById('exportKbBtn').addEventListener('click', () => {
  download(`veeva-kb-${Date.now()}.json`, JSON.stringify(allStepsToKB(), null, 2));
});

/**
 * Rule 2 — Export all stored memory variables as a single JSON snapshot.
 * Reads from chrome.storage.local so it reflects the live state including
 * variables added by the content script during recording.
 * Expected output shape: { "ComplaintTitle": "Complaint12345678", "audit": "AUD-000002", ... }
 */
document.getElementById('exportVarsBtn').addEventListener('click', () => {
  chrome.storage.local.get([MEMORY_KEY], (res) => {
    const vars = res[MEMORY_KEY] || {};
    if (Object.keys(vars).length === 0) {
      showToast('No variables stored yet', 'var(--amber)');
      return;
    }
    download(`veeva-vars-${Date.now()}.json`, JSON.stringify(vars, null, 2));
    showToast('✓ Variables exported', 'var(--green)');
  });
});

// Clear History — wipes only the recorded steps. Variables and memory are preserved.
document.getElementById('clearBtn').addEventListener('click', async () => {
  if (!confirm('Clear all captured steps?\n\nVariables and stored memory will be kept.\nUse Restart to perform a full session reset.')) return;
  await msgTab('CLEAR_STEPS');
  await new Promise(r => chrome.storage.local.set({ veevaSteps: [], veevaCounter: 0 }, r));
  allSteps = [];
  renderAll();
});

// Restart — full session reset: stops recording, clears steps AND all memory/variables.
document.getElementById('restartBtn').addEventListener('click', async () => {
  if (!confirm('Restart session?\n\nThis will clear all steps, stored variables, and generated values.\nThis cannot be undone.')) return;
  stopPolling();
  await msgTab('RESTART');
  if (typeof RandomValueManager !== 'undefined') await RandomValueManager.clear();
  await new Promise(r => chrome.storage.local.set({
    veevaSteps: [], veevaRecording: false, veevaPaused: false, veevaCounter: 0
  }, r));
  allSteps = [];
  isRecording = false;
  renderAll();
});

function download(filename, text) {
  const a = document.createElement('a');
  a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(text);
  a.download = filename;
  a.click();
}

// Generate Prompts — Backend Integration
// const DEFAULT_BACKEND = 'http://172.27.222.7:8000';
const DEFAULT_BACKEND = 'http://127.0.0.1:8000';
const BACKEND_URL_STORAGE_KEY = 'backendUrl';
let generatedSessionId = null;
let generatedSteps = [];
// Cached backend URL — loaded from chrome.storage.local on startup.
let _cachedBackendUrl = DEFAULT_BACKEND;

function normalizeBackendUrl(value) {
  if (!value || !value.trim()) {
    return DEFAULT_BACKEND;
  }
  let url = value.trim();
  if (!/^https?:\/\//i.test(url)) {
    url = `http://${url}`;
  }
  url = url.replace(/\/$/, '');
  return url;
}

/** Returns the active backend base URL (from storage cache). */
function getBackendUrl() {
  return _cachedBackendUrl;
}

const LEGACY_LOCALHOST = 'http://127.0.0.1:8000';

/**
 * Loads the saved backend URL from chrome.storage.local into _cachedBackendUrl.
 * Also auto-migrates the old localhost default to the new server IP.
 * If a #backendHostInput element exists in the popup, it is kept in sync too.
 */
function loadBackendUrl() {
  const backendHostInput = document.getElementById('backendHostInput');

  chrome.storage.local.get([BACKEND_URL_STORAGE_KEY], (result) => {
    let stored = result[BACKEND_URL_STORAGE_KEY];
    // Auto-migrate: if the stored URL is still the old localhost default,
    // replace it with the new server IP so users don't have to manually update.
    if (!stored || stored === LEGACY_LOCALHOST) {
      stored = DEFAULT_BACKEND;
      chrome.storage.local.set({ [BACKEND_URL_STORAGE_KEY]: stored });
    }
    _cachedBackendUrl = normalizeBackendUrl(stored);
    if (backendHostInput) backendHostInput.value = _cachedBackendUrl;
  });

  if (backendHostInput) {
    backendHostInput.addEventListener('change', () => {
      const normalized = normalizeBackendUrl(backendHostInput.value);
      backendHostInput.value = normalized;
      _cachedBackendUrl = normalized;
      chrome.storage.local.set({ [BACKEND_URL_STORAGE_KEY]: normalized });
      checkBackendHealth();
    });
  }
}

function backendBase() {
  return getBackendUrl();
}

document.getElementById('generateBtn').addEventListener('click', () => {
  document.getElementById('genOverlay').classList.add('open');
  checkBackendHealth();
  startHealthCheckPolling();
});

document.getElementById('genBackBtn').addEventListener('click', () => {
  document.getElementById('genOverlay').classList.remove('open');
  stopHealthCheckPolling();
});

let healthCheckInterval = null;
let isCheckingHealth = false;

function startHealthCheckPolling() {
  if (!healthCheckInterval) {
    healthCheckInterval = setInterval(checkBackendHealth, 3000);
  }
}

function stopHealthCheckPolling() {
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
    healthCheckInterval = null;
  }
}

async function checkBackendHealth() {
  if (isCheckingHealth) return;
  isCheckingHealth = true;
  const healthEl = document.getElementById('healthStatus');
  try {
    const res = await fetch(`${backendBase()}/health`, { signal: AbortSignal.timeout(3000) });
    if (res.ok) {
      const data = await res.json();
      healthEl.innerHTML = `<span style="color:var(--green)">● Backend online</span> · ${data.kb_entries_total} KB entries loaded`;
    } else {
      healthEl.innerHTML = `<span style="color:var(--red)">● Backend error (${res.status})</span>`;
    }
  } catch {
    healthEl.innerHTML = `<span style="color:var(--amber)">● Backend offline — check ${backendBase()}</span>`;
  } finally {
    isCheckingHealth = false;
  }
}

document.getElementById('runGenBtn').addEventListener('click', async () => {
  const selectedModelVal = document.getElementById('modelSelect').value;
  const [provider, model] = selectedModelVal.split('|');
  const useStream = document.getElementById('useStream').checked;
  const useRag = document.getElementById('useRag').checked;
  const sessionName = document.getElementById('sessionName').value.trim();
  const outputEl = document.getElementById('genOutput');
  const runBtn = document.getElementById('runGenBtn');
  const dlBtn = document.getElementById('downloadOutputBtn');
  const dlMainBtn = document.getElementById('downloadMainBtn');

  if (allSteps.length === 0) {
    outputEl.textContent = '❌ No steps captured yet.';
    return;
  }

  const kb = allStepsToKB();
  generatedSteps = [];
  generatedSessionId = null;
  outputEl.textContent = '';
  dlBtn.style.display = 'none';
  dlMainBtn.style.display = 'none';
  runBtn.disabled = true;

  const payload = {
    entries: kb,
    model,
    provider,
    temperature: 0.15,
    use_rag: useRag,
    session_name: sessionName || undefined
  };

  try {
    if (useStream) {
      outputEl.innerHTML = `<span style="color:var(--muted2)">Streaming ${kb.length} steps</span>\n\n`;

      const res = await fetch(`${backendBase()}/generate/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => res.statusText);
        throw new Error(bodyText || res.statusText);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let lastPrintedUserStep = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const json = line.slice(5).trim();
          if (!json) continue;
          try {
            const evt = JSON.parse(json);
            if (evt.done) {
              outputEl.textContent += `\n✅ Done — ${generatedSteps.length} steps generated`;
              dlBtn.style.display = 'flex';
              dlMainBtn.style.display = 'flex';
              break;
            }
            generatedSteps.push(evt);
            if (evt.action === 'step_marker') continue;
            if (evt.userStep && evt.userStep !== lastPrintedUserStep) {
              if (lastPrintedUserStep !== null) outputEl.textContent += '\n';
              outputEl.textContent += `${evt.userStep}:\n`;
              lastPrintedUserStep = evt.userStep;
            }
            outputEl.textContent += `${evt.enhanced_output}\n`;
          } catch { }
        }
      }

    } else {
      outputEl.innerHTML = `<span style="color:var(--muted2)">Processing ${kb.length} steps via backend</span><span class="loading-dots"></span>`;

      const res = await fetch(`${backendBase()}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => res.statusText);
        throw new Error(bodyText || res.statusText);
      }

      const data = await res.json();
      generatedSessionId = data.session_id;
      generatedSteps = data.steps || [];
      outputEl.textContent = data.full_script;
      outputEl.textContent += `\n\n✅ Session: ${data.session_id} | Model: ${data.model_used}`;
      dlBtn.style.display = 'flex';
      dlMainBtn.style.display = 'flex';
    }

  } catch (err) {
    console.error('Generation error (popup)', err);
    outputEl.textContent = `❌ Error: ${err.message || 'network error'}\n\nMake sure the backend is running at ${getBackendUrl()}`;
  } finally {
    runBtn.disabled = false;
  }
});

const downloadPromptsHandler = async () => {
  if (generatedSessionId) {
    window.open(`${backendBase()}/download/${generatedSessionId}`, '_blank');
  } else {
    const text = document.getElementById('genOutput').textContent;
    const a = document.createElement('a');
    a.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    a.download = `veeva_steps_${Date.now()}.txt`;
    a.click();
  }
};

document.getElementById('downloadOutputBtn').addEventListener('click', downloadPromptsHandler);
document.getElementById('downloadMainBtn').addEventListener('click', downloadPromptsHandler);

document.getElementById('copyOutputBtn').addEventListener('click', copyPromptWithFeedback);

// ─────────────────────────────────────────────────────────────
// Copy Helpers
// ─────────────────────────────────────────────────────────────

/**
 * Copies `text` to the clipboard.
 * Shows a success toast on success, or an amber error toast if the
 * Clipboard API is unavailable or the permission is denied.
 */
function copyText(text) {
  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    showToast('Clipboard unavailable', 'var(--amber)');
    return;
  }
  navigator.clipboard.writeText(text).then(() => {
    showToast('✓ Copied to clipboard!');
  }).catch((err) => {
    console.warn('[VeevaRecorder] Clipboard write failed:', err);
    showToast('Copy failed — check permissions', 'var(--amber)');
  });
}

/**
 * Copies the generated prompt text and provides visual button feedback
 * by temporarily updating the button label to '✓ Copied!'.
 */
function copyPromptWithFeedback() {
  const btn = document.getElementById('copyOutputBtn');
  const text = document.getElementById('genOutput').textContent;

  if (!text || text === 'Output will appear here after generation...') {
    showToast('Nothing to copy yet', 'var(--amber)');
    return;
  }

  const originalLabel = btn.textContent;
  copyText(text);

  // Visual feedback: briefly update button text on success
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      btn.textContent = '✓ Copied!';
      setTimeout(() => { btn.textContent = originalLabel; }, 2000);
    }).catch(() => { /* toast already shown by copyText */ });
  }
}

function showToast(msg = 'Copied!', color = 'var(--green)') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.background = color;
  t.style.color = (color === 'var(--green)') ? 'var(--bg)' : '#fff';
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

document.getElementById('modelSelect').addEventListener('change', () => {
  chrome.storage.local.set({ genModel: document.getElementById('modelSelect').value });
});

chrome.storage.local.get(['genModel'], (r) => {
  if (r.genModel && Array.from(document.getElementById('modelSelect').options).some(o => o.value === r.genModel)) {
    document.getElementById('modelSelect').value = r.genModel;
  }
});



// ─────────────────────────────────────────────────────────────
// Random Value Manager
// ─────────────────────────────────────────────────────────────

const RANDOM_SEEDS_KEY = 'veevaRandomSeeds';

/**
 * Manages persistent 8-digit random numbers for Memory Store steps.
 *
 * - Seeds are generated once per variable name and stored in
 *   chrome.storage.local under RANDOM_SEEDS_KEY.
 * - They survive popup open/close but are wiped on Restart or Clear.
 * - The final value is: prefix + 8-digit-number + postfix.
 */
const RandomValueManager = {
  /**
   * Generates a cryptographically random 8-digit number string.
   * Uses crypto.getRandomValues for uniformity; guarantees 8 digits by
   * clamping to [10000000, 99999999].
   */
  generate8Digit() {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const num = (arr[0] % 90000000) + 10000000; // [10000000, 99999999]
    return String(num);
  },

  /**
   * Returns the existing seed for `varName`, or generates and persists
   * a new one if none exists yet.
   * @returns {Promise<string>} The 8-digit number string.
   */
  async getOrCreate(varName) {
    return new Promise((resolve) => {
      chrome.storage.local.get([RANDOM_SEEDS_KEY], (res) => {
        const seeds = res[RANDOM_SEEDS_KEY] || {};
        if (seeds[varName]) {
          resolve(seeds[varName]);
        } else {
          const newSeed = this.generate8Digit();
          seeds[varName] = newSeed;
          chrome.storage.local.set({ [RANDOM_SEEDS_KEY]: seeds }, () => resolve(newSeed));
        }
      });
    });
  },

  /**
   * Clears all stored random seeds.
   * Called on Restart and Clear so the next execution generates fresh values.
   * @returns {Promise<void>}
   */
  async clear() {
    return new Promise((resolve) => {
      chrome.storage.local.remove([RANDOM_SEEDS_KEY], resolve);
    });
  },

  /**
   * Assembles the final stored value from its components.
   * @param {string} prefix - Optional prefix string.
   * @param {string} number - The 8-digit number string.
   * @param {string} postfix - Optional postfix string.
   * @returns {string} The assembled value, e.g. "EMP_48392017_TEST".
   */
  buildFinalValue(prefix, number, postfix) {
    return `${prefix}${number}${postfix}`;
  },
};

// ─────────────────────────────────────────────────────────────
// Memory Panel — Store & Fetch
// ─────────────────────────────────────────────────────────────

// Must match SESSION_MEMORY_STORAGE_KEY in module/session-memory.js
const MEMORY_KEY = 'veevaSessionMemory';

document.getElementById('toggleMemoryBtn').addEventListener('click', () => {
  const panel = document.getElementById('memoryPanel');
  panel.classList.toggle('open');
  if (panel.classList.contains('open')) {
    document.getElementById('adminPanel').classList.remove('open');
    loadMemoryVars();
  }
});

// ─────────────────────────────────────────────────────────────
// Memory Store Tab — Value Type UI (Static vs Random)
// ─────────────────────────────────────────────────────────────

/**
 * Refreshes the random preview label using the current prefix/postfix
 * inputs and the currently stored (or placeholder) seed for varName.
 */
async function refreshRandomPreview() {
  const varName = document.getElementById('memVarName').value.trim();
  const prefix = document.getElementById('memPrefix').value;
  const postfix = document.getElementById('memPostfix').value;
  const previewEl = document.getElementById('memRandomPreview');

  // If we already have a seed for this varName, show the real one;
  // otherwise show a placeholder so the user knows one will be generated.
  let seedDisplay = 'XXXXXXXX';
  if (varName) {
    await new Promise((resolve) => {
      chrome.storage.local.get([RANDOM_SEEDS_KEY], (res) => {
        const seeds = res[RANDOM_SEEDS_KEY] || {};
        if (seeds[varName]) seedDisplay = seeds[varName];
        resolve();
      });
    });
  }
  previewEl.textContent = RandomValueManager.buildFinalValue(prefix, seedDisplay, postfix);
}

// Toggle static / random sections when the type selector changes
document.getElementById('memValueType').addEventListener('change', function () {
  const isRandom = this.value === 'random';
  document.getElementById('memStaticSection').style.display = isRandom ? 'none' : '';
  document.getElementById('memRandomSection').style.display = isRandom ? 'flex' : 'none';
  if (isRandom) refreshRandomPreview();
});

// Update random preview whenever prefix/postfix/varName changes
['memPrefix', 'memPostfix', 'memVarName'].forEach((id) => {
  document.getElementById(id).addEventListener('input', () => {
    if (document.getElementById('memValueType').value === 'random') {
      refreshRandomPreview();
    }
  });
});

// Sub-tab switching
document.getElementById('memTabStore').addEventListener('click', () => {
  document.getElementById('memTabStore').classList.add('active');
  document.getElementById('memTabFetch').classList.remove('active');
  document.getElementById('memStoreContent').classList.add('active');
  document.getElementById('memFetchContent').classList.remove('active');
});

document.getElementById('memTabFetch').addEventListener('click', () => {
  document.getElementById('memTabFetch').classList.add('active');
  document.getElementById('memTabStore').classList.remove('active');
  document.getElementById('memFetchContent').classList.add('active');
  document.getElementById('memStoreContent').classList.remove('active');
  loadMemoryVars();
});

// Selecting a variable from the Fetch dropdown loads its preview but does NOT
// write to clipboard here — clipboard is written only after the Fetch button
// confirms the memory_fetch step has been recorded (ordering guarantee).
document.getElementById('memVarSelect').addEventListener('change', () => {
  const varName = document.getElementById('memVarSelect').value;
  if (!varName) return;
  // Just show a subtle toast so the user knows which variable is selected.
  showToast(`Variable selected: ${varName}`, 'var(--cyan)');
});

/**
 * Reads the session memory object (varName → value) written by
 * module/session-memory.js and populates the Fetch tab's <select>.
 * MEMORY_KEY must match SESSION_MEMORY_STORAGE_KEY in session-memory.js.
 */
function loadMemoryVars() {
  chrome.storage.local.get([MEMORY_KEY], (res) => {
    // veevaSessionMemory is a plain object: { varName: value, ... }
    const vars = res[MEMORY_KEY] || {};
    const varNames = Object.keys(vars);
    const sel = document.getElementById('memVarSelect');
    sel.innerHTML = '<option value="">— select a variable —</option>';
    varNames.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = `${v} = ${vars[v]}`;
      sel.appendChild(opt);
    });
  });
}

/**
 * Persists a variable name + value into the shared session memory object.
 * This mirrors what session-memory.js does on the content-script side,
 * keeping the popup's own Memory Store path in sync.
 */
function saveMemoryVar(varName, value) {
  chrome.storage.local.get([MEMORY_KEY], (res) => {
    const vars = res[MEMORY_KEY] || {};
    if (!(varName in vars)) {
      vars[varName] = value;
      chrome.storage.local.set({ [MEMORY_KEY]: vars });
    }
  });
}

// Memory Store button
document.getElementById('memStoreBtn').addEventListener('click', async () => {
  const varName = document.getElementById('memVarName').value.trim();
  const valueType = document.getElementById('memValueType').value;

  if (!varName) {
    showToast('Enter a variable name', 'var(--amber)');
    return;
  }

  let finalValue;

  if (valueType === 'random') {
    // Generate (or reuse) the persistent 8-digit seed for this variable.
    const prefix = document.getElementById('memPrefix').value.trim();
    const postfix = document.getElementById('memPostfix').value.trim();
    const seed = await RandomValueManager.getOrCreate(varName);
    finalValue = RandomValueManager.buildFinalValue(prefix, seed, postfix);
    // Refresh the preview to show the actual generated value.
    await refreshRandomPreview();
  } else {
    finalValue = document.getElementById('memValue').value.trim();
    if (!finalValue) {
      showToast('Enter a value to store', 'var(--amber)');
      return;
    }
  }

  // Send MEMORY_STORE to the content script (which records the step).
  const res = await msgTab('MEMORY_STORE', { value: finalValue, varName });
  if (res && res.ok) {
    saveMemoryVar(varName, finalValue);
    showToast(`🧠 Stored: ${varName} = ${finalValue}`, 'var(--green)');
    // Reset static value field; keep varName and random config for reuse.
    document.getElementById('memValue').value = '';
    await syncState();
    // Write to clipboard AFTER the step is recorded so any subsequent
    // paste is captured as an 'enter' step that follows the 'memory_store'.
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(finalValue).catch(() => { });
    }
  } else {
    showToast(res?.error || 'Could not store variable. Start recording first.', 'var(--amber)');
  }
});

// Memory Fetch button
// Ordering guarantee: MEMORY_FETCH step is recorded first (inside msgTab),
// and only THEN is the value written to the clipboard so that any subsequent
// paste is captured as an 'enter' step that follows the 'memory_fetch' step.
document.getElementById('memFetchBtn').addEventListener('click', async () => {
  const varName = document.getElementById('memVarSelect').value;

  if (!varName) {
    showToast('Select a variable first', 'var(--amber)');
    return;
  }

  const res = await msgTab('MEMORY_FETCH', { varName });
  if (res && res.ok) {
    showToast(`📤 Fetched: ${varName}`, 'var(--cyan)');
    await syncState();
    // Write the actual stored value to clipboard AFTER the step is committed.
    // The user can now paste it into a field; that paste will create an 'enter'
    // step that is sequenced AFTER the 'memory_fetch' step.
    const valueToClip = res.value || `\${${varName}}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(valueToClip).then(() => {
        showToast(`📋 Value copied — paste it now`, 'var(--cyan)');
      }).catch(() => { });
    }
  } else {
    showToast(res?.error || 'Could not fetch variable. Start recording first.', 'var(--amber)');
  }
});

// Initial load
loadBackendUrl();
loadMemoryVars();
syncState();