const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const StoredImage = require('../Models/StoredImage');

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
};

const isCloudinaryConfigured = () => Boolean(
  (process.env.CLOUDINARY_CLOUD_NAME || '').trim()
  && (process.env.CLOUDINARY_API_KEY || '').trim()
  && (process.env.CLOUDINARY_API_SECRET || '').trim()
);

const uploadBufferToCloudinary = async (buffer, mimetype, folder = 'wf-bedding-store') => {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET.trim();
  const timestamp = Math.floor(Date.now() / 1000);

  const signatureBase = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');

  const dataUri = `data:${mimetype || 'image/jpeg'};base64,${buffer.toString('base64')}`;
  const params = new URLSearchParams();
  params.append('file', dataUri);
  params.append('api_key', apiKey);
  params.append('timestamp', String(timestamp));
  params.append('folder', folder);
  params.append('signature', signature);

  const response = await axios.post(
    `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
    params.toString(),
    {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 25000
    }
  );

  return response.data?.secure_url || response.data?.url;
};

const generateFilename = (originalName = '', mimetype = '') => {
  let ext = path.extname(originalName || '').toLowerCase();
  if (!ext || !MIME_BY_EXT[ext]) {
    if (mimetype === 'image/png') ext = '.png';
    else if (mimetype === 'image/webp') ext = '.webp';
    else if (mimetype === 'image/gif') ext = '.gif';
    else ext = '.jpg';
  }
  return `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
};

const persistUploadedFile = async (file, folder = 'wf-bedding-store') => {
  if (!file) return '';

  const buffer = file.buffer || (file.path && fs.existsSync(file.path) ? fs.readFileSync(file.path) : null);
  if (!buffer) return '';

  const mimetype = file.mimetype || MIME_BY_EXT[path.extname(file.originalname || '').toLowerCase()] || 'image/jpeg';

  if (isCloudinaryConfigured()) {
    try {
      const cloudUrl = await uploadBufferToCloudinary(buffer, mimetype, folder);
      if (cloudUrl) return cloudUrl;
    } catch (err) {
      console.warn('Cloudinary upload failed, falling back to MongoDB image storage:', err.message);
    }
  }

  const filename = generateFilename(file.originalname, mimetype);
  await StoredImage.create({
    filename,
    contentType: mimetype,
    data: buffer,
    size: buffer.length,
    source: 'upload'
  });

  return `/uploads/${filename}`;
};

let migrationRunning = false;

const syncDiskUploadsToMongo = async () => {
  if (migrationRunning) return { skipped: true };
  migrationRunning = true;

  try {
    const uploadsDir = path.join(__dirname, '..', 'uploads');
    if (!fs.existsSync(uploadsDir)) {
      return { totalOnDisk: 0, migrated: 0, alreadyInDb: 0 };
    }

    const entries = fs.readdirSync(uploadsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile());

    if (entries.length === 0) {
      return { totalOnDisk: 0, migrated: 0, alreadyInDb: 0 };
    }

    const existingDocs = await StoredImage.find({}, { filename: 1 }).lean();
    const existingSet = new Set(existingDocs.map((d) => d.filename));

    let migrated = 0;
    for (const entry of entries) {
      if (existingSet.has(entry.name)) continue;

      const ext = path.extname(entry.name).toLowerCase();
      const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
      const fullPath = path.join(uploadsDir, entry.name);
      const buffer = fs.readFileSync(fullPath);

      await StoredImage.updateOne(
        { filename: entry.name },
        {
          $setOnInsert: {
            filename: entry.name,
            contentType,
            data: buffer,
            size: buffer.length,
            source: 'migrated'
          }
        },
        { upsert: true }
      );
      migrated += 1;
    }

    if (migrated > 0) {
      console.log(`✅ Migrated ${migrated} local upload image(s) into MongoDB StoredImage.`);
    }

    return {
      totalOnDisk: entries.length,
      migrated,
      alreadyInDb: existingSet.size
    };
  } catch (err) {
    console.warn('Disk uploads migration warning:', err.message);
    return { error: err.message };
  } finally {
    migrationRunning = false;
  }
};

module.exports = {
  isCloudinaryConfigured,
  persistUploadedFile,
  syncDiskUploadsToMongo
};
