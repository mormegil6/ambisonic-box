// A stand-in AudioContext that records the node graph HoastRotator builds, and
// an evaluator that turns the recorded graph into the matrix it implements.
// Only the node types the rotator uses are modelled: ChannelSplitter,
// ChannelMerger and Gain. Web Audio semantics used: connections into one input
// are summed; splitter output j carries input channel j; merger input i
// becomes output channel i; a gain node scales its mono input by gain.value.

let nextId = 0;

class MockNode {
    constructor(ctx, kind, nIn, nOut) {
        this.ctx = ctx; this.kind = kind; this.id = nextId++;
        this.numberOfInputs = nIn; this.numberOfOutputs = nOut;
        this.channelCount = 2; this.channelCountMode = 'max'; this.channelInterpretation = 'speakers';
    }
    connect(dest, output = 0, input = 0) {
        if (output >= this.numberOfOutputs) throw new Error(this.kind + ' has no output ' + output);
        if (input >= dest.numberOfInputs) throw new Error(dest.kind + ' has no input ' + input);
        this.ctx.edges.push({ src: this, output, dest, input });
        return dest;
    }
    disconnect() { this.ctx.edges = this.ctx.edges.filter((e) => e.src !== this); }
}

export class MockAudioContext {
    constructor() { this.edges = []; this.sampleRate = 48000; }
    createChannelSplitter(n = 6) { const s = new MockNode(this, 'splitter', 1, n); s.channelCountMode = 'explicit'; s.channelCount = n; s.channelInterpretation = 'discrete'; return s; }
    createChannelMerger(n = 6) { return new MockNode(this, 'merger', n, 1); }
    createGain() { const g = new MockNode(this, 'gain', 1, 1); g.gain = { value: 1 }; return g; }
}

// The matrix from the input channels of splitter `inNode` to the inputs of
// merger `outNode`: column j is what arrives at each merger input when input
// channel j carries 1 and every other channel 0.
export function gainMatrix(ctx, inNode, outNode, nIn) {
    const incoming = new Map();   // `${dest.id}:${input}` -> edges
    for (const e of ctx.edges) {
        const k = e.dest.id + ':' + e.input;
        if (!incoming.has(k)) incoming.set(k, []);
        incoming.get(k).push(e);
    }
    const cols = [];
    for (let j = 0; j < nIn; j++) {
        const memo = new Map();
        const atInput = (node, input) => {
            const k = node.id + ':' + input;
            if (memo.has(k)) return memo.get(k);
            let s = 0;
            for (const e of incoming.get(k) || []) s += atOutput(e.src, e.output);
            memo.set(k, s);
            return s;
        };
        const atOutput = (node, output) => {
            if (node === inNode) return output === j ? 1 : 0;
            if (node.kind === 'gain') return node.gain.value * atInput(node, 0);
            throw new Error('unmodelled node in the signal path: ' + node.kind);
        };
        const col = [];
        for (let i = 0; i < outNode.numberOfInputs; i++) col.push(atInput(outNode, i));
        cols.push(col);
    }
    return cols[0].map((_, i) => cols.map((col) => col[i]));
}
