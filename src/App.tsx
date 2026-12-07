import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { engine } from './audio/AudioEngine.ts'
import { useApp } from './hooks/useApp.ts'
import { Header } from './components/Header.tsx'
import { MicPanel } from './components/MicPanel.tsx'
import { FilePanel } from './components/FilePanel.tsx'
import { LiveScope } from './components/LiveScope.tsx'
import { Waveform } from './components/Waveform.tsx'
import { Transport } from './components/Transport.tsx'
import { RecordingControls } from './components/RecordingControls.tsx'
import { ToolsPanel } from './components/ToolsPanel.tsx'
import { ExportPanel } from './components/ExportPanel.tsx'

type Tab = 'rec' | 'export'

export default function App() {
  const source = useApp((s) => s.source)
  const notice = useApp((s) => s.notice)
  const [tab, setTab] = useState<Tab>('rec')

  useEffect(() => {
    void engine.initDevices()
    const onUnload = () => void engine.dispose()
    window.addEventListener('pagehide', onUnload)
    return () => window.removeEventListener('pagehide', onUnload)
  }, [])

  useEffect(() => {
    setTab((t) => (source === 'file' && t === 'rec' ? 'export' : source === 'mic' && t === 'export' ? 'rec' : t))
  }, [source])

  const tabs: { id: Tab; label: string }[] = [
    { id: 'rec', label: 'Gravação' },
    { id: 'export', label: 'Exportar' },
  ]

  return (
    <div className="app">
      <Header />
      <main className="workspace">
        <div className="workspace__main">
          {source === 'mic' ? <MicPanel /> : <FilePanel />}
          <section className="stage" aria-label="Visualização e reprodução">
            {source === 'mic' ? <LiveScope /> : <Waveform />}
            <Transport />
          </section>
          <section className="panel dock">
            <div className="tabs" role="tablist" aria-label="Painéis">
              {tabs.map((t) => (
                <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`pane-${t.id}`} className="tabs__tab" onClick={() => setTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="dock__pane" role="tabpanel" id={`pane-${tab}`} aria-labelledby={`tab-${tab}`}>
              {tab === 'rec' && <RecordingControls />}
              {tab === 'export' && <ExportPanel />}
            </div>
          </section>
        </div>
        <aside className="workspace__side">
          <ToolsPanel />
        </aside>
      </main>
      <footer className="footer">
        Processamento local no navegador · RNNoise · GTCRN · DeepFilterNet3 · Clear Studio (desreverberação)
      </footer>
      {notice && (
        <div className="toast" role="status">
          <span>{notice}</span>
          <button type="button" className="btn btn--ghost icon-btn" onClick={() => engine.clearNotice()} aria-label="Fechar aviso">
            <X aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}
