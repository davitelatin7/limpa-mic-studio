/**
 * Teste ponta a ponta no Chrome headless com microfone simulado.
 *   npm run build && node tests/e2e.mjs <fake_mic.wav> <pasta-de-arquivos-de-teste>
 * Requer Chrome/Chromium (CHROME_PATH) e puppeteer-core (devDependency).
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const FAKE_MIC = process.argv[2] ?? '/tmp/audio/fake_mic.wav'
const FILES = process.argv[3] ?? '/tmp/audio'
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'
const SHOTS = process.env.SHOTS_DIR ?? '/tmp/shots'
const PORT = 4179
mkdirSync(SHOTS, { recursive: true })

let failures = 0
const results = []
const check = (cond, msg) => {
  console.log(`  ${cond ? 'OK  ' : 'FALHA'} ${msg}`)
  results.push({ ok: !!cond, msg })
  if (!cond) failures++
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const server = spawn('node_modules/.bin/vite', ['preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' })
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes('Local') && resolve())
  server.on('exit', () => reject(new Error('preview saiu')))
  setTimeout(() => reject(new Error('preview não iniciou')), 20000)
})

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-audio-capture=${FAKE_MIC}`,
    '--autoplay-policy=no-user-gesture-required',
    '--no-sandbox',
  ],
})
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 1000 })
const consoleErrors = []
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
page.on('pageerror', (e) => consoleErrors.push(String(e)))

const S = () => page.evaluate(() => {
  const s = window.__lms.state
  return { ...s, params: undefined, recordings: s.recordings.map((r) => ({ name: r.name, duration: r.duration, size: r.blob.size, mime: r.mimeType })) }
})
const waitFor = async (fn, timeout = 60000, label = '') => {
  const t0 = Date.now()
  for (;;) {
    const s = await S()
    if (fn(s)) return s
    if (Date.now() - t0 > timeout) throw new Error(`timeout: ${label} ${JSON.stringify({ engineStatus: s.engineStatus, micStatus: s.micStatus, micError: s.micError, processing: s.processing, exportState: { ...s.exportState, result: undefined } })}`)
    await sleep(200)
  }
}
const clickText = async (text, scope = 'button') => {
  const ok = await page.evaluate((text, scope) => {
    const el = [...document.querySelectorAll(scope)].find((b) => b.textContent.trim().includes(text) && !b.disabled)
    if (!el) return false
    el.click()
    return true
  }, text, scope)
  if (!ok) throw new Error(`botão não encontrado/desabilitado: ${text}`)
}
/** Mede RMS (dB) do original alinhado e do tratado durante `ms`. */
const measure = (ms) => page.evaluate(async (ms) => {
  const e = window.__lms
  const buf = new Float32Array(2048)
  let so = 0, sp = 0, n = 0
  const t0 = performance.now()
  while (performance.now() - t0 < ms) {
    e.dryAnalyser.getFloatTimeDomainData(buf)
    for (const v of buf) so += v * v
    e.processedAnalyser.getFloatTimeDomainData(buf)
    for (const v of buf) sp += v * v
    n += buf.length
    await new Promise((r) => setTimeout(r, 40))
  }
  const db = (x) => 10 * Math.log10(x / n + 1e-20)
  return { orig: db(so), proc: db(sp) }
}, ms)

try {
  console.log('\n== Carregamento')
  await page.goto(`http://localhost:${PORT}/?e2e`, { waitUntil: 'networkidle0' })
  const title = await page.title()
  check(title.includes('Limpa Mic Studio'), `página carregou: "${title}"`)
  let s = await S()
  check(s.micStatus === 'off' && !s.contextReady, 'microfone NÃO é iniciado sem ação do usuário')
  check(s.devices.length >= 1, `dispositivos detectados antes da permissão: ${s.devices.length}`)
  await page.screenshot({ path: `${SHOTS}/01-inicial.png` })

  console.log('\n== Microfone + RNNoise em tempo real')
  await clickText('Conectar')
  s = await waitFor((s) => s.micStatus === 'on' && s.engineStatus.state === 'ready', 30000, 'mic+rnnoise')
  check(true, `microfone conectado: "${s.activeDevice.label}" (${s.activeDevice.sampleRate} Hz)`)
  check(s.activeDevice.noiseSuppression === false && s.activeDevice.autoGainControl === false && s.activeDevice.echoCancellation === false, 'NS/AGC/EC do navegador desligados por padrão')
  check(Math.abs(s.engineStatus.latencyMs - 20) < 0.5, `latência RNNoise ${s.engineStatus.latencyMs.toFixed(1)} ms (esperado 20 ms)`)
  const devs = await S()
  check(devs.devices.every((d) => d.label && !/^Microfone \d+$/.test(d.label)), `rótulos dos dispositivos após permissão: ${devs.devices.map((d) => d.label).join(' | ')}`)
  // O arquivo do microfone simulado tem 4 s só de ventilador e depois fala. Chrome inicia a leitura ao abrir o dispositivo.
  await sleep(1200)
  let m = await measure(1800)
  check(m.proc < m.orig - 10, `RNNoise ao vivo (só ventilador): original ${m.orig.toFixed(1)} dB → tratado ${m.proc.toFixed(1)} dB`)
  await page.screenshot({ path: `${SHOTS}/02-mic-rnnoise.png` })

  console.log('\n== Mixer independente')
  // ferramentas desligadas para comparar só o mixer
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, eq: { ...p.eq, enabled: false }, limiter: { ...p.limiter, enabled: false }, ambient: { ...p.ambient, volume: 1 } })))
  await sleep(300)
  m = await measure(1200)
  check(Math.abs(m.proc - m.orig) < 1.5, `Voz 100% + Ambiente 100% reconstrói o original: ${m.orig.toFixed(1)} vs ${m.proc.toFixed(1)} dB`)
  const gains = () => page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 250))
    const mx = window.__lms.graph.mixer
    return { v: mx.voiceGain.gain.value, a: mx.ambientGain.gain.value }
  })
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, ambient: { ...p.ambient, solo: true } })))
  let g = await gains()
  check(g.v < 0.01 && Math.abs(g.a - 1) < 0.01, `solo Ambiente: voz ${g.v.toFixed(3)}, ambiente ${g.a.toFixed(3)}`)
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, ambient: { ...p.ambient, solo: false, mute: true } })))
  g = await gains()
  check(Math.abs(g.v - 1) < 0.01 && g.a < 0.01, `mute Ambiente: voz ${g.v.toFixed(3)}, ambiente ${g.a.toFixed(3)}`)
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, voice: { ...p.voice, volume: 1.5, trimDb: 6 }, ambient: { ...p.ambient, mute: false, volume: 0.5 } })))
  g = await gains()
  check(Math.abs(g.v - 1.5 * 1.9953) < 0.02 && Math.abs(g.a - 0.5) < 0.01, `volume 150% + ganho +6 dB na voz (${g.v.toFixed(3)}), ambiente 50% (${g.a.toFixed(3)})`)
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, voice: { ...p.voice, mute: true, volume: 1, trimDb: 0 }, ambient: { ...p.ambient, mute: true } })))
  await sleep(300)
  m = await measure(600)
  check(m.proc < -90, `voz e ambiente mudos silenciam a saída: ${m.proc.toFixed(1)} dB`)
  await page.evaluate(() => window.__lms.resetParams())
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, limiter: { ...p.limiter, enabled: false } })))

  console.log('\n== Bypass e A/B')
  await page.evaluate(() => window.__lms.setNeuralBypass(true))
  await sleep(400)
  m = await measure(800)
  check(Math.abs(m.proc - m.orig) < 1.5, `bypass da IA deixa o sinal passar: ${m.orig.toFixed(1)} vs ${m.proc.toFixed(1)} dB`)
  await page.evaluate(() => window.__lms.setNeuralBypass(false))
  await page.evaluate(() => window.__lms.resetParams())

  console.log('\n== Troca de modelo em tempo real')
  for (const [id, lat] of [['gtcrn', (768 + 890) / 48], ['dfn3', (480 + 1440) / 48]]) {
    await page.evaluate((id) => window.__lms.setLiveEngine(id), id)
    s = await waitFor((s) => s.engineStatus.state === 'ready' && s.engineStatus.engine === id, 90000, id)
    check(Math.abs(s.engineStatus.latencyMs - lat) < 0.5, `${id} ativo ao vivo, latência ${s.engineStatus.latencyMs.toFixed(1)} ms`)
    await sleep(1500)
    const st = await S()
    check(st.load < 1, `${id}: carga da thread de áudio ${(st.load * 100).toFixed(0)}%`)
  }
  await page.evaluate(() => window.__lms.setLiveEngine('rnnoise'))
  await waitFor((s) => s.engineStatus.state === 'ready' && s.engineStatus.engine === 'rnnoise', 30000, 'volta rnnoise')

  console.log('\n== Troca de dispositivo')
  s = await S()
  const other = s.devices.find((d) => d.deviceId !== s.selectedDeviceId && d.deviceId !== 'default')
  if (other) {
    await page.evaluate((id) => window.__lms.connectMic(id), other.deviceId)
    s = await waitFor((s) => s.micStatus === 'on', 15000, 'troca')
    check(s.selectedDeviceId === other.deviceId, `trocou para "${other.label}"`)
  } else check(true, 'apenas um dispositivo simulado disponível (troca não aplicável)')

  console.log('\n== Gravação (pausa/retomada)')
  await page.evaluate(() => document.querySelector('#tab-rec').click())
  await clickText('Gravar')
  await sleep(2000)
  await clickText('Pausar')
  await sleep(1500)
  s = await S()
  check(s.recState === 'paused', 'estado pausado')
  await clickText('Retomar')
  await sleep(1000)
  await page.screenshot({ path: `${SHOTS}/03-gravando.png` })
  await clickText('Finalizar')
  s = await waitFor((s) => s.recordings.length === 1, 10000, 'gravação')
  const rec = s.recordings[0]
  check(Math.abs(rec.duration - 3) < 0.3, `cronômetro exclui a pausa: ${rec.duration.toFixed(2)} s (esperado ~3 s)`)
  const decoded = await page.evaluate(async () => {
    const r = window.__lms.state.recordings[0]
    const ctx = new AudioContext()
    const b = await ctx.decodeAudioData(await r.blob.arrayBuffer())
    let peak = 0
    for (const v of b.getChannelData(0)) peak = Math.max(peak, Math.abs(v))
    await ctx.close()
    return { duration: b.duration, peak, mime: r.mimeType }
  })
  check(decoded.duration > 2.5 && decoded.duration < 3.6 && decoded.peak > 0.001, `gravação decodificável (${decoded.mime}): ${decoded.duration.toFixed(2)} s, pico ${decoded.peak.toFixed(3)}`)
  // gravar novamente e excluir
  await clickText('Gravar')
  await sleep(800)
  await clickText('Finalizar')
  s = await waitFor((s) => s.recordings.length === 2, 10000, 'segunda gravação')
  check(true, 'nova gravação criada')
  await page.evaluate(() => window.__lms.deleteRecording(window.__lms.state.recordings[0].id))
  s = await S()
  check(s.recordings.length === 1, 'exclusão de gravação')

  console.log('\n== Desconexão')
  await page.evaluate(() => window.__lms.disconnectMic())
  const tracks = await page.evaluate(() => window.__lms.mic.stream === null)
  check(tracks, 'MediaStreamTracks liberados ao desconectar')

  console.log('\n== Importação')
  await page.evaluate(() => window.__lms.setSource('file'))
  for (const ext of ['wav', 'mp3', 'm4a', 'ogg', 'webm']) {
    const input = await page.$('#file-input')
    await input.uploadFile(`${FILES}/noisy_file.${ext}`)
    s = await waitFor((s) => !s.fileImporting && (s.file?.name === `noisy_file.${ext}` || s.fileError), 20000, 'import ' + ext)
    check(s.file?.name === `noisy_file.${ext}` && Math.abs(s.file.duration - 16) < 0.2, `importou ${ext.toUpperCase()}: ${s.file?.duration?.toFixed(2)} s via ${s.file?.decoder} ${s.fileError ?? ''}`)
  }
  const input = await page.$('#file-input')
  await input.uploadFile(`${FILES}/noisy_file.wav`)
  await waitFor((s) => s.file?.name === 'noisy_file.wav' && !s.fileImporting, 20000, 'wav')
  await page.screenshot({ path: `${SHOTS}/04-arquivo.png` })

  console.log('\n== Processamento de arquivo e exportação')
  for (const id of ['rnnoise', 'gtcrn', 'dfn3']) {
    await page.evaluate((id) => window.__lms.setFileEngine(id), id)
    const t0 = Date.now()
    await page.evaluate(() => window.__lms.processFile())
    s = await waitFor((s) => s.processing.state === 'done' || s.processing.state === 'error', 120000, 'process ' + id)
    check(s.processing.state === 'done', `${id}: arquivo de 16 s processado em ${(s.processing.ms / 1000).toFixed(2)} s (total ${((Date.now() - t0) / 1000).toFixed(1)} s)`)
    const q = await page.evaluate(() => {
      const fb = window.__lms.getFileBuffers()
      const o = fb.original.getChannelData(0), v = fb.voice.getChannelData(0), r = fb.residual.getChannelData(0)
      const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / (b - a) + 1e-20) }
      // passa-altas de 2ª ordem em 100 Hz (RBJ): mede o ruído na faixa em que os modelos atuam
      const hp = (x) => {
        const w0 = 2 * Math.PI * 100 / 48000, al = Math.sin(w0) / (2 * 0.707), c = Math.cos(w0), a0 = 1 + al
        const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, b2 = b0, a1 = -2 * c / a0, a2 = (1 - al) / a0
        const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0
        for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v }
        return y
      }
      const oh = hp(o), vh = hp(v)
      let err = 0
      for (let i = 0; i < o.length; i++) err = Math.max(err, Math.abs(o[i] - v[i] - r[i]))
      return { noiseO: rms(o, 48000, 48000 * 4), noiseV: rms(v, 48000, 48000 * 4), noiseOh: rms(oh, 48000, 48000 * 4), noiseVh: rms(vh, 48000, 48000 * 4), speechO: rms(o, 48000 * 5, 48000 * 14), speechV: rms(v, 48000 * 5, 48000 * 14), err, len: o.length === v.length }
    })
    check(q.len && q.err < 1e-5, `${id}: voz + resíduo = original alinhado (erro ${q.err.toExponential(1)})`)
    check(q.noiseVh < q.noiseOh - 20, `${id}: ventilador acima de 100 Hz ${q.noiseOh.toFixed(1)} → ${q.noiseVh.toFixed(1)} dB (banda larga ${q.noiseO.toFixed(1)} → ${q.noiseV.toFixed(1)} dB)`)
    check(q.speechV > q.speechO - 4, `${id}: trecho com fala preservado ${q.speechO.toFixed(1)} → ${q.speechV.toFixed(1)} dB`)
  }

  // reprodução
  await page.evaluate(() => window.__lms.play())
  await sleep(1500)
  const pos = await page.evaluate(() => window.__lms.getPosition())
  check(pos > 1.2 && pos < 2, `reprodução avança: ${pos.toFixed(2)} s`)
  await page.evaluate(() => window.__lms.seek(10))
  await sleep(300)
  const pos2 = await page.evaluate(() => window.__lms.getPosition())
  check(pos2 >= 10 && pos2 < 10.8, `navegação na linha do tempo: ${pos2.toFixed(2)} s`)
  await page.evaluate(() => window.__lms.pause())
  await page.evaluate(() => document.querySelector('#tab-export').click())
  await sleep(200)
  await page.screenshot({ path: `${SHOTS}/05-processado.png` })

  for (const fmt of ['wav', 'mp3', 'webm']) {
    await page.evaluate((fmt) => window.__lms.exportFile({ format: fmt, fileName: 'teste', wavDepth: 24, mp3Kbps: 192 }), fmt)
    s = await waitFor((s) => s.exportState.state === 'done' || s.exportState.state === 'error', 60000, 'export ' + fmt)
    const info = await page.evaluate(async () => {
      const r = window.__lms.state.exportState.result
      if (!r) return null
      const ctx = new AudioContext()
      const b = await ctx.decodeAudioData(await r.blob.arrayBuffer())
      const d = b.getChannelData(0)
      const rms = (a, z) => { let s = 0; for (let i = a; i < z; i++) s += d[i] * d[i]; return 10 * Math.log10(s / (z - a) + 1e-20) }
      let peak = 0
      for (const v of d) peak = Math.max(peak, Math.abs(v))
      const out = { name: r.fileName, size: r.blob.size, duration: b.duration, noise: rms(b.sampleRate, b.sampleRate * 4), speech: rms(b.sampleRate * 5, b.sampleRate * 14), peak }
      await ctx.close()
      return out
    })
    check(info && Math.abs(info.duration - 16) < 0.15 && info.noise < -45, `export ${fmt.toUpperCase()}: ${info?.name} ${(info?.size / 1024).toFixed(0)} KB, ${info?.duration?.toFixed(2)} s, ruído ${info?.noise?.toFixed(1)} dB, fala ${info?.speech?.toFixed(1)} dB ${s.exportState.message ?? ''}`)
    check(info && info.peak <= 0.95, `export ${fmt.toUpperCase()}: pico ${info?.peak?.toFixed(3)} respeita o limiter (-1 dBFS)`)
  }
  // exportação respeita o mixer: ambiente 100% deve trazer o ruído de volta
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, ambient: { ...p.ambient, volume: 1 } })))
  await page.evaluate(() => window.__lms.exportFile({ format: 'wav', fileName: 'teste-amb', wavDepth: 24, mp3Kbps: 192 }))
  await waitFor((s) => s.exportState.state === 'done', 60000, 'export amb')
  const amb = await page.evaluate(async () => {
    const r = window.__lms.state.exportState.result
    const ctx = new AudioContext()
    const b = await ctx.decodeAudioData(await r.blob.arrayBuffer())
    const d = b.getChannelData(0)
    let s = 0
    for (let i = 48000; i < 48000 * 4; i++) s += d[i] * d[i]
    await ctx.close()
    return 10 * Math.log10(s / (48000 * 3))
  })
  check(amb > -40, `export com Ambiente 100% inclui o ambiente: ruído ${amb.toFixed(1)} dB`)
  await page.evaluate(() => window.__lms.setParams((p) => ({ ...p, voice: { ...p.voice, mute: true }, ambient: { ...p.ambient, mute: true } })))
  await page.evaluate(() => window.__lms.exportFile({ format: 'wav', fileName: 'x', wavDepth: 16, mp3Kbps: 192 }))
  s = await waitFor((s) => s.exportState.state === 'error' || s.exportState.state === 'done', 30000, 'export mudo')
  check(s.exportState.state === 'error', `mixagem muda é recusada: "${s.exportState.message}"`)
  await page.evaluate(() => window.__lms.resetParams())

  console.log('\n== Responsivo')
  await page.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 })
  await sleep(400)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  check(!overflow, 'sem rolagem horizontal em 390 px')
  await page.screenshot({ path: `${SHOTS}/06-mobile.png`, fullPage: true })
  await page.evaluate(() => window.__lms.setSource('mic'))
  await sleep(300)
  await page.screenshot({ path: `${SHOTS}/07-mobile-mic.png`, fullPage: true })
  await page.setViewport({ width: 1440, height: 1000 })
  await page.evaluate(() => document.querySelector('#tab-tools').click())
  await sleep(300)
  await page.screenshot({ path: `${SHOTS}/08-ferramentas.png`, fullPage: true })

  check(consoleErrors.length === 0, `sem erros no console${consoleErrors.length ? ': ' + consoleErrors.slice(0, 5).join(' | ') : ''}`)
} catch (err) {
  failures++
  console.error('ERRO', err)
  await page.screenshot({ path: `${SHOTS}/erro.png` }).catch(() => {})
  if (consoleErrors.length) console.error('console:', consoleErrors.slice(0, 10))
} finally {
  writeFileSync(`${SHOTS}/results.json`, JSON.stringify(results, null, 2))
  await browser.close()
  server.kill()
}
console.log(failures ? `\n${failures} verificação(ões) falharam` : '\nTodas as verificações passaram')
process.exit(failures ? 1 : 0)
