import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execSync } from 'child_process';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const ANIMATIONS_DIR = path.join(PROJECT_ROOT, 'public', 'animations');
const LANDMARKS_DIR = path.join(PROJECT_ROOT, 'sign_translator', 'processed', 'landmarks');

// Get the sentence/word from CLI arguments
const sentence = process.argv[2];

if (!sentence || typeof sentence !== 'string') {
    console.error("❌ Error: Please provide a sentence or word to clear from cache.");
    console.error("Usage: npm run clear-cache \"your sentence here\"");
    process.exit(1);
}

console.log(`\n🧹 Clearing cache for: "${sentence}"`);

// Normalize text using the same logic as the API server
const cleaned = sentence.replace(/[\u200E\u200F\u200B\u200C\u200D\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
const sentenceTrimmed = cleaned.trim();

if (sentenceTrimmed.length === 0) {
    console.error("❌ Error: Sentence cannot be empty.");
    process.exit(1);
}

function normalizeArabic(text) {
    let t = text.replace(/[\u0617-\u061A\u064B-\u0652]/g, ''); // strip diacritics
    t = t.replace(/[أإآ]/g, 'ا');
    t = t.replace(/ى/g, 'ي');
    return t;
}

const sentenceKey = normalizeArabic(sentenceTrimmed);
let equivalentKeys = [sentenceKey];

// Use python to fetch ARABIC_VARIANTS safely
let ar_to_en = {};

// 1. Load vocabulary.json
const vocabPath = path.join(PROJECT_ROOT, 'sign_translator', 'config', 'vocabulary.json');
if (fs.existsSync(vocabPath)) {
    try {
        const vocab = JSON.parse(fs.readFileSync(vocabPath, 'utf8'));
        ar_to_en = vocab.ar_to_en || {};
    } catch (e) {
        console.error("Could not read vocabulary.json", e);
    }
}

// 2. Load ARABIC_VARIANTS by parsing arabic_processor.py
try {
    const arabicProcessorPath = path.join(PROJECT_ROOT, 'sign_translator', 'arabic_to_sign', 'arabic_processor.py');
    if (fs.existsSync(arabicProcessorPath)) {
        const fileContent = fs.readFileSync(arabicProcessorPath, 'utf8');
        const match = fileContent.match(/ARABIC_VARIANTS\s*=\s*{([\s\S]*?)}/);
        if (match) {
            const lines = match[1].split('\n');
            for (const line of lines) {
                const kv = line.match(/"([^"]+)"\s*:\s*"([^"]+)"/);
                if (kv) {
                    ar_to_en[kv[1]] = kv[2];
                }
            }
        }
    }
} catch (e) {
    console.error("Could not fetch ARABIC_VARIANTS from Python file:", e.message);
}

for (const [cleanAr, cleanEn] of Object.entries(ar_to_en)) {
    if (sentenceKey.toLowerCase() === cleanEn.toLowerCase()) {
        if (!equivalentKeys.includes(cleanAr)) equivalentKeys.push(cleanAr);
    } else if (sentenceKey === cleanAr) {
        if (!equivalentKeys.includes(cleanEn)) equivalentKeys.push(cleanEn);
    }
}

let framesDeleted = false;
let landmarksDeleted = false;

for (const key of equivalentKeys) {
    // 1. Delete generated video frames
    const sessionHash = crypto.createHash('md5').update(key).digest('hex');
    const sessionId = `anim_${sessionHash}`;
    const framesDir = path.join(ANIMATIONS_DIR, sessionId);

    if (fs.existsSync(framesDir)) {
        fs.rmSync(framesDir, { recursive: true, force: true });
        console.log(`✅ Deleted generated animation frames cache for "${key}": ${sessionId}`);
        framesDeleted = true;
    } else {
        console.log(`ℹ️ No generated animation frames found for: "${key}" (Hash: ${sessionId})`);
    }

    // 2. Delete extracted landmark .npy data
    const word = key.toLowerCase();
    const landmarkPath = path.join(LANDMARKS_DIR, `${word}.npy`);

    if (fs.existsSync(landmarkPath)) {
        fs.unlinkSync(landmarkPath);
        console.log(`✅ Deleted extracted ML landmarks cache for "${key}": ${word}.npy`);
        landmarksDeleted = true;
    } else {
        console.log(`ℹ️ No individual ML landmarks cache found for: "${word}"`);
    }
}

if (!framesDeleted && !landmarksDeleted) {
    console.log(`\n⚠️ Nothing was deleted. The phrase "${sentenceTrimmed}" and its variants were not found in the cache.`);
} else {
    console.log(`\n✨ Successfully cleared all cached data for "${sentenceTrimmed}".`);
}
