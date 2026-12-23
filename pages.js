// capy://app/<file> serves the app's own pages from src/, and nothing outside it.
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, 'src');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
function handler(req) {
  const rel = path.posix.normalize(decodeURIComponent(new URL(req.url).pathname)).replace(/^\/+/, '');
  const file = path.join(SRC, rel);
  if (!rel || rel.startsWith('..') || !file.startsWith(SRC + path.sep)) return new Response('', { status: 404 });
  try { return new Response(fs.readFileSync(file), { headers: { 'Content-Type': MIME[path.extname(rel)] || 'application/octet-stream' } }); } catch (e) { return new Response('', { status: 404 }); }
}

module.exports = { handler };
