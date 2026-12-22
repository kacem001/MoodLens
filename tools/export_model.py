"""Turn best_cnn_model.keras and the face detector into the files the website loads.

    python tools/export_model.py best_cnn_model.keras face_detection_short_range.tflite public/model

Needs: h5py, numpy, tflite. Each network becomes a .json graph (a list of layers)
and a .bin file with its weights as 16-bit floats, half the size of the original
with no measurable loss of accuracy. src/engine.js runs both.
The .tflite file ships inside the npm package @mediapipe/face_detection (Apache 2.0).
"""
import hashlib, io, json, os, sys, zipfile
import numpy as np


class Writer:
    def __init__(self, inputs):
        self.ops, self.weights, self.chunks, self.size, self.input = [], [], [], 0, inputs

    def weight(self, array):
        array = np.asarray(array, dtype=np.float32)
        half = array.astype("<f2")
        self.weights.append({"shape": list(array.shape), "at": self.size})
        self.chunks.append(half.tobytes())
        self.size += half.size
        return len(self.weights) - 1

    def op(self, kind, out, inputs, **more):
        self.ops.append({"op": kind, "out": out, "in": inputs, **more})

    def save(self, folder, name, outputs):
        data = b"".join(self.chunks)
        digest = hashlib.sha256(data).hexdigest()
        file = f"{name}.{digest[:8]}.bin"
        with open(os.path.join(folder, file), "wb") as f:
            f.write(data)
        graph = {"file": file, "sha256": digest, "input": self.input, "outputs": outputs, "weights": self.weights, "ops": self.ops}
        with open(os.path.join(folder, f"{name}.json"), "w") as f:
            json.dump(graph, f, separators=(",", ":"))
        print(f"{name}: {len(self.ops)} layers, {self.size:,} weights, {len(data) / 1e6:.2f} MB -> {file}")


def emotion(path, folder):
    import h5py
    with zipfile.ZipFile(path) as z:
        config = json.loads(z.read("config.json"))
        store = h5py.File(io.BytesIO(z.read("model.weights.h5")))["layers"]
    w, last, seen = Writer([1, 48, 48, 1]), "x", {}
    for n, layer in enumerate(config["config"]["layers"]):
        kind, c = layer["class_name"], layer["config"]
        base = {"Conv2D": "conv2d", "BatchNormalization": "batch_normalization", "Dense": "dense"}.get(kind)
        if base:
            i = seen.get(base, 0)
            seen[base] = i + 1
            v = store[base if i == 0 else f"{base}_{i}"]["vars"]
            v = [v[str(k)][()] for k in range(len(v))]
        out = f"t{n}"
        if kind == "Conv2D":
            w.op("conv", out, [last], filter=w.weight(v[0]), bias=w.weight(v[1]), stride=1, pad=c["padding"], act=c["activation"])
        elif kind == "BatchNormalization":
            scale = v[0] / np.sqrt(v[3] + c["epsilon"])
            w.op("scale", out, [last], mul=w.weight(scale), add=w.weight(v[1] - v[2] * scale))
        elif kind == "MaxPooling2D":
            w.op("maxpool", out, [last], size=c["pool_size"][0], stride=c["strides"][0], pad=c["padding"])
        elif kind == "Flatten":
            w.op("flatten", out, [last])
        elif kind == "Dense":
            w.op("dense", out, [last], filter=w.weight(v[0]), bias=w.weight(v[1]), act=c["activation"])
        elif kind in ("InputLayer", "Dropout"):
            continue
        else:
            raise SystemExit(f"Layer {kind} is not supported")
        last = out
    w.save(folder, "emotion", [last])


def face(path, folder):
    import tflite
    from tflite import BuiltinOperator as B
    model = tflite.Model.GetRootAsModel(open(path, "rb").read(), 0)
    g = model.Subgraphs(0)
    names = {v: k for k, v in vars(B).items() if isinstance(v, int)}
    types = {0: np.float32, 1: np.float16, 2: np.int32}
    const = {}
    for i in range(g.TensorsLength()):
        t = g.Tensors(i)
        raw = model.Buffers(t.Buffer()).DataAsNumpy()
        if not isinstance(raw, int) and raw is not None and len(raw):
            const[i] = np.frombuffer(raw.tobytes(), types[t.Type()]).reshape(t.ShapeAsNumpy())
    w = Writer([int(x) for x in g.Tensors(g.Inputs(0)).ShapeAsNumpy()])
    name = lambda i: "x" if i == g.Inputs(0) else f"t{i}"

    def options(op, cls):
        o = cls()
        o.Init(op.BuiltinOptions().Bytes, op.BuiltinOptions().Pos)
        return o

    pad = lambda o: "valid" if o.Padding() else "same"
    for i in range(g.OperatorsLength()):
        op = g.Operators(i)
        code = model.OperatorCodes(op.OpcodeIndex())
        kind = names[max(code.BuiltinCode(), code.DeprecatedBuiltinCode())]
        ins, out = [int(t) for t in op.InputsAsNumpy()], int(op.Outputs(0))
        if kind == "DEQUANTIZE":
            const[out] = const[ins[0]].astype(np.float32)
        elif kind == "CONV_2D":
            o = options(op, tflite.Conv2DOptions)
            assert o.FusedActivationFunction() == 0
            w.op("conv", name(out), [name(ins[0])], filter=w.weight(const[ins[1]].transpose(1, 2, 3, 0)), bias=w.weight(const[ins[2]]), stride=o.StrideH(), pad=pad(o))
        elif kind == "DEPTHWISE_CONV_2D":
            o = options(op, tflite.DepthwiseConv2DOptions)
            assert o.FusedActivationFunction() == 0
            w.op("depthwise", name(out), [name(ins[0])], filter=w.weight(const[ins[1]].transpose(1, 2, 3, 0)), bias=w.weight(const[ins[2]]), stride=o.StrideH(), pad=pad(o))
        elif kind == "RELU":
            w.op("relu", name(out), [name(ins[0])])
        elif kind == "ADD":
            w.op("add", name(out), [name(t) for t in ins])
        elif kind == "PAD":
            w.op("pad", name(out), [name(ins[0])], paddings=const[ins[1]].tolist())
        elif kind == "MAX_POOL_2D":
            o = options(op, tflite.Pool2DOptions)
            w.op("maxpool", name(out), [name(ins[0])], size=o.FilterHeight(), stride=o.StrideH(), pad=pad(o))
        elif kind == "RESHAPE":
            w.op("reshape", name(out), [name(ins[0])], shape=[int(x) for x in g.Tensors(out).ShapeAsNumpy()])
        elif kind == "CONCATENATION":
            w.op("concat", name(out), [name(t) for t in ins], axis=options(op, tflite.ConcatenationOptions).Axis())
        else:
            raise SystemExit(f"Layer {kind} is not supported")
    # relu directly after a conv is folded into it, and only when nothing else reads the conv
    uses = [i for o in w.ops for i in o["in"]]
    made, ops = {o["out"]: o for o in w.ops}, []
    for o in w.ops:
        src = made.get(o["in"][0])
        if o["op"] == "relu" and src and src["op"] in ("conv", "depthwise") and uses.count(src["out"]) == 1:
            src["out"], src["act"] = o["out"], "relu"
        else:
            ops.append(o)
    w.ops = ops
    w.save(folder, "face", [name(int(t)) for t in g.OutputsAsNumpy()])


if __name__ == "__main__":
    keras_file, tflite_file, folder = sys.argv[1:4]
    os.makedirs(folder, exist_ok=True)
    emotion(keras_file, folder)
    face(tflite_file, folder)
