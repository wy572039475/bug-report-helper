const sharp = require('sharp');
const fs = require('fs');

// SVG 内容
const svgContent = fs.readFileSync('./icon.svg', 'utf-8');

// 需要生成的尺寸
const sizes = [16, 48, 128];

async function generatePngs() {
  for (const size of sizes) {
    // 使用 sharp 调整 SVG 尺寸并转换为 PNG
    await sharp(Buffer.from(svgContent))
      .resize(size, size)
      .png()
      .toFile(`./icon${size}.png`);
    console.log(`✓ Generated icon${size}.png (${size}x${size})`);
  }
  console.log('\nAll icons generated successfully!');
}

generatePngs().catch(console.error);
