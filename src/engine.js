/* Runs the exported networks. A network is a list of layers (.json) plus 16-bit weights (.bin). */
import * as tf from "@tensorflow/tfjs-core";

/** 16-bit floats back to the 32-bit floats the maths needs. */
export function halfToFloat(half) {
  const out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i], e = (h >> 10) & 31, f = h & 1023;
    const v = e === 0 ? f * 2 ** -24 : e === 31 ? (f ? NaN : Infinity) : (1 + f / 1024) * 2 ** (e - 15);
    out[i] = h & 0x8000 ? -v : v;
  }
  return out;
}

export class Network {
  constructor(graph, buffer) {
    this.graph = graph;
    const all = halfToFloat(new Uint16Array(buffer));
    this.w = graph.weights.map(({ shape, at }) => tf.tensor(all.slice(at, at + shape.reduce((a, b) => a * b, 1)), shape));
  }

  /** Takes the input values, gives one Float32Array per output. */
  run(values) {
    const outs = tf.tidy(() => {
      const t = { x: tf.tensor(values, this.graph.input) };
      for (const o of this.graph.ops) t[o.out] = this.layer(o, o.in.map((n) => t[n]));
      return this.graph.outputs.map((n) => t[n]);
    });
    const data = outs.map((t) => t.dataSync());
    tf.dispose(outs);
    return data;
  }

  layer(o, [a, b]) {
    const w = this.w;
    switch (o.op) {
      case "conv":
        return tf.fused.conv2d({ x: a, filter: w[o.filter], bias: w[o.bias], strides: o.stride, pad: o.pad, activation: o.act || "linear" });
      case "depthwise":
        return tf.fused.depthwiseConv2d({ x: a, filter: w[o.filter], bias: w[o.bias], strides: o.stride, pad: o.pad, activation: o.act || "linear" });
      case "dense": {
        const soft = o.act === "softmax";
        const y = tf.fused.matMul({ a, b: w[o.filter], bias: w[o.bias], activation: soft ? "linear" : o.act });
        return soft ? tf.softmax(y) : y;
      }
      case "scale": return tf.add(tf.mul(a, w[o.mul]), w[o.add]);
      case "maxpool": return tf.maxPool(a, o.size, o.stride, o.pad);
      case "flatten": return tf.reshape(a, [a.shape[0], -1]);
      case "mean": return tf.mean(a, [1, 2]);
      case "relu": return tf.relu(a);
      case "add": return tf.add(a, b);
      case "pad": return tf.pad(a, o.paddings);
      case "reshape": return tf.reshape(a, o.shape);
      case "concat": return tf.concat([a, b], o.axis);
      default: throw new Error(`Unknown layer ${o.op}`);
    }
  }
}
