const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const imagesDir = path.join(__dirname, 'public', 'images');
const publicDir = path.join(__dirname, 'public');

const extensions = ['.jpg', '.jpeg', '.png'];

async function convertFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!extensions.includes(ext)) return;

  const webpPath = filePath.replace(/\.(jpg|jpeg|png)$/i, '.webp');

  // Skip if webp already exists
  if (fs.existsSync(webpPath)) {
    console.log(`  SKIP (already exists): ${path.basename(webpPath)}`);
    return;
  }

  const originalSize = fs.statSync(filePath).size;

  try {
    await sharp(filePath)
      .webp({ quality: 80 })
      .toFile(webpPath);

    const newSize = fs.statSync(webpPath).size;
    // If the WebP is larger or equal, discard it and keep the original JPEG/PNG
    if (newSize >= originalSize) {
      fs.unlinkSync(webpPath);
      console.log(`  ⚠️ ${path.basename(filePath)} → .webp (larger, kept original)`);
    } else {
      const saving = (((originalSize - newSize) / originalSize) * 100).toFixed(1);
      console.log(`  ✅ ${path.basename(filePath)} → .webp | ${(originalSize/1024).toFixed(0)}KB → ${(newSize/1024).toFixed(0)}KB (${saving}% saved)`);
    }
  } catch (err) {
    console.error(`  ❌ Failed: ${path.basename(filePath)} — ${err.message}`);
  }
}

async function main() {
  console.log('\n🔄 Converting images in public/images...\n');
  const files = fs.readdirSync(imagesDir).map(f => path.join(imagesDir, f));
  for (const f of files) await convertFile(f);

  console.log('\n🔄 Converting brand-logo.png in public/...\n');
  const logo = path.join(publicDir, 'brand-logo.png');
  if (fs.existsSync(logo)) await convertFile(logo);

  console.log('\n✅ Done! All images converted to WebP.\n');
}

main();
