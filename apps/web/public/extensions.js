/**
 * Magnetic prep — the integration's contribution to the console UI.
 *
 * This is the whole of the integration's front end. It listens for the
 * `console:detail` event the console dispatches after rendering and appends a
 * panel. app.js is untouched and knows nothing about Magnetic.
 *
 * Nothing renders unless the selected submission's organization actually has a
 * key configured, so an org that isn't wired up looks exactly as it did before
 * the integration existed.
 */

const CONFIGURED = new Map(); // orgId -> boolean, asked once per org

async function isConfigured(orgId) {
  if (!CONFIGURED.has(orgId)) {
    try {
      const res = await fetch(`/api/integrations/magnetic?orgId=${encodeURIComponent(orgId)}`);
      CONFIGURED.set(orgId, res.ok ? (await res.json()).configured : false);
    } catch {
      CONFIGURED.set(orgId, false);
    }
  }
  return CONFIGURED.get(orgId);
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function panel(state, status) {
  const { link } = state;

  if (!link) {
    return status === 'draft'
      ? `<p class="sub">Submitting will send this to Magnetic as
           <strong>${esc(state.orgSlug)}</strong>.</p>`
      : '<p class="sub">This submission was never sent to Magnetic.</p>';
  }

  const outputs = link.outputDocuments ?? [];
  return `
    <dl>
      <dt>Status</dt><dd class="status ${esc(link.status)}">${esc(link.status)}</dd>
      <dt>Reference</dt><dd>${esc(link.remoteSubmissionId)}</dd>
      <dt>Software</dt><dd>${esc(link.taxSoftware)} · ${esc(link.taxYear)}</dd>
      ${link.expectedCompletionAt
        ? `<dt>Expected</dt><dd>${esc(link.expectedCompletionAt)}</dd>` : ''}
      ${link.isResubmission ? '<dt>Resubmission</dt><dd>yes</dd>' : ''}
      ${link.cancellationReason
        ? `<dt>Cancelled</dt><dd>${esc(link.cancellationReason)}</dd>` : ''}
    </dl>
    ${outputs.length
      ? outputs.map((o) => `
          <div class="doc">
            <span class="doc-name">${esc(o.filename)}</span>
            <div class="sub">${esc(o.category ?? 'uncategorised')}</div>
          </div>`).join('')
      : '<p class="empty">No documents back yet.</p>'}
    <div class="actions">
      <button type="button" class="secondary"
              data-magnetic-refresh="${esc(state.submissionId)}">Refresh from Magnetic</button>
    </div>`;
}

async function load(submissionId) {
  const res = await fetch(`/api/submissions/${submissionId}/magnetic`);
  if (!res.ok) return null;
  const state = await res.json();
  return { ...state, submissionId };
}

async function render({ submission, orgId }) {
  if (!submission || !orgId) return;
  if (!(await isConfigured(orgId))) return; // no key for this org — add nothing

  const host = document.querySelector('#detail');
  if (!host || host.querySelector('.magnetic')) return;

  const state = await load(submission.id).catch(() => null);
  if (!state?.configured) return;

  // The pane may have re-rendered while we were fetching; don't attach to a
  // detached node or duplicate a panel.
  const current = document.querySelector('#detail');
  if (current !== host || current.querySelector('.magnetic')) return;

  const section = document.createElement('section');
  section.className = 'magnetic';
  section.innerHTML = `<h2>Magnetic prep</h2>${panel(state, submission.status)}`;
  current.append(section);
}

document.addEventListener('console:detail', (e) => {
  render(e.detail).catch(() => {});
});

document.addEventListener('click', async (e) => {
  const id = e.target.dataset?.magneticRefresh;
  if (!id) return;

  const section = e.target.closest('.magnetic');
  e.target.disabled = true;
  e.target.textContent = 'Refreshing…';
  try {
    await fetch(`/api/submissions/${id}/sync`, { method: 'POST' });
    const state = await load(id);
    section.innerHTML = `<h2>Magnetic prep</h2>${panel(state, 'submitted')}`;
  } catch {
    e.target.disabled = false;
    e.target.textContent = 'Refresh failed — try again';
  }
});
