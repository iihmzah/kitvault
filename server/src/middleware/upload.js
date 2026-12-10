'use strict';

// Product image upload (spec §7.9). Defences, in order:
//   1. size limit 2 MB, one file, one field  -> big uploads stop early (413)
//   2. type decided by MAGIC BYTES, not by the file name or the browser's Content-Type,
//      both of which the uploader controls ("shell.php" renamed "shell.png" is rejected)
//   3. random file name chosen by the server -> no path tricks ("../../app.js"), no
//      overwriting other files, no guessable names
//   4. stored under uploads/ outside the source tree and served as static bytes with nosniff

const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const multer = require('multer');
const config = require('../config');

const MAX_BYTES = 2 * 1024 * 1024;

// Memory storage: the file is inspected BEFORE anything is written to disk.
const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 0, parts: 1 },
}).single('image');

/** Detects the real image type from the first bytes of the file; null if not an allowed image. */
function sniffImageType(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Middleware: parses the "image" field; on success sets req.image = { buffer, ext }. */
function imageUpload(req, res, next) {
  parser(req, res, (err) => {
    if (err) {
      // Over 2 MB: 413 Payload Too Large.
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Image must be 2 MB or smaller' });
      // Any other multipart problem (extra fields/files, broken body): generic 400.
      return res.status(400).json({ error: 'Invalid upload' });
    }
    if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
    const ext = sniffImageType(req.file.buffer);
    if (!ext) return res.status(400).json({ error: 'Only PNG, JPEG or WEBP images are allowed' });
    req.image = { buffer: req.file.buffer, ext };
    return next();
  });
}

/** Writes the image under uploads/products/<32 random hex>.<ext>; returns its public path. */
async function saveProductImage({ buffer, ext }) {
  const dir = path.join(config.uploadDir, 'products');
  await fs.mkdir(dir, { recursive: true });
  // 128 random bits: unguessable and never derived from the uploader's file name.
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  // flag 'wx': fail rather than overwrite if the name somehow exists.
  await fs.writeFile(path.join(dir, name), buffer, { flag: 'wx' });
  return `/uploads/products/${name}`;
}

module.exports = { imageUpload, saveProductImage, sniffImageType, MAX_BYTES };
