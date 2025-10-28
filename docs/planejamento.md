# Plano de Desenvolvimento – Aplicativo Electron para Tradução LIBRAS

## Fase 0 – Configuração da Fundação e Arquitetura (React/Electron)

### Objetivos
- Preparar um ambiente cross-platform (Windows, Linux e macOS) com Node.js 18+ e Yarn/NPM.
- Definir a arquitetura base React + Electron com separação clara entre `main`, `preload` e `renderer`.
- Estruturar o gerenciamento de estado com Redux, Redux Saga e módulos organizados por domínio.
- Criar a camada de serviços (HTTP, captura de áudio, IPC) alinhada ao padrão da Suíte VLibras.

### Etapas Recomendadas
1. **Configuração de Ambiente**  
   - Instalar Node.js 18+ (via nvm quando possível) e Yarn ou npm.  
   - Garantir dependências nativas equivalentes entre os três sistemas operacionais alvo.  
   - Inicializar o projeto com `create-electron-app --template=webpack` ou Vite, ajustando ponte entre `main`, `preload` e `renderer`.
2. **Estrutura de Código**  
   - Organizar o repositório em `apps/desktop` (Electron) e `packages/common` (tipos e utilitários compartilhados).  
   - Em `renderer`, usar React e manter diretórios `components/`, `pages/`, `hooks/`, `services/`, `assets/`.  
   - Implementar Redux seguindo o padrão WikiLibras: `src/modules/<modulo>/{actions.ts,reducer.ts,sagas.ts,selectors.ts}` e `src/store/index.ts` com Redux Toolkit + Redux Saga.  
   - Configurar `TypedUseSelectorHook` e incluir Redux Persist apenas se houver estados que precisem ser reidratados.
3. **Serviços e IPC**  
   - Criar `src/services/httpClient.ts`, `audioCapture.ts` e `speechToText.ts` encapsulando integrações externas.  
   - Expor APIs no processo principal via `contextBridge` e documentar contratos IPC em `shared/ipcChannels.ts`.  
   - Garantir fluxo previsível Redux → Saga → IPC → Service com tratamento de erros e logs.

## Fase 1 – Captura e Transcrição de Áudio

### Objetivos
- Habilitar captura de áudio interno (loopback) e externo (microfone) dentro do Electron.
- Transcrever áudio em tempo quase real usando um serviço de IA local por padrão, com possibilidade de fallback remoto.
- Preparar o estado Redux para servir como base da fase seguinte (tradução para LIBRAS).

### Etapas Recomendadas
1. **Captura de Áudio**  
   - Usar `electron.desktopCapturer` para selecionar dispositivos de saída (loopback) e `navigator.mediaDevices.getUserMedia` para microfones.  
   - Processar buffers em workers (`AudioWorklet` no renderer ou `worker_threads` no main) para manter a UI responsiva.  
   - Fornecer controles no front-end para alternar entre fontes de áudio e exibir status de captura.
2. **Transcrição com IA**  
   - Integrar inicialmente um modelo local (Whisper.cpp, Vosk ou Coqui STT) via serviço encapsulado (`speechToTextService`).  
   - Definir as ações Redux `START_TRANSCRIPTION`, `RUN_TRANSCRIPTION` e `TRANSCRIPTION_READY` com sagas orquestrando o fluxo.  
   - Implementar fallback opcional para APIs remotas quando houver rede disponível.
3. **Interface e Estados**  
   - Criar painel de status com os estados `idle`, `capturing`, `transcribing` e `ready`.  
   - Logar transcrições em tempo real no front-end para depuração.  
   - Garantir tratamento de erros e mensagens amigáveis ao usuário.

### Entregáveis da Fase 1
- Janela Electron funcional com painel React exibindo status e controles de captura.  
- Pipeline ativo capturando áudio, enviando para serviço de transcrição e retornando texto ao Redux.  
- Logs visíveis (UI ou console) confirmando o fluxo completo de captura e transcrição.

### Próximos Passos Sugeridos
1. Escrever testes de fumaça para sagas e serviços IPC, garantindo estabilidade do pipeline de áudio.  
2. Documentar no README dependências nativas (por exemplo, `pactl` no Linux ou drivers loopback no Windows) para facilitar onboarding da equipe.  
3. Planejar a fase seguinte: consumo do texto transcrito por componentes de animação ou avatares LIBRAS da Suíte VLibras.

