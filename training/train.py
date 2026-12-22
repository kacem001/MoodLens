"""Trains the MoodLens emotion model.

Seven different teachers learn first. The best mix of them then teaches a small student
that is fast enough for a live camera on a phone. Every choice is made on PublicTest.
PrivateTest is only looked at once, at the very end.

    python train.py prepare --csv fer2013.csv --votes fer2013new.csv
    python train.py teacher convnext_tiny
    python train.py blend
    python train.py student small
    python train.py finish

MoodLens_Training_v2.ipynb runs all of this on Kaggle.
"""
import argparse, copy, csv, hashlib, json, math, os, random, time
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision.models as tv

NAMES = ["angry", "disgust", "fear", "happy", "sad", "surprise", "neutral"]
# FER+ columns, in the order of NAMES (contempt, unknown and "not a face" are left out)
FERPLUS = ["anger", "disgust", "fear", "happiness", "sadness", "surprise", "neutral"]
OUT = os.environ.get("OUT", "runs")
SMOKE = os.environ.get("SMOKE") == "1"  # a few pictures and one epoch, to test the code
DEV = "cuda" if torch.cuda.is_available() else "cpu"
AMP = DEV == "cuda"
torch.backends.cudnn.benchmark = True
FERPLUS_SHARE = 0.6  # the rest of each target is the original FER2013 label


def seed(n):
    random.seed(n); np.random.seed(n); torch.manual_seed(n); torch.cuda.manual_seed_all(n)


def path(*p):
    os.makedirs(OUT, exist_ok=True)
    return os.path.join(OUT, *p)


# ---------- data ----------
def prepare(csv_file, votes_file):
    csv.field_size_limit(10**9)
    X, Y, U = [], [], []
    with open(csv_file, newline="") as f:
        for row in csv.DictReader(f):
            row = {k.strip().lower(): v for k, v in row.items()}
            X.append(np.array(row["pixels"].split(), dtype=np.uint8)); Y.append(int(row["emotion"]))
            U.append({"Training": 0, "PublicTest": 1, "PrivateTest": 2}[row["usage"].strip()])
    X, Y, U = np.stack(X), np.array(Y), np.array(U)
    with open(votes_file, newline="") as f:
        rows = list(csv.DictReader(f))
    if len(rows) != len(X):
        raise SystemExit(f"FER+ has {len(rows)} rows and FER2013 has {len(X)}: they do not match")
    if [r["Usage"].strip() for r in rows] != [["Training", "PublicTest", "PrivateTest"][u] for u in U]:
        raise SystemExit("FER+ and FER2013 are not in the same order")
    V = np.array([[float(r[c]) for c in FERPLUS] for r in rows], dtype=np.float32)
    not_face = np.array([float(r["NF"]) for r in rows])
    V[V <= 1] = 0  # a single vote out of ten is noise, as in the FER+ paper
    total = V.sum(1)
    agree = (V.argmax(1) == Y)[total > 0].mean()
    print(f"FER+ and FER2013 agree on {agree:.1%} of the pictures")
    if agree < 0.5:
        raise SystemExit("The two label files do not describe the same pictures")
    one = np.eye(7, dtype=np.float32)[Y]
    plus = np.where(total[:, None] > 0, V / np.maximum(total, 1)[:, None], one)
    T = FERPLUS_SHARE * plus + (1 - FERPLUS_SHARE) * one

    # Keep out of training: copies of test pictures, repeated pictures, empty pictures, pictures without a face
    keep = U == 0
    keep &= X.std(1) >= 3
    keep &= not_face < 5
    tr = np.where(U == 0)[0]
    seen, copies = {}, 0
    for i in tr:
        k = X[i].tobytes()
        if k in seen: keep[i] = False; copies += 1
        seen[k] = i
    small = X.reshape(-1, 12, 4, 12, 4).mean((2, 4)).reshape(len(X), -1).astype(np.float32)
    def unit(a): a = a - a.mean(1, keepdims=True); return a / (np.linalg.norm(a, axis=1, keepdims=True) + 1e-6)
    small = unit(small); leaked = set()
    for part in np.array_split(np.where(U > 0)[0], 14):
        a, b = np.where(small[part] @ small[tr].T > 0.96)
        for j in range(0, len(a), 20000):
            q, r = part[a[j:j + 20000]], tr[b[j:j + 20000]]
            same = (unit(X[q].astype(np.float32)) * unit(X[r].astype(np.float32))).sum(1) > 0.97
            leaked |= set(r[same].tolist())
    keep[list(leaked)] = False
    print(f"training: {len(tr)} pictures, {copies} repeated, {len(leaked)} also in a test set, {keep.sum()} kept")
    np.savez(path("data.npz"), X=X, Y=Y, U=U, T=T.astype(np.float32), P=plus.argmax(1), voted=total > 0, keep=keep)


class Data:
    def __init__(self):
        d = np.load(path("data.npz"))
        X = torch.from_numpy(d["X"]).view(-1, 1, 48, 48)
        def part(m):
            i = np.where(m)[0]
            if SMOKE: i = i[:: max(1, len(i) // 192)][:192]
            return {"x": X[i].to(DEV), "t": torch.from_numpy(d["T"][i]).to(DEV), "y": d["Y"][i], "p": d["P"][i], "voted": d["voted"][i]}
        self.train, self.val = part(d["keep"]), part(d["U"] == 1)
        self.part_test = lambda: part(d["U"] == 2)
        n = np.bincount(self.train["t"].argmax(1).cpu().numpy(), minlength=7).clip(1)
        self.weight = torch.tensor((n.max() / n) ** 0.35, dtype=torch.float32, device=DEV)[self.train["t"].argmax(1)]

    def batches(self, size):
        """One epoch. Rare emotions come back a little more often."""
        n = len(self.train["x"]); order = torch.multinomial(self.weight, n, replacement=True)
        for i in range(0, n - size + 1, size):
            j = order[i:i + size]
            yield self.train["x"][j].float() / 255, self.train["t"][j]


def rand(b, lo, hi): return torch.empty(b, 1, 1, 1, device=DEV).uniform_(lo, hi)
def maybe(b, p): return (torch.rand(b, 1, 1, 1, device=DEV) < p).float()


def blur(x, sigma):
    k = torch.arange(-4, 5, device=x.device).float().view(1, -1)
    k = torch.exp(-k**2 / (2 * sigma.view(-1, 1) ** 2)); k = k / k.sum(1, keepdim=True); b = len(x)
    y = F.pad(x, (4, 4, 4, 4), mode="replicate").transpose(0, 1)
    y = F.conv2d(F.conv2d(y, k.view(b, 1, 1, 9), groups=b), k.view(b, 1, 9, 1), groups=b)
    return y.transpose(0, 1)


def move(x, angle, scale, stretch, tx, ty):
    c, s = torch.cos(angle), torch.sin(angle); sx, sy = 1 / (scale * stretch), stretch / scale
    m = torch.cat([torch.cat([c * sx, -s * sx, tx], 3), torch.cat([s * sy, c * sy, ty], 3)], 2).view(-1, 2, 3)
    return F.grid_sample(x, F.affine_grid(m, x.shape, align_corners=False), mode="bicubic", padding_mode="border", align_corners=False)


def augment(x):
    """What a webcam does to a face: soft focus, bad light, noise, a face off centre, a hand in the way."""
    b = len(x); s = torch.where(torch.rand(b, 1, 1, 1, device=DEV) < 0.35, 0.35, 1.0)  # a third stays nearly clean
    x = torch.where(torch.rand(b, 1, 1, 1, device=DEV) < 0.5, x.flip(3), x)
    on = maybe(b, 0.4 * s); x = on * blur(x, rand(b, 0.4, 1.5)) + (1 - on) * x
    x = move(x, rand(b, -0.3, 0.3) * s, torch.exp(rand(b, -0.2, 0.2) * s), torch.exp(rand(b, -0.07, 0.07) * s), rand(b, -0.16, 0.16) * s, rand(b, -0.16, 0.16) * s)
    on = maybe(b, 0.8); mid = x.mean((2, 3), keepdim=True)
    x = on * ((x - mid) * torch.exp(rand(b, -0.8, 0.35) * s) + mid + rand(b, -0.25, 0.25) * s) + (1 - on) * x
    x = x.clamp(1e-4, 1) ** torch.exp(rand(b, -0.4, 0.4) * s)
    ramp = torch.linspace(-1, 1, 48, device=DEV); a = rand(b, 0, 2 * math.pi)
    x = x * (1 + maybe(b, 0.3) * rand(b, 0, 0.5) * s * (ramp.view(1, 1, 1, -1) * torch.cos(a) + ramp.view(1, 1, -1, 1) * torch.sin(a)))
    x = x + maybe(b, 0.3) * rand(b, 0, 0.045) * s * torch.randn_like(x)
    h, w, cy, cx = rand(b, 4, 12), rand(b, 4, 12), rand(b, 0, 48), rand(b, 0, 48); g = torch.arange(48, device=DEV).float()
    hole = ((g.view(1, 1, -1, 1) - cy).abs() < h) & ((g.view(1, 1, 1, -1) - cx).abs() < w) & (torch.rand(b, 1, 1, 1, device=DEV) < 0.25 * s)
    return torch.where(hole, rand(b, 0, 1), x).clamp(0, 1)


def webcam(x):
    """The same fixed set of defects for every model, to compare them fairly."""
    state = torch.random.get_rng_state(); torch.manual_seed(7); b = len(x)
    r = lambda lo, hi: (torch.rand(b, 1, 1, 1) * (hi - lo) + lo).to(x.device); noise = torch.randn(x.shape).to(x.device)
    x = blur(x, r(0.6, 1.2)); x = move(x, r(-0.2, 0.2), r(0.88, 1.14), r(1, 1), r(-0.1, 0.1), r(-0.1, 0.1))
    x = ((x - 0.5) * r(0.5, 1) + r(0.35, 0.6) + noise * 0.02).clamp(0, 1)
    torch.random.set_rng_state(state); return x


# ---------- networks ----------
class Pretrained(nn.Module):
    """An ImageNet network that sees the 48 x 48 face enlarged."""
    def __init__(self, name, size, load=True, drop=0.2):
        super().__init__()
        self.size = 64 if SMOKE else size
        kw = {"stochastic_depth_prob": drop} if name.startswith(("convnext", "efficientnet")) else {}
        self.net = getattr(tv, name)(weights="IMAGENET1K_V1" if load and not SMOKE else None, **kw)
        if name.startswith(("convnext", "efficientnet")): self.net.classifier[-1] = nn.Linear(self.net.classifier[-1].in_features, 7)
        elif name.startswith("swin"): self.net.head = nn.Linear(self.net.head.in_features, 7)
        else: self.net.fc = nn.Linear(self.net.fc.in_features, 7)

    def forward(self, x):
        x = F.interpolate(x, size=self.size, mode="bicubic", align_corners=False)
        return self.net(((x - 0.449) / 0.226).expand(-1, 3, -1, -1))


class Wide(nn.Module):
    """A wide residual network with attention, trained from nothing at the real 48 x 48 size."""
    class Block(nn.Module):
        def __init__(self, i, o, s):
            super().__init__()
            self.a = nn.Sequential(nn.BatchNorm2d(i), nn.ReLU(), nn.Conv2d(i, o, 3, s, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(), nn.Dropout2d(0.1), nn.Conv2d(o, o, 3, 1, 1, bias=False))
            self.se = nn.Sequential(nn.AdaptiveAvgPool2d(1), nn.Conv2d(o, o // 8, 1), nn.ReLU(), nn.Conv2d(o // 8, o, 1), nn.Sigmoid())
            self.skip = nn.Identity() if i == o and s == 1 else nn.Sequential(nn.AvgPool2d(s) if s > 1 else nn.Identity(), nn.Conv2d(i, o, 1, bias=False))
        def forward(self, x): y = self.a(x); return self.skip(x) + y * self.se(y)

    def __init__(self, widths=(64, 128, 256, 512), depths=(2, 3, 3, 2)):
        super().__init__()
        if SMOKE: widths = (16, 16, 32, 32)
        L, i = [nn.Conv2d(1, widths[0], 3, 1, 1, bias=False)], widths[0]
        for k, (o, d) in enumerate(zip(widths, depths)):
            for j in range(d): L.append(self.Block(i, o, 2 if j == 0 and k else 1)); i = o
        self.net = nn.Sequential(*L, nn.BatchNorm2d(i), nn.ReLU(), nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Dropout(0.3), nn.Linear(i, 7))
        for m in self.modules():
            if isinstance(m, nn.Conv2d): nn.init.kaiming_normal_(m.weight, mode="fan_out", nonlinearity="relu")

    def forward(self, x): return self.net((x - 0.5) / 0.25)


class Rep(nn.Module):
    """Learns with four parallel paths, then folds them into one plain convolution for the browser."""
    def __init__(self, i, o, s):
        super().__init__()
        self.s = s
        self.big = nn.ModuleList([nn.Sequential(nn.Conv2d(i, o, 3, s, 0, bias=False), nn.BatchNorm2d(o)) for _ in range(2)])
        self.one = nn.Sequential(nn.Conv2d(i, o, 1, s, 0, bias=False), nn.BatchNorm2d(o))
        self.same = nn.BatchNorm2d(i) if i == o and s == 1 else None

    def forward(self, x):
        # The same padding as TensorFlow: one pixel all round, or only right and below when the size is halved
        p = F.pad(x, (0, 1, 0, 1) if self.s == 2 else (1, 1, 1, 1))
        y = sum(m(p) for m in self.big) + self.one(x[:, :, 1:, 1:] if self.s == 2 else x)
        return F.relu(y if self.same is None else y + self.same(x))

    def fold(self):
        def with_bn(k, bn):
            f = (bn.weight / (bn.running_var + bn.eps).sqrt()); return k * f.view(-1, 1, 1, 1), bn.bias - bn.running_mean * f
        parts = [with_bn(m[0].weight, m[1]) for m in self.big] + [with_bn(F.pad(self.one[0].weight, (1, 1, 1, 1)), self.one[1])]
        if self.same is not None:
            n = self.same.num_features; k = torch.zeros(n, n, 3, 3, device=self.same.weight.device); k[range(n), range(n), 1, 1] = 1
            parts.append(with_bn(k, self.same))
        return sum(p[0] for p in parts), sum(p[1] for p in parts)


STUDENTS = {"deep": ([32, 64, 128, 256], [2, 4, 4, 4]), "wide": ([48, 80, 160, 320], [1, 3, 4, 2])}


class Student(nn.Module):
    def __init__(self, kind):
        super().__init__()
        L, i = [], 1
        for k, (o, d) in enumerate(zip(*STUDENTS[kind])):
            for j in range(d): L.append(Rep(i, o, 2 if j == 0 and k else 1)); i = o
        self.body, self.drop, self.head = nn.Sequential(*L), nn.Dropout(0.1), nn.Linear(i, 7)

    def forward(self, x): return self.head(self.drop(self.body(x).mean((2, 3))))


# name: (build, epochs, batch, learning rate, seed)
TEACHERS = {
    "wide_a": (lambda load: Wide(), 120, 128, 0.1, 1),
    "wide_b": (lambda load: Wide((80, 160, 320, 448), (2, 2, 3, 2)), 120, 128, 0.1, 2),
    "convnext_small": (lambda load: Pretrained("convnext_small", 128, load, 0.3), 22, 64, 1.5e-4, 3),
    "swin_t": (lambda load: Pretrained("swin_t", 128, load), 28, 64, 1.5e-4, 4),
    "convnext_tiny": (lambda load: Pretrained("convnext_tiny", 128, load), 28, 64, 2e-4, 5),
    "efficientnet_v2_s": (lambda load: Pretrained("efficientnet_v2_s", 128, load), 30, 64, 3e-4, 6),
    "regnet_y_3_2gf": (lambda load: Pretrained("regnet_y_3_2gf", 128, load), 28, 64, 2e-4, 7),
}


# ---------- measuring ----------
@torch.no_grad()
def predict(model, x, change=None):
    """Average of the face and its mirror image, the way the site reads a face."""
    model.eval(); out = []
    x = x.float() / 255
    if change: x = change(x)
    for b in x.split(256):
        with torch.autocast(DEV, enabled=AMP):
            out.append((torch.softmax(model(b).float(), 1) + torch.softmax(model(b.flip(3)).float(), 1)) / 2)
    return torch.cat(out).cpu().numpy()


def measure(p, webcam_p, d):
    """The score used for every choice: original labels, FER+ labels, equal weight per emotion, and webcam defects."""
    q, y = p.argmax(1), d["y"]
    r = {"fer2013": (q == y).mean(), "ferplus": (q == d["p"])[d["voted"]].mean(),
         "balanced": np.mean([(q[y == c] == c).mean() for c in range(7) if (y == c).any()]), "webcam": (webcam_p.argmax(1) == y).mean()}
    r["score"] = np.mean(list(r.values()))
    return {k: round(float(v), 4) for k, v in r.items()}


def soft_loss(out, target): return -(target * F.log_softmax(out.float(), 1)).sum(1).mean()


class Average:
    """A running average of the weights, steadier than the last step."""
    def __init__(self, model, decay): self.m, self.decay, self.n = copy.deepcopy(model).eval().requires_grad_(False), decay, 0
    @torch.no_grad()
    def update(self, model):
        self.n += 1; d = min(self.decay, (1 + self.n) / (10 + self.n))
        for a, b in zip(self.m.state_dict().values(), model.state_dict().values()):
            if a.dtype.is_floating_point: a.lerp_(b.detach(), 1 - d)
            else: a.copy_(b)


def fit(name, model, data, epochs, batch, lr, sgd, step_loss, minutes):
    if SMOKE: epochs, batch = 2, 32
    model.to(DEV); avg = Average(model, 0.999)
    decay = [p for p in model.parameters() if p.ndim > 1]; rest = [p for p in model.parameters() if p.ndim <= 1]
    if sgd: opt = torch.optim.SGD([{"params": decay, "weight_decay": 5e-4}, {"params": rest, "weight_decay": 0}], lr=lr, momentum=0.9, nesterov=True)
    else: opt = torch.optim.AdamW([{"params": decay, "weight_decay": 0.05}, {"params": rest, "weight_decay": 0}], lr=lr)
    scaler = torch.amp.GradScaler(DEV, enabled=AMP); best, log, start = -1, [], time.time(); epoch = 0
    steps = len(data.train["x"]) // batch
    while epoch < epochs:
        model.train(); losses = []; began = time.time()
        for i, (x, t) in enumerate(data.batches(batch)):
            at = (epoch + i / steps) / epochs; warm = min(1, (epoch * steps + i + 1) / (steps * min(3, epochs / 4)))
            for g in opt.param_groups: g["lr"] = lr * warm * (0.01 + 0.99 * (1 + math.cos(math.pi * at)) / 2)
            opt.zero_grad(set_to_none=True)
            with torch.autocast(DEV, enabled=AMP): loss = step_loss(model, x, t)
            scaler.scale(loss).backward(); scaler.unscale_(opt)
            nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            scaler.step(opt); scaler.update(); avg.update(model); losses.append(loss.detach())
        took = time.time() - began
        if epoch == 1:  # the first round is slow, so time the second one, then plan rounds that fit in the minutes given
            left = minutes * 60 - (time.time() - start); epochs = max(3, min(epochs, 2 + int(left / (took * 1.12))))
        if epoch % 5 == 4 or epoch >= epochs * 0.6 or epoch == epochs - 1:
            r = measure(predict(avg.m, data.val["x"]), predict(avg.m, data.val["x"], webcam), data.val)
            log.append({"epoch": epoch + 1, "loss": round(torch.stack(losses).mean().item(), 4), **r})
            print(f"{name} {epoch + 1}/{epochs} {took:.0f}s", log[-1], flush=True)
            if r["score"] > best: best = r["score"]; torch.save(avg.m.state_dict(), path(f"{name}.pt")); kept = log[-1]
        epoch += 1
    json.dump({"name": name, "best": kept, "log": log, "minutes": round((time.time() - start) / 60, 1)}, open(path(f"{name}.json"), "w"))
    return kept


def mix(x, t, p, alpha=0.3):
    if random.random() > p: return x, t
    lam, j = np.random.beta(alpha, alpha), torch.randperm(len(x), device=x.device)
    return lam * x + (1 - lam) * x[j], lam * t + (1 - lam) * t[j]


def teacher(name, minutes):
    build, epochs, batch, lr, n = TEACHERS[name]; seed(n); data = Data()
    def step(model, x, t): x, t = mix(augment(x), t, 0.5); return soft_loss(model(x), t)
    print(name, "best", fit(name, build(True), data, epochs, batch, lr, name.startswith("wide"), step, minutes))


def load_teacher(name):
    m = TEACHERS[name][0](False); m.load_state_dict(torch.load(path(f"{name}.pt"), map_location="cpu")); return m.to(DEV).eval().requires_grad_(False)


def blend(most=6):
    """Adds teachers one by one, as long as the group gets better on PublicTest."""
    data, P = Data(), {}
    for n in TEACHERS:
        if os.path.exists(path(f"{n}.pt")): m = load_teacher(n); P[n] = (predict(m, data.val["x"]), predict(m, data.val["x"], webcam)); del m
    if not P: raise SystemExit("No teacher finished")
    chosen, best = [], None
    while len(chosen) < most:
        r = {n: measure(*(sum(P[c][k] for c in chosen + [n]) / (len(chosen) + 1) for k in (0, 1)), data.val) for n in P}
        n = max(r, key=lambda k: r[k]["score"])
        if best and r[n]["score"] <= best["score"] + 0.0003: break
        chosen.append(n); best = r[n]
    weights = {n: chosen.count(n) / len(chosen) for n in dict.fromkeys(chosen)}
    json.dump({"weights": weights, "val": best}, open(path("blend.json"), "w")); print("group", weights, best)


@torch.no_grad()
def soften(views=6):
    """The group's opinion on every training picture, averaged over several damaged copies, stored once."""
    data = Data(); x = data.train["x"].float() / 255; total = 0
    for n, w in json.load(open(path("blend.json")))["weights"].items():
        m = load_teacher(n)
        for _ in range(views):
            parts = []
            for b in x.split(256):
                with torch.autocast(DEV, enabled=AMP): parts.append(torch.softmax(m(augment(b)).float(), 1))
            total = total + w * torch.cat(parts) / views
    torch.save(total.cpu(), path("soft.pt")); print("soft labels", tuple(total.shape))


def student(kind, minutes, heat=2.0, way="live"):
    """way: live (teachers look at every picture again), soft (their stored opinion), labels (no teacher)."""
    seed(11 + list(STUDENTS).index(kind)); data = Data()
    if way != "live":
        if way == "soft": data.train["t"] = 0.6 * torch.load(path("soft.pt")).to(DEV) + 0.4 * data.train["t"]
        def step(model, x, t): x, t = mix(augment(x), t, 0.35, 0.2); return soft_loss(model(x), t)
        print(kind, way, "best", fit(f"student_{kind}", Student(kind), data, 150, 256, 0.15, True, step, minutes)); return
    group = [(load_teacher(n), w) for n, w in json.load(open(path("blend.json")))["weights"].items()]
    def step(model, x, t):
        # Teachers and student look at exactly the same damaged picture
        x, t = mix(augment(x), t, 0.6, 0.8)
        with torch.no_grad(): target = sum(w * torch.softmax(m(x).float() / heat, 1) for m, w in group)
        out = model(x)
        return 0.85 * heat**2 * (soft_loss(out / heat, target) + (target * target.clamp_min(1e-8).log()).sum(1).mean()) + 0.15 * soft_loss(out, t)
    print(kind, "best", fit(f"student_{kind}", Student(kind), data, 200, 128, 0.1, True, step, minutes))


# ---------- result ----------
@torch.no_grad()
def fold(kind):
    """The student as a list of plain layers, in TensorFlow order (height, width, in, out)."""
    m = Student(kind); m.load_state_dict(torch.load(path(f"student_{kind}.pt"), map_location="cpu")); m.eval()
    layers = [{"stride": b.s, "k": b.fold()} for b in m.body]
    return m, layers


@torch.no_grad()
def run_folded(layers, head, x):
    for l in layers:
        x = F.pad(x, (0, 1, 0, 1) if l["stride"] == 2 else (1, 1, 1, 1)); x = F.relu(F.conv2d(x, l["k"][0], l["k"][1], l["stride"]))
    return x.mean((2, 3)) @ head[0].T + head[1]


def export(layers, head, folder):
    """Writes the two files that public/model needs."""
    chunks, shapes, at, ops, last = [], [], 0, [], "x"
    def put(a):
        nonlocal at
        a = a.detach().cpu().numpy().astype("<f2"); shapes.append({"shape": list(a.shape), "at": at}); chunks.append(np.ascontiguousarray(a).tobytes()); at += a.size
        return len(shapes) - 1
    for i, l in enumerate(layers):
        ops.append({"op": "conv", "out": f"c{i}", "in": [last], "filter": put(l["k"][0].permute(2, 3, 1, 0)), "bias": put(l["k"][1]), "stride": l["stride"], "pad": "same", "act": "relu"}); last = f"c{i}"
    ops.append({"op": "mean", "out": "m", "in": [last]})
    ops.append({"op": "dense", "out": "y", "in": ["m"], "filter": put(head[0].T), "bias": put(head[1]), "act": "softmax"})
    data = b"".join(chunks); sha = hashlib.sha256(data).hexdigest(); file = f"emotion.{sha[:8]}.bin"
    os.makedirs(folder, exist_ok=True)
    open(os.path.join(folder, file), "wb").write(data)
    json.dump({"file": file, "sha256": sha, "input": [1, 48, 48, 1], "outputs": ["y"], "weights": shapes, "ops": ops}, open(os.path.join(folder, "emotion.json"), "w"), separators=(",", ":"))
    print("browser model", file, f"{len(data) / 1e6:.2f} MB")


def to_keras(layers, head, file, x, want):
    import keras
    inp = h = keras.Input((48, 48, 1))
    for l in layers: h = keras.layers.Conv2D(l["k"][0].shape[0], 3, l["stride"], "same", activation="relu")(h)
    out = keras.layers.Dense(7, activation="softmax")(keras.layers.GlobalAveragePooling2D()(h)); m = keras.Model(inp, out, name="moodlens")
    W = []
    for l in layers: W += [l["k"][0].permute(2, 3, 1, 0).numpy(), l["k"][1].numpy()]
    m.set_weights(W + [head[0].T.numpy(), head[1].numpy()])
    gap = float(np.abs(np.asarray(m.predict(x.permute(0, 2, 3, 1).numpy(), verbose=0)) - want).max()); m.save(file); print("Keras copy saved, largest difference", gap)
    if gap > 1e-3: raise RuntimeError("the Keras copy gives other answers")


def finish():
    data = Data(); runs = {k: json.load(open(path(f"student_{k}.json")))["best"] for k in STUDENTS if os.path.exists(path(f"student_{k}.json"))}
    kind = max(runs, key=lambda k: runs[k]["score"]); m, layers = fold(kind); head = (m.head.weight.detach(), m.head.bias.detach())
    x = data.val["x"][:64].float().cpu() / 255
    with torch.no_grad(): gap = (torch.softmax(m(x), 1) - torch.softmax(run_folded(layers, head, x), 1)).abs().max().item()
    print("student", kind, runs[kind], "folded, largest difference", gap)
    if gap > 1e-3: raise SystemExit("folding changed the answers")

    # Make "80% sure" mean right about 80% of the time, measured on PublicTest
    with torch.no_grad(): logits = torch.cat([run_folded(layers, head, b.float().cpu() / 255) for b in data.val["x"].split(256)])
    t = data.val["t"].cpu(); heats = np.exp(np.linspace(-1.2, 1.2, 97)); heat = float(min(heats, key=lambda h: soft_loss(logits / h, t).item()))
    head = (head[0] / heat, head[1] / heat); print("confidence divided by", round(heat, 3))
    # Rare emotions are underrated because training shows few of them (disgust 1%, neutral 27%). Undo half of that lean.
    lean = 0.5 * data.train["t"].float().mean(0).cpu().log(); head = (head[0], head[1] - lean + lean.mean()); m.head.weight.data, m.head.bias.data = head
    export(layers, head, path("model"))

    # The only look at PrivateTest
    test = data.part_test(); group = json.load(open(path("blend.json"))); p = q = 0
    for n, w in group["weights"].items(): g = load_teacher(n); p = p + w * predict(g, test["x"]); q = q + w * predict(g, test["x"], webcam); del g
    m.to(DEV); sp, sq = predict(m, test["x"]), predict(m, test["x"], webcam)
    result = {"student": kind, "heat": heat, "val": {"group": group["val"], **runs}, "test": {"group": measure(p, q, test), "student": measure(sp, sq, test)},
              "teachers": {n: json.load(open(path(f"{n}.json")))["best"] for n in TEACHERS if os.path.exists(path(f"{n}.json"))}, "group": group["weights"]}
    json.dump(result, open(path("result.json"), "w"), indent=1); np.savez(path("test_answers.npz"), group=p, student=sp)
    print(json.dumps(result["test"], indent=1))
    try:
        with torch.no_grad(): want = torch.softmax(run_folded(layers, head, x), 1).numpy()
        to_keras(layers, head, path("moodlens_v2.keras"), x, want)
    except Exception as e: print("No Keras copy:", repr(e))


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("what", choices=["prepare", "teacher", "blend", "soften", "student", "finish"]); a.add_argument("name", nargs="?")
    a.add_argument("--csv"); a.add_argument("--votes"); a.add_argument("--minutes", type=float, default=70); a.add_argument("--way", default="live"); a = a.parse_args()
    if a.what == "prepare": prepare(a.csv, a.votes)
    elif a.what == "teacher": teacher(a.name, a.minutes)
    elif a.what == "student": student(a.name, a.minutes, way=a.way)
    else: {"blend": blend, "soften": soften, "finish": finish}[a.what]()
