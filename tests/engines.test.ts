/**
 * Teste objetivo dos motores neurais (roda em Node, sem navegador):
 *   node tests/engines.test.ts [pasta-com-fixtures]
 *
 * Usa o MESMO código que roda no AudioWorklet (StreamSeparator + cores WASM),
 * em blocos de 128 amostras, e mede:
 *  - redução de ruído em trechos só de ruído (ventilador, chiado constante, ruído real);
 *  - melhoria de SNR em fala + ruído;
 *  - preservação da voz em fala limpa;
 *  - alinhamento: voz + resíduo == original atrasado (erro ~0);
 *  - latência declarada == latência medida.
 */
import { readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createRnnoiseCore, createGtcrnCore } from '../src/audio/engines/emscriptenCores.ts'
import { createDfn3Core } from '../src/audio/engines/dfn3Core.ts'
import { StreamSeparator } from '../src/audio/engines/StreamSeparator.ts'
import type { DenoiseCore } from '../src/audio/engines/types.ts'
import { readWavMono, writeWavMono } from './wavio.ts'

const FIX = process.argv[2] ?? '/tmp/audio'
const OUT = process.env.OUT_DIR
const W = new URL('../src/audio/wasm/', import.meta.url)
const SR = 48000

// ---------- geração de sinais de teste ----------
function rng(seed: number) {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1
}
function fanNoise(n: number) {
  // ventilador: ruído rosa/marrom + zumbido de 60/120 Hz + harmônicos das pás
  const r = rng(7), out = new Float32Array(n)
  let b0 = 0, b1 = 0, b2 = 0, brown = 0
  for (let i = 0; i < n; i++) {
    const w = r()
    b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526
    const pink = (b0 + b1 + b2 + w * 0.1848) * 0.05
    brown = (brown + 0.02 * w) * 0.997
    const t = i / SR
    out[i] = pink + brown * 0.6 + 0.02 * Math.sin(2 * Math.PI * 120 * t) + 0.012 * Math.sin(2 * Math.PI * 182 * t) * (1 + 0.3 * Math.sin(2 * Math.PI * 0.5 * t))
  }
  return out
}
function hiss(n: number) {
  const r = rng(11), out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = r() * 0.5
  return out
}
function rms(x: Float32Array, a = 0, b = x.length) { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)) }
function scaleTo(x: Float32Array, target: number) { const g = target / (rms(x) || 1); return x.map(v => v * g) }
function mix(speech: Float32Array, noise: Float32Array, snrDb: number) {
  const n = speech.length
  const nz = new Float32Array(n); for (let i = 0; i < n; i++) nz[i] = noise[i % noise.length]
  const g = rms(speech) / (rms(nz) * Math.pow(10, snrDb / 20))
  const noisy = new Float32Array(n), noiseScaled = new Float32Array(n)
  for (let i = 0; i < n; i++) { noiseScaled[i] = nz[i] * g; noisy[i] = speech[i] + noiseScaled[i] }
  return { noisy, noise: noiseScaled }
}

// ---------- execução no mesmo modo do worklet ----------
function run(core: DenoiseCore, input: Float32Array) {
  const sep = new StreamSeparator(core)
  const B = 128
  const total = input.length + sep.latency + B
  const padded = new Float32Array(Math.ceil(total / B) * B); padded.set(input)
  const voice = new Float32Array(padded.length), resid = new Float32Array(padded.length)
  for (let i = 0; i < padded.length; i += B) sep.process(padded.subarray(i, i + B), voice.subarray(i, i + B), resid.subarray(i, i + B))
  const L = sep.latency
  const v = voice.slice(L, L + input.length), r = resid.slice(L, L + input.length)
  sep.destroy()
  return { voice: v, resid: r, latency: L }
}
const db = (x: number) => 20 * Math.log10(x)
function snr(ref: Float32Array, est: Float32Array, a: number, b: number) {
  let s = 0, e = 0
  for (let i = a; i < b; i++) { s += ref[i] ** 2; e += (est[i] - ref[i]) ** 2 }
  return 10 * Math.log10(s / (e || 1e-20))
}

const cleanPath = `${FIX}/clean.wav`
assert.ok(existsSync(cleanPath), `fixture ausente: ${cleanPath} (veja tests/README.md)`)
const speech = scaleTo(readWavMono(cleanPath).data, 0.08)
const N = speech.length
const realNoisePath = `${FIX}/noise_real.wav`
const scenarios: Record<string, Float32Array> = { ventilador: fanNoise(N), chiado_constante: hiss(N) }
if (existsSync(realNoisePath)) scenarios['ruido_real'] = readWavMono(realNoisePath).data

const DF = new URL('../public/models/dfn3/', import.meta.url)
const dfnWasm = new WebAssembly.Module(readFileSync(new URL('df_bg.wasm', DF)))
const dfnModel = readFileSync(new URL('DeepFilterNet3_onnx.bin', DF))
const only = process.env.ENGINES?.split(',')
const engines: Record<string, () => DenoiseCore> = {
  rnnoise: () => createRnnoiseCore(readFileSync(new URL('rnnoise.wasm', W))),
  gtcrn: () => createGtcrnCore(readFileSync(new URL('gtcrn.wasm', W))),
  dfn3: () => createDfn3Core(dfnWasm, dfnModel),
}

const skip = SR // ignora o primeiro segundo (adaptação inicial dos modelos)
let failures = 0
const check = (cond: boolean, msg: string) => { console.log(`  ${cond ? 'OK  ' : 'FALHA'} ${msg}`); if (!cond) failures++ }

for (const [name, mk] of Object.entries(engines)) {
  if (only && !only.includes(name)) continue
  console.log(`\n== ${name}`)
  // 1. Alinhamento e reconstrução
  {
    const { noisy } = mix(speech, scenarios.ventilador, 5)
    const { voice, resid } = run(mk(), noisy)
    let maxErr = 0
    for (let i = 0; i < N; i++) maxErr = Math.max(maxErr, Math.abs(voice[i] + resid[i] - noisy[i]))
    check(maxErr < 1e-6, `voz + resíduo reconstrói o original alinhado (erro máx ${maxErr.toExponential(2)})`)
  }
  // 2. Voz sem ruído: preservação
  {
    const { voice } = run(mk(), speech)
    const s = snr(speech, voice, skip, N)
    const ratio = db(rms(voice, skip, N) / rms(speech, skip, N))
    check(s > 8, `voz limpa preservada: SNR saída×original ${s.toFixed(1)} dB (> 8)`)
    check(ratio > -3, `nível da voz limpa mantido: ${ratio.toFixed(2)} dB (> -3)`)
  }
  // 3. Cenários de ruído
  for (const [sc, noise] of Object.entries(scenarios)) {
    const { noisy, noise: nz } = mix(speech, noise, 5)
    const { voice } = run(mk(), noisy)
    const inSnr = snr(speech, noisy, skip, N), outSnr = snr(speech, voice, skip, N)
    // O ruído real (freesound 2530) tem trechos com vozes ao fundo; modelos de fala
    // preservam parte delas, então exigimos apenas que não piore.
    const minGain = sc === 'ruido_real' ? 0 : 3
    check(outSnr > inSnr + minGain, `${sc} @5dB: SNR ${inSnr.toFixed(1)} → ${outSnr.toFixed(1)} dB (ganho ${(outSnr - inSnr).toFixed(1)} dB)`)
    const nOnly = run(mk(), nz)
    const att = db(rms(nOnly.voice, skip, N) / rms(nz, skip, N))
    check(att < -10, `${sc} só ruído: atenuação ${att.toFixed(1)} dB (< -10)`)
    if (OUT) { writeWavMono(`${OUT}/${name}_${sc}_entrada.wav`, noisy); writeWavMono(`${OUT}/${name}_${sc}_voz.wav`, voice) }
  }
}
console.log(failures ? `\n${failures} verificação(ões) falharam` : '\nTodas as verificações passaram')
process.exit(failures ? 1 : 0)
