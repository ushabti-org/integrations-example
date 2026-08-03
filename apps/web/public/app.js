const $ = (sel) => document.querySelector(sel);

let orgs = [];
let orgId = null;          // the selected tenant; every fetch is scoped by it
let clients = [];
let submissions = [];
let selectedId = null;

// Remember the choice across reloads — switching org is a navigation act, and
// losing it on refresh is disorienting.
const ORG_KEY = 'partner-console:orgId';

const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.csv,.png,.jpg,.jpeg';

async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(payload.error || `${res.status} ${res.statusText}`);
  return payload;
}

function toast(message, isError = false) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 5000);
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------------ render

function renderClients() {
  $('#clients').innerHTML = clients.length
    ? clients
        .map(
          (c) => `<li data-noselect>
            <div>${esc(c.name)}</div>
            <div class="sub">${esc(c.industry || '—')} · ${esc(c.contactEmail || 'no contact')}</div>
          </li>`)
        .join('')
    : '<li class="empty" data-noselect>No clients yet.</li>';

  const select = $('#submission-form select');
  const keep = select.value;
  select.innerHTML =
    '<option value="">Select a client…</option>' +
    clients.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  select.value = keep;
}

function renderSubmissions() {
  $('#submissions').innerHTML = submissions.length
    ? submissions
        .map(
          (s) => `<li>
            <button type="button" class="row ${s.id === selectedId ? 'active' : ''}"
                    data-id="${s.id}" aria-pressed="${s.id === selectedId}">
              <span class="row-title">${esc(s.reference || s.id.slice(0, 8))}</span>
              <span class="sub">
                ${esc(s.clientName)} ·
                <span class="status ${s.status}">${esc(s.status)}</span> ·
                ${s.documents.length} doc${s.documents.length === 1 ? '' : 's'}
              </span>
            </button>
          </li>`)
        .join('')
    : '<li class="empty" data-noselect>No submissions yet.</li>';
}

function renderDetail() {
  const el = $('#detail');
  const submission = submissions.find((s) => s.id === selectedId);
  if (!submission) {
    el.className = 'empty';
    el.textContent = 'Select a submission.';
    announceDetail(null, false);
    return;
  }

  const locked = submission.status !== 'draft';
  el.className = '';
  el.innerHTML = `
    <dl>
      <dt>Client</dt><dd>${esc(submission.clientName)}</dd>
      <dt>Reference</dt><dd>${esc(submission.reference || '—')}</dd>
      <dt>Status</dt><dd class="status ${submission.status}">${esc(submission.status)}</dd>
      <dt>Notes</dt><dd>${esc(submission.notes || '—')}</dd>
      ${submission.submittedAt ? `<dt>Submitted</dt><dd>${esc(submission.submittedAt)}</dd>` : ''}
    </dl>
    <h2>Documents</h2>
    ${locked ? '' : `
      <label class="dropzone" id="dropzone">
        <input type="file" id="file-input" multiple accept="${ACCEPT}"
               class="visually-hidden" />
        <span><strong>Choose files</strong> or drag them here</span>
        <span class="sub">PDF, Word, Excel, CSV, images · up to 25 MB each</span>
      </label>`}
    <div id="docs"></div>
    <div class="actions">
      <button id="submit-btn" ${locked ? 'disabled' : ''}>
        ${locked ? 'Submitted' : 'Submit'}
      </button>
    </div>`;

  renderDocs(submission, locked);
  announceDetail(submission, locked);
}

/**
 * Let extensions add to the detail pane. Fired on every render, including the
 * empty state, so listeners can clear up after themselves.
 */
function announceDetail(submission, locked) {
  document.dispatchEvent(new CustomEvent('console:detail', {
    detail: { submission: submission ?? null, orgId, locked: Boolean(locked) },
  }));
}

function renderDocs(submission, locked) {
  const host = $('#docs');
  if (!submission.documents.length) {
    host.innerHTML = '<p class="empty">No documents yet.</p>';
    return;
  }
  host.innerHTML = submission.documents
    .map(
      (d) => `<div class="doc">
        <div class="doc-head">
          <a href="/api/submissions/${submission.id}/documents/${d.id}/content"
             target="_blank" rel="noopener" class="doc-name">${esc(d.filename)}</a>
          ${locked ? '' : `<button class="danger" data-remove="${d.id}" title="Remove">✕</button>`}
        </div>
        <div class="sub">${formatBytes(d.size)} · ${esc(d.contentType)}</div>
        <input class="note" data-note="${d.id}" value="${esc(d.note || '')}"
               placeholder="Add a note…" ${locked ? 'disabled' : ''} />
      </div>`)
    .join('');
}

// ------------------------------------------------------------------- data

async function refresh() {
  orgs = await api('GET', '/orgs');
  if (!orgs.length) return;

  // Fall back to the first org if the remembered one is gone.
  if (!orgs.some((o) => o.id === orgId)) orgId = orgs[0].id;
  localStorage.setItem(ORG_KEY, orgId);
  renderOrgs();

  const q = `?orgId=${encodeURIComponent(orgId)}`;
  [clients, submissions] = await Promise.all([
    api('GET', `/clients${q}`),
    api('GET', `/submissions${q}`),
  ]);

  // A submission selected in another org must not stay selected here.
  if (!submissions.some((s) => s.id === selectedId)) selectedId = null;

  renderClients();
  renderSubmissions();
  renderDetail();
}

function renderOrgs() {
  const select = $('#org-select');
  select.innerHTML = orgs
    .map((o) => `<option value="${o.id}">${esc(o.name)}</option>`)
    .join('');
  select.value = orgId;
}

function select(id) {
  selectedId = id;
  renderSubmissions();
  renderDetail();
}

// ----------------------------------------------------------------- uploads

async function uploadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;

  let ok = 0;
  const failures = [];

  for (const file of files) {
    try {
      const res = await fetch(`/api/submissions/${selectedId}/documents`, {
        method: 'POST',
        headers: {
          'x-filename': encodeURIComponent(file.name),
          'content-type': file.type || 'application/octet-stream',
        },
        body: file,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || `${res.status}`);
      ok += 1;
    } catch (err) {
      failures.push(`${file.name}: ${err.message}`);
    }
  }

  await refresh();
  // Report per-file outcomes — a partial upload shouldn't read as success.
  if (failures.length) {
    toast(`${ok} uploaded, ${failures.length} failed — ${failures[0]}`, true);
  } else {
    toast(`${ok} file${ok === 1 ? '' : 's'} uploaded.`);
  }
}

// ----------------------------------------------------------------- events

$('#client-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('POST', '/clients', { orgId, ...Object.fromEntries(new FormData(e.target)) });
    e.target.reset();
    await refresh();
    toast('Client created.');
  } catch (err) {
    toast(err.message, true);
  }
});

$('#submission-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const created = await api('POST', '/submissions', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    await refresh();
    select(created.id);
    toast('Submission created.');
  } catch (err) {
    toast(err.message, true);
  }
});

$('#submissions').addEventListener('click', (e) => {
  const row = e.target.closest('button[data-id]');
  if (row) select(row.dataset.id);
});

$('#detail').addEventListener('change', (e) => {
  if (e.target.id === 'file-input') {
    uploadFiles(e.target.files);
    e.target.value = ''; // allow re-picking the same file
  }
});

$('#detail').addEventListener('click', async (e) => {
  const docId = e.target.dataset.remove;
  if (docId) {
    try {
      await api('DELETE', `/submissions/${selectedId}/documents/${docId}`);
      await refresh();
      toast('Document removed.');
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  if (e.target.id === 'submit-btn') {
    try {
      await api('POST', `/submissions/${selectedId}/submit`);
      await refresh();
      toast('Submitted.');
    } catch (err) {
      toast(err.message, true);
    }
  }
});

// Notes save on blur rather than per keystroke.
$('#detail').addEventListener('blur', async (e) => {
  const docId = e.target.dataset?.note;
  if (!docId) return;
  try {
    await api('PATCH', `/submissions/${selectedId}/documents/${docId}`, {
      note: e.target.value,
    });
    const submission = submissions.find((s) => s.id === selectedId);
    submission?.documents.forEach((d) => {
      if (d.id === docId) d.note = e.target.value.trim() || null;
    });
  } catch (err) {
    toast(err.message, true);
  }
}, true);

// Drag and drop onto the dropzone.
$('#detail').addEventListener('dragover', (e) => {
  if (!e.target.closest('#dropzone')) return;
  e.preventDefault();
  $('#dropzone').classList.add('over');
});
$('#detail').addEventListener('dragleave', (e) => {
  if (e.target.closest('#dropzone')) $('#dropzone').classList.remove('over');
});
$('#detail').addEventListener('drop', (e) => {
  const zone = e.target.closest('#dropzone');
  if (!zone) return;
  e.preventDefault();
  zone.classList.remove('over');
  uploadFiles(e.dataTransfer.files);
});

$('#org-select').addEventListener('change', async (e) => {
  orgId = e.target.value;
  selectedId = null;
  try {
    await refresh();
    toast(`Switched to ${orgs.find((o) => o.id === orgId)?.name ?? 'organization'}.`);
  } catch (err) {
    toast(err.message, true);
  }
});

$('#add-org').addEventListener('click', () => {
  $('#org-form').hidden = false;
  $('#org-form input').focus();
});

$('#cancel-org').addEventListener('click', () => {
  $('#org-form').hidden = true;
  $('#org-form').reset();
});

$('#org-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const created = await api('POST', '/orgs', Object.fromEntries(new FormData(e.target)));
    e.target.reset();
    e.target.hidden = true;
    orgId = created.id;          // land in the org you just made
    selectedId = null;
    await refresh();
    toast(`Created ${created.name}.`);
  } catch (err) {
    toast(err.message, true);
  }
});

orgId = localStorage.getItem(ORG_KEY);
refresh().catch((err) => toast(err.message, true));
