# Como o DeepFilterNet3 WASM foi gerado

Arquivos gerados: `src/audio/engines/dfn3/df.js` (glue wasm-bindgen) e `public/models/dfn3/df_bg.wasm`.
Modelo: `public/models/dfn3/DeepFilterNet3_onnx.bin` = `models/DeepFilterNet3_onnx.tar.gz` do repositório oficial, renomeado para que servidores não apliquem `Content-Encoding: gzip`.

```bash
git clone --depth 1 https://github.com/Rikorose/DeepFilterNet.git && cd DeepFilterNet/libDF
# Única alteração: remover "default-model" da feature `wasm` em Cargo.toml,
# pois o modelo é passado em tempo de execução para df_create() (evita embutir 8 MB duas vezes).
rustup target add wasm32-unknown-unknown
cargo build --release --target wasm32-unknown-unknown --no-default-features --features wasm
cargo install wasm-bindgen-cli --version 0.2.92   # mesma versão do Cargo.lock
wasm-bindgen --target web --out-dir pkg --out-name df ../target/wasm32-unknown-unknown/release/df.wasm
npx -p binaryen wasm-opt -O3 --strip-debug pkg/df_bg.wasm -o pkg/df_bg.wasm   # 14,7 MB → 8,6 MB
```

No `df.js` copiado, o caminho padrão `new URL('df_bg.wasm', import.meta.url)` foi substituído por um erro explícito; o app sempre passa o módulo compilado via `initSync`.

Licença: DeepFilterNet é MIT OR Apache-2.0 (cópias em `public/models/dfn3/`).
