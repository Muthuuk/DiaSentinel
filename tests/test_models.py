"""Model checks shared by the Sentinel apps. Run: python tests/test_models.py
Re-trains every model (without overwriting the app's weights), checks each still performs above a floor,
and checks that js/weights.js matches a fresh training run, so the app always shows checked models."""
import json, os, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, "..")
sys.path.insert(0, os.path.join(ROOT, "model"))
import train_model

FLOOR = 0.58      # every model must beat a coin toss clearly; weak models are labelled as weak in the app
res = train_model.main(["--js", ""])
js = subprocess.run(["node", "-e", f"console.log(JSON.stringify(require('{os.path.join(ROOT, 'js', 'weights.js')}')))"], capture_output=True, text=True, check=True).stdout
app = json.loads(js)
for k, m in res["models"].items():
    assert m["auroc"] >= FLOOR, (k, m["auroc"])
    assert k in app["models"], f"{k} missing from js/weights.js"
    a = app["models"][k]
    assert abs(a["auroc"] - m["auroc"]) < 1e-6, f"{k}: js/weights.js is out of date - re-run model/train_model.py"
    assert [f["id"] for f in a["features"]] == [f["id"] for f in m["features"]], f"{k}: features changed"
    assert all(abs(x["w"] - y["w"]) < 1e-6 for x, y in zip(a["features"], m["features"])), f"{k}: weights changed"
    print(f"  {k:<18} AUROC {m['auroc']:.3f}  n={m['n']}")
print(f"{res['app']} model checks passed ({len(res['models'])} models).")
