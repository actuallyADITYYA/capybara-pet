// Runs a test and fails it on any error in any page or in the main process, not only on its own checks.
//   npx electron test/strict.js test/x.js [args]
const path = require('path');
// errors in any page are printed, so a test that fails says why (and the check fails on them)
require('electron').app.on('web-contents-created', (_e, wc) => {
  wc.on('console-message', (...a) => { const l = typeof a[1] === 'object' ? a[1] : { level: a[1], message: a[2], lineNumber: a[3], sourceId: a[4] }; if (l.level === 3 || l.level === 'error') console.log('PAGE ERROR', l.message, String(l.sourceId || '').split('/').pop() + ':' + l.lineNumber); });
  wc.on('render-process-gone', (_ev, d) => console.log('PAGE ERROR renderer gone', d.reason));
});
process.on('uncaughtException', (e) => { console.log('FAIL main process: ' + (e && e.stack)); process.exit(1); });
process.on('unhandledRejection', (e) => console.log('PAGE ERROR main process rejection: ' + (e && e.stack)));
// Windows won't delete a folder a window still has open: a test's tidy-up of its temp folder isn't the app failing
if (process.platform === 'win32') { const fs = require('fs'), rm = fs.rmSync; fs.rmSync = (...a) => { try { return rm(...a); } catch (e) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(e.code)) throw e; } }; }
process.argv.splice(process.argv.findIndex((a) => a.endsWith('strict.js')), 1);   // the test sees itself as run directly
require(path.resolve(process.argv[1]));
