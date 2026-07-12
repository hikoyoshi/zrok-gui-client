const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, '..', 'dist', 'renderer', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const badRefs = [...html.matchAll(/(?:src|href)="\/(assets\/[^"#?]+)/g)].map((m) => m[0]);
if (badRefs.length) {
  console.error('PACKAGED_ASSET_PATH_CHECK_FAILED');
  console.error('Vite produced absolute /assets paths, which break Electron loadFile/file:// packaged apps.');
  console.error(badRefs.join('\n'));
  process.exit(1);
}
if (!html.includes('src="./assets/') || !html.includes('href="./assets/')) {
  console.error('PACKAGED_ASSET_PATH_CHECK_FAILED');
  console.error('Expected relative ./assets JS and CSS paths in dist/renderer/index.html.');
  console.error(html);
  process.exit(1);
}
console.log('PACKAGED_ASSET_PATH_CHECK_OK');
