# check_vocab.py
# Delete after use

import json

with open("config/vocabulary.json", "r", encoding="utf-8") as f:
    vocab = json.load(f)

# Check what Arabic maps to hello
en_to_ar = vocab["en_to_ar"]
ar_to_en = vocab["ar_to_en"]

# Show some mappings
print("English → Arabic:")
for word in ["hello", "want", "water", "thank you", "please", "where", "doctor"]:
    ar = en_to_ar.get(word, "???")
    print(f"  {word:15s} → {ar}")

print()
print("Arabic → English (first 20):")
for ar, en in list(ar_to_en.items())[:20]:
    print(f"  {ar:20s} → {en}")

print()

# Check what مرحبا maps to
test_words = ["مرحبا", "مرحبًا", "أريد", "شكرا", "شكرًا", "شكرا لك", "شكرًا لك"]
print("Testing specific Arabic words:")
for w in test_words:
    result = ar_to_en.get(w, "NOT FOUND")
    print(f"  '{w}' → {result}")