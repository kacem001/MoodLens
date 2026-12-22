"""Builds training/MoodLens_Training_v2.ipynb from training/train.py, so the code lives in one place.

    python tools/notebook.py
"""
import json, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "training")
code = open(os.path.join(ROOT, "train.py"), encoding="utf8").read()

md = lambda s: {"cell_type": "markdown", "metadata": {}, "source": s.strip().splitlines(True)}
py = lambda s: {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": s.strip().splitlines(True)}

cells = [
md("""
# MoodLens emotion model, version 2

Trains the model behind [MoodLens](https://moodlens-mu.vercel.app/).

1. **Better labels.** FER2013 has many wrong labels. They are combined with [FER+](https://github.com/microsoft/FERPlus), where ten people voted on every picture.
2. **Clean data.** Repeated pictures, empty pictures and copies of test pictures are removed from training.
3. **Webcam damage.** Training pictures are blurred, darkened, tilted and moved, like real webcam faces.
4. **Seven teachers.** Different networks learn separately, then the best mix is chosen.
5. **A small student.** It learns to answer like the whole group, but is fast enough for a live camera.

Every choice uses PublicTest. PrivateTest is opened once, at the end.

**Before running:** Settings, Accelerator, **GPU T4 x2**, and Internet **on**. With `QUICK = True` it takes about 25 minutes. The full plan takes hours: start it with **Save Version, Save & Run All**, which continues with the browser closed.
"""),
py("""
import glob, json, os, subprocess, sys, time, urllib.request
import torch

START = time.time()
QUICK = True                      # True: about 25 minutes. False: all seven teachers, 5 to 8 hours
HOURS = 10.5                      # Kaggle stops a session at 12 hours
os.environ["OUT"] = "/kaggle/working/runs"
OUT = os.environ["OUT"]; os.makedirs(OUT, exist_ok=True)
GPUS = torch.cuda.device_count()
assert GPUS, "Turn the GPU on: Settings, Accelerator, GPU T4 x2"
print(GPUS, "x", torch.cuda.get_device_name(0), "- torch", torch.__version__)
torch.zeros(8, device="cuda") + 1  # fails now rather than later if this GPU is not supported
"""),
md("## Data"),
py("""
found = glob.glob("/kaggle/input/**/fer2013.csv", recursive=True)
if not found:
    import kagglehub
    found = glob.glob(kagglehub.dataset_download("deadskull7/fer2013") + "/**/fer2013.csv", recursive=True)
CSV = found[0]
VOTES = "/kaggle/working/fer2013new.csv"
urllib.request.urlretrieve("https://raw.githubusercontent.com/microsoft/FERPlus/master/fer2013new.csv", VOTES)
print(CSV, os.path.getsize(VOTES))
"""),
md("## Training code"),
py("%%writefile train.py\n" + code),
py("""
def run(*args, gpu=0):
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": str(gpu)}
    return subprocess.run([sys.executable, "train.py", *map(str, args)], env=env, check=True)

def side_by_side(jobs):
    '''One job per GPU at a time. A job that fails is reported and the others go on.'''
    jobs, active, failed = list(jobs), {}, []
    while jobs or active:
        for g in range(GPUS):
            if g not in active and jobs:
                job = jobs.pop(0); log = open(f"{OUT}/{'_'.join(map(str, job[:2]))}.log", "w")
                active[g] = (job, log, subprocess.Popen([sys.executable, "train.py", *map(str, job)], env={**os.environ, "CUDA_VISIBLE_DEVICES": str(g)}, stdout=log, stderr=subprocess.STDOUT))
        time.sleep(5)
        for g, (job, log, p) in list(active.items()):
            if p.poll() is not None:
                log.close(); lines = open(log.name).read().strip().splitlines(); del active[g]
                print(f"{(time.time() - START) / 60:.0f} min", *job[:2], "finished" if p.returncode == 0 else "FAILED")
                print("\\n".join(lines[-1:] if p.returncode == 0 else lines[-15:]), flush=True)
                if p.returncode: failed.append(job)
    return failed

run("prepare", "--csv", CSV, "--votes", VOTES)
"""),
md("## Seven teachers"),
py("""
from train import TEACHERS, STUDENTS
if QUICK:
    # GPU 1 teaches the deep student from the labels alone, for the whole time.
    # GPU 0 trains one strong teacher, then the wide student learns from its opinion. The better student wins.
    env = lambda g: {**os.environ, "CUDA_VISIBLE_DEVICES": str(g)}; last = GPUS - 1
    deep = subprocess.Popen([sys.executable, "train.py", "student", "deep", "--way", "labels", "--minutes", "21"], env=env(last), stdout=open(f"{OUT}/deep.log", "w"), stderr=subprocess.STDOUT)
    run("teacher", "convnext_tiny", "--minutes", 7.5); run("blend"); run("soften")
    run("student", "wide", "--way", "soft", "--minutes", max(5, 22.5 - (time.time() - START) / 60))
    print("deep student finished with code", deep.wait()); print(open(f"{OUT}/deep.log").read()[-1500:])
else:
    side_by_side([("teacher", n, "--minutes", 75) for n in TEACHERS])
    run("blend")
"""),
md("## The student\n\nTwo shapes are trained and the better one is kept. The number of rounds adapts to the time left."),
py("""
if not QUICK:
  left = HOURS * 60 - (time.time() - START) / 60 - 20
  each = min(260, left if GPUS > 1 else left / 2)
  print(f"{each:.0f} minutes for each student")
  side_by_side([("student", k, "--minutes", each) for k in STUDENTS])
"""),
md("## Result"),
py("""
run("finish")
r = json.load(open(f"{OUT}/result.json"))
import pandas as pd
rows = {**r["teachers"], "group": r["val"]["group"], **{f"student {k}": r["val"][k] for k in STUDENTS if k in r["val"]}}
pd.DataFrame(rows).T[["score", "fer2013", "ferplus", "balanced", "webcam"]].astype(float).style.format("{:.1%}").set_caption("PublicTest, used for the choices")
"""),
py("""
pd.DataFrame(r["test"]).T[["fer2013", "ferplus", "balanced", "webcam"]].astype(float).style.format("{:.1%}").set_caption("PrivateTest, never used before")
"""),
py("""
import shutil
keep = "/kaggle/working/moodlens-model"; shutil.rmtree(keep, ignore_errors=True); shutil.copytree(f"{OUT}/model", keep)
for f in ["result.json", "test_answers.npz", "moodlens_v2.keras", f"student_{r['student']}.pt", *[os.path.basename(p) for p in glob.glob(f"{OUT}/*.json") + glob.glob(f"{OUT}/*.log")]]:
    if os.path.exists(f"{OUT}/{f}"): shutil.copy(f"{OUT}/{f}", keep)
shutil.make_archive(keep, "zip", keep); print("Download moodlens-model.zip from the Output tab")
"""),
]
book = {"cells": cells, "metadata": {"kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"}, "language_info": {"name": "python"}, "accelerator": "GPU"}, "nbformat": 4, "nbformat_minor": 5}
for i, c in enumerate(cells): c["id"] = f"cell-{i}"
json.dump(book, open(os.path.join(ROOT, "MoodLens_Training_v2.ipynb"), "w", encoding="utf8", newline="\n"), indent=1, ensure_ascii=False)
print("notebook built,", len(cells), "cells")
