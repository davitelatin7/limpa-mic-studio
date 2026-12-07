import { Circle, Pause, Play, Square, X, AlertTriangle } from 'lucide-react'
import { useRef } from 'react'
import { engine } from '../audio/AudioEngine.ts'
import { RecordingManager } from '../audio/RecordingManager.ts'
import { formatTime, useApp, useRaf } from '../hooks/useApp.ts'
import { RecordingHistory } from './RecordingHistory.tsx'

export function RecordingControls() {
  const recState = useApp((s) => s.recState)
  const micOn = useApp((s) => s.micStatus === 'on')
  const source = useApp((s) => s.source)
  const recError = useApp((s) => s.recError)
  const monitoring = useApp((s) => s.monitoring)
  const timer = useRef<HTMLSpanElement>(null)
  const supported = RecordingManager.supported()

  useRaf(() => {
    if (timer.current) timer.current.textContent = formatTime(engine.recorder.elapsed, true)
  }, recState !== 'idle')

  const canRecord = supported && micOn && source === 'mic'

  return (
    <div className="rec">
      <div className={`rec__deck is-${recState}`}>
        <div className="rec__status">
          <span className={`rec__led ${recState === 'recording' ? 'is-on' : recState === 'paused' ? 'is-paused' : ''}`} aria-hidden />
          <span ref={timer} className="rec__time mono" aria-live="off">
            00:00.0
          </span>
          <span className="rec__label">{recState === 'recording' ? 'Gravando' : recState === 'paused' ? 'Pausado' : 'Pronto'}</span>
        </div>
        <div className="rec__buttons">
          {recState === 'idle' ? (
            <button type="button" className="btn btn--rec btn--lg" disabled={!canRecord} onClick={() => void engine.startRecording()}>
              <Circle aria-hidden fill="currentColor" /> Gravar
            </button>
          ) : (
            <>
              {recState === 'recording' ? (
                <button type="button" className="btn btn--lg" onClick={() => engine.pauseRecording()}>
                  <Pause aria-hidden /> Pausar
                </button>
              ) : (
                <button type="button" className="btn btn--lg" onClick={() => engine.resumeRecording()}>
                  <Play aria-hidden /> Retomar
                </button>
              )}
              <button type="button" className="btn btn--primary btn--lg" onClick={() => void engine.stopRecording()}>
                <Square aria-hidden /> Finalizar
              </button>
              <button type="button" className="btn btn--ghost btn--lg icon-btn" onClick={() => engine.cancelRecording()} aria-label="Descartar gravação" title="Descartar gravação">
                <X aria-hidden />
              </button>
            </>
          )}
        </div>
      </div>
      {!supported && <div className="alert">Este navegador não suporta MediaRecorder.</div>}
      {supported && !canRecord && recState === 'idle' && (
        <p className="hint">{source !== 'mic' ? 'Volte para o modo Microfone para gravar.' : 'Conecte um microfone para gravar.'}</p>
      )}
      {canRecord && recState === 'idle' && (
        <p className="hint">Grava o resultado tratado, com os ajustes do mixer e das ferramentas.{!monitoring ? ' Ative "Monitorar" para ouvir enquanto grava.' : ''}</p>
      )}
      {recError && (
        <div className="alert alert--warn" role="status">
          <AlertTriangle aria-hidden />
          <span>{recError}</span>
        </div>
      )}
      <RecordingHistory />
    </div>
  )
}
