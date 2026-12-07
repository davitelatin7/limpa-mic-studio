# Limpa Mic Studio

Aplicativo web para **gravar, limpar e exportar voz** com redução de ruído por **redes neurais reais**, processadas **100% no navegador** (nenhum áudio é enviado a servidores).

- Três modelos neurais em WebAssembly: **RNNoise**, **GTCRN** e **DeepFilterNet3** (GTCRN é o padrão no microfone)
- Alinhamento da voz processada com o áudio original para controlar a intensidade sem mudar pitch
- Microfone em tempo real (AudioWorklet), gravação, importação de arquivos e exportação em WAV, WebM/Opus e MP3
- Controle compacto de intensidade da limpeza (blend entre voz original alinhada e saída neural), gravação, importação/exportação e comparação A/B
- Rack de acabamento opcional com presets Natural, Podcast, Broadcast e Warm
- De-esser dinâmico, compressor, EQ de 5 bandas, gate e limiter; tudo desligado por padrão
- Cancelamento nativo de eco de retorno do navegador, configurável no painel de estúdio

## Requisitos

- Node.js 20+ (testado com 22)
- Navegador com AudioWorklet e WebAssembly: Chrome/Edge 66+, Firefox 76+, Safari 14.1+ (validado automaticamente no Chrome; veja *Limitações*)
- HTTPS ou `localhost` para acessar o microfone

## Instalação e execução

```bash
npm install
npm run dev        # servidor de desenvolvimento (http://localhost:5173)
npm run build      # build de produção em dist/
npm run preview    # serve o build de produção localmente
```

### Testes

```bash
npm run test:engines -- /caminho/fixtures   # qualidade dos modelos em Node (sem navegador)
npm run build && npm run test:e2e -- mic.wav /caminho/fixtures   # ponta a ponta no Chrome headless
```

Veja [`tests/README.md`](tests/README.md) para preparar os arquivos de teste.

## Publicar no Netlify

O repositório já tem `netlify.toml` e `public/_headers`.

1. Em [app.netlify.com](https://app.netlify.com) → **Add new site → Import an existing project** → GitHub → este repositório.
2. Build command: `npm run build` · Publish directory: `dist` (preenchidos pelo `netlify.toml`).
3. **Deploy**. O site sai com HTTPS, necessário para o microfone.

Alternativa pela CLI: `npm i -g netlify-cli && netlify deploy --build --prod`.

Os modelos ficam em `public/models/` e `src/audio/wasm/` (≈17 MB no total, ≈5 MB comprimidos). O DeepFilterNet3 só é baixado quando o usuário escolhe esse modelo.

## Controle de limpeza

O painel lateral oferece um único slider de 0 a 100%. Em 0%, o sinal fica original; em 100%, a saída prioriza totalmente o resultado neural. A intensidade é aplicada no tempo real e no processamento offline. DeepFilterNet recebe também um limite de atenuação proporcional quando usado. O slider não aplica equalização, compressão ou alteração de pitch. Como qualquer remoção neural de ruído, a saída pode apresentar pequenas alterações de textura em intensidades elevadas; o blend permite recuperar parte do sinal original.

## Como funciona

```
mic/arquivo ─ ganho de entrada ─ [modelo neural] ─┬─ voz processada ─┐
                                                   ├─ original alinhado ─┴→ blend 0–100% ─→ saída ─→ monitor/gravação/exportação
                                                   └─ resíduo estimado (canal técnico complementar)
```

- O worklet acumula quadros, executa o modelo neural e alinha a saída com o sinal original. O slider mistura o original alinhado com o resultado neural. Em 0%, a saída é original; em 100%, prioriza totalmente o resultado processado. O resíduo complementar é apenas uma estimativa técnica do que foi removido, não uma separação perfeita de fontes.
- Arquivos são convertidos para mono 48 kHz e processados num **Web Worker** (mais rápido que o tempo real). A exportação roda o **mesmo grafo** (mixer + ferramentas) num `OfflineAudioContext`, então o arquivo exportado respeita exatamente os ajustes atuais. Exportar exige o arquivo processado: o original nunca é exportado no lugar do resultado tratado, e uma mixagem totalmente muda é recusada.
- A gravação usa um `MediaStreamAudioDestinationNode` dedicado ligado **depois** do mixer e das ferramentas, então grava o resultado definido pelo slider e pelos efeitos selecionados. O A/B afeta só o que você ouve.

| Modelo | Uso | Latência ao vivo | Licença |
|---|---|---|---|
| RNNoise (Xiph) | tempo real, CPU baixa | 20 ms | BSD-3 (modelo), Apache-2.0 (build WASM shiguredo) |
| GTCRN (Rong et al., 2024) | tempo real, melhor preservação da voz | 34,5 ms | MIT |
| DeepFilterNet3 (Schröter et al.) | arquivos (padrão) e tempo real em CPUs fortes | 40 ms | MIT / Apache-2.0 |

O DeepFilterNet3 foi compilado para WebAssembly a partir do código oficial (`libDF`, feature `wasm`), com o modelo oficial `DeepFilterNet3_onnx.tar.gz`. Instruções em [`scripts/build-dfn3.md`](scripts/build-dfn3.md).

## Estrutura

```
src/audio/
  AudioEngine.ts          orquestra contexto, fontes, grafo, gravação, arquivo e exportação
  MicrophoneManager.ts    permissões, enumeração, captura, troca e remoção de dispositivos
  NoiseReductionEngine.ts download com progresso, nós neurais e processamento em Worker
  AudioMixer.ts           soma interna das saídas alinhadas do separador
  ToolsChain.ts           gate, passa-altas, EQ, compressor, ganho, limiter
  ProcessingGraph.ts      mixer + ferramentas (tempo real e offline)
  RecordingManager.ts     MediaRecorder com pausa/retomada e cronômetro
  AudioImporter.ts        decodificação nativa e fallback via mediabunny (WebCodecs)
  AudioExporter.ts        renderização offline + WAV / WebM-Opus / MP3
  engines/                núcleos WASM (RNNoise, GTCRN, DFN3) e separador voz/resíduo
  worklets/processors.ts  AudioWorklets: separador neural, gate, limiter e de-esser
  workers/                processamento de arquivos e codificação MP3
src/components/           interface (Header, MicPanel, FilePanel, Waveform, LiveScope, Transport,
                          AudioMeters, RecordingControls, ToolsPanel, ExportPanel)
```

## Limitações conhecidas

- A saída neural pode remover parte de harmônicos da voz em configurações agressivas. O slider permite misturar o sinal original de volta para preservar mais a textura; nenhum denoiser garante remoção total sem artefatos em todos os ambientes.
- EQ, passa-altas, de-esser, compressor, gate e limiter ficam desligados por padrão. Os presets de acabamento são opcionais e podem alterar o equilíbrio tonal e a dinâmica, mas não fazem pitch-shift. O de-esser reduz somente uma banda alta quando detecta sibilância excessiva.
- O cancelamento `echoCancellation` do navegador atua principalmente sobre o som reproduzido pelos alto-falantes que retorna ao microfone. Ele não é um removedor de reverberação acústica do cômodo. Para remover cauda de sala é necessário um modelo específico de dereverberação; esse modelo ainda não está integrado no LimpaMic. Use fones e aproxime o microfone para evitar retorno e reduzir a captação do ambiente.
- O GTCRN leva cerca de 1 s para se adaptar quando um ruído começa de forma abrupta.
- O custo de CPU depende do modelo; DeepFilterNet3 é mais pesado e pode falhar em computadores ou celulares com poucos recursos. Para arquivos ele roda em Worker.
- Exportação WebM/Opus depende de WebCodecs (`AudioEncoder`); sem ele a opção fica desabilitada. MP3 usa `@breezystack/lamejs` (LGPL-3.0).
- O app cria o AudioContext em 48 kHz (exigido pelos modelos). Navegadores que não permitem isso mostram um erro em vez de processar errado.
- Os testes automáticos usam o microfone simulado do Chrome. Firefox, Safari e microfones físicos ainda precisam de teste manual.

## Créditos

RNNoise © Xiph.Org / Jean-Marc Valin · GTCRN © Rong Xiaobin · DeepFilterNet © Hendrik Schröter · binários WASM do RNNoise/GTCRN via [@sapphi-red/web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor) (MIT) · [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0) · [Lucide](https://lucide.dev) (ISC) · IBM Plex (OFL).


## Studio IA: remoção de reverberação de sala

O editor possui dois métodos de tratamento de arquivos:

- **Redução neural**: usa os motores RNNoise, GTCRN ou DeepFilterNet3 conforme selecionado.
- **Studio IA · eco + ruído**: integra `@desert-ant-labs/clear` com LiteRT.js para aplicar redução de ruído e desreverberação em arquivos gravados ou importados. O modelo é carregado sob demanda e seus pesos são baixados/cacheados no primeiro uso.

O modo Studio IA é offline por arquivo, não um efeito de latência baixa para o microfone ao vivo. Para eco de retorno dos alto-falantes durante a captura ao vivo, use a opção `echoCancellation` do navegador. Essa opção combate o vazamento do som de saída para o microfone; ela não substitui a desreverberação de uma sala.

Clear é uma ferramenta para fala. Ele não separa fontes de áudio, portanto não gera uma faixa independente real de ruído. O modo usa uma única faixa tratada e deixa a faixa de ambiente sem conteúdo, em vez de anunciar um resíduo como se fosse ruído isolado. A opção `targetLUFS: null` evita a masterização/normalização automática; o controle de intensidade usa o parâmetro `strength` para misturar o áudio tratado com o original.

### Dependências Studio IA

Após atualizar a versão do projeto, execute `npm install` (não `npm ci` na primeira instalação desta atualização) para sincronizar o lockfile com as novas dependências.

- `@desert-ant-labs/clear` — processamento de fala com redução de ruído e reverberação.
- `@litertjs/core` — runtime LiteRT.js para inferência no navegador.

Os pesos do Clear são baixados do Hugging Face na primeira execução e mantidos em cache. O modelo distribuído tem cerca de 24 MB no formato ONNX; o desempenho específico no navegador/Windows ainda não tem benchmark publicado. Consulte a documentação oficial antes de usar em escala: https://desertant.com/docs/clear/ . A licença do SDK é Source-Available; há uso gratuito para a maioria dos apps e exigência de licença comercial em escala, conforme os termos do fornecedor.

### Cadeia de voz recomendada

O preset **Studio** usa correções leves e opcionais: corte de subgrave, pequeno ajuste de médios, presença moderada, compressão suave, de-esser discreto e limiter. Não adiciona pitch shift nem reverb. Para locução clara, mantenha a voz seca; adicione ambiência somente quando o conteúdo realmente pedir.
