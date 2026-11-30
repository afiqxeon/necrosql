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

document.addEventListener("keydown", function (event) {
  if (event.key === "Escape") {
    closeHowToModal();
    closeSampleModal();
    closeKiroArtifactModal();
    closeDemoSampleDropdown();
  }
});

document.addEventListener("click", function (event) {
  const wrapper = document.getElementById("demo-sample-dropdown");
  if (wrapper && !wrapper.contains(event.target)) {
    closeDemoSampleDropdown();
  }
});

function setOutputEmptyState(isEmpty) {
  const astEmpty = document.getElementById("ast-empty-state");
  const astLoading = document.getElementById("ast-loading-state");
  const astContent = document.getElementById("ast-content");
  const tsEmpty = document.getElementById("ts-empty-state");
  const tsQueued = document.getElementById("ts-queued-state");
  const tsLoading = document.getElementById("ts-loading-state");
  const tsCode = document.getElementById("ts-code");
  const btnCopy = document.getElementById("btn-copy-ts");
  const btnDownload = document.getElementById("btn-download-ts");

  if (astLoading) astLoading.classList.add("hidden");
  if (tsQueued) tsQueued.classList.add("hidden");
  if (tsLoading) tsLoading.classList.add("hidden");

  if (isEmpty) {
    if (astEmpty) astEmpty.classList.remove("hidden");
    if (astContent) {
      astContent.classList.add("hidden");
      astContent.classList.remove("pipeline-reveal");
    }
    if (tsEmpty) tsEmpty.classList.remove("hidden");
    if (tsCode) {
      tsCode.classList.add("hidden");
      tsCode.classList.remove("pipeline-reveal");
    }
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
    if (tsCode) tsCode.classList.remove("hidden");
    if (btnCopy) btnCopy.disabled = false;
    if (btnDownload) btnDownload.disabled = false;
  }
}

function renderTsPanel(tsFilename, tsCode) {
  const badgeEl = document.getElementById("ts-filename-badge");
  const codeEl = document.getElementById("ts-code");
  if (badgeEl) badgeEl.textContent = tsFilename;
  if (codeEl) codeEl.textContent = tsCode;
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
  if (btnApply) btnApply.disabled = hasContent;
  if (inpUpload) inpUpload.disabled = hasContent;
  if (lblUpload) lblUpload.classList.toggle("input-source-disabled", hasContent);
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
  const tsCode = document.getElementById("ts-code");
  const tsBadge = document.getElementById("ts-filename-badge");

  btn.disabled = true;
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
  if (tsCode) {
    tsCode.classList.add("hidden");
    tsCode.classList.remove("pipeline-reveal");
  }
  if (tsLoading) tsLoading.classList.add("hidden");
  if (tsQueued) tsQueued.classList.remove("hidden");
  if (tsBadge) tsBadge.textContent = "Queued...";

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
    btn.disabled = false;
    btn.textContent = "Resurrect SQL";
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

function hidePbtOverlay() {
  const overlay = document.getElementById("pbt-overlay");
  const loadingEl = document.getElementById("pbt-overlay-loading");
  const passEl = document.getElementById("pbt-overlay-pass");
  if (overlay) overlay.classList.add("hidden");
  if (loadingEl) loadingEl.classList.remove("hidden");
  if (passEl) passEl.classList.add("hidden");
}

function resetProofLabLocked() {
  activePbtBenchmark = null;
  lastResurrectionState = null;
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const btnNaive = document.getElementById("btn-naive");
  const proveFooter = document.getElementById("pbt-prove-footer");
  const btnResurrected = document.getElementById("btn-resurrected");
  const badgeEl = document.getElementById("pbt-benchmark-badge");
  const statusEl = document.getElementById("pbt-status");
  const scoreEl = document.getElementById("pbt-score");
  const detailEl = document.getElementById("pbt-detail");

  if (btnNaive) {
    btnNaive.classList.remove("hidden");
    btnNaive.disabled = true;
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (proveFooter) proveFooter.classList.add("hidden");
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
  }
  if (badgeEl) badgeEl.textContent = "Active Benchmark: None (Awaiting Resurrection)";
  if (statusEl) {
    statusEl.textContent =
      "Locked — Resurrect a legacy SQL procedure in Steps 1–3 above to unlock Live PostgreSQL 16 Differential PBT.";
    statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
  }
  if (scoreEl) {
    scoreEl.textContent = "—";
    scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
  }
  if (detailEl) {
    detailEl.textContent = "";
    detailEl.classList.add("hidden");
  }
}

function resetProofLabReplay() {
  if (!activePbtBenchmark) {
    resetProofLabLocked();
    return;
  }
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const btnNaive = document.getElementById("btn-naive");
  const proveFooter = document.getElementById("pbt-prove-footer");
  const btnResurrected = document.getElementById("btn-resurrected");
  const statusEl = document.getElementById("pbt-status");
  const scoreEl = document.getElementById("pbt-score");
  const detailEl = document.getElementById("pbt-detail");

  if (btnNaive) {
    btnNaive.classList.remove("hidden");
    btnNaive.disabled = false;
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (proveFooter) proveFooter.classList.add("hidden");
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
  }
  if (statusEl) {
    statusEl.textContent =
      "Ready. Click 1. Expose Bug above to fire randomized edge-case inputs against PostgreSQL 16.";
    statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
  }
  if (scoreEl) {
    scoreEl.textContent = "—";
    scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
  }
  if (detailEl) {
    detailEl.textContent = "";
    detailEl.classList.add("hidden");
  }
}

function updateProofLabForSql(sql, apiBenchmarkId) {
  lastNaiveDriftReport = null;
  lastResurrectedPassReport = null;
  hidePbtOverlay();
  const match =
    apiBenchmarkId && BENCHMARK_LABELS[apiBenchmarkId]
      ? { id: apiBenchmarkId, label: BENCHMARK_LABELS[apiBenchmarkId] }
      : detectBenchmarkFromSql(sql || "");
  const btnNaive = document.getElementById("btn-naive");
  const proveFooter = document.getElementById("pbt-prove-footer");
  const btnResurrected = document.getElementById("btn-resurrected");
  const badgeEl = document.getElementById("pbt-benchmark-badge");
  const statusEl = document.getElementById("pbt-status");
  const scoreEl = document.getElementById("pbt-score");
  const detailEl = document.getElementById("pbt-detail");

  if (btnNaive) {
    btnNaive.classList.remove("hidden");
    btnNaive.textContent = "1. Expose Bug: Naive Float PBT";
  }
  if (proveFooter) proveFooter.classList.add("hidden");
  if (btnResurrected) {
    btnResurrected.disabled = true;
    btnResurrected.classList.add("hidden");
    btnResurrected.classList.remove("pbt-next-step-highlight");
  }
  if (detailEl) {
    detailEl.textContent = "";
    detailEl.classList.add("hidden");
  }
  if (scoreEl) {
    scoreEl.textContent = "—";
    scoreEl.className = "text-2xl font-mono font-bold text-emerald-400";
  }

  if (match) {
    activePbtBenchmark = match.id;
    if (btnNaive) btnNaive.disabled = false;
    if (badgeEl) badgeEl.textContent = "Active Benchmark: " + match.label;
    if (statusEl) {
      statusEl.textContent =
        "Ready. Click 1. Expose Bug above to fire randomized edge-case inputs against PostgreSQL 16.";
      statusEl.className = "text-lg font-bold text-zinc-200 mt-1";
    }
  } else {
    activePbtBenchmark = null;
    if (btnNaive) btnNaive.disabled = true;
    if (badgeEl) badgeEl.textContent = "Active Benchmark: Custom SQL (AST/EARS Only)";
    if (statusEl) {
      statusEl.textContent =
        "Custom SQL is verified via Live PG16 syntax check + AST/EARS synthesis. Live 1,000-run PBT execution is sandboxed to the 3 registered benchmarks (payroll_1998.sql, invoice_tax_1998.sql, loan_interest_1998.sql).";
      statusEl.className = "text-sm font-medium text-slate-600 mt-1";
    }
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

async function runPbt(mode) {
  if (!activePbtBenchmark) return;
  const statusEl = document.getElementById('pbt-status');
  const scoreEl = document.getElementById('pbt-score');
  const detailEl = document.getElementById('pbt-detail');
  const btnNaive = document.getElementById('btn-naive');
  const proveFooter = document.getElementById('pbt-prove-footer');
  const btnResurrected = document.getElementById('btn-resurrected');

  if (mode === 'resurrected') {
    if (btnResurrected) {
      btnResurrected.classList.remove('pbt-next-step-highlight');
      btnResurrected.disabled = true;
    }
    const overlay = document.getElementById('pbt-overlay');
    const loadingEl = document.getElementById('pbt-overlay-loading');
    const passEl = document.getElementById('pbt-overlay-pass');
    const passTextEl = document.getElementById('pbt-overlay-pass-text');
    const overlayScoreEl = document.getElementById('pbt-overlay-score');

    if (overlay) overlay.classList.remove('hidden');
    if (loadingEl) loadingEl.classList.remove('hidden');
    if (passEl) passEl.classList.add('hidden');

    const [res] = await Promise.all([
      fetch('/api/pbt/run?mode=resurrected&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' }),
      new Promise((resolve) => setTimeout(resolve, 650)),
    ]);
    const data = await res.json();

    if (loadingEl) loadingEl.classList.add('hidden');
    if (data.status === 'PASSED') {
      lastResurrectedPassReport = data;
      if (proveFooter) proveFooter.classList.add('hidden');
      if (btnResurrected) btnResurrected.classList.add('hidden');
      if (passEl) passEl.classList.remove('hidden');
      if (passTextEl) {
        passTextEl.textContent =
          data.executedRuns + '/' + data.scheduledRuns + ' randomized runs matched Live PostgreSQL 16 (' + data.durationMs + 'ms).';
      }
      if (overlayScoreEl) overlayScoreEl.textContent = data.equivalenceScore;
    } else {
      hidePbtOverlay();
      if (btnResurrected) btnResurrected.disabled = false;
      statusEl.textContent = 'DRIFT CAUGHT at run #' + data.executedRuns + '! fast-check isolated a shrunk counterexample (' + data.durationMs + 'ms).';
      statusEl.className = 'text-lg font-bold text-rose-400 mt-1';
      scoreEl.textContent = 'DRIFT';
      scoreEl.className = 'text-2xl font-mono font-bold text-rose-400';
      detailEl.innerHTML = formatDriftCounterexampleHtml(data.counterexample);
      detailEl.classList.remove('hidden');
    }
    return;
  }

  statusEl.textContent = 'Running fast-check Differential PBT Oracle (NAIVE | ' + activePbtBenchmark + ') against PostgreSQL 16...';
  statusEl.className = 'text-lg font-bold text-amber-400 mt-1';
  scoreEl.textContent = '...';
  detailEl.classList.add('hidden');

  const res = await fetch('/api/pbt/run?mode=naive&runs=1000&benchmark=' + encodeURIComponent(activePbtBenchmark), { method: 'POST' });
  const data = await res.json();

  if (data.status === 'PASSED') {
    statusEl.textContent = 'PASS: ' + data.executedRuns + '/' + data.scheduledRuns + ' randomized runs matched PostgreSQL 16 with ZERO drift (' + data.durationMs + 'ms).';
    statusEl.className = 'text-lg font-bold text-emerald-400 mt-1';
    scoreEl.textContent = data.equivalenceScore;
    scoreEl.className = 'text-2xl font-mono font-bold text-emerald-400';
  } else {
    lastNaiveDriftReport = data;
    statusEl.textContent = 'DRIFT CAUGHT at run #' + data.executedRuns + '! fast-check isolated a shrunk counterexample (' + data.durationMs + 'ms).';
    statusEl.className = 'text-lg font-bold text-rose-400 mt-1';
    scoreEl.textContent = 'DRIFT';
    scoreEl.className = 'text-2xl font-mono font-bold text-rose-400';
    detailEl.innerHTML = formatDriftCounterexampleHtml(data.counterexample);
    detailEl.classList.remove('hidden');

    if (btnNaive) {
      btnNaive.disabled = true;
      btnNaive.classList.add('hidden');
    }
    if (proveFooter) proveFooter.classList.remove('hidden');
    if (btnResurrected) {
      btnResurrected.classList.remove('hidden');
      btnResurrected.disabled = false;
      btnResurrected.classList.add('pbt-next-step-highlight');
    }
  }
}

function buildAuditReportData() {
  const analysis = lastResurrectionState?.analysis || null;
  const benchmarkId = activePbtBenchmark || lastResurrectionState?.activeBenchmark || "custom";
  const procedureName = lastResurrectionState?.filename || activeSqlFilename || benchmarkId;
  const benchmarkLabel = BENCHMARK_LABELS[benchmarkId] || procedureName;
  const pbt = lastResurrectedPassReport || {};

  return {
    generatedAt: new Date().toISOString(),
    benchmarkId,
    benchmarkLabel,
    procedureName,
    resurrectedService: lastResurrectionState?.tsFilename || null,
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
    exposedNaiveFloatDrift: lastNaiveDriftReport
      ? {
          caughtAtRun: lastNaiveDriftReport.executedRuns,
          durationMs: lastNaiveDriftReport.durationMs,
          counterexample: lastNaiveDriftReport.counterexample || null,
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

loadWorkspace();
