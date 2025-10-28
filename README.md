# VLibras Desktop – Captura e Transcrição de Áudio

Aplicativo desktop multiplataforma baseado em Electron + React para capturar áudio do sistema ou microfone, transcrever com Whisper e preparar o texto para a pipeline de tradução LIBRAS.

## Pré-requisitos
- Node.js 18.17+ e Yarn 1.22+
- Dependências nativas do Electron (build-essential/Xcode Command Line Tools)
- Drivers de loopback/sistema:
  - **Linux:** `pactl`/PulseAudio ou PipeWire com módulo de monitor.
  - **Windows:** driver “Stereo Mix” ou VB-Cable.
  - **macOS:** criar dispositivo agregado no Audio MIDI Setup (ou loopback virtual).
- **Whisper.cpp** compilado localmente (veja a seguir).

### Como instalar o Whisper.cpp
```bash
# 1. Baixar código-fonte
mkdir -p ~/tools && cd ~/tools
git clone https://github.com/ggerganov/whisper.cpp.git
cd whisper.cpp

# 2. Compilar (Linux/macOS)
make
# Windows (PowerShell + MSYS2/MinGW)
# .\models\download-ggml-model.ps1 base
# cmake -S . -B build
# cmake --build build --config Release

# 3. Baixar um modelo (ex.: base)
python3 ./models/download-ggml-model.py base

# 4. Configurar variáveis de ambiente
export WHISPER_CLI_PATH="$HOME/tools/whisper.cpp/bin/main"
export WHISPER_MODEL_PATH="$HOME/tools/whisper.cpp/models/ggml-base.bin"
export WHISPER_EXTRA_ARGS="--threads 6"  # opcional
```
Adicione as variáveis ao `~/.bashrc`/`~/.zshrc` para mantê-las:
```bash
echo 'export WHISPER_CLI_PATH="$HOME/tools/whisper.cpp/bin/main"' >> ~/.bashrc
echo 'export WHISPER_MODEL_PATH="$HOME/tools/whisper.cpp/models/ggml-base.bin"' >> ~/.bashrc
```
Teste rápido:
```bash
cd ~/tools/whisper.cpp
./main -m models/ggml-base.bin -f samples/jfk.wav
```
Se o texto aparecer no console, o Whisper está pronto para uso pelo app.

## Scripts principais
```bash
yarn install        # instala dependências em todos os workspaces
yarn dev            # inicia electron-vite com recarregamento em tempo real
yarn build          # gera build de produção
yarn lint           # executa ESLint em todos os pacotes
yarn typecheck      # valida TS nos workspaces
yarn test           # roda testes (Vitest) nas Sagas e serviços
```

## Fluxo de captura e transcrição
1. A camada de renderer usa `navigator.mediaDevices` para capturar microfones ou system audio (via `desktopCapturer`).
2. O `AudioCaptureService` recorta o áudio contínuo em blocos de ~2 s, converte cada chunk para WAV/PCM e envia `{ sessionId, chunkIndex, audioBlob }` para o processo principal.
3. O processo principal mantém uma fila de `POST /api/audio-chunk` prontos (sem disparar a requisição) e continua encaminhando os buffers agregados para o Whisper, retornando o texto transcrito ao Redux.

⚠️ Caso as variáveis `WHISPER_CLI_PATH` ou `WHISPER_MODEL_PATH` não estejam configuradas, a transcrição falhará e a UI exibirá o erro correspondente.

## Backend ponte minimalista
- Nova workspace `@libras/backend` oferece um servidor Express simples (`yarn workspace @libras/backend dev`) com os endpoints:
  - `POST /api/audio-chunk`: recebe `sessionId`, `chunkIndex` e o arquivo WAV (campo `audio` em `multipart/form-data` ou `audioBase64`) salvando-o em `/tmp/libras-audio-chunks` e marcando o status como `PENDING`.
  - `GET /api/transcription-status?sessionId=...&chunkIndex=...`: expõe o status atual (`PENDING | PROCESSING | DONE | ERROR`) e, quando disponível, o texto final.
- O armazenamento é mantido em memória via `Map`, registrando `{ sessionId, chunkIndex, audioFilePath, status, transcriptText }` para habilitar polling pela UI.
- Integração com Trigger.dev:
  - Cliente configurado em `apps/backend/src/trigger/client.ts` (usa `TRIGGER_API_KEY`, `TRIGGER_API_URL`).
  - Job `transcribeChunkJob` (`audio.chunk.received`) atualiza o status para `PROCESSING`, aciona o placeholder de transcrição (Modal/WhisperX virá depois) e finaliza com `DONE` ou `ERROR`.
  - O endpoint `POST /api/audio-chunk` dispara esse job automaticamente após salvar o arquivo.
- Variáveis sensíveis ficam no arquivo `apps/backend/.env` (veja `apps/backend/.env.example`). O script `yarn workspace @libras/backend dev` já carrega este arquivo automaticamente via `--env-file`.

### Como rodar o Trigger.dev localmente
1. Instale dependências (`yarn install`) e faça login pelo CLI:
   ```bash
   npx trigger.dev@latest login
   ```
2. Execute uma vez o comando de init para associar o projeto (substitua o `proj_...` pelo ID mostrado no dashboard). Se o CLI não gerar o config automaticamente devido a rate limit, basta manter o arquivo manual `trigger/trigger.config.ts`.
   ```bash
   npx trigger.dev@latest init -p proj_jxckfimhcrgdiopzwyjq
   ```
   2.1 COPIE o Project Ref exibido no dashboard do Trigger.dev (formato `proj_xxx`).
   2.2 Defina a variável `TRIGGER_PROJECT_ID` com esse valor antes de rodar o CLI:
   ```bash
   export TRIGGER_PROJECT_ID=proj_xxx
   ```
3. Inicie o modo de desenvolvimento com o script já configurado para pular a instalação de regras/MCP **e** setar a env `TRIGGER_DEV_SKIP_RULES=1` (evita os erros `429` quando não há acesso ao GitHub raw):
  ```bash
  TRIGGER_DEV_SKIP_RULES=1 yarn trigger:dev
  ```
  Alternativa direta: `npx trigger.dev@latest dev --skip-rules-install --skip-mcp-install`.
4. Com o CLI rodando, cada `POST /api/audio-chunk` registra um evento `audio.chunk.received` e dispara o job `transcribeChunkJob`, atualizando o status do chunk em memória (`PENDING → PROCESSING → DONE/ERROR`).

## Próximos passos sugeridos
- Empacotar o modelo Whisper juntamente com o aplicativo ou oferecer fluxo de download automático.
- Introduzir fallback para serviços remotos (Vosk/Whisper API) quando o binário local não estiver disponível.
- Integrar a saída de texto com a pipeline de animação LIBRAS (fase 2 do planejamento).
