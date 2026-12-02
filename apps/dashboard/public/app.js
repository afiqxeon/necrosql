let activeSqlFilename = "custom_legacy.sql";
const corpusStore = {};
let workspaceSamples = [];
let activeModalSample = null;
let lastResurrectionState = null;
let lastNaiveDriftReport = null;
let lastResurrectedPassReport = null;
let activeKiroArtifactContent = "";

function openHowToModal() {
  const modal = document.getElementById("howto-modal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  }
}

function closeHowToModal() {
  const modal = document.getElementById("howto-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

function isModalOpen(id) {
  const el = document.getElementById(id);
  return Boolean(el && !el.classList.contains("hidden"));
}

let currentLabBenchmark = null;
let lastResurrectedBenchmark = null;
let pbtRequestId = 0;
const pbtStateByBenchmark = {};

function normalizeLabBenchmarkName(raw) {
  const str = String(raw || "").trim().toLowerCase();
  if (str.includes("invoice_tax_1998") || str.includes("sp_calc_invoice_1998")) return "invoice_tax_1998";
  if (str.includes("loan_interest_1998") || str.includes("sp_calc_loan_interest_1998")) return "loan_interest_1998";
  if (str.includes("payroll_1998") || str.includes("sp_calc_payroll_1998")) return "payroll_1998";
  return null;
}

function getBenchmarkStateKey(raw) {
  const id = normalizeLabBenchmarkName(raw);
  return id ? BENCHMARK_LABELS[id] : null;
}

function getOrInitBenchmarkPbtState(raw) {
  const key = getBenchmarkStateKey(raw);
  if (!key) return null;
  if (!pbtStateByBenchmark[key]) {
    pbtStateByBenchmark[key] = {
      stage: "ready",
      driftData: null,
      verifiedData: null,
      auditPayload: null,
    };
  }
  return pbtStateByBenchmark[key];
}

function getOtherBenchmarkStates(currentKey) {
  let hasAnyOtherRun = false;
  const verifiedNames = [];
  Object.entries(pbtStateByBenchmark).forEach(([key, state]) => {
    if (key === currentKey || !state) return;
    if (state.stage === "drift" || state.stage === "verified") {
      hasAnyOtherRun = true;
    }
    if (state.stage === "verified") {
      verifiedNames.push(key);
    }
  });
  return { hasAnyOtherRun, verifiedNames };
}

function syncLabPbtIndicators() {
  const tabInd = document.getElementById("lab-tab-pbt-indicator");
  const currentKey = getBenchmarkStateKey(currentLabBenchmark || activePbtBenchmark);
  const currentState = currentKey ? pbtStateByBenchmark[currentKey] : null;
  const stage = currentState?.stage || "ready";
  const other = getOtherBenchmarkStates(currentKey);

  if (tabInd) {
    tabInd.className = "lab-tab-indicator";
    if (!currentKey) {
      tabInd.classList.add("hidden");
      tabInd.textContent = "";
      tabInd.removeAttribute("title");
    } else if (stage === "verified") {
      tabInd.classList.add("lab-tab-indicator--verified");
      tabInd.textContent = "✓";
      tabInd.title = "Verified 100.0000%";
    } else if (stage === "drift") {
      tabInd.classList.add("lab-tab-indicator--drift");
      tabInd.textContent = "";
      tabInd.title = "Drift detected — run Prove Fix";
    } else if (other.hasAnyOtherRun) {
      tabInd.classList.add("lab-tab-indicator--untested");
      tabInd.textContent = "";
      tabInd.title = "Benchmark switched — click to run Expose Bug";
    } else {
      tabInd.classList.add("hidden");
      tabInd.textContent = "";
      tabInd.removeAttribute("title");
    }
  }

  const menuEl = document.getElementById("lab-benchmark-menu");
  if (menuEl) {
    menuEl.querySelectorAll("[data-benchmark-status]").forEach((el) => {
      const bmId = el.getAttribute("data-benchmark-status");
      const key = getBenchmarkStateKey(bmId);
      const st = key ? pbtStateByBenchmark[key] : null;
      el.className = "lab-benchmark-status";
      if (st?.stage === "verified") {
        el.textContent = "Verified";
        el.classList.add("lab-benchmark-status--verified");
      } else if (st?.stage === "drift") {
        el.textContent = "Drift";
        el.classList.add("lab-benchmark-status--drift");
      } else {
        el.textContent = "";
        el.classList.add("hidden");
      }
    });
  }
}

function syncLabBenchmarkDropdownUi(normalized) {
  const labelEl = document.getElementById("lab-benchmark-label");
  const menuEl = document.getElementById("lab-benchmark-menu");
  if (labelEl) {
    labelEl.textContent = BENCHMARK_LABELS[normalized] || "payroll_1998.sql";
  }
  if (menuEl) {
    menuEl.querySelectorAll(".lab-benchmark-option").forEach((btn) => {
      const isActive = btn.getAttribute("data-benchmark") === normalized;
      btn.classList.toggle("lab-benchmark-option--active", isActive);
      btn.setAttribute("aria-selected", isActive ? "true" : "false");
    });
  }
  syncLabPbtIndicators();
}

function closeLabBenchmarkDropdown() {
  const triggerEl = document.getElementById("lab-benchmark-trigger");
  const menuEl = document.getElementById("lab-benchmark-menu");
  if (triggerEl) triggerEl.setAttribute("aria-expanded", "false");
  if (menuEl) menuEl.classList.add("hidden");
}

function toggleLabBenchmarkDropdown(event) {
  if (event) event.stopPropagation();
  const triggerEl = document.getElementById("lab-benchmark-trigger");
  const menuEl = document.getElementById("lab-benchmark-menu");
  if (!triggerEl || !menuEl) return;
  const isOpen = !menuEl.classList.contains("hidden");
  if (isOpen) {
    closeLabBenchmarkDropdown();
  } else {
    triggerEl.setAttribute("aria-expanded", "true");
    menuEl.classList.remove("hidden");
  }
}

function selectLabBenchmark(benchmarkName) {
  closeLabBenchmarkDropdown();
  setLabBenchmark(benchmarkName);
}

function setLabBenchmark(benchmarkName, options = {}) {
  const forceReset = Boolean(options && options.forceReset);
  const normalized = normalizeLabBenchmarkName(benchmarkName);
  if (!normalized) return;
  const key = BENCHMARK_LABELS[normalized];

  syncLabBenchmarkDropdownUi(normalized);

  if (forceReset && key) {
    pbtStateByBenchmark[key] = {
      stage: "ready",
      driftData: null,
      verifiedData: null,
      auditPayload: null,
    };
  }

  if (normalized === currentLabBenchmark && !forceReset) {
    return;
  }

  pbtRequestId += 1;
  currentLabBenchmark = normalized;
  activePbtBenchmark = normalized;
  renderLabPbtState(normalized);
  if (typeof updateSandboxForBenchmark === "function") {
    updateSandboxForBenchmark(normalized);
  }
  syncTeaserStrip();
}

function openVerificationLabModal() {
  if (lastResurrectedBenchmark) {
    setLabBenchmark(lastResurrectedBenchmark);
  } else {
    const idx = Number(document.getElementById("demo-sample-select")?.value || 0);
    const sample = workspaceSamples[idx] || workspaceSamples[0];
    setLabBenchmark(sample ? sample.filename : "payroll_1998.sql");
  }
  const modal = document.getElementById("verification-lab-modal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    document.body.style.overflow = "hidden";
  }
}

function closeVerificationLabModal() {
  closeLabBenchmarkDropdown();
  const modal = document.getElementById("verification-lab-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
  document.body.style.overflow = "";
  syncTeaserStrip();
}

function syncTeaserStrip() {
  const strip = document.getElementById("lab-teaser-strip");
  const pill = document.getElementById("lab-teaser-pill");
  const caption = document.getElementById("lab-teaser-caption");
  const verifiedPill = document.getElementById("lab-teaser-verified-pill");
  const cta = document.getElementById("btn-open-verification-lab");
  if (!strip || !pill || !caption || !cta) return;

  const isResurrected = Boolean(lastResurrectedSql !== null && lastResurrectionState);
  const resurrectedState = lastResurrectedBenchmark ? pbtStateByBenchmark[lastResurrectedBenchmark] : null;
  const isVerified = Boolean(isResurrected && resurrectedState && resurrectedState.stage === "verified");

  strip.classList.toggle("lab-teaser-strip--ready", isResurrected || isVerified);
  pill.classList.toggle("lab-teaser-pill--ready", isResurrected || isVerified);
  if (verifiedPill) verifiedPill.classList.toggle("hidden", !isVerified);

  if (isResurrected) {
    const tsName = lastResurrectionState.tsFilename || "resurrectedService.ts";
    pill.textContent = "Ready to Verify · " + tsName;
    caption.textContent =
      "Any LLM can spit out TypeScript. Almost none survive 1,000 randomized edge cases against live PostgreSQL 16.";
    cta.classList.remove("lab-teaser-cta--idle");
    cta.classList.add("lab-teaser-cta--ready");
    cta.textContent = isVerified ? "Review Proof & Export Report →" : "⚡ Prove Zero Drift →";
  } else {
    pill.textContent = "Live Proof Lab · PostgreSQL 16 Oracle";
    caption.textContent =
      "Unit tests pass. Production silently leaks 1 cent. Watch native JS floats break live against PostgreSQL 16.";
    cta.classList.remove("lab-teaser-cta--ready");
    cta.classList.add("lab-teaser-cta--idle");
    cta.textContent = "See It Break Live →";
  }
}

document.addEventListener("keydown", function (event) {
  if (event.key === "Escape") {
    closeDemoSampleDropdown();
    if (isModalOpen("kiro-artifact-modal")) {
      closeKiroArtifactModal();
      return;
    }
    if (isModalOpen("howto-modal")) {
      closeHowToModal();
      return;
    }
    if (isModalOpen("sample-preview-modal")) {
      closeSampleModal();
      return;
    }
    if (isModalOpen("verification-lab-modal")) {
      if (isModalOpen("lab-benchmark-menu")) {
        closeLabBenchmarkDropdown();
        return;
      }
      closeVerificationLabModal();
    }
  }
});

document.addEventListener("click", function (event) {
  const wrapper = document.getElementById("demo-sample-dropdown");
  if (wrapper && !wrapper.contains(event.target)) {
    closeDemoSampleDropdown();
  }
  const labWrapper = document.getElementById("lab-benchmark-dropdown");
  if (labWrapper && !labWrapper.contains(event.target)) {
    closeLabBenchmarkDropdown();
  }
});

function setOutputEmptyState(isEmpty) {
  const astEmpty = document.getElementById("ast-empty-state");
  const astLoading = document.getElementById("ast-loading-state");
  const astContent = document.getElementById("ast-content");
  const tsEmpty = document.getElementById("ts-empty-state");
  const tsQueued = document.getElementById("ts-queued-state");
  const tsLoading = document.getElementById("ts-loading-state");
  const tsCodeShell = document.getElementById("ts-code-shell");
  const tsCode = document.getElementById("ts-code");
  const tsDiffView = document.getElementById("ts-diff-view");
  const btnDiffTab = document.getElementById("btn-ts-view-diff");
  const btnCopy = document.getElementById("btn-copy-ts");
  const btnDownload = document.getElementById("btn-download-ts");

  if (astLoading) astLoading.classList.add("hidden");
  if (tsQueued) tsQueued.classList.add("hidden");
  if (tsLoading) tsLoading.classList.add("hidden");

  if (isEmpty) {
    activeTsCodeText = "";
    setTsViewMode("code");
    if (astEmpty) astEmpty.classList.remove("hidden");
    if (astContent) {
      astContent.classList.add("hidden");
      astContent.classList.remove("pipeline-reveal");
    }
    if (tsEmpty) tsEmpty.classList.remove("hidden");
    if (tsCodeShell) tsCodeShell.classList.add("hidden");
    if (tsCode) {
      tsCode.classList.add("hidden");
      tsCode.classList.remove("pipeline-reveal");
    }
    if (tsDiffView) tsDiffView.classList.add("hidden");
    if (btnDiffTab) btnDiffTab.disabled = true;
    if (btnCopy) btnCopy.disabled = true;
    if (btnDownload) btnDownload.disabled = true;
    const astBadge = document.getElementById("ast-badge");
    const tsBadge = document.getElementById("ts-filename-badge");
    if (astBadge) astBadge.textContent = "Awaiting SQL";
    if (tsBadge) tsBadge.textContent = "—";
  } else {
    if (astEmpty) astEmpty.classList.add("hidden");
    if (astContent) astContent.classList.remove("hidden");
    if (tsEmpty) tsEmpty.classList.add("hidden");
    if (tsCodeShell) tsCodeShell.classList.remove("hidden");
    if (tsCode) tsCode.classList.toggle("hidden", activeTsViewMode !== "code");
    if (tsDiffView) tsDiffView.classList.toggle("hidden", activeTsViewMode !== "diff");
    if (btnDiffTab) btnDiffTab.disabled = false;
    if (btnCopy) btnCopy.disabled = false;
    if (btnDownload) btnDownload.disabled = false;
  }
}

let activeTsViewMode = "code";
let activeTsCodeText = "";

function renderTsPanel(tsFilename, tsCode) {
  const badgeEl = document.getElementById("ts-filename-badge");
  const codeEl = document.getElementById("ts-code");
  activeTsCodeText = tsCode || "";
  activeTsViewMode = "code";
  if (badgeEl) badgeEl.textContent = tsFilename;
  if (codeEl) codeEl.textContent = tsCode;
  renderTsDiffView(activeTsCodeText, activePbtBenchmark || lastResurrectionState?.activeBenchmark);
  setTsViewMode("code");
  setOutputEmptyState(false);
}

function registerCorpus(filename, sql, analysis, tsFilename, tsCode) {
  corpusStore[filename] = { sql, analysis, tsFilename, tsCode };
}

function getDemoSampleDisplayText(sample) {
  if (!sample) return "";
  return sample.isOracleBacked ? sample.filename + " (Live PG16 Oracle)" : sample.filename;
}

function setSelectedDemoSample(idx) {
  const selectEl = document.getElementById("demo-sample-select");
  const labelEl = document.getElementById("demo-sample-label");
  const menuEl = document.getElementById("demo-sample-menu");
  const safeIdx = Number.isFinite(Number(idx)) ? Number(idx) : 0;
  if (selectEl) selectEl.value = String(safeIdx);
  if (labelEl && workspaceSamples[safeIdx]) {
    labelEl.textContent = getDemoSampleDisplayText(workspaceSamples[safeIdx]);
  }
  if (menuEl) {
    const items = menuEl.querySelectorAll(".custom-select-option");
    items.forEach((btn, itemIdx) => {
      const isSelected = itemIdx === safeIdx;
      btn.classList.toggle("custom-select-option--selected", isSelected);
      btn.setAttribute("aria-selected", isSelected ? "true" : "false");
    });
  }
}

function closeDemoSampleDropdown() {
  const triggerEl = document.getElementById("demo-sample-trigger");
  const menuEl = document.getElementById("demo-sample-menu");
  if (triggerEl) triggerEl.setAttribute("aria-expanded", "false");
  if (menuEl) menuEl.classList.add("hidden");
}

function toggleDemoSampleDropdown(event) {
  if (event) event.stopPropagation();
  const triggerEl = document.getElementById("demo-sample-trigger");
  const menuEl = document.getElementById("demo-sample-menu");
  if (!triggerEl || !menuEl || triggerEl.disabled) return;
  const isOpen = !menuEl.classList.contains("hidden");
  if (isOpen) {
    closeDemoSampleDropdown();
  } else {
    triggerEl.setAttribute("aria-expanded", "true");
    menuEl.classList.remove("hidden");
  }
}

function renderDemoSamples(samples) {
  const menuEl = document.getElementById("demo-sample-menu");
  const selectEl = document.getElementById("demo-sample-select");
  if (!menuEl) return;
  const currentIdx = Number(selectEl?.value || 0);
  menuEl.innerHTML = "";
  samples.forEach((sample, idx) => {
    const li = document.createElement("li");
    li.setAttribute("role", "presentation");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "custom-select-option" + (idx === currentIdx ? " custom-select-option--selected" : "");
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", idx === currentIdx ? "true" : "false");

    const nameSpan = document.createElement("span");
    nameSpan.className = "truncate";
    nameSpan.textContent = sample.filename;
    btn.appendChild(nameSpan);

    if (sample.isOracleBacked) {
      const badge = document.createElement("span");
      badge.className = "custom-select-badge";
      badge.textContent = "Live PG16";
      btn.appendChild(badge);
    }

    btn.onclick = () => {
      setSelectedDemoSample(idx);
      closeDemoSampleDropdown();
      const editor = document.getElementById("sql-editor");
      const btnApply = document.getElementById("btn-apply-sample");
      const statusEl = document.getElementById("resurrect-status");
      const hasContent = Boolean(editor && editor.value.trim().length > 0);
      if (!hasContent) {
        if (btnApply) {
          btnApply.disabled = false;
          btnApply.classList.add("btn-apply-pulse");
        }
        if (statusEl) {
          statusEl.textContent =
            'Selected "' + sample.filename + '" — click "Apply ↓" to load it into the editor.';
        }
      }
      if (!lastResurrectedSql) {
        setLabBenchmark(sample.filename);
      }
    };

    li.appendChild(btn);
    menuEl.appendChild(li);
  });
  setSelectedDemoSample(currentIdx);
}

function previewSelectedSample() {
  const selectEl = document.getElementById("demo-sample-select");
  if (!selectEl) return;
  closeDemoSampleDropdown();
  openSampleModal(Number(selectEl.value || 0));
}

function applySelectedSample() {
  const selectEl = document.getElementById("demo-sample-select");
  if (!selectEl) return;
  closeDemoSampleDropdown();
  const sample = workspaceSamples[Number(selectEl.value || 0)];
  applySampleToEditor(sample);
}

let lastResurrectedSql = null;

function syncResurrectButtonState() {
  const editor = document.getElementById("sql-editor");
  const btn = document.getElementById("btn-resurrect-sql");
  if (!btn) return;
  const trimmed = editor ? editor.value.trim() : "";

  if (!trimmed) {
    btn.disabled = true;
    btn.textContent = "Resurrect SQL";
    btn.removeAttribute("title");
    btn.classList.remove("btn-resurrected-done");
    return;
  }

  if (lastResurrectedSql !== null && trimmed === lastResurrectedSql) {
    btn.disabled = true;
    btn.textContent = "✓ Resurrected";
    btn.title = "Already resurrected — edit the SQL or click Clear to run again";
    btn.classList.add("btn-resurrected-done");
  } else {
    btn.disabled = false;
    btn.textContent = "Resurrect SQL";
    btn.removeAttribute("title");
    btn.classList.remove("btn-resurrected-done");
  }
}

function syncColumn1Controls() {
  const editor = document.getElementById("sql-editor");
  const btnClear = document.getElementById("btn-clear-sql");
  const btnResurrect = document.getElementById("btn-resurrect-sql");
  const triggerEl = document.getElementById("demo-sample-trigger");
  const btnPreview = document.getElementById("btn-preview-sample");
  const btnApply = document.getElementById("btn-apply-sample");
  const inpUpload = document.getElementById("inp-sql-file");
  const lblUpload = document.getElementById("lbl-upload-sql");

  const hasContent = Boolean(editor && editor.value.trim().length > 0);
  if (btnClear) btnClear.classList.toggle("hidden", !hasContent);
  if (btnResurrect) btnResurrect.classList.toggle("hidden", !hasContent);
  if (triggerEl) triggerEl.disabled = hasContent;
  if (hasContent) closeDemoSampleDropdown();
  if (btnPreview) btnPreview.disabled = hasContent;
  if (btnApply) {
    btnApply.disabled = hasContent;
    btnApply.classList.toggle("btn-apply-pulse", !hasContent);
  }
  if (inpUpload) inpUpload.disabled = hasContent;
  if (lblUpload) lblUpload.classList.toggle("input-source-disabled", hasContent);
  syncResurrectButtonState();
}

function applySampleToEditor(sample) {
  if (!sample) return;
  activeSqlFilename = sample.filename;
  const idx = workspaceSamples.findIndex((s) => s.filename === sample.filename);
  if (idx >= 0) setSelectedDemoSample(idx);
  const editor = document.getElementById("sql-editor");
  if (editor) {
    editor.value = sample.code;
    editor.focus();
  }
  syncColumn1Controls();
  document.getElementById("resurrect-status").textContent =
    "Loaded " + sample.filename + '. Click "Resurrect SQL" to analyze, or "Clear" to switch samples.';
}

function openSampleModal(index) {
  const sample = workspaceSamples[index];
  if (!sample) return;
  activeModalSample = sample;
  document.getElementById("modal-sample-filename").textContent = sample.filename;
  document.getElementById("modal-sample-desc").textContent = sample.description || sample.title || "";
  document.getElementById("modal-sample-code").textContent = sample.code;
  const badge = document.getElementById("modal-sample-badge");
  if (badge) {
    if (sample.isOracleBacked) badge.classList.remove("hidden");
    else badge.classList.add("hidden");
  }
  const modal = document.getElementById("sample-preview-modal");
  if (modal) {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
  }
}

function closeSampleModal() {
  const modal = document.getElementById("sample-preview-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

function applyModalSample() {
  if (!activeModalSample) return;
  applySampleToEditor(activeModalSample);
  closeSampleModal();
}

function downloadModalSample() {
  if (!activeModalSample) return;
  const blob = new Blob([activeModalSample.code || ""], { type: "text/sql;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = activeModalSample.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function clearSqlEditor() {
  const editor = document.getElementById("sql-editor");
  if (!editor) return;
  editor.value = "";
  editor.focus();
  activeSqlFilename = "custom_legacy.sql";
  lastResurrectedSql = null;
  lastResurrectionState = null;
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  setOutputEmptyState(true);
  syncColumn1Controls();
  resetProofLabLocked();
  document.getElementById("resurrect-status").textContent =
    'Editor cleared. Paste your legacy PL/pgSQL and click "Resurrect SQL".';
}

function handleSqlUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  activeSqlFilename = file.name;
  const reader = new FileReader();
  reader.onload = (e) => {
    document.getElementById("sql-editor").value = e.target.result;
    syncColumn1Controls();
    document.getElementById("resurrect-status").textContent =
      "Loaded " + file.name + '. Click "Resurrect SQL" to analyze, or "Clear" to switch samples.';
  };
  reader.readAsText(file);
  event.target.value = "";
}

function renderAnalysisPanel(ast) {
  if (!ast) return;
  document.getElementById('ast-badge').textContent = (ast.branches?.length || 0) + ' CFG Branches | ' + (ast.roundingOps?.length || 0) + ' ROUND Ops';

  const astEl = document.getElementById('ast-content');
  astEl.innerHTML = '';

  const earsTitle = document.createElement('div');
  earsTitle.className = 'font-semibold text-purple-300 uppercase tracking-wider';
  earsTitle.textContent = 'Synthesized EARS Requirements';
  astEl.appendChild(earsTitle);

  (ast.synthesizedEars || []).forEach(rule => {
    const card = document.createElement('div');
    card.className = 'p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-200 font-mono';
    card.textContent = rule;
    astEl.appendChild(card);
  });

  const cfgTitle = document.createElement('div');
  cfgTitle.className = 'font-semibold text-sky-300 uppercase tracking-wider pt-2';
  cfgTitle.textContent = 'Control-Flow Graph (CFG) Nodes';
  astEl.appendChild(cfgTitle);

  (ast.branches || []).forEach(b => {
    const row = document.createElement('div');
    row.className = 'p-2 rounded bg-zinc-950 border border-zinc-800 flex justify-between font-mono';
    row.innerHTML =
      '<span class="text-sky-400">' +
      escapeDriftHtml(b.id) +
      ' [' +
      escapeDriftHtml(b.type) +
      ']</span><span class="text-zinc-300">' +
      escapeDriftHtml(b.condition) +
      ' (L' +
      escapeDriftHtml(b.line) +
      ')</span>';
    astEl.appendChild(row);
  });
}

async function resurrectCustomSql() {
  const btn = document.getElementById("btn-resurrect-sql");
  const btnClear = document.getElementById("btn-clear-sql");
  const btnCopy = document.getElementById("btn-copy-ts");
  const btnDownload = document.getElementById("btn-download-ts");
  const statusEl = document.getElementById("resurrect-status");
  const sql = document.getElementById("sql-editor").value;

  const astEmpty = document.getElementById("ast-empty-state");
  const astLoading = document.getElementById("ast-loading-state");
  const astContent = document.getElementById("ast-content");
  const astBadge = document.getElementById("ast-badge");
  const tsEmpty = document.getElementById("ts-empty-state");
  const tsQueued = document.getElementById("ts-queued-state");
  const tsLoading = document.getElementById("ts-loading-state");
  const tsCodeShell = document.getElementById("ts-code-shell");
  const tsCode = document.getElementById("ts-code");
  const tsDiffView = document.getElementById("ts-diff-view");
  const tsBadge = document.getElementById("ts-filename-badge");

  btn.disabled = true;
  btn.classList.remove("btn-resurrected-done");
  btn.removeAttribute("title");
  btn.innerHTML = '<span class="inline-spinner" aria-hidden="true"></span><span>Resurrecting...</span>';
  if (btnClear) btnClear.disabled = true;
  if (btnCopy) btnCopy.disabled = true;
  if (btnDownload) btnDownload.disabled = true;

  if (astEmpty) astEmpty.classList.add("hidden");
  if (astContent) {
    astContent.classList.add("hidden");
    astContent.classList.remove("pipeline-reveal");
  }
  if (astLoading) astLoading.classList.remove("hidden");
  if (astBadge) astBadge.textContent = "Extracting...";

  if (tsEmpty) tsEmpty.classList.add("hidden");
  if (tsCodeShell) tsCodeShell.classList.add("hidden");
  if (tsCode) {
    tsCode.classList.add("hidden");
    tsCode.classList.remove("pipeline-reveal");
  }
  if (tsDiffView) tsDiffView.classList.add("hidden");
  if (tsLoading) tsLoading.classList.add("hidden");
  if (tsQueued) tsQueued.classList.remove("hidden");
  if (tsBadge) tsBadge.textContent = "—";

  statusEl.textContent = "Validating syntax against PostgreSQL 16 & extracting AST...";

  try {
    const [res] = await Promise.all([
      fetch("/api/resurrect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: activeSqlFilename, sql }),
      }),
      new Promise((resolve) => setTimeout(resolve, 450)),
    ]);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Resurrection failed");

    // Stage 1 Complete: Reveal Column 2 (AST & EARS), transition Column 3 to active synthesis
    if (astLoading) astLoading.classList.add("hidden");
    renderAnalysisPanel(data.analysis);
    if (astContent) {
      astContent.classList.remove("hidden");
      void astContent.offsetWidth;
      astContent.classList.add("pipeline-reveal");
    }

    if (tsQueued) tsQueued.classList.add("hidden");
    if (tsLoading) tsLoading.classList.remove("hidden");
    if (tsBadge) tsBadge.textContent = "Synthesizing...";
    statusEl.textContent = "Synthesizing precision-safe Decimal.js + Zod TypeScript service...";

    await new Promise((resolve) => setTimeout(resolve, 450));

    // Stage 2 Complete: Reveal Column 3 (Resurrected TS) & unlock Live Proof Lab
    if (tsLoading) tsLoading.classList.add("hidden");
    renderTsPanel(data.tsFilename, data.tsCode);
    if (tsCode) {
      void tsCode.offsetWidth;
      tsCode.classList.add("pipeline-reveal");
    }
    registerCorpus(data.filename || activeSqlFilename, data.sql, data.analysis, data.tsFilename, data.tsCode);
    lastResurrectedSql = sql.trim();
    lastResurrectionState = {
      filename: data.filename || activeSqlFilename,
      activeBenchmark: data.activeBenchmark || null,
      analysis: data.analysis || null,
      tsFilename: data.tsFilename || null,
    };
    updateProofLabForSql(data.sql || sql, data.activeBenchmark);

    statusEl.innerHTML = '<span class="text-emerald-400">✓ Validated in PostgreSQL 16 & AST extracted (' + escapeDriftHtml(activeSqlFilename) + ')</span>';
  } catch (err) {
    setOutputEmptyState(true);
    statusEl.innerHTML = '<span class="text-rose-400">✗ ' + escapeDriftHtml(err.message) + '</span>';
  } finally {
    syncResurrectButtonState();
    if (btnClear) btnClear.disabled = false;
  }
}

async function copyResurrectedTs() {
  const codeEl = document.getElementById("ts-code");
  const btn = document.getElementById("btn-copy-ts");
  if (!codeEl) return;

  try {
    await navigator.clipboard.writeText(codeEl.textContent || "");
    const original = btn.textContent;
    btn.textContent = "Copied!";
    btn.classList.add("border-emerald-500", "text-emerald-400");
    setTimeout(() => {
      btn.textContent = original;
      btn.classList.remove("border-emerald-500", "text-emerald-400");
    }, 1500);
  } catch {
    alert("Clipboard access denied.");
  }
}

function downloadResurrectedTs() {
  const codeEl = document.getElementById("ts-code");
  const badgeEl = document.getElementById("ts-filename-badge");
  if (!codeEl) return;

  const filename = (badgeEl?.textContent || "resurrected_service.ts").trim();
  const blob = new Blob([codeEl.textContent || ""], { type: "text/typescript;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

let activePbtBenchmark = null;

const BENCHMARK_LABELS = {
  payroll_1998: "payroll_1998.sql",
  invoice_tax_1998: "invoice_tax_1998.sql",
  loan_interest_1998: "loan_interest_1998.sql",
};

function detectBenchmarkFromSql(sql) {
  const lower = (sql || "").toLowerCase();
  if (lower.includes("sp_calc_payroll_1998")) {
    return { id: "payroll_1998", label: "payroll_1998.sql" };
  }
  if (lower.includes("sp_calc_invoice_1998")) {
    return { id: "invoice_tax_1998", label: "invoice_tax_1998.sql" };
  }
  if (lower.includes("sp_calc_loan_interest_1998")) {
    return { id: "loan_interest_1998", label: "loan_interest_1998.sql" };
  }
  return null;
}

function setLabTab(tab) {
  const mode = tab === "sandbox" ? "sandbox" : "pbt";
  const btnPbt = document.getElementById("btn-lab-tab-pbt");
  const btnSandbox = document.getElementById("btn-lab-tab-sandbox");
  const panePbt = document.getElementById("lab-pane-pbt");
  const paneSandbox = document.getElementById("lab-pane-sandbox");

  if (btnPbt) {
    btnPbt.classList.toggle("lab-tab--active", mode === "pbt");
    btnPbt.setAttribute("aria-selected", mode === "pbt" ? "true" : "false");
  }
  if (btnSandbox) {
    btnSandbox.classList.toggle("lab-tab--active", mode === "sandbox");
    btnSandbox.setAttribute("aria-selected", mode === "sandbox" ? "true" : "false");
  }
  if (panePbt) panePbt.classList.toggle("hidden", mode !== "pbt");
  if (paneSandbox) paneSandbox.classList.toggle("hidden", mode !== "sandbox");
}

function showPbtExecBanner(mode) {
  const execEl = document.getElementById("pbt-exec-banner");
  const titleEl = document.getElementById("pbt-exec-title");
  const dotEl = document.getElementById("pbt-exec-engine-dot");
  const labelEl = document.getElementById("pbt-exec-engine-label");
  const bannerEl = document.getElementById("pbt-banner");
  const verifiedEl = document.getElementById("pbt-verified-banner");
  const accordionEl = document.getElementById("pbt-drift-accordion");
  const accordionBodyEl = document.getElementById("pbt-drift-accordion-body");

  if (bannerEl) bannerEl.classList.add("hidden");
  if (verifiedEl) verifiedEl.classList.add("hidden");

  if (execEl) {
    execEl.classList.remove("hidden", "pbt-exec-banner--naive", "pbt-exec-banner--resurrected");
    execEl.classList.add(mode === "naive" ? "pbt-exec-banner--naive" : "pbt-exec-banner--resurrected");
  }
  if (titleEl) {
    titleEl.textContent =
      mode === "naive"
        ? "Running Naive Float PBT against PostgreSQL 16..."
        : "Running 1,000 randomized differential tests...";
  }
  if (dotEl) {
    dotEl.className =
      "sandbox-pulse-dot " + (mode === "naive" ? "sandbox-pulse-dot--amber" : "sandbox-pulse-dot--emerald");
  }
  if (labelEl) {
    labelEl.textContent = mode === "naive" ? "Naive Float Engine" : "fast-check 1,000 Runs";
  }

  if (mode === "resurrected" && accordionEl && accordionBodyEl && lastNaiveDriftReport?.counterexample) {
    accordionBodyEl.innerHTML = formatDriftCounterexampleHtml(lastNaiveDriftReport.counterexample);
    accordionEl.classList.remove("hidden");
    accordionEl.removeAttribute("open");
  } else if (accordionEl) {
    accordionEl.classList.add("hidden");
    accordionEl.removeAttribute("open");
  }
}

function hidePbtOverlay() {
  const execEl = document.getElementById("pbt-exec-banner");
  const bannerEl = document.getElementById("pbt-banner");
  const verifiedEl = document.getElementById("pbt-verified-banner");
  const accordionEl = document.getElementById("pbt-drift-accordion");
  if (execEl) execEl.classList.add("hidden");
  if (bannerEl) bannerEl.classList.remove("hidden");
  if (verifiedEl) verifiedEl.classList.add("hidden");
  if (accordionEl) {
    accordionEl.classList.add("hidden");
    accordionEl.removeAttribute("open");
  }
}

function resetProofLabLocked() {
  pbtRequestId += 1;
  currentLabBenchmark = null;
  lastResurrectedBenchmark = null;
  activePbtBenchmark = null;
  lastResurrectionState = null;
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const btnNaive = document.getElementById("btn-naive");
  const btnResurrected = document.getElementById("btn-resurrected");
  const bannerEl = document.getElementById("pbt-banner");
  const statusEl = document.getElementById("pbt-status");
  const scoreEl = document.getElementById("pbt-score");
  const driftStripEl = document.getElementById("pbt-drift-strip");
  const detailEl = document.getElementById("pbt-detail");
  const rawDetailsEl = document.getElementById("pbt-raw-json-details");

  if (btnNaive) {
    btnNaive.classList.remove("hidden");
    btnNaive.disabled = true;
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
    btnResurrected.textContent = "2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)";
  }
  syncLabBenchmarkDropdownUi("payroll_1998");
  closeLabBenchmarkDropdown();
  if (bannerEl) bannerEl.classList.remove("pbt-banner--drift", "pbt-banner--switched");
  if (statusEl) {
    statusEl.textContent =
      "Locked — Resurrect a legacy SQL procedure in Steps 1–3 above to unlock Live PostgreSQL 16 Differential PBT.";
    statusEl.className = "text-base font-bold text-slate-800 mt-1";
  }
  const substatusEl = document.getElementById("pbt-substatus");
  const preservedEl = document.getElementById("pbt-preserved-note");
  if (substatusEl) {
    substatusEl.textContent = "";
    substatusEl.classList.add("hidden");
  }
  if (preservedEl) {
    preservedEl.textContent = "";
    preservedEl.classList.add("hidden");
  }
  if (scoreEl) {
    scoreEl.textContent = "—";
    scoreEl.className = "text-2xl font-mono font-bold pbt-score--neutral";
  }
  if (driftStripEl) driftStripEl.classList.add("hidden");
  if (rawDetailsEl) rawDetailsEl.removeAttribute("open");
  if (detailEl) detailEl.textContent = "";
  syncLabPbtIndicators();
  syncTeaserStrip();
}

function renderReadyPbtState() {
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const btnNaive = document.getElementById("btn-naive");
  const btnResurrected = document.getElementById("btn-resurrected");
  const bannerEl = document.getElementById("pbt-banner");
  const statusEl = document.getElementById("pbt-status");
  const substatusEl = document.getElementById("pbt-substatus");
  const preservedEl = document.getElementById("pbt-preserved-note");
  const scoreEl = document.getElementById("pbt-score");
  const driftStripEl = document.getElementById("pbt-drift-strip");
  const detailEl = document.getElementById("pbt-detail");
  const rawDetailsEl = document.getElementById("pbt-raw-json-details");

  if (btnNaive) {
    btnNaive.classList.remove("hidden");
    btnNaive.disabled = false;
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
    btnResurrected.textContent = "2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)";
  }

  const currentKey = getBenchmarkStateKey(currentLabBenchmark || activePbtBenchmark) || "payroll_1998.sql";
  const other = getOtherBenchmarkStates(currentKey);

  if (other.hasAnyOtherRun) {
    if (bannerEl) {
      bannerEl.classList.remove("pbt-banner--drift");
      bannerEl.classList.add("pbt-banner--switched");
    }
    if (statusEl) {
      statusEl.textContent = "Benchmark switched to " + currentKey + " — no PBT run yet.";
      statusEl.className = "text-base font-bold text-slate-800 mt-1";
    }
    if (substatusEl) {
      substatusEl.textContent = "Click 1. Expose Bug above to verify " + currentKey + ".";
      substatusEl.classList.remove("hidden");
    }
    if (preservedEl) {
      if (other.verifiedNames.length > 0) {
        preservedEl.textContent =
          "Your verified proof for " + other.verifiedNames.join(", ") + " is safely preserved.";
        preservedEl.classList.remove("hidden");
      } else {
        preservedEl.textContent = "";
        preservedEl.classList.add("hidden");
      }
    }
  } else {
    if (bannerEl) bannerEl.classList.remove("pbt-banner--drift", "pbt-banner--switched");
    if (statusEl) {
      statusEl.textContent = "Ready for " + currentKey + ".";
      statusEl.className = "text-base font-bold text-slate-800 mt-1";
    }
    if (substatusEl) {
      substatusEl.textContent =
        "Click 1. Expose Bug above to fire randomized edge-case inputs against PostgreSQL 16.";
      substatusEl.classList.remove("hidden");
    }
    if (preservedEl) {
      preservedEl.textContent = "";
      preservedEl.classList.add("hidden");
    }
  }

  if (scoreEl) {
    scoreEl.textContent = "—";
    scoreEl.className = "text-2xl font-mono font-bold pbt-score--neutral";
  }
  if (driftStripEl) driftStripEl.classList.add("hidden");
  if (rawDetailsEl) rawDetailsEl.removeAttribute("open");
  if (detailEl) detailEl.textContent = "";
  syncLabPbtIndicators();
}

function renderDriftPbtState(data) {
  lastNaiveDriftReport = data;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const btnNaive = document.getElementById("btn-naive");
  const btnResurrected = document.getElementById("btn-resurrected");
  const bannerEl = document.getElementById("pbt-banner");
  const statusEl = document.getElementById("pbt-status");
  const substatusEl = document.getElementById("pbt-substatus");
  const preservedEl = document.getElementById("pbt-preserved-note");
  const scoreEl = document.getElementById("pbt-score");
  const driftStripEl = document.getElementById("pbt-drift-strip");
  const detailEl = document.getElementById("pbt-detail");
  const rawDetailsEl = document.getElementById("pbt-raw-json-details");

  if (bannerEl) {
    bannerEl.classList.remove("pbt-banner--switched");
    bannerEl.classList.add("pbt-banner--drift");
  }
  if (substatusEl) {
    substatusEl.textContent = "";
    substatusEl.classList.add("hidden");
  }
  if (preservedEl) {
    preservedEl.textContent = "";
    preservedEl.classList.add("hidden");
  }
  if (statusEl) {
    statusEl.textContent =
      "DRIFT CAUGHT at run #" + data.executedRuns + "! fast-check isolated a shrunk counterexample (" + data.durationMs + "ms).";
    statusEl.className = "text-base font-bold pbt-status--drift mt-1";
  }
  if (scoreEl) {
    scoreEl.textContent = "DRIFT";
    scoreEl.className = "text-2xl font-mono font-bold pbt-score--drift";
  }
  renderDriftStripGrid(data.counterexample);
  if (detailEl) detailEl.innerHTML = formatDriftCounterexampleHtml(data.counterexample);
  if (rawDetailsEl) rawDetailsEl.removeAttribute("open");
  if (driftStripEl) driftStripEl.classList.remove("hidden");

  if (btnNaive) {
    btnNaive.disabled = true;
    btnNaive.classList.add("hidden");
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (btnResurrected) {
    btnResurrected.classList.remove("hidden");
    btnResurrected.disabled = false;
    btnResurrected.classList.add("pbt-next-step-highlight");
    btnResurrected.textContent = "2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)";
  }
  syncLabPbtIndicators();
}

function renderVerifiedPbtState(data, driftData) {
  lastNaiveDriftReport = driftData || null;
  lastResurrectedPassReport = data;
  const execEl = document.getElementById("pbt-exec-banner");
  const bannerEl = document.getElementById("pbt-banner");
  const verifiedEl = document.getElementById("pbt-verified-banner");
  const verifiedTextEl = document.getElementById("pbt-verified-text");
  const verifiedScoreEl = document.getElementById("pbt-verified-score");
  const accordionEl = document.getElementById("pbt-drift-accordion");
  const accordionBodyEl = document.getElementById("pbt-drift-accordion-body");
  const btnNaive = document.getElementById("btn-naive");
  const btnResurrected = document.getElementById("btn-resurrected");

  if (execEl) execEl.classList.add("hidden");
  if (bannerEl) {
    bannerEl.classList.remove("pbt-banner--switched");
    bannerEl.classList.add("hidden");
  }
  if (btnNaive) {
    btnNaive.disabled = true;
    btnNaive.classList.add("hidden");
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
    btnResurrected.textContent = "2. Prove Fix: Resurrected Decimal PBT (1,000 Runs)";
  }
  if (verifiedEl) {
    verifiedEl.classList.remove("hidden", "pbt-banner-reveal");
    void verifiedEl.offsetWidth;
    verifiedEl.classList.add("pbt-banner-reveal");
  }
  if (verifiedTextEl) {
    verifiedTextEl.textContent =
      data.executedRuns + "/" + data.scheduledRuns + " randomized runs matched Live PostgreSQL 16 (" + data.durationMs + "ms).";
  }
  if (verifiedScoreEl) verifiedScoreEl.textContent = data.equivalenceScore;
  if (accordionEl && accordionBodyEl && driftData?.counterexample) {
    accordionBodyEl.innerHTML = formatDriftCounterexampleHtml(driftData.counterexample);
    accordionEl.classList.remove("hidden");
    accordionEl.removeAttribute("open");
  } else if (accordionEl) {
    accordionEl.classList.add("hidden");
    accordionEl.removeAttribute("open");
  }
  syncLabPbtIndicators();
}

function renderLabPbtState(benchmarkId) {
  const key = getBenchmarkStateKey(benchmarkId);
  const state = key ? pbtStateByBenchmark[key] : null;
  if (!state || state.stage === "ready") {
    renderReadyPbtState();
    return;
  }
  if (state.stage === "verified" && state.verifiedData) {
    renderVerifiedPbtState(state.verifiedData, state.driftData);
    return;
  }
  if (state.stage === "drift" && state.driftData) {
    renderDriftPbtState(state.driftData);
    return;
  }
  renderReadyPbtState();
}

function resetProofLabReplay() {
  if (!activePbtBenchmark) {
    resetProofLabLocked();
    return;
  }
  const key = getBenchmarkStateKey(activePbtBenchmark);
  if (key) {
    pbtStateByBenchmark[key] = {
      stage: "ready",
      driftData: null,
      verifiedData: null,
      auditPayload: null,
    };
  }
  renderReadyPbtState();
  syncTeaserStrip();
}

function updateProofLabForSql(sql, apiBenchmarkId) {
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const match =
    apiBenchmarkId && BENCHMARK_LABELS[apiBenchmarkId]
      ? { id: apiBenchmarkId, label: BENCHMARK_LABELS[apiBenchmarkId] }
      : detectBenchmarkFromSql(sql || "");

  if (match) {
    lastResurrectedBenchmark = BENCHMARK_LABELS[match.id];
    setLabBenchmark(match.id, { forceReset: true });
  } else {
    pbtRequestId += 1;
    currentLabBenchmark = null;
    lastResurrectedBenchmark = null;
    activePbtBenchmark = null;
    const btnNaive = document.getElementById("btn-naive");
    const statusEl = document.getElementById("pbt-status");
    if (btnNaive) btnNaive.disabled = true;
    if (statusEl) {
      statusEl.textContent =
        "Custom SQL is verified via Live PG16 syntax check + AST/EARS synthesis. Live 1,000-run PBT execution is sandboxed to the 3 registered benchmarks (payroll_1998.sql, invoice_tax_1998.sql, loan_interest_1998.sql).";
      statusEl.className = "text-sm font-medium text-slate-600 mt-1";
    }
    updateSandboxForBenchmark(null);
    syncTeaserStrip();
  }
}

async function loadWorkspace() {
  const res = await fetch('/api/workspace');
  const data = await res.json();
  workspaceSamples = data.samples || [];
  renderDemoSamples(workspaceSamples);
  setOutputEmptyState(true);
  syncColumn1Controls();
  resetProofLabLocked();
}

function escapeDriftHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDriftCounterexampleHtml(ce) {
  if (!ce || typeof ce !== "object") {
    return escapeDriftHtml(JSON.stringify(ce, null, 2));
  }
  const legacyObj = ce.legacySql && typeof ce.legacySql === "object" ? ce.legacySql : {};
  const tsObj = ce.typeScript && typeof ce.typeScript === "object" ? ce.typeScript : {};
  const topKeys = Object.keys(ce);
  const lines = ['<span class="drift-val-neutral">{</span>'];

  topKeys.forEach((topKey, topIdx) => {
    const isLastTop = topIdx === topKeys.length - 1;
    const comma = isLastTop ? "" : ",";
    const val = ce[topKey];

    if (topKey === "legacySql" || topKey === "typeScript") {
      const blockClass = topKey === "legacySql" ? "drift-block-legacy" : "drift-block-ts";
      const mismatchClass = topKey === "legacySql" ? "drift-mismatch-legacy" : "drift-mismatch-ts";
      const obj = val && typeof val === "object" ? val : {};
      const subKeys = Object.keys(obj);
      lines.push('  <span class="' + blockClass + '">"' + escapeDriftHtml(topKey) + '": {</span>');
      subKeys.forEach((k, i) => {
        const subComma = i === subKeys.length - 1 ? "" : ",";
        const serialized = JSON.stringify(obj[k]);
        const differs = legacyObj[k] !== tsObj[k];
        const valHtml = differs
          ? '<span class="' + mismatchClass + '">' + escapeDriftHtml(serialized) + "</span>"
          : escapeDriftHtml(serialized);
        lines.push(
          '    <span class="' + blockClass + '">"' + escapeDriftHtml(k) + '": ' + valHtml + subComma + "</span>",
        );
      });
      lines.push('  <span class="' + blockClass + '">}' + comma + "</span>");
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const subKeys = Object.keys(val);
      lines.push(
        '  <span class="drift-key-muted">"' +
          escapeDriftHtml(topKey) +
          '"</span><span class="drift-val-neutral">: {</span>',
      );
      subKeys.forEach((k, i) => {
        const subComma = i === subKeys.length - 1 ? "" : ",";
        lines.push(
          '    <span class="drift-key-muted">"' +
            escapeDriftHtml(k) +
            '"</span><span class="drift-val-neutral">: ' +
            escapeDriftHtml(JSON.stringify(val[k])) +
            subComma +
            "</span>",
        );
      });
      lines.push('  <span class="drift-val-neutral">}' + comma + "</span>");
    } else {
      lines.push(
        '  <span class="drift-key-muted">"' +
          escapeDriftHtml(topKey) +
          '"</span><span class="drift-val-neutral">: ' +
          escapeDriftHtml(JSON.stringify(val)) +
          comma +
          "</span>",
      );
    }
  });

  lines.push('<span class="drift-val-neutral">}</span>');
  return lines.join("\n");
}

function renderDriftStripGrid(ce) {
  const gridEl = document.getElementById("pbt-drift-grid");
  if (!gridEl) return;
  if (!ce || typeof ce !== "object") {
    gridEl.innerHTML = "";
    return;
  }

  const inputObj =
    ce.input && typeof ce.input === "object"
      ? ce.input
      : Object.fromEntries(Object.entries(ce).filter(([k]) => k !== "legacySql" && k !== "typeScript"));
  const legacyObj = ce.legacySql && typeof ce.legacySql === "object" ? ce.legacySql : {};
  const tsObj = ce.typeScript && typeof ce.typeScript === "object" ? ce.typeScript : {};

  const renderRows = (obj, compareObj) => {
    const entries = Object.entries(obj);
    if (entries.length === 0) return '<div class="text-xs text-slate-400">—</div>';
    return entries
      .map(([k, v]) => {
        const valStr = typeof v === "string" ? v : JSON.stringify(v);
        const isMismatch = compareObj && Object.prototype.hasOwnProperty.call(compareObj, k) && compareObj[k] !== v;
        const delta = isMismatch ? formatSandboxDelta(v, compareObj[k]) : "";
        return (
          '<div class="pbt-drift-kv-row">' +
          '<span class="pbt-drift-kv-key">' + escapeDriftHtml(k) + '</span>' +
          '<span class="' + (isMismatch ? "pbt-drift-kv-val--mismatch" : "pbt-drift-kv-val") + '">' +
          escapeDriftHtml(valStr) + (delta ? " " + escapeDriftHtml(delta) : "") +
          "</span></div>"
        );
      })
      .join("");
  };

  gridEl.innerHTML =
    '<div class="pbt-drift-col"><div class="pbt-drift-col-title">Shrunk Input</div>' + renderRows(inputObj, null) + "</div>" +
    '<div class="pbt-drift-col"><div class="pbt-drift-col-title">PostgreSQL 16 (Oracle)</div>' + renderRows(legacyObj, null) + "</div>" +
    '<div class="pbt-drift-col pbt-drift-col--drift"><div class="pbt-drift-col-title">Naive JS Float (DRIFT)</div>' + renderRows(tsObj, legacyObj) + "</div>";
}

async function runPbt(mode) {
  if (!activePbtBenchmark) return;
  const reqId = ++pbtRequestId;
  const statusEl = document.getElementById('pbt-status');
  const scoreEl = document.getElementById('pbt-score');
  const driftStripEl = document.getElementById('pbt-drift-strip');
  const detailEl = document.getElementById('pbt-detail');
  const rawDetailsEl = document.getElementById('pbt-raw-json-details');
  const btnNaive = document.getElementById('btn-naive');
  const btnResurrected = document.getElementById('btn-resurrected');
  const labCard = document.getElementById('verification-lab-card');

  if (mode === 'resurrected') {
    if (btnResurrected) {
      btnResurrected.classList.remove('pbt-next-step-highlight');
      btnResurrected.disabled = true;
      btnResurrected.innerHTML = '<span class="sandbox-btn-spinner" aria-hidden="true"></span><span>Proving Fix...</span>';
    }
    const execEl = document.getElementById('pbt-exec-banner');
    const bannerEl = document.getElementById('pbt-banner');
    const verifiedEl = document.getElementById('pbt-verified-banner');
    const verifiedTextEl = document.getElementById('pbt-verified-text');
    const verifiedScoreEl = document.getElementById('pbt-verified-score');
    const accordionEl = document.getElementById('pbt-drift-accordion');
    const accordionBodyEl = document.getElementById('pbt-drift-accordion-body');

    showPbtExecBanner('resurrected');

    const [res] = await Promise.all([
      fetch('/api/pbt/run?mode=resurrected&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' }),
      new Promise((resolve) => setTimeout(resolve, 650)),
    ]);
    if (reqId !== pbtRequestId) return;
    const data = await res.json();

    if (execEl) execEl.classList.add('hidden');
    if (data.status === 'PASSED') {
      const state = getOrInitBenchmarkPbtState(activePbtBenchmark);
      const driftData = state ? state.driftData : lastNaiveDriftReport;
      const auditPayload = buildAuditReportData(activePbtBenchmark, data, driftData);
      if (state) {
        state.stage = 'verified';
        state.verifiedData = data;
        state.auditPayload = auditPayload;
      }
      renderVerifiedPbtState(data, driftData);
      syncTeaserStrip();
    } else {
      const state = getOrInitBenchmarkPbtState(activePbtBenchmark);
      if (state) {
        state.stage = 'drift';
        state.driftData = data;
        state.verifiedData = null;
        state.auditPayload = null;
      }
      renderDriftPbtState(data);
    }
    return;
  }

  const execEl = document.getElementById('pbt-exec-banner');
  const bannerEl = document.getElementById('pbt-banner');
  if (btnNaive) {
    btnNaive.disabled = true;
    btnNaive.innerHTML = '<span class="sandbox-btn-spinner" aria-hidden="true"></span><span>Exposing Bug...</span>';
  }
  if (driftStripEl) driftStripEl.classList.add('hidden');
  showPbtExecBanner('naive');

  const [res] = await Promise.all([
    fetch('/api/pbt/run?mode=naive&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' }),
    new Promise((resolve) => setTimeout(resolve, 450)),
  ]);
  if (reqId !== pbtRequestId) return;
  const data = await res.json();

  if (execEl) execEl.classList.add('hidden');
  if (bannerEl) {
    bannerEl.classList.remove('hidden', 'pbt-banner-reveal');
    void bannerEl.offsetWidth;
    bannerEl.classList.add('pbt-banner-reveal');
  }

  if (data.status === 'PASSED') {
    if (btnNaive) {
      btnNaive.disabled = false;
      btnNaive.textContent = '1. Expose Bug: Naive Float PBT';
    }
    if (bannerEl) bannerEl.classList.remove('pbt-banner--drift');
    statusEl.textContent = 'PASS: ' + data.executedRuns + '/' + data.scheduledRuns + ' randomized runs matched PostgreSQL 16 with ZERO drift (' + data.durationMs + 'ms).';
    statusEl.className = 'text-base font-bold text-emerald-600 mt-1';
    scoreEl.textContent = data.equivalenceScore;
    scoreEl.className = 'text-2xl font-mono font-bold text-emerald-600';
  } else {
    const state = getOrInitBenchmarkPbtState(activePbtBenchmark);
    if (state) {
      state.stage = 'drift';
      state.driftData = data;
      state.verifiedData = null;
      state.auditPayload = null;
    }
    renderDriftPbtState(data);
  }
}

function buildAuditReportData(benchmarkOverride, pbtOverride, driftOverride) {
  const benchmarkId = normalizeLabBenchmarkName(benchmarkOverride || currentLabBenchmark || activePbtBenchmark) || "custom";
  const key = getBenchmarkStateKey(benchmarkId);
  const state = key ? pbtStateByBenchmark[key] : null;
  if (!pbtOverride && state?.auditPayload) {
    return state.auditPayload;
  }

  const matchesResurrected = Boolean(lastResurrectionState && lastResurrectionState.activeBenchmark === benchmarkId);
  const analysis = matchesResurrected ? lastResurrectionState.analysis : null;
  const procedureName = (matchesResurrected ? lastResurrectionState.filename : null) || BENCHMARK_LABELS[benchmarkId] || activeSqlFilename || benchmarkId;
  const benchmarkLabel = BENCHMARK_LABELS[benchmarkId] || procedureName;
  const pbt = pbtOverride || state?.verifiedData || lastResurrectedPassReport || {};
  const drift = driftOverride || state?.driftData || lastNaiveDriftReport || null;

  return {
    generatedAt: new Date().toISOString(),
    benchmarkId,
    benchmarkLabel,
    procedureName,
    resurrectedService: matchesResurrected ? lastResurrectionState.tsFilename : null,
    targetOracle: "Live PostgreSQL 16",
    astAndKiroEarsSummary: {
      cfgBranchesCount: analysis?.branches?.length || 0,
      roundingOpsCount: analysis?.roundingOps?.length || 0,
      earsRequirements: Array.isArray(analysis?.earsRequirements) ? analysis.earsRequirements : [],
    },
    kiroSteeringPolicy: {
      numericEngine: "Decimal.js",
      roundingMode: "ROUND_HALF_UP",
      validationSchema: "Zod strict schema",
      zeroFloatPolicy: true,
    },
    differentialPbtProof: {
      status: pbt.status || "PASSED",
      executedRuns: pbt.executedRuns || 1000,
      scheduledRuns: pbt.scheduledRuns || 1000,
      equivalenceScore: pbt.equivalenceScore || "100.0000%",
      durationMs: typeof pbt.durationMs === "number" ? pbt.durationMs : null,
    },
    exposedNaiveFloatDrift: drift
      ? {
          caughtAtRun: drift.executedRuns,
          durationMs: drift.durationMs,
          counterexample: drift.counterexample || null,
        }
      : null,
  };
}

function formatAuditReportMarkdown(report) {
  const lines = [
    "# NecroSQL Compliance Audit Report",
    "",
    `- **Generated At (ISO 8601):** ${report.generatedAt}`,
    `- **Active Benchmark / Procedure:** ${report.benchmarkLabel} (\`${report.procedureName}\`)`,
    report.resurrectedService ? `- **Resurrected TypeScript Target:** \`${report.resurrectedService}\`` : null,
    `- **Target Oracle:** ${report.targetOracle}`,
    "",
    "## 1. AST & Kiro EARS Summary",
    `- **CFG Branches:** ${report.astAndKiroEarsSummary.cfgBranchesCount}`,
    `- **ROUND Operations:** ${report.astAndKiroEarsSummary.roundingOpsCount}`,
    "- **Extracted EARS Requirements:**",
  ].filter((line) => line !== null);

  if (report.astAndKiroEarsSummary.earsRequirements.length > 0) {
    report.astAndKiroEarsSummary.earsRequirements.forEach((req, idx) => {
      lines.push(`  ${idx + 1}. ${req}`);
    });
  } else {
    lines.push("  - None extracted in active session.");
  }

  lines.push(
    "",
    "## 2. Kiro Steering Policy",
    `- **Policy:** \`${report.kiroSteeringPolicy.numericEngine}\` + \`${report.kiroSteeringPolicy.roundingMode}\` + \`${report.kiroSteeringPolicy.validationSchema}\``,
    "",
    "## 3. Differential PBT Proof",
    `- **Status:** ${report.differentialPbtProof.status}`,
    `- **Total Runs:** ${report.differentialPbtProof.executedRuns}/${report.differentialPbtProof.scheduledRuns}`,
    `- **Equivalence Score:** ${report.differentialPbtProof.equivalenceScore}`,
    `- **Duration:** ${report.differentialPbtProof.durationMs !== null ? report.differentialPbtProof.durationMs + "ms" : "N/A"}`
  );

  if (report.exposedNaiveFloatDrift) {
    lines.push(
      "",
      "## 4. Exposed Naive Float Drift (Prior IEEE-754 Counterexample)",
      `- **Caught At Run:** #${report.exposedNaiveFloatDrift.caughtAtRun} (${report.exposedNaiveFloatDrift.durationMs}ms)`,
      "```json",
      JSON.stringify(report.exposedNaiveFloatDrift.counterexample, null, 2),
      "```"
    );
  }

  lines.push("");
  return lines.join("\n");
}

function downloadAuditReport(format) {
  if (!lastResurrectedPassReport) return;
  const report = buildAuditReportData();
  const safeBenchmark = String(report.benchmarkId || "custom").replace(/[^a-z0-9_-]/gi, "-").toLowerCase();
  const isJson = format === "json";
  const filename = `necrosql-audit-${safeBenchmark}.${isJson ? "json" : "md"}`;
  const content = isJson ? JSON.stringify(report, null, 2) : formatAuditReportMarkdown(report);
  const mimeType = isJson ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8";

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function openKiroArtifactModal(type) {
  const modal = document.getElementById("kiro-artifact-modal");
  const titleEl = document.getElementById("kiro-modal-title");
  const pathEl = document.getElementById("kiro-modal-path");
  const codeEl = document.getElementById("kiro-modal-code");
  const copyBtn = document.getElementById("btn-copy-kiro-artifact");
  if (!modal || !titleEl || !pathEl || !codeEl) return;

  activeKiroArtifactContent = "";
  titleEl.textContent = "Loading Kiro Artifact...";
  pathEl.textContent = ".kiro/";
  codeEl.textContent = "Loading...";
  if (copyBtn) copyBtn.textContent = "Copy";

  modal.classList.remove("hidden");
  modal.classList.add("flex");

  try {
    const res = await fetch("/api/kiro-artifact?type=" + encodeURIComponent(type));
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Failed to load Kiro artifact");
    }
    activeKiroArtifactContent = data.content || "";
    titleEl.textContent = data.title || "Kiro Artifact";
    pathEl.textContent = data.filePath || ".kiro/";
    codeEl.textContent = activeKiroArtifactContent;
  } catch (err) {
    titleEl.textContent = "Unable to Load Artifact";
    codeEl.textContent = err.message || "Error loading .kiro/ artifact.";
  }
}

function closeKiroArtifactModal() {
  const modal = document.getElementById("kiro-artifact-modal");
  if (modal) {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  }
}

async function copyKiroArtifact() {
  const copyBtn = document.getElementById("btn-copy-kiro-artifact");
  if (!activeKiroArtifactContent) return;
  try {
    await navigator.clipboard.writeText(activeKiroArtifactContent);
    if (copyBtn) {
      copyBtn.textContent = "Copied!";
      setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1600);
    }
  } catch {
    if (copyBtn) copyBtn.textContent = "Copy failed";
  }
}

/* Column 3 Code Diff Toggle (Resurrected TS vs Naive Float) */
function setTsViewMode(mode) {
  activeTsViewMode = mode === "diff" ? "diff" : "code";
  const btnCode = document.getElementById("btn-ts-view-code");
  const btnDiff = document.getElementById("btn-ts-view-diff");
  const tsCodeEl = document.getElementById("ts-code");
  const tsDiffEl = document.getElementById("ts-diff-view");

  if (btnCode) {
    btnCode.classList.toggle("ts-view-tab--active", activeTsViewMode === "code");
    btnCode.setAttribute("aria-selected", activeTsViewMode === "code" ? "true" : "false");
  }
  if (btnDiff) {
    btnDiff.classList.toggle("ts-view-tab--active", activeTsViewMode === "diff");
    btnDiff.setAttribute("aria-selected", activeTsViewMode === "diff" ? "true" : "false");
  }

  if (activeTsCodeText) {
    if (activeTsViewMode === "diff") {
      renderTsDiffView(activeTsCodeText, activePbtBenchmark || lastResurrectionState?.activeBenchmark);
    }
    if (tsCodeEl) tsCodeEl.classList.toggle("hidden", activeTsViewMode !== "code");
    if (tsDiffEl) tsDiffEl.classList.toggle("hidden", activeTsViewMode !== "diff");
  }
}

function buildNaiveVsResurrectedDiff(tsCode, benchmarkId) {
  if (benchmarkId === "invoice_tax_1998") {
    return [
      "@@ -1,19 +1,22 @@ invoiceTax1998.ts (Kiro Steering Zero-Float Policy)",
      "-// Naive LLM Output (IEEE-754 float + Math.round)",
      "+import { Decimal } from \"decimal.js\";",
      "+import { z } from \"zod\";",
      " ",
      "-export function calculateInvoiceTax(rawInput: { subtotal: number; taxRate: number; isTaxExempt: boolean }) {",
      "-  const subtotal = Number(rawInput.subtotal);",
      "-  const taxRate = Number(rawInput.taxRate);",
      "+export const InvoiceTaxInputSchema = z.object({ subtotal: z.union([z.string(), z.number()]), taxRate: z.union([z.string(), z.number()]), isTaxExempt: z.boolean() });",
      "+export function calculateInvoiceTaxResurrected(rawInput: InvoiceTaxInput) {",
      "+  const input = InvoiceTaxInputSchema.parse(rawInput);",
      "+  const subtotal = new Decimal(input.subtotal);",
      "+  const taxRate = new Decimal(input.taxRate);",
      " ",
      "-  const discount = Math.round(subtotal * discountRate * 100) / 100;",
      "-  const taxable = Math.round((subtotal - discount) * 100) / 100;",
      "-  const tax = rawInput.isTaxExempt ? 0 : Math.round(taxable * taxRate * 100) / 100;",
      "-  const total = Math.round((taxable + tax) * 100) / 100;",
      "+  const discount = subtotal.mul(discountRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const taxable = subtotal.minus(discount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const tax = input.isTaxExempt ? new Decimal(\"0.00\") : taxable.mul(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const total = taxable.plus(tax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
    ];
  }

  if (benchmarkId === "loan_interest_1998") {
    return [
      "@@ -1,18 +1,21 @@ loanInterest1998.ts (Kiro Steering Zero-Float Policy)",
      "-// Naive LLM Output (IEEE-754 float + Math.round)",
      "+import { Decimal } from \"decimal.js\";",
      "+import { z } from \"zod\";",
      " ",
      "-export function calculateLoanInterest(rawInput: { principal: number; annualRate: number; daysElapsed: number; daysOverdue: number }) {",
      "-  const principal = Number(rawInput.principal);",
      "-  const annualRate = Number(rawInput.annualRate);",
      "+export const LoanInterestInputSchema = z.object({ principal: z.union([z.string(), z.number()]), annualRate: z.union([z.string(), z.number()]), daysElapsed: z.number().int(), daysOverdue: z.number().int() });",
      "+export function calculateLoanInterestResurrected(rawInput: LoanInterestInput) {",
      "+  const input = LoanInterestInputSchema.parse(rawInput);",
      "+  const principal = new Decimal(input.principal);",
      "+  const annualRate = new Decimal(input.annualRate);",
      " ",
      "-  const interest = Math.round(((principal * annualRate * daysElapsed) / 365.0) * 100) / 100;",
      "-  lateFee = Math.round(Math.max(25.0, interest * 0.05) * 100) / 100;",
      "-  const total = Math.round((principal + interest + lateFee) * 100) / 100;",
      "+  const interest = principal.mul(annualRate).mul(input.daysElapsed).div(365).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  lateFee = Decimal.max(new Decimal(\"25.00\"), interest.mul(new Decimal(\"0.05\"))).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const total = principal.plus(interest).plus(lateFee).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
    ];
  }

  if (benchmarkId === "payroll_1998") {
    return [
      "@@ -1,18 +1,21 @@ payroll1998.ts (Kiro Steering Zero-Float Policy)",
      "-// Naive LLM Output (IEEE-754 float + Math.round)",
      "+import { Decimal } from \"decimal.js\";",
      "+import { z } from \"zod\";",
      " ",
      "-export function calculatePayroll(rawInput: { hours: number; hourlyRate: number; isHoliday: boolean }) {",
      "-  const hours = Number(rawInput.hours);",
      "-  const hourlyRate = Number(rawInput.hourlyRate);",
      "+export const PayrollInputSchema = z.object({ hours: z.union([z.string(), z.number()]), hourlyRate: z.union([z.string(), z.number()]), isHoliday: z.boolean() });",
      "+export function calculatePayrollResurrected(rawInput: PayrollInput) {",
      "+  const input = PayrollInputSchema.parse(rawInput);",
      "+  const hours = new Decimal(input.hours);",
      "+  const hourlyRate = new Decimal(input.hourlyRate);",
      " ",
      "-  const gross = Math.round(((regularHours * hourlyRate) + (overtimeHours * hourlyRate * otMultiplier)) * 100) / 100;",
      "-  const tax = Math.round(gross * taxRate * 100) / 100;",
      "-  const net = Math.round((gross - tax) * 100) / 100;",
      "+  const gross = rawGross.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const tax = gross.mul(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
      "+  const net = gross.minus(tax).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);",
    ];
  }

  const lines = [
    "@@ -1,10 +1,14 @@ resurrected-service.ts (Kiro Steering Zero-Float Policy)",
    "-// Naive LLM Output (Unsafe IEEE-754 float + Math.round)",
    "-const result = Math.round((amount * rate) * 100) / 100;",
    "+import { Decimal } from \"decimal.js\";",
    "+import { z } from \"zod\";",
    "+// Kiro Steering enforced Decimal.js + ROUND_HALF_UP + Zod:",
  ];
  String(tsCode || "")
    .split("\n")
    .filter((l) => /Decimal|ROUND_HALF_UP|z\.object|\.parse\(/.test(l))
    .slice(0, 12)
    .forEach((l) => lines.push("+" + l));
  return lines;
}

function renderTsDiffView(tsCode, benchmarkId) {
  const container = document.getElementById("ts-diff-lines");
  if (!container) return;
  const diffLines = buildNaiveVsResurrectedDiff(tsCode, benchmarkId);
  container.innerHTML = diffLines
    .map((line) => {
      let cls = "ts-diff-line--ctx";
      if (line.startsWith("+")) cls = "ts-diff-line--add";
      else if (line.startsWith("-")) cls = "ts-diff-line--del";
      else if (line.startsWith("@@")) cls = "ts-diff-line--hunk";
      return '<div class="ts-diff-line ' + cls + '">' + escapeDriftHtml(line) + "</div>";
    })
    .join("");
}

/* Interactive 3-Way Sandbox ("Try to Break It") */
const SANDBOX_CONFIG = {
  payroll_1998: {
    filename: "payroll_1998.sql",
    defaults: { hours: "42.50", hourlyRate: "20.00", isHoliday: false },
    driftPreset: { hours: "35.80", hourlyRate: "17.69", isHoliday: false },
    fields: [
      { key: "hours", label: "hours", type: "text" },
      { key: "hourlyRate", label: "hourlyRate", type: "text" },
      { key: "isHoliday", label: "isHoliday (2.0x OT)", type: "checkbox" },
    ],
    fieldLabels: {
      grossPay: "grossPay",
      taxWithheld: "taxWithheld",
      netPay: "netPay",
    },
  },
  invoice_tax_1998: {
    filename: "invoice_tax_1998.sql",
    defaults: { subtotal: "3200.00", taxRate: "0.08", isTaxExempt: false },
    driftPreset: { subtotal: "1003.00", taxRate: "0.075", isTaxExempt: false },
    fields: [
      { key: "subtotal", label: "subtotal", type: "text" },
      { key: "taxRate", label: "taxRate", type: "text" },
      { key: "isTaxExempt", label: "isTaxExempt", type: "checkbox" },
    ],
    fieldLabels: {
      discountAmount: "discountAmount",
      taxableAmount: "taxableAmount",
      taxAmount: "taxAmount",
      totalDue: "totalDue",
    },
  },
  loan_interest_1998: {
    filename: "loan_interest_1998.sql",
    defaults: { principal: "5000.00", annualRate: "0.065", daysElapsed: 30, daysOverdue: 10 },
    driftPreset: { principal: "1011.00", annualRate: "0.065", daysElapsed: 30, daysOverdue: 35 },
    fields: [
      { key: "principal", label: "principal", type: "text" },
      { key: "annualRate", label: "annualRate", type: "text" },
      { key: "daysElapsed", label: "daysElapsed", type: "number" },
      { key: "daysOverdue", label: "daysOverdue", type: "number" },
    ],
    fieldLabels: {
      accruedInterest: "accruedInterest",
      lateFee: "lateFee",
      totalPayoff: "totalPayoff",
    },
  },
};

let lastComparedSnapshot = null;
let sandboxRequestId = 0;

function getSandboxFormValues(cfg) {
  if (!cfg) return { inputs: null, valid: false };
  const inputs = {};
  let valid = true;

  cfg.fields.forEach((f) => {
    const el = document.getElementById("sandbox-inp-" + f.key);
    if (!el) {
      valid = false;
      return;
    }
    if (f.type === "checkbox") {
      inputs[f.key] = Boolean(el.checked);
    } else {
      const raw = String(el.value || "").trim();
      if (!raw || !/^-?\d+(\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) {
        valid = false;
      }
      inputs[f.key] = f.type === "number" ? (raw === "" ? "" : Number(raw)) : raw;
    }
  });

  return { inputs, valid };
}

function hasAnySandboxInput(cfg) {
  if (!cfg) return false;
  return cfg.fields.some((f) => {
    const el = document.getElementById("sandbox-inp-" + f.key);
    if (!el) return false;
    if (f.type === "checkbox") return Boolean(el.checked);
    return String(el.value || "").trim() !== "";
  });
}

function syncSandboxButtons() {
  const runBtn = document.getElementById("btn-sandbox-run");
  const presetBtn = document.getElementById("btn-sandbox-preset");
  const cfg = activePbtBenchmark ? SANDBOX_CONFIG[activePbtBenchmark] : null;
  if (!cfg) {
    if (runBtn) runBtn.disabled = true;
    if (presetBtn) {
      presetBtn.disabled = true;
      presetBtn.title = "Clear inputs first to load the 1-cent drift preset";
    }
    return;
  }

  if (presetBtn) {
    const hasInput = hasAnySandboxInput(cfg);
    presetBtn.disabled = hasInput;
    presetBtn.title = hasInput
      ? "Clear inputs first to load the 1-cent drift preset"
      : "Auto-fill a known IEEE-754 rounding drift case and run comparison";
  }

  if (runBtn) {
    const { inputs, valid } = getSandboxFormValues(cfg);
    const snapshot = valid ? JSON.stringify(inputs) : null;
    const isDirty = snapshot !== null && snapshot !== lastComparedSnapshot;
    runBtn.disabled = !isDirty;
  }
}

function setSandboxFormBusy(isBusy) {
  const runBtn = document.getElementById("btn-sandbox-run");
  const clearBtn = document.getElementById("btn-sandbox-clear");
  const presetBtn = document.getElementById("btn-sandbox-preset");
  if (clearBtn) clearBtn.disabled = isBusy;
  if (isBusy) {
    if (presetBtn) presetBtn.disabled = true;
    if (runBtn) {
      runBtn.disabled = true;
      runBtn.innerHTML = '<span class="sandbox-btn-spinner" aria-hidden="true"></span><span>Comparing...</span>';
    }
  } else {
    if (runBtn) runBtn.textContent = "Compare";
    syncSandboxButtons();
  }
}

function updateSandboxForBenchmark(benchmarkId) {
  const lockedState = document.getElementById("sandbox-locked-state");
  const activeBody = document.getElementById("sandbox-active-body");
  const inputsEl = document.getElementById("sandbox-inputs");
  const emptyEl = document.getElementById("sandbox-empty-state");
  const loadingEl = document.getElementById("sandbox-loading");
  const errorEl = document.getElementById("sandbox-error");
  const resultsEl = document.getElementById("sandbox-results");
  if (!lockedState || !activeBody || !inputsEl) return;

  sandboxRequestId += 1;
  lastComparedSnapshot = null;
  const cfg = benchmarkId ? SANDBOX_CONFIG[benchmarkId] : null;
  if (!cfg) {
    lockedState.classList.remove("hidden");
    activeBody.classList.add("hidden");
    inputsEl.innerHTML = "";
    if (emptyEl) emptyEl.classList.remove("hidden");
    if (loadingEl) loadingEl.classList.add("hidden");
    if (errorEl) errorEl.classList.add("hidden");
    if (resultsEl) {
      resultsEl.innerHTML = "";
      resultsEl.classList.add("hidden");
    }
    setSandboxFormBusy(false);
    return;
  }

  lockedState.classList.add("hidden");
  activeBody.classList.remove("hidden");
  if (emptyEl) emptyEl.classList.remove("hidden");
  if (loadingEl) loadingEl.classList.add("hidden");
  if (errorEl) errorEl.classList.add("hidden");
  if (resultsEl) {
    resultsEl.innerHTML = "";
    resultsEl.classList.add("hidden");
  }

  inputsEl.innerHTML = cfg.fields
    .map((f) => {
      const placeholder = cfg.defaults[f.key];
      if (f.type === "checkbox") {
        return (
          '<div class="sandbox-field-col sandbox-field-col--checkbox"><label class="sandbox-checkbox-wrap">' +
          '<input id="sandbox-inp-' + f.key + '" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />' +
          "<span>" + escapeDriftHtml(f.label) + "</span></label></div>"
        );
      }
      return (
        '<div class="sandbox-field-col"><label for="sandbox-inp-' + f.key + '" class="sandbox-field-label">' + escapeDriftHtml(f.label) + "</label>" +
        '<input id="sandbox-inp-' + f.key + '" type="' + f.type + '" value="" placeholder="e.g. ' + escapeDriftHtml(String(placeholder)) + '" class="sandbox-input" /></div>'
      );
    })
    .join("");

  cfg.fields.forEach((f) => {
    const el = document.getElementById("sandbox-inp-" + f.key);
    if (!el) return;
    el.addEventListener("input", syncSandboxButtons);
    el.addEventListener("change", syncSandboxButtons);
  });

  setSandboxFormBusy(false);
}

function clearSandboxForm() {
  sandboxRequestId += 1;
  const cfg = activePbtBenchmark ? SANDBOX_CONFIG[activePbtBenchmark] : null;
  const emptyEl = document.getElementById("sandbox-empty-state");
  const loadingEl = document.getElementById("sandbox-loading");
  const errorEl = document.getElementById("sandbox-error");
  const resultsEl = document.getElementById("sandbox-results");

  if (cfg) {
    cfg.fields.forEach((f) => {
      const el = document.getElementById("sandbox-inp-" + f.key);
      if (!el) return;
      if (f.type === "checkbox") el.checked = false;
      else el.value = "";
    });
  }

  lastComparedSnapshot = null;
  if (emptyEl) emptyEl.classList.remove("hidden");
  if (loadingEl) loadingEl.classList.add("hidden");
  if (errorEl) errorEl.classList.add("hidden");
  if (resultsEl) {
    resultsEl.innerHTML = "";
    resultsEl.classList.add("hidden");
  }
  setSandboxFormBusy(false);
}

function loadSandboxDriftPreset() {
  const cfg = activePbtBenchmark ? SANDBOX_CONFIG[activePbtBenchmark] : null;
  if (!cfg) return;
  cfg.fields.forEach((f) => {
    const el = document.getElementById("sandbox-inp-" + f.key);
    if (!el) return;
    if (f.type === "checkbox") {
      el.checked = Boolean(cfg.driftPreset[f.key]);
    } else {
      el.value = String(cfg.driftPreset[f.key]);
    }
  });
  runSandboxComparison();
}

async function runSandboxComparison() {
  const cfg = activePbtBenchmark ? SANDBOX_CONFIG[activePbtBenchmark] : null;
  if (!cfg) return;
  const labCard = document.getElementById("verification-lab-card");
  const emptyEl = document.getElementById("sandbox-empty-state");
  const loadingEl = document.getElementById("sandbox-loading");
  const errorEl = document.getElementById("sandbox-error");
  const resultsEl = document.getElementById("sandbox-results");

  const { inputs, valid } = getSandboxFormValues(cfg);
  if (!valid) {
    syncSandboxButtons();
    return;
  }

  const reqId = ++sandboxRequestId;
  if (emptyEl) emptyEl.classList.add("hidden");
  if (errorEl) errorEl.classList.add("hidden");
  if (resultsEl) {
    resultsEl.classList.add("hidden");
    resultsEl.classList.remove("sandbox-results-reveal");
  }
  if (loadingEl) loadingEl.classList.remove("hidden");
  setSandboxFormBusy(true);

  try {
    const [res] = await Promise.all([
      fetch("/api/sandbox/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ benchmark: cfg.filename, inputs }),
      }),
      new Promise((resolve) => setTimeout(resolve, 450)),
    ]);

    if (reqId !== sandboxRequestId) return;

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Comparison failed");
    }
    if (loadingEl) loadingEl.classList.add("hidden");
    lastComparedSnapshot = JSON.stringify(inputs);
    renderSandboxResult(data, cfg);
  } catch (err) {
    if (reqId !== sandboxRequestId) return;
    if (loadingEl) loadingEl.classList.add("hidden");
    if (resultsEl) resultsEl.classList.add("hidden");
    if (errorEl) {
      errorEl.textContent = err.message || "Validation error";
      errorEl.classList.remove("hidden");
    }
  } finally {
    if (reqId === sandboxRequestId) {
      setSandboxFormBusy(false);
    }
  }
}

function formatSandboxDelta(naiveVal, pgVal) {
  const nCents = Math.round(Number(naiveVal) * 100);
  const pCents = Math.round(Number(pgVal) * 100);
  if (!Number.isFinite(nCents) || !Number.isFinite(pCents)) return "";
  const diffCents = nCents - pCents;
  if (diffCents === 0) return "";
  const sign = diffCents > 0 ? "+" : "-";
  return "(" + sign + (Math.abs(diffCents) / 100).toFixed(2) + ")";
}

function renderSandboxResult(data, cfg) {
  const resultsEl = document.getElementById("sandbox-results");
  if (!resultsEl) return;
  const keys = Object.keys(data.pgOracle || {});
  const driftSet = new Set(data.driftFields || []);

  const naiveHeaderBadge = data.driftDetected
    ? '<span class="sandbox-pill-drift">DRIFT</span>'
    : '<span class="sandbox-pill-match">MATCH</span>';
  const necroHeaderBadge = data.necroExactMatch
    ? '<span class="sandbox-pill-match">EXACT MATCH</span>'
    : '<span class="sandbox-pill-drift">MISMATCH</span>';

  const rowsHtml = keys
    .map((key) => {
      const label = cfg?.fieldLabels?.[key] || key;
      const pgVal = data.pgOracle[key];
      const naiveVal = data.naiveFloat[key];
      const necroVal = data.necroDecimal[key];
      const isDrift = driftSet.has(key);
      const isNecroMatch = necroVal === pgVal;
      const deltaStr = isDrift ? formatSandboxDelta(naiveVal, pgVal) : "";

      return (
        "<tr>" +
        '<td class="font-mono font-semibold text-slate-700">' + escapeDriftHtml(label) + "</td>" +
        '<td class="font-mono text-slate-900">' + escapeDriftHtml(pgVal) + "</td>" +
        '<td class="font-mono ' + (isDrift ? "sandbox-cell-drift" : "text-slate-700") + '">' +
        escapeDriftHtml(naiveVal) +
        (deltaStr ? '<span class="sandbox-delta">' + escapeDriftHtml(deltaStr) + "</span>" : "") +
        "</td>" +
        '<td class="font-mono ' + (isNecroMatch ? "sandbox-cell-match" : "sandbox-cell-drift") + '">' +
        (isNecroMatch ? "✓ " : "") + escapeDriftHtml(necroVal) +
        "</td>" +
        "</tr>"
      );
    })
    .join("");

  resultsEl.innerHTML =
    '<table class="sandbox-table">' +
    "<thead><tr>" +
    "<th>Field</th>" +
    "<th>Live PostgreSQL 16 (Oracle)</th>" +
    "<th>Naive JS Float (<code>number</code>) " + naiveHeaderBadge + "</th>" +
    "<th>NecroSQL (<code>Decimal.js</code>) " + necroHeaderBadge + "</th>" +
    "</tr></thead>" +
    "<tbody>" + rowsHtml + "</tbody>" +
    "</table>";
  resultsEl.classList.remove("hidden");
  void resultsEl.offsetWidth;
  resultsEl.classList.add("sandbox-results-reveal");
}

loadWorkspace();
