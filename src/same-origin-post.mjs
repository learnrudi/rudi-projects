// WebKit sends Origin: null on same-origin POSTs under the page's no-referrer
// policy. Send only the site origin on these requests, never the path or query.
// Keep redirects blocked and the server's exact Origin check intact.
const sameOriginPost={method:"POST",mode:"same-origin",redirect:"error",referrerPolicy:"strict-origin"};
