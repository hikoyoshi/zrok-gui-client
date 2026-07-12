const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const assets = path.join(root, 'resources', 'assets');
fs.mkdirSync(assets, { recursive: true });

const py = String.raw`
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
assets = Path(r'''${assets.replace(/\\/g, '\\\\')}''')
assets.mkdir(parents=True, exist_ok=True)
base = Image.new('RGBA', (256,256), (0,0,0,0))
d = ImageDraw.Draw(base)
# rounded dark background
try:
    d.rounded_rectangle((12,12,244,244), radius=54, fill=(9,9,11,255), outline=(34,197,94,255), width=8)
except Exception:
    d.rectangle((12,12,244,244), fill=(9,9,11,255), outline=(34,197,94,255), width=8)
# tunnel/link motif
for off, color in [(0,(34,197,94,255)), (12,(20,184,166,255)), (24,(59,130,246,255))]:
    d.arc((54+off,78,158+off,178), start=105, end=255, fill=color, width=14)
    d.arc((98-off,78,202-off,178), start=-75, end=75, fill=color, width=14)
# z mark
try:
    font = ImageFont.truetype('arial.ttf', 82)
except Exception:
    font = ImageFont.load_default()
d.text((91,84), 'z', font=font, fill=(250,250,250,255))
# small dot for desktop status
d.ellipse((190,190,224,224), fill=(34,197,94,255))
base.save(assets / 'icon.png')
base.save(assets / 'icon.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
print(assets / 'icon.png')
print(assets / 'icon.ico')
`;

const result = spawnSync('python', ['-c', py], { encoding: 'utf8' });
if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout);
  process.exit(result.status || 1);
}
process.stdout.write(result.stdout);
