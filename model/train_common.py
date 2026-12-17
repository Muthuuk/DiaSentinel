"""
train_common.py - shared training code for the four specialty agent apps
(CardioSentinel, DiaSentinel, GynaeSentinel and PlastOrthoSentinel).

What it does, in plain English:
  * fits an explainable logistic regression model (one weight per input, so every
    prediction can be shown as bars: what pushed the risk up or down);
  * checks it with 5-fold stratified cross-validation, so every score is measured
    on people the model has not seen;
  * reports AUROC (0.5 = coin toss, 1.0 = perfect), Brier score (lower is better),
    a calibration table (does a predicted 30% really happen about 30% of the time?)
    and the AUROC for each subgroup (for example women and men) - the fairness check;
  * also fits a gradient-boosted tree model ("black box") for comparison only, so the
    papers can report whether extra complexity buys anything;
  * writes everything the web app needs into js/weights.js.

Weights are converted back to the original units (for example "per mmHg"), so the
browser can work with the numbers people type in.
"""
import json
import math
import os

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score, roc_curve
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

SEED = 2027


def _pipe(C=1.0):
    return make_pipeline(SimpleImputer(strategy="median"), StandardScaler(),
                         LogisticRegression(C=C, max_iter=5000))


def _oof(model_factory, X, y, folds=5):
    """Out-of-fold predicted probabilities (each row predicted by a model that never saw it)."""
    cv = StratifiedKFold(folds, shuffle=True, random_state=SEED)
    p = np.zeros(len(y))
    for tr, te in cv.split(X, y):
        m = model_factory()
        m.fit(X.iloc[tr], y.iloc[tr])
        p[te] = m.predict_proba(X.iloc[te])[:, 1]
    return p


def _calibration(y, p, bands=(0, .1, .3, .5, .7, .9, 1.0001)):
    rows = []
    for lo, hi in zip(bands[:-1], bands[1:]):
        sel = (p >= lo) & (p < hi)
        n = int(sel.sum())
        if n == 0:
            continue
        rows.append({"band": f"{int(lo*100)}-{min(100, int(round(hi*100)))}%", "n": n,
                     "predicted": round(float(p[sel].mean()), 3), "observed": round(float(y[sel].mean()), 3)})
    return rows


def _roc_points(y, p, max_points=40):
    fpr, tpr, _ = roc_curve(y, p)
    idx = np.unique(np.linspace(0, len(fpr) - 1, min(max_points, len(fpr))).astype(int))
    return [[round(float(fpr[i]), 3), round(float(tpr[i]), 3)] for i in idx]


def fit_model(key, title, X, y, labels, groups=None, note="", source="", outcome="",
              export_cases=True, max_cases=1200, C=1.0):
    """Fit, check and package one model. X: DataFrame in original units; y: 0/1 Series.
    labels: {column: plain-English label}. groups: {"Sex": Series of group names, ...}."""
    X = X.reset_index(drop=True).astype(float)
    y = y.reset_index(drop=True).astype(int)
    p = _oof(lambda: _pipe(C), X, y)
    p_gbt = _oof(lambda: make_pipeline(SimpleImputer(strategy="median"),
                                       HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05,
                                                                      max_iter=200, random_state=SEED)), X, y)
    final = _pipe(C).fit(X, y)
    imp, sc, lr = final.named_steps["simpleimputer"], final.named_steps["standardscaler"], final.named_steps["logisticregression"]
    med = imp.statistics_
    mean, sd = sc.mean_, np.where(sc.scale_ == 0, 1, sc.scale_)
    coef = lr.coef_[0]
    w_raw = coef / sd
    b_raw = float(lr.intercept_[0] - np.sum(coef * mean / sd))
    feats = []
    for j, col in enumerate(X.columns):
        feats.append({"id": col, "label": labels.get(col, col), "w": round(float(w_raw[j]), 6),
                      "mean": round(float(mean[j]), 4), "sd": round(float(sd[j]), 4),
                      "median": round(float(med[j]), 4), "std_weight": round(float(coef[j]), 3)})
    subgroups = []
    for gname, gser in (groups or {}).items():
        gser = gser.reset_index(drop=True)
        for gval in sorted(gser.dropna().unique(), key=str):
            sel = (gser == gval).values
            n, pos = int(sel.sum()), int(y[sel].sum())
            auc = None
            if pos >= 5 and (n - pos) >= 5:
                auc = round(float(roc_auc_score(y[sel], p[sel])), 3)
            subgroups.append({"group": gname, "value": str(gval), "n": n, "outcome_rate": round(pos / max(n, 1), 3),
                              "auroc": auc, "note": "" if auc is not None else "too few people to judge"})
    out = {
        "key": key, "title": title, "outcome": outcome, "source": source, "note": note,
        "n": int(len(y)), "outcome_rate": round(float(y.mean()), 3),
        "auroc": round(float(roc_auc_score(y, p)), 3),
        "auroc_boosted_trees": round(float(roc_auc_score(y, p_gbt)), 3),
        "brier": round(float(brier_score_loss(y, p)), 3),
        "intercept": round(b_raw, 6), "features": feats,
        "roc": _roc_points(y, p), "calibration": _calibration(y.values, p), "subgroups": subgroups,
    }
    if export_cases:
        rs = np.random.RandomState(SEED)
        idx = np.arange(len(y)) if len(y) <= max_cases else np.sort(rs.choice(len(y), max_cases, replace=False))
        cases = []
        for i in idx:
            row = [None if (isinstance(v, float) and math.isnan(v)) else round(float(v), 3) for v in X.iloc[i].values]
            cases.append(row + [int(y.iloc[i])])
        out["cases"] = {"columns": list(X.columns) + ["outcome"], "rows": cases}
    print(f"  {key:<14} n={out['n']:<6} outcome={out['outcome_rate']:.2f}  AUROC={out['auroc']:.3f} "
          f"(trees {out['auroc_boosted_trees']:.3f})  Brier={out['brier']:.3f}")
    return out


def write_js(path, var, payload, header):
    """Write the weights file the browser loads (and Node tests can require)."""
    if not path:
        return
    body = json.dumps(payload, indent=1)
    with open(path, "w", encoding="utf-8") as f:
        f.write(f"/* {os.path.basename(path)} - {header}\n * Written by model/train_model.py. Do not edit by hand: re-run the script\n"
                f" * (or the Colab notebook) instead. */\n")
        f.write(f"(function (g) {{ g.{var} = {body};\n  if (typeof module !== 'undefined') module.exports = g.{var};\n"
                f"}})(typeof window !== 'undefined' ? window : globalThis);\n")
