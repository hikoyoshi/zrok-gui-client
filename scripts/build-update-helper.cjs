const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async function buildHelper() {
  const dir = path.join(__dirname, '../output/helper');
  fs.mkdirSync(dir, { recursive: true });
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, ['/nologo', '/target:winexe', '/optimize+',
    '/out:' + path.join(dir, 'PortableUpdate.exe'), path.join(__dirname, 'PortableUpdate.cs')],
    { windowsHide: true, stdio: 'inherit' });
};
