# Testes

## Motores neurais (Node)

`node tests/engines.test.ts <pasta>` espera:

- `clean.wav`: fala limpa, mono 48 kHz (usamos `assets/clean_freesound_33711.wav` do repositório DeepFilterNet; licença CC BY-NC, por isso não é versionado aqui)
- `noise_real.wav` (opcional): ruído real, mono 48 kHz (usamos `assets/noise_freesound_2530.wav`, CC BY 3.0)

Ruído de ventilador e chiado constante são gerados pelo próprio teste. O teste roda o mesmo código do AudioWorklet em blocos de 128 amostras e verifica alinhamento voz+resíduo, preservação da voz, ganho de SNR e atenuação de ruído.

## Ponta a ponta (Chrome headless)

`npm run build && node tests/e2e.mjs <mic.wav> <pasta>` com `CHROME_PATH` apontando para o Chrome. A pasta precisa de `noisy_file.{wav,mp3,m4a,ogg,webm}`: 16 s, com 4 s só de ventilador seguidos de fala. O mesmo WAV é usado como microfone simulado.
Capturas de tela vão para `SHOTS_DIR` (padrão `/tmp/shots`).
