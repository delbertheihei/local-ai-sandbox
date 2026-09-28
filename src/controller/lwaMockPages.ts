function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

function documentShell(title: string, content: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/lwa-mock.css"></head><body><header class="lwa-header"><a class="lwa-brand" href="/appstore/authorize"><img src="/sp-api-logo.png" alt="SP-API"><span>Selling Partner Appstore</span></a><span class="lwa-environment">Local sandbox</span></header>${content}<footer class="lwa-footer">Local authorization simulator. No Amazon account or production credentials are used.</footer></body></html>`;
}

export function renderAppstorePage(defaults: { applicationId: string; authUrl: string; sellerId: string }): string {
  return documentShell(
    "Selling Partner Appstore Mock",
    `<main class="lwa-main"><section class="lwa-layout"><div class="lwa-intro"><p class="lwa-eyebrow">Development workspace</p><h1>Install a test application</h1><p class="lwa-lead">Start a local Selling Partner Appstore flow and hand control back to your application's registered Log-in URI.</p><ol class="lwa-flow"><li><span>1</span><div><strong>Enter application details</strong><p>Use the same application ID and Log-in URI your client integration expects.</p></div></li><li><span>2</span><div><strong>Continue to your application</strong><p>The mock appends the Appstore callback URI, seller ID, and state.</p></div></li><li><span>3</span><div><strong>Review and authorize</strong><p>Confirm the local consent page, then exchange the one-time authorization code.</p></div></li></ol></div><form class="lwa-panel" method="get" action="/appstore/install"><div class="lwa-panel-heading"><p class="lwa-eyebrow">Application details</p><h2>Start installation</h2></div><label for="application_id">Application ID<input id="application_id" name="application_id" value="${escapeHtml(defaults.applicationId)}" autocomplete="off" placeholder="amzn1.sp.solution.example" required></label><label for="auth_url">Log-in URI<input id="auth_url" name="auth_url" type="url" value="${escapeHtml(defaults.authUrl)}" placeholder="http://localhost:3000/amazon/login" required></label><label for="selling_partner_id">Test seller ID<input id="selling_partner_id" name="selling_partner_id" value="${escapeHtml(defaults.sellerId)}" autocomplete="off" required></label><label class="lwa-check" for="version"><input id="version" name="version" type="checkbox" value="beta"><span><strong>Use beta application flow</strong><small>Include <code>version=beta</code> in the redirect.</small></span></label><button class="lwa-button" type="submit">Continue to Log-in URI</button><p class="lwa-hint">The next step is a redirect. No application credentials are stored here.</p></form></section></main>`,
  );
}

export function renderConsentPage(input: {
  applicationId: string;
  action: string;
  denyAction: string;
  redirectUri: string;
  state: string;
  sellerId: string;
}): string {
  return documentShell(
    "Authorize application",
    `<main class="lwa-main lwa-consent-main"><section class="lwa-consent"><div class="lwa-consent-icon" aria-hidden="true">SP</div><p class="lwa-eyebrow">Authorization request</p><h1>Review application access</h1><p class="lwa-lead">${escapeHtml(input.applicationId)} is requesting access to a local test seller account.</p><dl class="lwa-details"><div><dt>Application</dt><dd>${escapeHtml(input.applicationId)}</dd></div><div><dt>Seller account</dt><dd>${escapeHtml(input.sellerId)}</dd></div><div><dt>Redirect URI</dt><dd><code>${escapeHtml(input.redirectUri)}</code></dd></div></dl><form class="lwa-actions" method="get" action="${escapeHtml(input.action)}"><input type="hidden" name="redirect_uri" value="${escapeHtml(input.redirectUri)}"><input type="hidden" name="state" value="${escapeHtml(input.state)}"><input type="hidden" name="selling_partner_id" value="${escapeHtml(input.sellerId)}"><button class="lwa-button" type="submit">Authorize application</button><button class="lwa-button lwa-button-secondary" type="submit" formaction="${escapeHtml(input.denyAction)}">Cancel</button></form><p class="lwa-hint">Authorizing generates a single-use <code>spapi_oauth_code</code> for your callback.</p></section></main>`,
  );
}
