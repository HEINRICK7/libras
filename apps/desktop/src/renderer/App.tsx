import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import {
  requestAudioSources,
  selectAudioSources,
  selectAudioState,
  selectAudioStatus,
  selectCurrentTranscription,
  selectError,
  selectIsLoadingSources,
  selectPreferredLanguage,
  startTranscription,
  stopTranscription
} from '@modules/audio';
import { audioCaptureService } from '@services/audioCapture';

const VISUALIZER_TEMPLATE = [
  0.35, 0.5, 0.75, 0.6, 0.45, 0.58, 0.82, 0.68,
  0.4, 0.55, 0.7, 0.5, 0.38, 0.52, 0.78, 0.62,
  0.42, 0.57, 0.74, 0.6, 0.46, 0.58, 0.8, 0.65
];
const TRANSCRIPTION_PLACEHOLDER = 'Nenhum áudio detectado ou transcrição vazia.';
type VlibrasControl = {
  play?: (text: string) => void;
  startWithText?: (text: string) => void;
  stop?: () => void;
};
type VlibrasWidgetInstance = {
  getControl?: () => VlibrasControl;
};

function App() {
  const dispatch = useAppDispatch();
  const sources = useAppSelector(selectAudioSources);
  const status = useAppSelector(selectAudioStatus);
  const transcription = useAppSelector(selectCurrentTranscription);
  const error = useAppSelector(selectError);
  const language = useAppSelector(selectPreferredLanguage);
  const isLoadingSources = useAppSelector(selectIsLoadingSources);
  const [selectedSourceId, setSelectedSourceId] = useState<string>();
  const [sourceFilter, setSourceFilter] = useState<'system' | 'microphone'>('system');
  const transcriptionRef = useRef<HTMLDivElement>(null);
  const [inputLevel, setInputLevel] = useState(0);
  const [visualizerBars, setVisualizerBars] = useState(() => VISUALIZER_TEMPLATE.map(() => 0.18));
  const [hasAudioSignal, setHasAudioSignal] = useState(false);
  const [openAiConnected, setOpenAiConnected] = useState(false);
  const [vlibrasReady, setVlibrasReady] = useState(false);
  const signalTimeoutRef = useRef<number | undefined>(undefined);
  const transcriptionResult = useAppSelector((state) => selectAudioState(state).transcription);
  const [lastUpdateMetadata, setLastUpdateMetadata] = useState<{ timestamp: number; length: number; status: string }>();
  const vlibrasWidgetRef = useRef<VlibrasWidgetInstance | null>(null);
  const vlibrasControlRef = useRef<VlibrasControl | null>(null);
  const lastVlibrasTextRef = useRef('');
  const vlibrasAutoPlayTimeoutRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    dispatch(requestAudioSources());
  }, [dispatch]);

  useEffect(() => {
    const handler = () => {
      dispatch(requestAudioSources());
    };

    window.addEventListener('desktop-api-ready', handler);

    return () => {
      window.removeEventListener('desktop-api-ready', handler);
    };
  }, [dispatch]);

  useEffect(() => {
    if (!sources.length) {
      setSelectedSourceId(undefined);
      return;
    }

    setSourceFilter((currentFilter) => {
      const hasCurrent = sources.some((source) => source.kind === currentFilter);
      if (hasCurrent) {
        return currentFilter;
      }
      return sources.some((source) => source.kind === 'system') ? 'system' : 'microphone';
    });
  }, [sources]);

  const filteredSources = useMemo(
    () => sources.filter((source) => source.kind === sourceFilter),
    [sources, sourceFilter]
  );

  useEffect(() => {
    if (!filteredSources.length) {
      setSelectedSourceId(undefined);
      return;
    }

    if (!filteredSources.some((source) => source.id === selectedSourceId)) {
      const defaultSource = filteredSources.find((source) => source.isDefault) ?? filteredSources[0];
      setSelectedSourceId(defaultSource.id);
    }
  }, [filteredSources, selectedSourceId]);

  const isListening = status === 'capturing' || status === 'transcribing';
  const selectedSource = useMemo(
    () => sources.find((source) => source.id === selectedSourceId),
    [sources, selectedSourceId]
  );
  const selectedSourceLabel = selectedSource?.label ?? 'Nenhuma fonte selecionada';
  const selectedSourceKind = selectedSource?.kind;
  const languageLabel = (language && language !== 'auto' ? language : 'auto').toUpperCase();

  useEffect(() => {
    let cancelled = false;

    const ensureVlibras = () => {
      if (cancelled || vlibrasControlRef.current) {
        if (vlibrasControlRef.current) {
          setVlibrasReady(true);
        }
        return;
      }

      const existingWidget = window.__VLibrasWidget;
      if (existingWidget && typeof existingWidget.getControl === 'function') {
        vlibrasWidgetRef.current = existingWidget;
        vlibrasControlRef.current = existingWidget.getControl() ?? null;
        setVlibrasReady(Boolean(vlibrasControlRef.current));
        return;
      }

      if (window.VLibras?.Widget) {
        try {
          const widget = new window.VLibras.Widget('https://vlibras.gov.br/app');
          window.__VLibrasWidget = widget;
          vlibrasWidgetRef.current = widget;
          vlibrasControlRef.current = widget.getControl?.() ?? null;
          setVlibrasReady(Boolean(vlibrasControlRef.current));
          return;
        } catch (error) {
          if (process.env.NODE_ENV === 'development') {
            console.warn('[vlibras] Falha ao inicializar widget', error);
          }
        }
      }

      window.setTimeout(ensureVlibras, 600);
    };

    ensureVlibras();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = audioCaptureService.subscribeToLevels((level) => {
      setInputLevel(level);
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    return () => {
      if (signalTimeoutRef.current) {
        window.clearTimeout(signalTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (vlibrasAutoPlayTimeoutRef.current) {
        window.clearTimeout(vlibrasAutoPlayTimeoutRef.current);
        vlibrasAutoPlayTimeoutRef.current = undefined;
      }
    };
  }, []);

  useEffect(() => {
    if (!isListening) {
      if (signalTimeoutRef.current) {
        window.clearTimeout(signalTimeoutRef.current);
        signalTimeoutRef.current = undefined;
      }
      setHasAudioSignal(false);
      return;
    }

    if (inputLevel > 0.08) {
      setHasAudioSignal(true);
      if (signalTimeoutRef.current) {
        window.clearTimeout(signalTimeoutRef.current);
      }
      signalTimeoutRef.current = window.setTimeout(() => {
        setHasAudioSignal(false);
        signalTimeoutRef.current = undefined;
      }, 2000);
    }
  }, [inputLevel, isListening]);

  useEffect(() => {
    const time = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const targetLevel = isListening ? inputLevel : 0;

    setVisualizerBars((current) =>
      current.map((value, index) => {
        const base = VISUALIZER_TEMPLATE[index % VISUALIZER_TEMPLATE.length];
        const wave = Math.sin(time / 420 + index * 0.45) * 0.08;
        const energy = targetLevel * (0.85 + base * 0.35);
        const target = Math.max(0.1, 0.14 + energy + wave);
        return value + (target - value) * 0.35;
      })
    );
  }, [inputLevel, isListening]);

  useEffect(() => {
    const container = transcriptionRef.current;
    if (!container) {
      return;
    }
    container.scrollTo({ top: container.scrollHeight });
  }, [transcription]);

  useEffect(() => {
    if (status === 'capturing' || status === 'idle') {
      setOpenAiConnected(false);
    }
  }, [status]);

  useEffect(() => {
    if (!transcriptionResult) {
      return;
    }

    setLastUpdateMetadata({
      timestamp: Date.now(),
      length: transcriptionResult.text.length,
      status: transcriptionResult.status
    });

    if (transcriptionResult.status === 'transcribing' || transcriptionResult.status === 'ready') {
      setOpenAiConnected(true);
    } else if (transcriptionResult.status === 'error') {
      setOpenAiConnected(false);
    }
  }, [transcriptionResult]);

  const playOnVlibras = useCallback((text: string): boolean => {
    const control = vlibrasControlRef.current;
    if (!control) {
      return false;
    }

    const trimmed = text.trim();
    if (!trimmed) {
      return false;
    }

    const playFn = control.play ?? control.startWithText;
    if (typeof playFn !== 'function') {
      if (process.env.NODE_ENV === 'development') {
        console.warn('[vlibras] Controle não possui método play/startWithText.');
      }
      return false;
    }

    try {
      playFn.call(control, trimmed);
      lastVlibrasTextRef.current = trimmed;
      return true;
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[vlibras] Falha ao reproduzir texto', error);
      }
      return false;
    }
  }, []);

  useEffect(() => {
    if (!vlibrasReady || !transcriptionResult) {
      return;
    }

    const aggregatedText = transcriptionResult.text?.trim();
    if (!aggregatedText || aggregatedText === TRANSCRIPTION_PLACEHOLDER) {
      return;
    }

    if (aggregatedText === lastVlibrasTextRef.current) {
      return;
    }

    const shouldPlayImmediately = transcriptionResult.isFinal || transcriptionResult.status === 'ready';

    if (shouldPlayImmediately) {
      if (vlibrasAutoPlayTimeoutRef.current) {
        window.clearTimeout(vlibrasAutoPlayTimeoutRef.current);
        vlibrasAutoPlayTimeoutRef.current = undefined;
      }
      playOnVlibras(aggregatedText);
      return;
    }

    if (vlibrasAutoPlayTimeoutRef.current) {
      window.clearTimeout(vlibrasAutoPlayTimeoutRef.current);
    }

    const timeoutId = window.setTimeout(() => {
      vlibrasAutoPlayTimeoutRef.current = undefined;
      playOnVlibras(aggregatedText);
    }, 450);
    vlibrasAutoPlayTimeoutRef.current = timeoutId;

    return () => {
      window.clearTimeout(timeoutId);
      if (vlibrasAutoPlayTimeoutRef.current === timeoutId) {
        vlibrasAutoPlayTimeoutRef.current = undefined;
      }
    };
  }, [transcriptionResult, vlibrasReady, playOnVlibras]);

  const handleReplayOnVlibras = () => {
    const latestText = transcriptionResult?.text?.trim();
    if (!latestText || latestText === TRANSCRIPTION_PLACEHOLDER) {
      return;
    }
    playOnVlibras(latestText);
  };

  const handleStart = () => {
    if (vlibrasAutoPlayTimeoutRef.current) {
      window.clearTimeout(vlibrasAutoPlayTimeoutRef.current);
      vlibrasAutoPlayTimeoutRef.current = undefined;
    }
    lastVlibrasTextRef.current = '';
    
    dispatch(startTranscription({ sourceId: selectedSourceId, language }));
  };

  const handleStop = () => {
    if (vlibrasAutoPlayTimeoutRef.current) {
      window.clearTimeout(vlibrasAutoPlayTimeoutRef.current);
      vlibrasAutoPlayTimeoutRef.current = undefined;
    }
    
    dispatch(stopTranscription());
  };

  const handleToggleVlibras = () => {
    const accessButton = document.querySelector('div[vw-access-button]');
    if (accessButton) {
      accessButton.click();
      console.log('[vlibras] Ícone clicado - widget aberto/fechado');
    } else {
      console.warn('[vlibras] Ícone não encontrado');
    }
  };

  const [isOverlayMode, setIsOverlayMode] = useState(false);

  const handleToggleOverlay = () => {
    const newOverlayMode = !isOverlayMode;
    setIsOverlayMode(newOverlayMode);

    if (newOverlayMode) {
      // Ativa modo overlay
      document.documentElement.classList.add('overlay-mode');
      document.body.classList.add('overlay-mode');
      
      // Remove completamente o app-shell do DOM quando está invisível
      const appShell = document.querySelector('.app-shell');
      if (appShell) {
        appShell.style.display = 'none';
        appShell.style.pointerEvents = 'none';
      }
      
      if (window.electron?.ipcRenderer) {
        window.electron.ipcRenderer.invoke('window:set-overlay', true);
      }
      // Abre o VLibras automaticamente
      setTimeout(() => {
        handleToggleVlibras();
      }, 300);
    } else {
      // Desativa modo overlay
      document.documentElement.classList.remove('overlay-mode');
      document.body.classList.remove('overlay-mode');
      
      // Restaura o app-shell
      const appShell = document.querySelector('.app-shell');
      if (appShell) {
        appShell.style.display = '';
        appShell.style.pointerEvents = '';
      }
      
      if (window.electron?.ipcRenderer) {
        window.electron.ipcRenderer.invoke('window:set-overlay', false);
      }
    }
  };

  const handleMinimize = () => {
    console.log('[window] Minimize clicked');
    if (window.electron?.ipcRenderer) {
      window.electron.ipcRenderer.invoke('window:minimize').catch(err => console.error('[window] Error:', err));
    } else {
      console.error('[window] IPC not available');
    }
  };

  const handleMaximize = () => {
    console.log('[window] Maximize clicked');
    if (window.electron?.ipcRenderer) {
      window.electron.ipcRenderer.invoke('window:maximize').catch(err => console.error('[window] Error:', err));
    } else {
      console.error('[window] IPC not available');
    }
  };

  const handleClose = () => {
    console.log('[window] Close clicked');
    if (window.electron?.ipcRenderer) {
      window.electron.ipcRenderer.invoke('window:close').catch(err => console.error('[window] Error:', err));
    } else {
      console.error('[window] IPC not available');
    }
  };

  const isStartDisabled = !selectedSourceId || status === 'capturing' || status === 'transcribing';
  const isStopDisabled = status === 'idle';
  const isLive = status === 'transcribing';
  const aggregatedTranscription = transcriptionResult?.text?.trim() ?? '';
  const transcriptionParagraphs = useMemo(
    () => {
      if (!transcription) {
        return [];
      }

      const segments = transcription
        .split(/\n+/)
        .map((chunk) => chunk.trim())
        .filter((chunk) => chunk.length > 0);

      if (!segments.length) {
        return [TRANSCRIPTION_PLACEHOLDER];
      }

      return segments;
    },
    [transcription]
  );
  const hasTranscription = transcriptionParagraphs.length > 0;

  const statusLabelMap: Record<string, string> = {
    idle: 'Pronto',
    capturing: 'Capturando áudio…',
    transcribing: 'Transcrevendo…',
    ready: 'Concluído',
    error: 'Erro'
  };

  const statusHintMap: Record<string, string> = {
    idle: 'Escolha uma fonte e inicie a captura para começar.',
    capturing: 'Preparando áudio para transcrição.',
    transcribing: 'Recebendo transcrição em tempo real.',
    ready: 'Transcrição disponível abaixo.',
    error: 'Revise a configuração ou tente novamente.'
  };
  const statusLabel = statusLabelMap[status] ?? status;
  const statusHint = statusHintMap[status] ?? '';
  const sourceChipTitle =
    selectedSourceKind === 'system' ? 'Áudio interno' : selectedSourceKind === 'microphone' ? 'Microfone externo' : 'Fonte de áudio';
  const audioChipState = !selectedSourceId || !isListening ? 'idle' : hasAudioSignal ? 'active' : 'warning';
  const audioChipSubtitle = !selectedSourceId
    ? 'Nenhuma fonte selecionada.'
    : !isListening
      ? 'Clique em "Iniciar captura" para monitorar o sinal.'
      : hasAudioSignal
        ? 'Sinal detectado em tempo real.'
        : 'Silêncio ou nível de áudio muito baixo.';
  const isTranscriptionError = transcriptionResult?.status === 'error';
  const rawErrorMessage = transcriptionResult?.errorMessage;
  const trimmedErrorMessage = rawErrorMessage && rawErrorMessage.length > 70 ? `${rawErrorMessage.slice(0, 67)}…` : rawErrorMessage;
  const gptChipState = isTranscriptionError ? 'error' : openAiConnected ? 'active' : isListening ? 'warning' : 'idle';
  const gptChipSubtitle = isTranscriptionError
    ? `Erro: ${trimmedErrorMessage ?? 'Falha ao conectar.'}`
    : openAiConnected
      ? 'Streaming ativo com o modelo GPT.'
      : isListening
        ? 'Estabelecendo sessão com o GPT…'
        : 'Inicie a captura para conectar.';
  const vlibrasChipState = vlibrasReady ? 'active' : 'warning';
  const vlibrasChipSubtitle = vlibrasReady
    ? lastVlibrasTextRef.current
      ? 'Avatar sincronizado com a última transcrição.'
      : 'Avatar pronto para receber texto.'
    : 'Carregando widget VLibras…';
  const canReplayVlibras = vlibrasReady && aggregatedTranscription.length > 0 && aggregatedTranscription !== TRANSCRIPTION_PLACEHOLDER;

  return (
    <div className="app-shell">
      {/* Header arrastável para janela sem frame */}
      <div 
        style={{ 
          WebkitAppRegion: 'drag',
          padding: '12px',
          backgroundColor: 'rgba(0,0,0,0.2)',
          borderRadius: '8px 8px 0 0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}
      >
        <span style={{ color: 'white', fontSize: '13px', fontWeight: 500 }}>VLibras Studio</span>
        <div style={{ WebkitAppRegion: 'no-drag', display: 'flex', gap: '4px' }}>
          <button 
            onClick={handleMinimize}
            style={{ 
              background: 'transparent', 
              border: 'none', 
              color: 'white', 
              cursor: 'pointer',
              fontSize: '18px',
              padding: '4px 8px',
              lineHeight: '1'
            }}
            title="Minimizar"
          >
            ─
          </button>
          <button 
            onClick={handleMaximize}
            style={{ 
              background: 'transparent', 
              border: 'none', 
              color: 'white', 
              cursor: 'pointer',
              fontSize: '18px',
              padding: '4px 8px',
              lineHeight: '1'
            }}
            title="Maximizar"
          >
            ⛶
          </button>
          <button 
            onClick={handleClose}
            style={{ 
              background: 'transparent', 
              border: 'none', 
              color: 'white', 
              cursor: 'pointer',
              fontSize: '18px',
              padding: '4px 8px',
              lineHeight: '1'
            }}
            title="Fechar"
          >
            ✕
          </button>
        </div>
      </div>

      <header className="hero">
        <div>
          <h1>VLibras Studio</h1>
          <p>Transcreva áudio em tempo real com integração Whisper/GPT, pronto para sinalização em LIBRAS.</p>
        </div>
        <div className={`status-widget status-${status}`}>
          <span className="status-dot" />
          <div>
            <strong>{statusLabel}</strong>
            <span>{statusHint}</span>
          </div>
        </div>
      </header>

      <main className="main-layout">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Fontes de áudio</h2>
              <span className="panel-subtitle">Escolha a entrada e inicie a captura</span>
            </div>
            <button
              type="button"
              className="ghost-button"
              onClick={() => dispatch(requestAudioSources())}
              disabled={isLoadingSources}
            >
              {isLoadingSources ? 'Atualizando…' : 'Atualizar fontes'}
            </button>
          </div>

          <div className="panel-content">
            <div className="sources-card">
              <div className="toggle-group">
                <button
                  type="button"
                  className={sourceFilter === 'system' ? 'toggle active' : 'toggle'}
                  onClick={() => setSourceFilter('system')}
                  disabled={!sources.some((source) => source.kind === 'system')}
                >
                  Áudio interno
                </button>
                <button
                  type="button"
                  className={sourceFilter === 'microphone' ? 'toggle active' : 'toggle'}
                  onClick={() => setSourceFilter('microphone')}
                  disabled={!sources.some((source) => source.kind === 'microphone')}
                >
                  Microfone
                </button>
              </div>

              {filteredSources.length === 0 ? (
                <div className="empty-state">
                  <p>Nenhuma fonte disponível para o tipo selecionado.</p>
                  <span>Tente conectar um dispositivo ou atualizar as permissões.</span>
                </div>
              ) : (
                <ul className="sources-grid">
                  {filteredSources.map((source) => {
                    const isSelected = selectedSourceId === source.id;
                    return (
                      <li key={source.id}>
                        <label className={isSelected ? 'source-card selected' : 'source-card'}>
                          <input
                            type="radio"
                            name="audio-source"
                            value={source.id}
                            checked={isSelected}
                            onChange={() => setSelectedSourceId(source.id)}
                          />
                          <div className="source-meta">
                            <strong>{source.label}</strong>
                            <span className="source-kind">{source.kind === 'system' ? 'Sistema' : 'Microfone'}</span>
                          </div>
                          {source.isDefault && <span className="badge secondary">Padrão</span>}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="session-card">
              <div className="session-row">
                <span className="session-label">Fonte ativa</span>
                <span className="session-value">{selectedSourceLabel}</span>
              </div>
              <div className="session-row">
                <span className="session-label">Idioma preferido</span>
                <span className="session-chip">{languageLabel}</span>
              </div>

              <div className="connection-indicators">
                <div className={`connection-chip ${audioChipState}`}>
                  <span className="chip-dot" />
                  <div className="chip-content">
                    <strong>{sourceChipTitle}</strong>
                    <span>{audioChipSubtitle}</span>
                  </div>
                </div>
                <div className={`connection-chip ${gptChipState}`}>
                  <span className="chip-dot" />
                  <div className="chip-content">
                    <strong>GPT streaming</strong>
                    <span>{gptChipSubtitle}</span>
                  </div>
                </div>
                <div className={`connection-chip ${vlibrasChipState}`}>
                  <span className="chip-dot" />
                  <div className="chip-content">
                    <strong>Avatar VLibras</strong>
                    <span>{vlibrasChipSubtitle}</span>
                  </div>
                </div>
              </div>

              <div className="session-meta">
                <span>
                  Última atualização:{' '}
                  {lastUpdateMetadata
                    ? new Date(lastUpdateMetadata.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                    : '—'}
                </span>
                <span>
                  Status:{' '}
                  {lastUpdateMetadata ? lastUpdateMetadata.status : 'sem dados'}
                </span>
                <span>
                  Caracteres:{' '}
                  {lastUpdateMetadata ? lastUpdateMetadata.length : 0}
                </span>
              </div>

              <div className="session-actions">
                <button 
                  type="button" 
                  onClick={handleToggleOverlay}
                  style={{ 
                    padding: '0.75rem 1.5rem',
                    background: isOverlayMode ? '#ef4444' : '#8b5cf6',
                    color: 'white',
                    borderRadius: '8px',
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 600,
                    marginRight: '0.5rem'
                  }}
                >
                  {isOverlayMode ? 'Sair do Overlay' : 'Modo Overlay'}
                </button>
                <button type="button" className="primary" onClick={handleStart} disabled={isStartDisabled}>
                  Iniciar captura
                </button>
                <button type="button" className="secondary" onClick={handleStop} disabled={isStopDisabled}>
                  Parar
                </button>
              </div>
              {isListening && (
                <div className="listening-visualizer" aria-hidden="true">
                  {visualizerBars.map((value, index) => (
                    <span
                      key={index}
                      style={{
                        transform: `scaleY(${Math.max(0.12, Math.min(1, value))})`,
                        opacity: 0.35 + Math.min(1, value) * 0.6
                      }}
                    />
                  ))}
                </div>
              )}
              {error && <div className="alert">{error}</div>}
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Transcrição em tempo real</h2>
              <span className="panel-subtitle">Acompanhe o texto conforme o áudio é processado</span>
            </div>
            <div className="panel-actions">
              <button type="button" className="ghost-button" onClick={handleReplayOnVlibras} disabled={!canReplayVlibras}>
                Reproduzir no avatar
              </button>
              <span className={isLive ? 'live-badge active' : 'live-badge'}>{isLive ? '● Ao vivo' : 'Pronto'}</span>
            </div>
          </div>

          <div className="transcription-wrapper" ref={transcriptionRef}>
            {hasTranscription ? (
              transcriptionParagraphs.map((paragraph, index) => (
                <Fragment key={`${paragraph}-${index}`}>
                  <p className="transcription-line">{paragraph}</p>
                  {index < transcriptionParagraphs.length - 1 && <hr className="transcription-divider" />}
                </Fragment>
              ))
            ) : (
              <div className="empty-state">
                <p>{isListening ? 'Capturando áudio…' : 'Transcrição aguardando início.'}</p>
                <span>
                  {isListening
                    ? 'Aguarde alguns instantes enquanto processamos o primeiro trecho.'
                    : 'Inicie uma captura para preencher este painel em tempo real.'}
                </span>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
