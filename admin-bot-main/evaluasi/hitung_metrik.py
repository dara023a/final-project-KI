"""Pakai: python evaluasi/hitung_metrik.py hasil.csv
CSV wajib punya kolom: text, aktual, prediksi
Label: safe | spam | phishing | social_engineering
"""
import sys
import pandas as pd
from sklearn.metrics import classification_report, confusion_matrix

LABELS = ["safe", "spam", "phishing", "social_engineering"]
path = sys.argv[1]
df = pd.read_csv(path)
for col in ("aktual", "prediksi"):
    df[col] = df[col].astype(str).str.strip()
    bad = set(df[col]) - set(LABELS)
    if bad:
        raise SystemExit(f"Label tidak dikenal/kosong di kolom {col}: {bad}")

print(f"== {path} ({len(df)} pesan) ==\n")
print("1. Per kelas")
print(classification_report(df.aktual, df.prediksi, labels=LABELS, digits=4, zero_division=0))

print("2. Confusion matrix (baris = aktual, kolom = prediksi)")
cm = confusion_matrix(df.aktual, df.prediksi, labels=LABELS)
print(pd.DataFrame(cm, index=LABELS, columns=LABELS).to_string(), "\n")

# Biner: positif = ancaman apa pun, negatif = safe
y, p = df.aktual != "safe", df.prediksi != "safe"
tp, fp = int((y & p).sum()), int((~y & p).sum())
fn, tn = int((y & ~p).sum()), int((~y & ~p).sum())
div = lambda a, b: a / b if b else 0.0
prec, rec = div(tp, tp + fp), div(tp, tp + fn)
print("3. Biner (ancaman vs aman)")
print(f"TP={tp} FP={fp} FN={fn} TN={tn}")
print(f"precision={prec:.4f} recall={rec:.4f} f1={div(2*prec*rec, prec+rec):.4f}")
print(f"FPR={div(fp, fp+tn):.4f} FNR={div(fn, fn+tp):.4f}")
salah_jenis = int((y & p & (df.aktual != df.prediksi)).sum())
print(f"ancaman terdeteksi tetapi salah kategori={salah_jenis}")

# Daftar kesalahan untuk analisis manual
err = df[df.aktual != df.prediksi].copy()
err.insert(0, "jenis", [
    "FP" if a == "safe" else "FN" if b == "safe" else "salah_kategori"
    for a, b in zip(err.aktual, err.prediksi)
])
err["penyebab"] = ""
out = path.rsplit(".", 1)[0] + "_kesalahan.csv"
err.to_csv(out, index=False)
print(f"\n4. {len(err)} kesalahan disimpan ke {out}")
